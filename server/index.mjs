import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import { APP_ROOT, HOST, IS_WIN, MAESTRO_HOME, PORT, SKILL_DIRS, config, damaged, plainError } from './config.mjs';
import { workspaces } from './workspace.mjs';
import { terminals } from './terminals.mjs';
import { CliError, Orchestrator, nextFire } from './orchestrator.mjs';
import { installShims, installSkills } from './skills.mjs';
import * as roles from './roles.mjs';
import { refreshClaudeBridge, setClaudeBridge, usage } from './usage.mjs';
import { activity } from './activity.mjs';
import { conversations, saveConversations } from './conversations.mjs';
import { installHooks } from './agents/hooks.mjs';
import { PHONE_PORT, phone } from './phone.mjs';
import { forgetRoles, situation } from './situation.mjs';
import { listFolders } from './folders.mjs';
import { saveUpload, saveWords, uploadPath } from './uploads.mjs';
import { all as areaNews, areasOf, topicOf } from './areas.mjs';
import { around, search } from './search.mjs';
import { ensureLead, installed } from './lead.mjs';
import { PROGRAMS } from './programs.mjs';
import { voice } from './voice.mjs';
import { LEVELS } from './screen.mjs';
import { askForApp, connectApp, connectOther, describeApps, lookAtApps } from './apps.mjs';
import { updater } from './update.mjs';

const UI_TOKEN = crypto.randomBytes(24).toString('hex');
const WEB_DIST = path.join(APP_ROOT, 'web', 'dist');

// ---- request guards -------------------------------------------------------------------------------------
// The server can start processes, so it only answers loopback hosts (no DNS rebinding) and local origins
// (no cross-site requests). The UI additionally needs the per-run token, the CLI its per-terminal token.

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;

function isLocal(req) {
  if (!LOCAL_HOST.test(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  return !origin || LOCAL_ORIGIN.test(origin);
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ---- clients ---------------------------------------------------------------------------------------------

const clients = new Set(); // { socket, wsId, attached, device }: `device` is set for paired phones

function send(client, msg) {
  if (client.socket.readyState === 1) client.socket.send(JSON.stringify(msg));
}

function toWorkspace(wsId, msg) {
  for (const c of clients) if (c.wsId === wsId) send(c, msg);
}

function toAll(msg) {
  for (const c of clients) send(c, msg);
}

function snapshotMessage(ws) {
  return {
    t: 'snapshot',
    snapshot: ws.snapshot(),
    statuses: terminals.statuses(ws),
    roles: roles.ownRoles(ws), // the interface has the ready-made ones
    presets: config.presets,
    calls: orchestrator.callsOf(ws),
    areas: areasOf(ws).view(),
  };
}

const historyMessage = (ws) => ({ t: 'chat:history', wsId: ws.id, entries: activity.recent(ws) });

// Runs `fn` once, a moment after the first of a burst of calls with the same key.
const pending = new Map();
function soon(key, ms, fn) {
  if (!pending.has(key)) pending.set(key, { fn, timer: setTimeout(() => hurry(key), ms) });
}
// Runs it right now if it is waiting: a list has to reach the screen before the news that something new is
// in it.
function hurry(key) {
  const p = pending.get(key);
  if (!p) return;
  clearTimeout(p.timer);
  pending.delete(key);
  p.fn();
}

const pushSnapshot = (ws) => soon(ws.id, 30, () => toWorkspace(ws.id, snapshotMessage(ws)));
const rolesChanged = (ws) => {
  forgetRoles(ws);
  pushSnapshot(ws);
  pushProjects();
};
const pushProjects = () => soon('projects', 250, () => clients.size && toAll({ t: 'projects', projects: situation() }));

const notify = (n) => toAll({ t: 'notify', ...n, at: Date.now() });

workspaces.on('change', (ws) => {
  pushSnapshot(ws);
  pushProjects();
});
workspaces.on('problem', (ws, message) => notify({ title: ws.name, message, wsId: ws.id }));

terminals.on('data', (id, data) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:data', id, d: data });
});
terminals.on('resize', (id, cols, rows) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:size', id, cols, rows });
});
terminals.on('reset', (id) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:reset', id });
});
terminals.on('status', (ws, node, status) => {
  toWorkspace(ws.id, { t: 'term:status', id: node.id, status });
  pushProjects();
});

