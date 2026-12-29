// Which conversation each agent of a project is in. The CLIs keep the conversations themselves; this
// remembers their ids, so an agent always reopens on its own, and how the last exchange went, so the project
// can show where things stand before any agent has started.
import fs from 'node:fs';
import path from 'node:path';
import { IS_WIN, newId, readState, sameDir, writeFileAtomic } from './config.mjs';
import { localDir, sizeOf } from './local.mjs';
import { providerById, providerOf } from './agents/index.mjs';
import { digest, firstPrompt } from './transcript.mjs';
import { plainPrompt } from './agents/command.mjs';
import * as vault from './vault.mjs';

const MAX_PAST = 40;
const OLD = 7 * 86_400_000;

// What changes when the agent moves to another conversation.
const fresh = () => ({
  key: newId('cv-'), // marks its messages in the chat log (the CLI's own id may only be known later)
  id: null,
  file: null,
  title: null,
  ownTitle: false, // given by the user, not made up by the CLI
  lastPrompt: null,
  lastPromptAt: 0,
  lastAnswer: null,
  lastAnswerAt: 0,
  failed: false, // the last answer was an error of the CLI or of its service
  turnAt: 0, // when the turn in progress began
  interrupted: null, // { at, prompt }: a turn cut short because Maestro was closed
  sent: [], // [{ at, text }]: first messages of a conversation whose id is still unknown
  context: null, // { tokens, window }: how much the model is holding; window is null when unknown
  handoff: null, // { state: writing · ready · failed, text, goal }: the summary for going on in a clean conversation
  offset: 0, // how much of the transcript is already in the chat; null: none, bring the latest messages
});

const digests = new Map(); // file:size -> digest
function digestOf(provider, file) {
  const key = `${file}:${sizeOf(file)}`;
  if (!digests.has(key)) digests.set(key, digest(provider, file));
  return digests.get(key);
}

const told = (d) => ({
  title: d.title,
  lastPrompt: d.lastPrompt,
  lastPromptAt: d.lastPromptAt,
  lastAnswer: d.lastAnswer,
  lastAnswerAt: d.lastAnswerAt,
  failed: d.failed,
  context: d.context,
  interrupted: d.open ? { at: d.lastPromptAt, prompt: d.lastPrompt } : null,
});

// Where its conversations may have been started.
const foldersOf = (r) => [...new Set([r.cwd, r.roleDir].filter(Boolean))];

class Conversations {
  constructor(ws) {
    this.dataDir = ws.dataDir;
    this.file = path.join(localDir(ws.dataDir), 'conversas.json');
    this.dir = ws.dir;
    const data = readState(this.file, null);
    this.agents = data?.agents ?? {};
    // Agents from before Maestro kept track of conversations: only these are matched with old ones by folder.
    this.legacy = data ? data.legacy ?? [] : ws.nodes.filter((n) => n.type === 'terminal').map((n) => n.id);
    this.timer = null;
    // The folder was copied with everything in it: those conversations belong to the original.
    if (data?.dir && !sameDir(data.dir, ws.dir) && fs.existsSync(path.join(data.dir, '.maestro'))) this.agents = {};
    for (const r of Object.values(this.agents)) {
      this.settle(r);
      if (r.handoff?.state === 'writing') r.handoff = null;
    }
  }

  get(nodeId) {
    return this.agents[nodeId] ?? null;
  }

  // How much an agent thinks and with what: { level, picked, model, modelId, modelPicked, at }. `picked`: the person
  // chose it here, so it opens with it.
  think(nodeId, level) {
    const r = this.agents[nodeId];
    if (!r) throw new Error('Abra este agente uma vez antes de escolher.');
    r.engine = { model: null, ...r.engine, level, picked: true, at: Date.now() };
    this.changed();
  }

  changed() {
    this.timer ??= setTimeout(() => this.save(), 400);
  }

