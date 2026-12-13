// The conversation log behind the chat view: what the user sent to each agent, what agents asked each other
// through `maestro ask`, and the text each one produced in return. Kept in memory per workspace, like the
// terminals themselves (both start from zero when the server restarts).
import { EventEmitter } from 'node:events';
import { newId } from './config.mjs';

const MAX_ENTRIES = 600;
const MAX_TEXT = 60_000;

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
    if (out.length && last.trim() && line.trim() && !STARTS_ITEM.test(line) && last.length >= cols * 0.6 && last.length <= cols) {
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

// Turns a raw slice of terminal text into something readable in a chat bubble. For a plain shell, the
// prompt line with the command at the top and the fresh prompt at the bottom go too.
export function cleanTranscript(text, cols = 0, kind = '') {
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
  lines = lines.slice(start);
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

class Activity extends EventEmitter {
  constructor() {
    super();
    this.logs = new Map();
  }

  list(wsId) {
    return this.logs.get(wsId) ?? [];
  }

  // kind: prompt (user → agent) · ask (agent → agent) · reply (ask back) · output (what an agent wrote)
  //       · keys (raw keystrokes) · routine · system
  log(ws, { kind, from = null, to = null, text = '', meta = null }) {
    const name = (id) => (id ? ws.node(id)?.name ?? null : null);
    const entry = {
      id: newId('ev-'),
      at: Date.now(),
      kind,
      from,
      fromName: typeof from === 'string' ? name(from) : null,
      to,
      toName: typeof to === 'string' ? name(to) : null,
      text: String(text ?? '').slice(0, MAX_TEXT),
      meta,
    };
    const list = this.logs.get(ws.id) ?? [];
    list.push(entry);
    if (list.length > MAX_ENTRIES) list.splice(0, list.length - MAX_ENTRIES);
    this.logs.set(ws.id, list);
    this.emit('entry', ws.id, entry);
    return entry;
  }

  clear(wsId) {
    this.logs.delete(wsId);
    this.emit('clear', wsId);
  }
}

export const activity = new Activity();