areaNews.on('change', (ws) => {
  soon(`areas:${ws.id}`, 30, () => toWorkspace(ws.id, { t: 'areas', wsId: ws.id, areas: areasOf(ws).view() }));
  pushProjects();
});
voice.on('change', () => toAll({ t: 'voice', voice: voice.status() }));
// Only the computer's own window can close and open the program.
const tellUpdate = (c) => c.device || send(c, { t: 'update', update: updater.status() });
updater.on('change', () => clients.forEach(tellUpdate));

activity.on('entry', (wsId, entry) => toWorkspace(wsId, { t: 'chat:entry', wsId, entry }));
activity.on('history', (ws) => soon(`chat:${ws.id}`, 50, () => toWorkspace(ws.id, historyMessage(ws))));
activity.on('problem', (message) => notify({ title: 'Conversas', message }));

const orchestrator = new Orchestrator({
  notify,
  onCalls: (ws) => toWorkspace(ws.id, { t: 'calls', wsId: ws.id, calls: orchestrator.callsOf(ws) }),
});

// Whoever was used last comes back first.
function startWorkspaceTerminals(ws) {
  const store = conversations(ws);
  const lastUse = (n) => store.get(n.id)?.lastPromptAt ?? 0;
  terminals.startAll(
    ws,
    ws.nodes.filter((n) => n.type === 'terminal').sort((a, b) => lastUse(b) - lastUse(a)),
  );
}

// ---- websocket messages from the UI ----------------------------------------------------------------------

function sanitizeNode(input) {
  const allowed = ['type', 'x', 'y', 'w', 'h', 'name', 'color', 'presetId', 'command', 'kind', 'roleId', 'maestro', 'cwd', 'content', 'url', 'points', 'stroke', 'strokeWidth', 'locked', 'pinnedName'];
  const out = {};
  for (const k of allowed) if (input?.[k] !== undefined) out[k] = input[k];
  return out;
}

async function handleUiMessage(client, msg) {
  if (msg.t === 'ping') return send(client, { t: 'pong' }); // a phone that has just woken up, checking the line
  if (msg.t === 'ws:open') {
    const ws = workspaces.get(msg.wsId);
    if (!ws) throw new Error('Projeto não encontrado');
    if (client.wsId !== ws.id) client.attached.clear();
    client.wsId = ws.id;
    ws.active = true;
    startWorkspaceTerminals(ws);
    send(client, snapshotMessage(ws));
    send(client, historyMessage(ws));
    pushProjects();
    return;
  }
  if (msg.t === 'ws:close') {
    client.wsId = null;
    client.attached.clear();
    return;
  }
  // Questions can be answered from the overview, so these say which project they are about.
  if (msg.t.startsWith('agent:')) return handleAgentMessage(client, msg);
  if (msg.t.startsWith('area:') || msg.t === 'maestro:send') return handleLeadMessage(client, msg);

  const ws = client.wsId && workspaces.get(client.wsId);
  if (!ws) throw new Error('Abra um projeto primeiro');

  switch (msg.t) {
    case 'term:attach': {
      if (ws.node(msg.id)?.type !== 'terminal') return;
      client.attached.add(msg.id);
      const session = terminals.get(msg.id);
      if (session) send(client, { t: 'term:replay', id: msg.id, data: session.serialize(), status: terminals.status(ws, session.node), cols: session.cols, rows: session.rows });
      return;
    }
    case 'term:detach':
      client.attached.delete(msg.id);
      return;
    case 'term:input':
      if (ws.node(msg.id)) terminals.get(msg.id)?.write(String(msg.d));
      return;
    case 'term:resize':
      // A phone shows the terminal as it is on the computer; resizing it would scramble the other screen.
      if (ws.node(msg.id) && !client.device) terminals.resize(msg.id, msg.cols, msg.rows);
      return;
    case 'term:prompt': {
      const node = ws.node(msg.id);
      if (node?.type !== 'terminal') return;
      const files = filesOf(ws, msg);
      const text = String(msg.text ?? '');
      // What goes wrong here is told in the conversation itself.
      if (text.trim() || files.length) await orchestrator.send(ws, node, { text, files, meta: client.device ? { via: 'phone' } : {} }).catch(() => {});
      return;
    }
    case 'term:restart': {
      const node = ws.node(msg.id);
      if (node) terminals.restart(ws, node);
      return;
    }
    case 'node:add': {
      const input = sanitizeNode(msg.node);
      // Created outside the canvas (a list, the phone): it takes the first free place there.
      const node = ws.addNode(input.x === undefined ? { ...input, ...ws.freePlace(input.type) } : input);
      if (node.type === 'terminal') terminals.ensure(ws, node);
      if (msg.connectTo && ws.node(msg.connectTo)) ws.addEdge(msg.connectTo, node.id);
      hurry(ws.id);
      hurry('projects');
      return send(client, { t: 'node:added', id: node.id, reqId: msg.reqId });
    }
    case 'node:update': {
      const before = ws.node(msg.id);
      if (!before) return;
      // What only takes effect when the program starts.
      const again = ['roleId', 'command', 'cwd'].some((k) => k in msg.patch && (msg.patch[k] || null) !== (before[k] || null));
      const node = ws.updateNode(msg.id, sanitizeNode(msg.patch));
      if (node.type === 'terminal' && again) terminals.restart(ws, node);
      return;
    }
    case 'node:remove': {
      for (const id of [].concat(msg.id)) {
        terminals.stop(id);
        ws.removeNode(id);
        conversations(ws).forget(id);
      }
      return;
    }
    case 'edge:add':
      ws.addEdge(msg.a, msg.b, msg.style);
      return;
    case 'edge:update':
      ws.updateEdge(msg.id, msg.patch ?? {});
      return;
    case 'edge:remove':
      ws.removeEdge(msg.id);
      return;
    case 'note:content':
      ws.setNoteContent(msg.id, String(msg.content ?? ''));
      return;
    case 'viewport':
      ws.viewport = msg.viewport;
      ws.changed({ broadcast: false });
      return;
    case 'routine:create':
      orchestrator.createRoutine(ws, null, msg.routine);
      return;
    case 'routine:update': {
      const r = ws.routines.find((x) => x.id === msg.id);
      if (!r) return;
      if ('enabled' in msg.patch) {
        r.enabled = Boolean(msg.patch.enabled);
        if (r.enabled) r.nextAt = nextFire(r.schedule);
      }
      ws.changed();
      return;
    }
    case 'routine:run': {
      const r = ws.routines.find((x) => x.id === msg.id);
      if (r) orchestrator.fireRoutine(ws, r, { manual: true });
      return;
    }
    case 'routine:delete':
      ws.routines = ws.routines.filter((x) => x.id !== msg.id);
      ws.changed();
      return;
    case 'arrangement:import':
      ws.importArrangement(msg.arrangement, msg.offset);
      startWorkspaceTerminals(ws);
      return;
    default:
      throw new Error(`Mensagem desconhecida: ${msg.t}`);
  }
}