  save() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      writeFileAtomic(this.file, JSON.stringify({ version: 1, dir: this.dir, legacy: this.legacy, agents: this.agents }, null, 1));
    } catch (e) {
      console.warn(`Não consegui salvar a situação das conversas: ${e.message}`);
    }
  }

  // A turn was in progress when Maestro closed. The transcript tells whether the agent got to finish it.
  settle(r) {
    if (!r.turnAt) return;
    const provider = providerById(r.provider);
    const d = provider && r.file && sizeOf(r.file) ? digestOf(provider, r.file) : null;
    const arrived = d && Math.max(d.lastPromptAt, d.lastAnswerAt) >= r.turnAt - 5000;
    if (!d || d.open || (provider.picksId && !arrived)) r.interrupted = { at: r.turnAt, prompt: r.lastPrompt, unsent: provider?.picksId && !arrived };
    else if (d.lastAnswerAt > r.lastAnswerAt) Object.assign(r, { lastAnswer: d.lastAnswer, lastAnswerAt: d.lastAnswerAt, failed: d.failed });
    r.turnAt = 0;
  }

  // Every conversation an agent is in or could go back to.
  allIds() {
    return Object.values(this.agents).flatMap((r) => [r.id, r.suggestion?.id, ...(r.past ?? []).map((p) => p.id)]).filter(Boolean);
  }

  idsInUse(except = null) {
    const out = new Set();
    for (const [nodeId, r] of Object.entries(this.agents)) if (nodeId !== except && r.id) out.add(r.id);
    return out;
  }

  // Conversations of an agent's folder, newest first, still on disk or kept in the vault.
  onDisk(provider, home, cwd) {
    const out = provider.list(home, cwd);
    if (provider.picksId) for (const c of vault.kept(home, cwd)) if (!out.some((o) => o.id === c.id)) out.push(c);
    return out.sort((a, b) => b.at - a.at);
  }

  // Decides which conversation an agent opens on: { id, resume }. `cli` is what provider.inspect returned.
  // `roleDir`: the folder of its role, where agents with one used to start.
  plan(ws, node, provider, cli, cwd, roleDir = null) {
    let r = this.agents[node.id];
    if (r && (r.provider !== provider.id || !sameDir(r.home, cli.home))) {
      this.archive(r); // the command now opens another CLI or another account
      Object.assign(r, fresh(), { provider: provider.id, home: cli.home, cwd });
    }
    if (!r) {
      r = this.agents[node.id] = { provider: provider.id, home: cli.home, cwd, ...fresh(), remote: { wanted: false, url: null }, seenAt: 0, past: [], suggestion: null };
      r.roleDir = roleDir;
      if (!cli.starts) this.adopt(ws, node, provider, r);
    }
    Object.assign(r, { cwd, roleDir });
    // The conversation named in its command, once: from then on the agent goes on with the one it is in.
    if (cli.starts && cli.starts !== r.starts) this.begin(node.id, provider, cli.starts);
    r.starts = cli.starts ?? null;
    this.legacy = this.legacy.filter((id) => id !== node.id);
    this.protect(provider, r);
    // Maestro closed before it learned which conversation this was.
    if (!r.id && r.sent?.length) {
      const found = this.match(provider, node.id, provider.list(r.home, cwd));
      if (found) Object.assign(r, { id: found.id, file: found.file, offset: 0, sent: [] });
      else Object.assign(r, { sent: [], lost: 'unknown' });
    }

    let resume = false;
    if (r.id) {
      const target = provider.path(cli.home, cwd, r.id); // null when the CLI finds it by id alone
      let file = provider.find(cli.home, cwd, r.id);
      try {
        if (!file && target && vault.restore(r.id, target)) file = target;
        // The agent changed folders (it got a role, for instance) and Claude Code only looks in the current one.
        if (file && target && file !== target) {
          vault.place(file, target);
          file = target;
        }
        if (file && target && Date.now() - fileTime(file) > OLD) vault.touch(file);
      } catch (e) {
        console.warn(`Não consegui preparar a conversa de ${node.name}: ${e.message}`);
      }
      if (file) {
        r.file = file;
        resume = true;
      } else if (r.lastPromptAt) {
        // What was said stays in view. Without an answer, the first message never got there.
        Object.assign(r, { id: null, file: null, offset: 0, lost: r.lastAnswerAt || !r.interrupted?.unsent ? 'gone' : 'unsent' });
      }
    }
    if (!r.id) {
      r.id = provider.newId();
      r.offset = 0;
    }
    if (!resume && r.id) r.file = provider.path(cli.home, cwd, r.id) ?? r.file; // a second try may start in another folder
    this.changed();
    return { id: r.id, resume };
  }

  // Which of these sessions is the one an agent has just begun: the one that opens with a message sent to it.
  // When another agent of the folder could say the same, it is left undecided.
  match(provider, nodeId, sessions) {
    const r = this.agents[nodeId];
    const taken = this.idsInUse(nodeId);
    const same = (sent, first) => sent.some((s) => first.at >= s.at - 60_000 && (s.text === first.text || (s.text.length > 80 && first.text.startsWith(s.text.slice(0, 80)))));
    const mine = sessions
      .filter((s) => !taken.has(s.id))
      .map((s) => ({ ...s, first: firstPrompt(provider, s.file) }))
      .filter((s) => s.first && same(r.sent ?? [], s.first));
    if (mine.length !== 1) return null;
    const rival = Object.entries(this.agents).some(([id, o]) => id !== nodeId && o.provider === r.provider && !o.id && sameDir(o.cwd, r.cwd) && same(o.sent ?? [], mine[0].first));
    return rival ? null : mine[0];
  }

  // A message for an agent whose conversation is still unknown.
  sending(r, text, at) {
    if (r.id) return;
    r.sent = [...(r.sent ?? []), { at, text: plainPrompt(text).slice(0, 300) }].slice(-5);
  }

  rename(ids) {
    this.agents = Object.fromEntries(Object.entries(this.agents).map(([id, r]) => [this.agents[ids.get(id)] ? id : ids.get(id) ?? id, r]));
    this.legacy = this.legacy.map((id) => ids.get(id) ?? id);
    this.save();
  }

  // The first time an agent is seen. A role folder with a single owner holds only that agent's conversations,
  // so it goes back to the latest one. Anywhere else it could be someone else's: it is only suggested.
  adopt(ws, node, provider, r) {
    const inUse = this.idsInUse(node.id);
    const latest = (dir) =>
      this.onDisk(provider, r.home, dir)
        .filter((c) => !inUse.has(c.id))
        .slice(0, 12)
        .map((c) => ({ ...c, d: digestOf(provider, c.file) }))
        .find((c) => c.d.lastPromptAt || c.d.lastAnswerAt);
    const own = r.roleDir && latest(r.roleDir);
    const found = own || latest(r.cwd);
    if (!found) return;
    const title = found.d.title ?? provider.title?.(r.home, found.id) ?? null;
    const twin = ws.nodes.some((n) => n.id !== node.id && n.type === 'terminal' && n.roleId === node.roleId && providerOf(n) === provider && sameHome(provider, n, r.home));
    if (this.legacy.includes(node.id) && own && !twin) Object.assign(r, told(found.d), { title, id: found.id, file: found.file, offset: null, seenAt: Date.now() });
    else r.suggestion = { id: found.id, title, lastPrompt: found.d.lastPrompt, at: Math.max(found.d.lastPromptAt, found.d.lastAnswerAt) };
  }

  protect(provider, r) {
    if (!provider.picksId) return; // Codex does not delete its sessions
    const items = foldersOf(r).flatMap((cwd) => provider.list(r.home, cwd).map((c) => ({ ...c, home: r.home, cwd })));
    if (r.id && r.file && sizeOf(r.file) && !items.some((c) => c.id === r.id)) items.push({ id: r.id, file: r.file, home: r.home, cwd: r.cwd });
    vault.protect(items);
  }

  archive(r) {
    if (!r.id || !(r.lastPromptAt || r.lastAnswerAt)) return;
    const { key, id, provider, home, cwd, title, lastPrompt, offset } = r;
    const entry = { key, id, provider, home, cwd, title, lastPrompt, offset, at: Math.max(r.lastPromptAt, r.lastAnswerAt) };
    r.past = [entry, ...r.past.filter((p) => p.id !== id)].slice(0, MAX_PAST);
  }

  begin(nodeId, provider, id) {
    const r = this.agents[nodeId];
    if (r.id === id) return;
    const { key } = r;
    const lived = r.lastPromptAt || r.lastAnswerAt;
    const file = provider.find(r.home, r.cwd, id) ?? vault.fileOf(id);
    if (!file || this.idsInUse(nodeId).has(id)) return void (r.lost = file ? 'taken' : 'missing');
    const known = r.past.some((p) => p.id === id);
    this.move(nodeId, { id, file });
    if (!lived && !known) r.key = key; // what is in the chat with it was said in this conversation
  }

  // Moves an agent to another conversation; with no id, to one that does not exist yet.
  move(nodeId, { id = null, file = null } = {}) {
    const r = this.agents[nodeId];
    if (!r) return null;
    this.archive(r);
    Object.assign(r, fresh(), { id, file, suggestion: null });
    if (id && file && sizeOf(file)) {
      const provider = providerById(r.provider);
      const lived = r.past.find((p) => p.id === id); // its messages are in the chat log already
      Object.assign(r, told(digestOf(provider, file)), { interrupted: null, offset: lived?.offset ?? null, seenAt: Date.now() });
      if (lived?.key) r.key = lived.key;
      r.title ??= provider.title?.(r.home, id) ?? null;
      r.past = r.past.filter((p) => p.id !== id);
    }
    this.changed();
    return r;
  }

  // The file of a conversation an agent could go back to, wherever it is.
  locate(nodeId, id) {
    const r = this.agents[nodeId];
    if (!r) return null;
    return providerById(r.provider).find(r.home, r.cwd, id) ?? vault.fileOf(id);
  }

  // Everything an agent could go back to: [{ id, title, lastPrompt, at, mine, usedBy }], newest first.
  history(ws, node, max = 40) {
    const r = this.agents[node.id];
    if (!r) return [];
    const provider = providerById(r.provider);
    const users = new Map(Object.entries(this.agents).map(([nodeId, a]) => [a.id, ws.node(nodeId)?.name]));
    const out = new Map();
    for (const p of r.past) if (p.provider === r.provider && sameDir(p.home, r.home)) out.set(p.id, { id: p.id, title: p.title, lastPrompt: p.lastPrompt, at: p.at, mine: true });
    const others = foldersOf(r).flatMap((cwd) => this.onDisk(provider, r.home, cwd));
    for (const c of others.sort((a, b) => b.at - a.at).slice(0, max)) {
      if (out.has(c.id) || c.id === r.id) continue;
      const d = digestOf(provider, c.file);
      if (!d.lastPromptAt && !d.lastAnswerAt) continue;
      out.set(c.id, { id: c.id, title: d.title ?? provider.title?.(r.home, c.id) ?? null, lastPrompt: d.lastPrompt, at: Math.max(d.lastPromptAt, d.lastAnswerAt), mine: false });
    }
    out.delete(r.id);
    return [...out.values()].map((c) => ({ ...c, usedBy: users.get(c.id) ?? null })).sort((a, b) => b.at - a.at).slice(0, max);
  }

  // What the interface shows about an agent's conversation.
  summary(nodeId) {
    const r = this.agents[nodeId];
    if (!r) return null;
    const { key, title, lastPrompt, lastPromptAt, lastAnswer, lastAnswerAt, failed, interrupted, suggestion, context = null, handoff = null } = r;
    return { key, title, lastPrompt, lastPromptAt, lastAnswer, lastAnswerAt, failed: Boolean(failed), interrupted, context, handoff, suggestion: lastPromptAt ? null : suggestion, unread: lastAnswerAt > r.seenAt, past: r.past.length };
  }

  seen(nodeId) {
    const r = this.agents[nodeId];
    if (!r || r.seenAt >= r.lastAnswerAt) return false;
    r.seenAt = Date.now();
    this.changed();
    return true;
  }

  forget(nodeId) {
    if (!this.agents[nodeId]) return;
    delete this.agents[nodeId];
    this.changed();
  }
}

const fileTime = (file) => vault.modified(file);
const sameHome = (provider, node, home) => {
  const cli = provider.inspect(node.command);
  return !cli || sameDir(cli.home, home);
};

const open = new Map(); // data folder -> Conversations

export function conversations(ws) {
  const key = IS_WIN ? ws.dataDir.toLowerCase() : ws.dataDir;
  if (!open.has(key)) open.set(key, new Conversations(ws));
  return open.get(key);
}

// The chat log of a project whose agents got new ids.
export function renameInLog(ws, ids) {
  const file = path.join(localDir(ws.dataDir), 'chat.jsonl');
  if (!sizeOf(file)) return;
  try {
    let text = fs.readFileSync(file, 'utf8');
    for (const [from, to] of ids) text = text.replaceAll(`"${from}"`, `"${to}"`);
    writeFileAtomic(file, text);
  } catch (e) {
    console.warn(`Não consegui atualizar as mensagens de ${ws.name}: ${e.message}`);
  }
}

export function saveConversations() {
  for (const c of open.values()) if (c.timer) c.save();
}

export function pruneVault() {
  vault.prune(new Set([...open.values()].flatMap((c) => c.allIds())));
}
