// The conversation log behind the chat: what the user sent to each agent, what agents asked each other
// through `maestro ask`, and what each one answered. It is written to <dir>/.maestro/local/chat.jsonl as it
// happens, one entry per line, so nothing said is lost when Maestro closes or the computer turns off.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { plainPrompt, samePrompt } from './agents/command.mjs';
import { areasOf, joinTopics } from './areas.mjs';
import { newId, writeFileAtomic } from './config.mjs';
import { conversations } from './conversations.mjs';
import { localDir, parseLine, sizeOf, tailLines } from './local.mjs';

const MAX_TEXT = 60_000;
const IN_MEMORY = 4000;
const READ_BACK = 12 * 1024 * 1024; // how much of the file is read when a project opens

// Lines that belong to an agent TUI's chrome (input box, footer hints), not to what it said.
const FOOTER = [
  /\? for shortcuts/i,
  /context left/i,
  /⏎ send/,
  /esc to interrupt/i,
  /esc para interromper/i,
  /shift\+tab to cycle/i,
  /accept edits/i,
  /bypass permissions/i,
  /auto-accept/i,
  /ctrl\+[a-z] to /i,
  /^\s*[>›▌❯]\s*$/,
  /^\s*[›▌] /, // Codex input line, with its placeholder or a draft
  /^\s*[─━═╌┄]{6,}\s*$/,
  /^\s*[╭╰]─/,
];
const RULE = /^\s*[─━═]{8,}\s*$/;