const filesOf = (ws, msg) => (Array.isArray(msg.files) ? msg.files.filter((f) => uploadPath(ws, f)).slice(0, 30) : []);

// What the person asks of the Maestro, and what they do with what it delivered. Works from the home screen too, so
// these say which project they are about.
async function handleLeadMessage(client, msg) {
  const ws = workspaces.get(msg.wsId ?? client.wsId);
  if (!ws) throw new Error('Projeto não encontrado');
  const store = areasOf(ws);
  const deliver = ({ node, sent }) => {
    sent.catch(() => {}); // told in the conversation itself
    hurry(ws.id);
    hurry('projects');
    send(client, { t: 'maestro:sent', reqId: msg.reqId, wsId: ws.id, id: node.id });
  };
  switch (msg.t) {
    case 'maestro:send': {
      const files = filesOf(ws, msg);
      const text = String(msg.text ?? '');
      if (text.trim() || files.length) {
        const about = topicOf(ws, msg.about);
        deliver(orchestrator.toLead(ws, { text, files, meta: { ...(client.device ? { via: 'phone' } : {}), ...(about ? { about } : {}) } }));
      }
      return;
    }
    case 'area:tell': {
      const out = orchestrator.tellDecisions(ws);
      if (out) deliver(out);
      return;
    }
    case 'area:toggle':
      return void store.toggle(msg.id, Boolean(msg.on));
    case 'area:add':
      return void store.add(msg.area, [{ title: msg.title, text: msg.text, due: msg.due }]);
    case 'area:decide':
      return void store.decide(msg.id, String(msg.state), msg.note);
    case 'area:remove':
      return void store.remove(msg.id);
    case 'area:seen':
      return store.seen(msg.id, Array.isArray(msg.items) ? msg.items.map(String) : null);
    case 'area:subject':
      return void store.sort({ [String(msg.name ?? '')]: [String(msg.id)] });
    case 'area:subject-rename':
      return store.renameSubject(String(msg.id), msg.name);
    case 'area:organize':
      return deliver(orchestrator.organize(ws, String(msg.id)));
    default:
      throw new Error(`Mensagem desconhecida: ${msg.t}`);
  }
}

async function handleAgentMessage(client, msg) {
  const ws = workspaces.get(msg.wsId ?? client.wsId);
  const node = ws?.node(msg.id);
  if (node?.type !== 'terminal') throw new Error('Esse agente não existe mais.');
  const store = conversations(ws);
  const session = terminals.get(node.id);
  try {
    switch (msg.t) {
      case 'agent:open':
        orchestrator.open(ws, node);
        return;
      case 'agent:close':
        terminals.close(node.id);
        return;
      case 'agent:answer':
        if (!session?.running) throw new Error(`${node.name} não está aberto.`);
        await session.agent.choose(String(msg.menuId), { option: msg.option, checked: msg.checked, text: msg.text });
        return;
      case 'agent:stop':
        await session?.agent.interrupt();
        return;
      case 'agent:continue':
        await orchestrator.resume(ws, node, store.get(node.id)?.interrupted?.unsent).catch(() => {});
        return;
      case 'agent:dismiss': {
        const r = store.get(node.id);
        if (r) Object.assign(r, { interrupted: null, suggestion: null });
        store.changed();
        return;
      }
      case 'agent:handoff':
        await orchestrator.handoff(ws, node, msg.goal);
        return;
      case 'agent:handoff-cancel': {
        const r = store.get(node.id);
        const writing = r?.handoff?.state === 'writing';
        if (r) r.handoff = null;
        store.changed();
        terminals.tell(ws, node);
        if (writing) await session?.agent.interrupt();
        return;
      }
      case 'agent:renew':
        await orchestrator.renew(ws, node, msg.text);
        return;
      case 'agent:new':
        store.move(node.id);
        terminals.restart(ws, node);
        return;
      case 'agent:resume': {
        const id = String(msg.talk ?? '');
        const file = store.locate(node.id, id);
        if (!file) throw new Error('Não encontrei mais essa conversa no disco.');
        const other = Object.entries(store.agents).find(([nodeId, r]) => nodeId !== node.id && r.id === id);
        if (other) throw new Error(`Essa conversa está aberta em ${ws.node(other[0])?.name ?? 'outro agente'}.`);
        store.move(node.id, { id, file });
        terminals.restart(ws, node);
        return;
      }
      case 'agent:remote': {
        const on = Boolean(msg.on);
        // An agent that is closed opens with it on; one that is open gets the command typed in.
        const r = store.get(node.id);
        if (r) r.remote.wanted = on;
        store.changed();
        if (on || session?.running) await orchestrator.open(ws, node).agent.setRemote(on);
        return;
      }
      case 'agent:think':
        if (!LEVELS.includes(msg.level)) throw new Error('Nível desconhecido.');
        if (session?.running) await session.agent.think(msg.level);
        else store.think(node.id, msg.level);
        return;
      // Which apps it may use. It counts from the next time the agent opens.
      case 'agent:apps': {
        if (client.device) throw new Error('Só dá para mudar isso no computador.');
        const key = String(msg.app ?? '').slice(0, 200);
        const off = (node.appsOff ?? []).filter((k) => k !== key);
        ws.updateNode(node.id, { appsOff: msg.on ? off : [...off, key] });
        return;
      }
      case 'agent:reopen':
        terminals.restart(ws, node);
        return;
      case 'agent:models':
        if (!session?.running) throw new Error(`${node.name} não está aberto.`);
        await session.agent.models();
        return;
      case 'agent:seen':
        store.seen(node.id);
        return;
      default:
        throw new Error(`Mensagem desconhecida: ${msg.t}`);
    }
  } finally {
    const live = terminals.get(node.id);
    if (live) terminals.update(live);
    else terminals.tell(ws, node);
  }
}

// ---- http ------------------------------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => (isLocal(req) ? next() : res.status(403).json({ error: 'Origem não permitida' })));
app.use(express.json({ limit: '10mb' }));

app.get('/api/bootstrap', (req, res) => {
  res.json({
    token: UI_TOKEN,
    platform: process.platform,
    home: os.homedir(),
    suggestedDir: path.resolve(process.cwd()) === APP_ROOT ? path.join(os.homedir(), 'Desktop') : process.cwd(),
  });
});

const ui = express.Router();