// Agent TUIs break long lines themselves to fit the terminal. A line that ends so close to the right edge
// that the next line's first word would not have fit was most likely broken that way: join it back, so the
// text reflows to the width of the chat. (Same rule as web/src/terminal/text.ts.)
const STARTS_ITEM = /^\s*([-*+•·⏺●○◦▪▸►✓✔✗✘⎿└├│>›❯$#]|\d+[.)]|```)(\s|$)/;
const EDGE_SLACK = 10;

export function unwrapLines(lines, cols) {
  const out = [];
  let last = '';
  for (const line of lines) {
    if (out.length && last.trim() && line.trim() && !STARTS_ITEM.test(line) && !RULE.test(last) && last.length >= cols * 0.6 && last.length <= cols) {
      const word = line.trimStart().split(/\s+/)[0];
      if (last.length + 1 + word.length > cols - EDGE_SLACK) {
        out[out.length - 1] = `${out[out.length - 1].replace(/\s+$/, '')} ${line.trimStart()}`;
        last = line;
        continue;
      }
    }
    out.push(line);
    last = line;
  }
  return out;
}

// A shell prompt line (PowerShell `PS C:\dir>`, cmd `C:\dir>`, bash/zsh `user@host:~$`), maybe with a command.
const SHELL_PROMPT = /^(PS [^>]*>|[A-Za-z]:\\[^>]*>|[^\s]*[@:][^\s]*[$#%]|[$#%])( |$)/;

// Drops the lines that only repeat a message with empty lines in it: from where it begins, or from the top when that is
// above. What the agent says starts with a mark.
const bare = (s) => String(s).replace(/[^\p{L}\p{N}]/gu, '');
function withoutEcho(lines, sent) {
  if (!/\n\s*\n/.test(sent)) return lines;
  const said = bare(sent);
  const echoes = (l) => !/^\s*[●⏺•]/.test(l) && said.includes(bare(l));
  const opens = lines.findIndex((l) => /^\s*[>›❯]\s/.test(l) && bare(l) && said.startsWith(bare(l)));
  const from = Math.max(0, opens);
  let end = from;
  for (let i = from; i < lines.length && echoes(lines[i]); i++) if (bare(lines[i]).length > 3) end = i + 1;
  return [...lines.slice(0, from), ...lines.slice(end)];
}

// Turns a raw slice of terminal text into something readable in a chat bubble. For a plain shell, the
// prompt line with the command at the top and the fresh prompt at the bottom go too.
// `sent`: the message it answers, for the echo of one with empty lines in it.
export function cleanTranscript(text, cols = 0, kind = '', sent = '') {
  let lines = String(text ?? '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''));

  // Claude Code draws its input box between two horizontal rules at the bottom: drop the box and below.
  const tail = Math.max(0, lines.length - 16);
  for (let i = tail; i < lines.length; i++) {
    if (RULE.test(lines[i])) {
      lines = lines.slice(0, i);
      break;
    }
  }
  // Then whatever chrome is left at the bottom (footers, empty prompt lines, blank lines).
  while (lines.length && (!lines[lines.length - 1].trim() || FOOTER.some((re) => re.test(lines[lines.length - 1])))) lines.pop();

  // The TUI echoes the prompt it received (`> texto` / `❯ texto` / `› texto`): the chat already shows it.
  let start = 0;
  while (start < lines.length && !lines[start].trim()) start++;
  if (start < lines.length && /^\s*[>›❯]\s/.test(lines[start])) {
    while (start < lines.length && lines[start].trim()) start++;
  }
  lines = withoutEcho(lines.slice(start), sent);
  if (kind === 'shell') {
    if (lines.length && SHELL_PROMPT.test(lines[0])) lines.shift();
    while (lines.length && (!lines[lines.length - 1].trim() || SHELL_PROMPT.test(lines[lines.length - 1].trimEnd() + ' '))) lines.pop();
  }
  if (cols) lines = unwrapLines(lines, cols);

  // Common indentation and runs of blank lines.
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length);
  const cut = indents.length ? Math.min(...indents) : 0;
  const out = [];
  for (const l of lines) {
    const line = l.slice(cut);
    if (!line && !out[out.length - 1]) continue;
    out.push(line);
  }
  while (out.length && !out[0]) out.shift();
  while (out.length && !out[out.length - 1]) out.pop();
  const joined = out.join('\n');
  return joined.length > MAX_TEXT ? `…${joined.slice(-MAX_TEXT)}` : joined;
}

// Everything a message is about (areas.mjs). `also`: when several decisions are told together; `and`: when one answer
// serves two questions.
const topicsOf = (e) => (e.meta?.about || e.meta?.also ? [e.meta.about, ...(e.meta.about?.and ?? []), ...(e.meta.also ?? [])].filter(Boolean) : []);

class Activity extends EventEmitter {
  constructor() {
    super();
    this.logs = new Map(); // workspace id -> { file, entries }
    this.warned = false;
  }

  of(ws) {
    let log = this.logs.get(ws.id);
    if (!log) {
      const file = path.join(localDir(ws.dataDir), 'chat.jsonl');
      const entries = tailLines(file, READ_BACK)
        .map(parseLine)
        .filter((e) => e?.id && e.kind)
        .slice(-IN_MEMORY)
        .sort((a, b) => a.at - b.at); // what was imported later may have happened earlier
      log = { file, entries };
      this.logs.set(ws.id, log);
      this.mend(file);
    }
    return log;
  }

  // If the last run died in the middle of a line, the next entry must not be glued to it.
  mend(file) {
    try {
      const size = sizeOf(file);
      if (!size) return;
      const fd = fs.openSync(file, 'r+');
      const last = Buffer.alloc(1);
      fs.readSync(fd, last, 0, 1, size - 1);
      if (last[0] !== 10) fs.writeSync(fd, '\n', size);
      fs.closeSync(fd);
    } catch {}
  }

  append(file, entries) {
    try {
      fs.appendFileSync(file, entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
      this.warned = false;
    } catch (e) {
      if (!this.warned) this.emit('problem', `Não consegui gravar a conversa no disco (${e.code === 'ENOSPC' ? 'disco cheio' : e.message}).`);
      this.warned = true;
    }
  }

  // kind: prompt (user → agent) · ask (agent → agent) · reply (ask back) · output (what an agent answered)
  //       · file (a file it changed) · step (what it said on the way there) · keys (raw keystrokes) · routine · system
  // `talks` says which conversation of each agent involved the entry belongs to.
  entry(ws, { kind, from = null, to = null, text = '', meta = null, at = Date.now() }) {
    const name = (id) => (id ? ws.node(id)?.name ?? null : null);
    const talks = {};
    for (const id of [from, to]) {
      const key = typeof id === 'string' && conversations(ws).get(id)?.key;
      if (key) talks[id] = key;
    }
    return {
      id: newId('ev-'),
      at,
      kind,
      from,
      fromName: typeof from === 'string' ? name(from) : null,
      to,
      toName: typeof to === 'string' ? name(to) : null,
      talks,
      text: String(text ?? '').slice(0, MAX_TEXT),
      meta,
    };
  }

  log(ws, input) {
    const { file, entries } = this.of(ws);
    const entry = this.entry(ws, input);
    // Entries read from a transcript carry the time they happened, a moment before others already here.
    let i = entries.length;
    while (i > 0 && entries[i - 1].at > entry.at) i--;
    entries.splice(i, 0, entry);
    if (entries.length > IN_MEMORY) entries.splice(0, entries.length - IN_MEMORY);
    this.append(file, [entry]);
    this.emit('entry', ws.id, entry);
    return entry;
  }

  // True when something read again from a transcript, after Maestro was cut short, is here already.
  knows(ws, { kind, from, at, text }) {
    const { entries } = this.of(ws);
    const same = String(text).slice(0, MAX_TEXT);
    for (let i = entries.length - 1; i >= 0 && entries[i].at > at - 60_000; i--) {
      const e = entries[i];
      if (e.at < at + 60_000 && e.kind === kind && e.from === from && e.text === same) return true;
    }
    return false;
  }

  // Brings in messages of a conversation that happened outside Maestro. `agent`: { id, key } of one that has been
  // talking here all along, but only through its screen.
  import(ws, items, agent = null) {
    if (!items.length) return;
    const log = this.of(ws);
    if (agent) items = this.mendTalk(log, items, agent);
    const added = items.map((input) => this.entry(ws, input));
    log.entries = [...log.entries, ...added].sort((a, b) => a.at - b.at).slice(-IN_MEMORY);
    this.append(log.file, added);
    this.emit('history', ws);
  }

  // What was read off the screen of an agent gives way to what it really wrote, in the conversation each thing was asked
  // in. Returns what is not in the log yet.
  mendTalk(log, items, { id, key }) {
    const mine = log.entries.filter((e) => e.from === id || e.to === id);
    const asked = mine.filter((e) => e.to === id && ['prompt', 'ask', 'routine'].includes(e.kind));
    const found = new Map(); // message of the transcript -> the same one in the log
    for (const m of items) {
      if (m.kind === 'output') continue;
      const got = plainPrompt(m.text);
      const i = asked.findIndex((e) => e.at <= m.at + 5000 && m.at - e.at < 30 * 60_000 && samePrompt(e.text, got));
      if (i >= 0) found.set(m, asked.splice(i, 1)[0]);
    }
    const first = items.findIndex((m) => found.has(m));
    if (first < 0) return items.slice(-60);
    const since = found.get(items[first]).at;

    const out = [];
    let turn = null; // the message being answered: { from, about }
    for (const m of items.slice(Math.max(0, first - 60))) {
      const known = found.get(m);
      if (m.kind !== 'output') {
        turn = { from: known?.kind === 'ask' ? known.from : m.from, about: joinTopics(Boolean(turn && m.queued), turn?.about ?? null, known?.meta?.about ?? null) };
        if (!known) out.push(m);
      } else {
        out.push({ ...m, to: turn?.from ?? null, meta: { ...m.meta, ...(turn?.about ? { about: turn.about } : {}) } });
        turn = null;
      }
    }

    const last = items.findLast((m) => m.kind === 'output')?.at ?? 0;
    const gone = new Set();
    let command = false; // what a command such as /status shows is only on the screen
    for (const e of mine) {
      if (e.at < since) continue;
      e.talks = { ...e.talks, [id]: key };
      if (e.to === id && e.kind !== 'keys') command = /^\/\w/.test(e.text);
      else if (e.kind === 'output' && e.from === id && !e.meta?.md && !command && e.at <= last + 60_000) gone.add(e.id);
    }
    log.entries = log.entries.filter((e) => !gone.has(e.id));
    this.rewrite(log.file, new Map(mine.filter((e) => e.at >= since).map((e) => [e.id, e])), gone);
    return out;
  }

  // Changes entries that are in the file already. The file as it was stays beside it the first time.
  rewrite(file, changed, gone) {
    try {
      const before = file.replace(/\.jsonl$/, '-antes.jsonl');
      if (gone.size && !fs.existsSync(before)) fs.copyFileSync(file, before);
      const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const kept = lines.flatMap((line) => {
        const id = parseLine(line)?.id;
        return gone.has(id) ? [] : [changed.has(id) ? JSON.stringify(changed.get(id)) : line];
      });
      writeFileAtomic(file, kept.map((l) => `${l}\n`).join(''));
    } catch (e) {
      console.warn(`Não consegui arrumar as mensagens antigas: ${e.message}`);
    }
  }

  // True when the log has something of the conversation an agent is in.
  hasTalk(ws, nodeId, key) {
    return this.of(ws).entries.some((e) => e.talks?.[nodeId] === key);
  }

  // What the interface gets when it opens: the latest of everything, and at least the last messages of the
  // conversation each agent is in, so a busy agent does not push the others off the list.
  recent(ws, { overall = 400, each = 60, bytes = 4 * 1024 * 1024 } = {}) {
    const { entries } = this.of(ws);
    const store = conversations(ws);
    const seen = new Map();
    const out = [];
    let size = 0;
    for (let i = entries.length - 1; i >= 0 && size < bytes; i--) {
      const e = entries[i];
      const sides = [e.from, e.to].filter((id) => typeof id === 'string' && (e.talks?.[id] ?? null) === (store.get(id)?.key ?? null));
      const needed = sides.some((id) => (seen.get(id) ?? 0) < each);
      if (out.length >= overall && !needed) continue;
      if (e.kind !== 'step' && e.kind !== 'file') for (const id of sides) seen.set(id, (seen.get(id) ?? 0) + 1);
      size += e.text.length + 300;
      out.push(e);
    }
    return out.reverse();
  }

  // Older messages of a conversation of one agent, for scrolling back.
  before(ws, nodeId, at, { talk = null, about = null, count = 60 } = {}) {
    return this.of(ws)
      .entries.filter((e) => e.at < at && (e.from === nodeId || e.to === nodeId) && (!talk || (e.talks?.[nodeId] ?? talk) === talk) && (!about || topicsOf(e).some((t) => (about.thread ? areasOf(ws).threadOf(t) === about.thread : t.area === about.area))))
      .slice(-count);
  }

  // The conversations about what is in a category, the latest first. A subject has one, whatever the category it was
  // talked about in. `sent`: the last word is the person's.
  threads(ws, nodeId, area) {
    const store = areasOf(ws);
    const here = new Set(store.items.filter((i) => i.area === area && i.subject).map((i) => i.subject));
    const found = new Map();
    for (const e of this.of(ws).entries) {
      if ((e.from !== nodeId && e.to !== nodeId) || !['prompt', 'output'].includes(e.kind)) continue;
      const ids = new Set(topicsOf(e).map((t) => [store.threadOf(t), t.area]).filter(([id, a]) => id && (a === area || here.has(id))).map(([id]) => id));
      for (const id of ids) found.set(id, { id, count: (found.get(id)?.count ?? 0) + 1, at: e.at, sent: e.kind === 'prompt' });
    }
    return [...found.values()].sort((a, b) => b.at - a.at);
  }

  forget(wsId) {
    this.logs.delete(wsId);
  }
}

export const activity = new Activity();