ui.get('/workspaces', (req, res) => res.json(workspaces.list()));
ui.post('/workspaces', (req, res) => {
  const meta = workspaces.create(req.body ?? {});
  pushProjects();
  hurry('projects');
  res.json(meta);
});
ui.post('/update/check', (req, res, next) => updater.check().then((u) => res.json(u), () => next(new Error('Não consegui procurar a atualização. Confira a internet.'))));
ui.post('/update/start', (req, res) => {
  updater.start().catch((e) => updater.set({ state: 'failed', problem: `Não consegui atualizar: ${e.message}` }));
  res.json({ ok: true });
});
ui.get('/folders', (req, res, next) => listFolders(String(req.query.dir ?? '')).then((d) => res.json(d), next));
ui.patch('/workspaces/:id', (req, res) => {
  const meta = workspaces.rename(req.params.id, req.body?.name);
  pushProjects();
  res.json(meta);
});
ui.delete('/workspaces/:id', (req, res) => {
  terminals.stopWorkspace(req.params.id);
  saveConversations();
  workspaces.remove(req.params.id);
  activity.forget(req.params.id);
  pushProjects();
  res.json({ ok: true });
});
// The conversations an agent can go back to, and older messages of the one it is in.
ui.get('/workspaces/:id/agents/:node/conversations', (req, res) => {
  const ws = workspaces.get(req.params.id);
  const node = ws?.node(req.params.node);
  if (!node) return res.status(404).json({ error: 'Esse agente não existe mais.' });
  res.json(conversations(ws).history(ws, node));
});
ui.get('/workspaces/:id/agents/:node/messages', (req, res) => {
  const ws = workspaces.get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Projeto não encontrado' });
  const { before, talk, area, thread } = req.query;
  res.json(activity.before(ws, req.params.node, Number(before) || Date.now() + 1000, { talk: talk ? String(talk) : null, about: area ? { area: String(area), thread: thread ? String(thread) : null } : null }));
});
ui.get('/workspaces/:id/agents/:node/threads', (req, res) => {
  const ws = workspaces.get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Projeto não encontrado' });
  res.json(activity.threads(ws, req.params.node, String(req.query.area)));
});
ui.get('/presets', (req, res) => res.json(config.presets));
// The ones whose program is not on this computer, and where to get it.
ui.get('/presets/missing', (req, res) => {
  const missing = config.presets.filter((p) => PROGRAMS[p.kind] && !installed(p));
  res.json(Object.fromEntries(missing.map((p) => [p.id, PROGRAMS[p.kind]])));
});
ui.put('/presets', (req, res) => {
  if (!Array.isArray(req.body)) throw new Error('Esperado uma lista de presets');
  config.presets = req.body.map((p) => ({
    id: String(p.id || p.name).toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name: String(p.name),
    command: String(p.command ?? ''),
    kind: p.kind || 'custom',
    color: p.color || '#64748b',
  }));
  config.save();
  for (const ws of workspaces.loadedList()) pushSnapshot(ws);
  res.json(config.presets);
});
ui.get('/settings', (req, res) => res.json(config.settings));
ui.put('/settings', (req, res) => {
  config.settings = { ...config.settings, shell: req.body?.shell || null };
  config.save();
  res.json(config.settings);
});
ui.post('/roles', (req, res) => {
  const ws = req.body.wsId ? workspaces.get(req.body.wsId) : null;
  const role = req.body.role ?? {};
  if (!String(role.name ?? '').trim()) throw new Error('Dê um nome ao papel');
  const existing = role.id ? roles.findRole(ws, role.id) : null;
  if (existing && existing.scope !== 'ready' && existing.scope !== role.scope) roles.deleteRole(ws, existing);
  const saved = roles.saveRole(ws, role);
  if (ws) rolesChanged(ws);
  res.json(saved);
});
ui.delete('/roles/:id', (req, res) => {
  const ws = req.query.ws ? workspaces.get(String(req.query.ws)) : null;
  const role = roles.findRole(ws, req.params.id);
  if (role && role.scope !== 'ready') roles.deleteRole(ws, role);
  if (ws) rolesChanged(ws);
  res.json({ ok: true });
});
ui.get('/apps', (req, res) => res.json(describeApps()));
ui.post('/apps/look', (req, res, next) => lookAtApps({ force: Boolean(req.body?.force) }).then(() => res.json(describeApps()), next));
ui.post('/apps/other', (req, res, next) => connectOther(req.body?.name, req.body?.url).then((r) => res.json(r), next));
ui.post('/apps/:id/connect', (req, res, next) => connectApp(req.params.id).then((r) => res.json(r), next));
ui.put('/apps/ask', (req, res) => {
  askForApp(req.body?.key, req.body?.on);
  pushProjects();
  res.json(describeApps());
});
ui.get('/usage', (req, res, next) => usage().then((u) => res.json(u), next));
ui.post('/usage/claude-bridge', (req, res) => {
  setClaudeBridge(Boolean(req.body?.enable));
  usage().then((u) => res.json(u));
});
// Straight to the disk: it can be a long video.
ui.post('/workspaces/:id/uploads', (req, res, next) => {
  const ws = workspaces.get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Projeto não encontrado' });
  saveUpload(ws, req, { name: req.query.name && String(req.query.name), type: String(req.query.type ?? '') }).then((u) => res.json(u), next);
});
// The sound of something that was sent (as 16 kHz WAV) turned into text, kept next to the file.
ui.post('/workspaces/:id/uploads/:file/words', express.raw({ type: 'audio/wav', limit: '120mb' }), (req, res, next) => {
  const ws = workspaces.get(req.params.id);
  const file = ws && uploadPath(ws, req.params.file);
  if (!file || !Buffer.isBuffer(req.body)) return res.status(404).json({ error: 'Arquivo não encontrado' });
  voice.transcribe(req.body, String(req.query.lang ?? 'auto')).then((text) => {
    saveWords(file, text);
    res.json({ text });
  }, next);
});
ui.get('/voice', (req, res) => res.json(voice.status()));
ui.post('/voice/install', (req, res) => {
  voice.install();
  res.json(voice.status());
});
// The project's Maestro, created if there is none yet.
ui.post('/workspaces/:id/maestro', (req, res) => {
  const ws = workspaces.get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Projeto não encontrado' });
  ws.active = true;
  const node = ensureLead(ws);
  terminals.ensure(ws, node);
  hurry(ws.id);
  pushProjects();
  hurry('projects');
  res.json({ id: node.id });
});
ui.get('/search', (req, res) => res.json(search(String(req.query.q ?? ''))));
ui.get('/workspaces/:id/around/:entry', (req, res) => {
  const ws = workspaces.get(req.params.id);
  res.json(ws ? around(ws, req.params.entry, String(req.query.agent ?? '')) : []);
});

// Only on the computer itself: who may come in through the phone door.
const door = express.Router();
door.get('/', (req, res, next) => phone.describe().then((d) => res.json(withPresence(d)), next));
door.post('/enabled', (req, res, next) => {
  phone.setEnabled(Boolean(req.body?.on));
  // The answer waits for the door to be really open (or to have failed to).
  setTimeout(() => phone.describe().then((d) => res.json(withPresence(d)), next), 150);
});
door.post('/code', (req, res, next) => {
  if (!phone.enabled) throw new Error('Ative o acesso pelo celular primeiro.');
  phone.newCode();
  phone.describe().then((d) => res.json(withPresence(d)), next);
});
door.delete('/devices/:id', (req, res, next) => {
  phone.revoke(req.params.id);
  phone.describe().then((d) => res.json(withPresence(d)), next);
});

const withPresence = (d) => ({ ...d, devices: d.devices.map((v) => ({ ...v, online: [...clients].some((c) => c.device?.id === v.id) })) });

const requireToken = (req, res, next) => (safeEqual(req.headers['x-maestro-token'], UI_TOKEN) ? next() : res.status(401).json({ error: 'Token inválido' }));
app.use('/api/ui/phone', requireToken, door);
app.use('/api/ui', requireToken, ui);

// What was sent, shown back in the chat, and what agents delivered. <img> cannot send the token header, so it comes
// in the query.
const tokenInQuery = (req, res, next) => (safeEqual(req.query.token, UI_TOKEN) ? next() : res.status(401).end());
app.get('/api/uploads/:ws/:file', tokenInQuery, sendUpload);
app.get('/api/items/:ws/:item/:index', tokenInQuery, sendItemFile);

function sendUpload(req, res) {
  const ws = workspaces.get(req.params.ws);
  const file = ws && uploadPath(ws, req.params.file);
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=604800, immutable');
  sendSafely(res, file, 'download' in req.query);
}

function sendItemFile(req, res) {
  const ws = workspaces.get(req.params.ws);
  const file = ws && areasOf(ws).filePath(req.params.item, Number(req.params.index));
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'private, no-cache');
  sendSafely(res, file, 'download' in req.query);
}

// These files come from anywhere and live on the same address as the interface: only pictures, sound, video and
// PDF open in the browser, and nothing in any of them can run or reach the interface.
const OPENS = /\.(png|jpe?g|gif|webp|avif|bmp|mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|mp4|mov|webm|m4v|pdf)$/i;
function sendSafely(res, file, download) {
  res.set('X-Content-Type-Options', 'nosniff');
  if (!/\.pdf$/i.test(file)) res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'");
  if (download || !OPENS.test(file)) res.attachment(path.basename(file).replace(/^\d{8}-\d{6}-[0-9a-f]{6}-/, ''));
  res.sendFile(file, { dotfiles: 'allow' });
}

// What agents report through the hooks Maestro gave them (see agents/hooks.mjs).
app.post('/api/hook/:kind', (req, res) => {
  const session = terminals.fromToken(String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
  if (!session) return res.status(401).json({});
  res.json({}); // the agent is waiting for this answer to go on
  session.agent
    .hook(req.params.kind, req.body ?? {})
    .then(() => terminals.update(session))
    .catch((e) => console.warn(`Problema com um aviso de ${session.node.name}: ${e.message}`));
});

// The CLI talks to /api/cli/<command>, authenticated by the token injected into its terminal.
app.post('/api/cli/:cmd', async (req, res) => {
  const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const ctx = orchestrator.callerFromToken(token);
  if (!ctx) return res.status(401).json({ error: 'Terminal desconhecido. Rode este comando dentro de um terminal do Maestro Agents.' });
  try {
    const text = await orchestrator.handle(req.params.cmd, req.body ?? {}, ctx, res);
    if (!res.writableEnded) res.json({ text });
  } catch (e) {
    if (res.writableEnded) return;
    res.status(e instanceof CliError ? 400 : 500).json({ error: e.message });
  }
});

function servePages(target) {
  if (!fs.existsSync(WEB_DIST)) {
    target.get('/', (req, res) => res.type('text').send('A interface ainda não foi compilada. Rode `npm run build` (ou use `npm run dev`).'));
    return;
  }
  // The interface shows text written by agents: no script but its own runs in it, no picture is fetched from
  // outside (its address could carry away what an agent read), and nobody else frames it.
  target.use((req, res, next) => {
    res.set('Content-Security-Policy', "script-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    next();
  });
  target.use(express.static(WEB_DIST));
  target.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(WEB_DIST, 'index.html')));
}

function onError(err, req, res, next) {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: `Arquivo grande demais (máximo ${Math.round(err.limit / 1048576)} MB)` });
  res.status(400).json({ error: plainError(err) });
}

// On Windows Maestro is a program with its own window. Its address typed in a browser says so instead of opening a
// second Maestro there. Phones come in by another door, and the other systems have no program yet.
const NOT_HERE = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Maestro Agents</title>
<style>html{color-scheme:light dark;background:light-dark(#fbf8f1,#232220);color:light-dark(#25211b,#e2ddd2);font:16px/1.5 'Segoe UI',sans-serif}body{margin:0;min-height:100vh;display:grid;place-items:center;text-align:center}main{max-width:460px;padding:24px}h1{font-size:22px;margin:0 0 8px}p{margin:0}</style>
<main><h1>O Maestro abre no programa</h1><p>Ele não funciona mais pelo navegador do computador. Abra pelo ícone Maestro Agents, na Área de Trabalho ou no menu Iniciar.</p></main></html>`;

app.use((req, res, next) => {
  const inProgram = /WebView2/i.test(req.get('sec-ch-ua') ?? '') || /MaestroAgents/.test(req.get('user-agent') ?? '');
  if (!IS_WIN || inProgram || req.get('sec-fetch-dest') !== 'document' || req.path.startsWith('/api/') || process.env.MAESTRO_BROWSER === '1') return next();
  res.status(403).type('html').send(NOT_HERE);
});

servePages(app);
app.use(onError);

// ---- the phone's door (see phone.mjs) ----------------------------------------------------------------------

const phoneApp = express();
phoneApp.disable('x-powered-by');
phoneApp.use((req, res, next) => (phone.allows(req) ? next() : res.status(403).json({ error: 'Origem não permitida' })));
phoneApp.use(express.json({ limit: '10mb' }));
phoneApp.get('/api/bootstrap', (req, res) => {
  const device = phone.device(req);
  res.json({ phone: true, paired: Boolean(device), computer: os.hostname(), ...(device ? { platform: process.platform, home: os.homedir(), suggestedDir: path.join(os.homedir(), 'Desktop') } : {}) });
});
phoneApp.post('/api/pair', (req, res) => {
  res.set('Set-Cookie', phone.pair(req.body?.code, req.body?.name));
  res.json({ ok: true });
});
const requireDevice = (req, res, next) => (phone.device(req) ? next() : res.status(401).json({ error: 'Este celular não está mais conectado ao Maestro.' }));
phoneApp.use(['/api/ui/phone', '/api/ui/update', '/api/ui/apps'], (req, res) => res.status(403).json({ error: 'Só dá para mudar isso no computador.' }));
phoneApp.use('/api/ui', requireDevice, ui);
phoneApp.get('/api/uploads/:ws/:file', requireDevice, sendUpload);
phoneApp.get('/api/items/:ws/:item/:index', requireDevice, sendItemFile);
servePages(phoneApp);
phoneApp.use(onError);

// ---- sockets ---------------------------------------------------------------------------------------------

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

function connect(socket, device = null) {
  const client = { socket, wsId: null, attached: new Set(), device };
  clients.add(client);
  socket.on('message', async (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
      await handleUiMessage(client, msg);
    } catch (e) {
      send(client, { t: 'error', message: plainError(e), reqId: msg?.reqId });
    }
  });
  socket.on('error', () => socket.terminate());
  socket.on('close', () => clients.delete(client));
  send(client, { t: 'projects', projects: situation() });
  tellUpdate(client);
  for (const message of damaged.splice(0)) send(client, { t: 'notify', title: 'Arquivo danificado', message, at: Date.now() });
}

// `admit(req, url)` returns what to pass to `connect`, or null to refuse.
function acceptSockets(server, admit) {
  server.on('upgrade', (req, socket, head) => {
    let who = null;
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/ws') who = admit(req, url);
    } catch {}
    if (!who) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, who.device));
  });
}

const server = http.createServer(app);
server.requestTimeout = 0; // `maestro ask` can legitimately wait many minutes for an agent.
server.headersTimeout = 60_000;
acceptSockets(server, (req, url) => (isLocal(req) && safeEqual(url.searchParams.get('token'), UI_TOKEN) ? {} : null));

let phoneServer = null;

function openPhoneDoor() {
  if (phoneServer) return;
  phoneServer = http.createServer(phoneApp);
  acceptSockets(phoneServer, (req) => {
    const device = phone.allows(req) && phone.device(req);
    return device ? { device } : null;
  });
  phoneServer.on('error', (e) => {
    phone.problem = e.code === 'EADDRINUSE' ? `A porta ${PHONE_PORT} está em uso por outro programa.` : e.message;
    phoneServer = null;
  });
  phoneServer.listen(PHONE_PORT, process.env.MAESTRO_PHONE_HOST || '0.0.0.0', () => (phone.problem = null));
}

function closePhoneDoor() {
  for (const c of clients) if (c.device) c.socket.terminate();
  phoneServer?.close();
  phoneServer?.closeAllConnections();
  phoneServer = null;
}

phone.on('enabled', (on) => (on ? openPhoneDoor() : closePhoneDoor()));
phone.on('paired', (device) => notify({ title: 'Celular conectado', message: device.name }));
phone.on('revoked', (id) => {
  for (const c of clients) if (c.device?.id === id) c.socket.terminate();
});

// ---- boot ------------------------------------------------------------------------------------------------

function shutdown() {
  workspaces.saveAll();
  saveConversations();
  terminals.killAll();
  process.exit(0);
}

// The server is what keeps every agent running: a mistake in one place must not close them all.
for (const kind of ['uncaughtException', 'unhandledRejection']) process.on(kind, (e) => console.error('Erro inesperado:', e));

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);

installShims();
installHooks();
roles.renewOldRoles();
refreshClaudeBridge();
let skills = [];
if (process.env.MAESTRO_INSTALL_SKILLS !== '0') {
  try {
    skills = installSkills();
  } catch (e) {
    console.warn(`Não consegui instalar as skills dos agentes: ${e.message}`);
  }
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`A porta ${PORT} já está em uso. O Maestro Agents já está aberto? Use MAESTRO_PORT para outra porta.`);
    process.exit(1);
  }
  console.error(e);
  process.exit(1);
});

if (process.env.MAESTRO_UPDATES !== '0') updater.watch();

server.listen(PORT, HOST, () => {
  if (phone.enabled) openPhoneDoor();
  console.log(`Maestro Agents rodando em http://${HOST}:${PORT}`);
  console.log(`Dados globais: ${MAESTRO_HOME}`);
  if (skills.length) console.log(`Skills dos agentes em: ${SKILL_DIRS.join(', ')}`);
});
