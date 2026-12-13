import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import express from 'express';
import { WebSocketServer } from 'ws';
import { APP_ROOT, HOST, IS_WIN, MAESTRO_HOME, PORT, SKILL_DIRS, config } from './config.mjs';
import { workspaces } from './workspace.mjs';
import { terminals } from './terminals.mjs';
import { CliError, Orchestrator, nextFire } from './orchestrator.mjs';
import { installShims, installSkills } from './skills.mjs';
import * as roles from './roles.mjs';
import { refreshClaudeBridge, setClaudeBridge, usage } from './usage.mjs';
import { activity } from './activity.mjs';
import { IMAGE_TYPES, MAX_UPLOAD, saveUpload, uploadPath } from './uploads.mjs';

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

const clients = new Set();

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
    statuses: terminals.statuses(ws.id),
    roles: roles.listRoles(ws),
    presets: config.presets,
  };
}

const pushTimers = new Map();
function pushSnapshot(ws) {
  if (pushTimers.has(ws.id)) return;
  pushTimers.set(
    ws.id,
    setTimeout(() => {
      pushTimers.delete(ws.id);
      toWorkspace(ws.id, snapshotMessage(ws));
    }, 30),
  );
}

workspaces.on('change', pushSnapshot);

terminals.on('data', (id, data) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:data', id, d: data });
});
terminals.on('resize', (id, cols, rows) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:size', id, cols, rows });
});
terminals.on('reset', (id) => {
  for (const c of clients) if (c.attached.has(id)) send(c, { t: 'term:reset', id });
});
terminals.on('status', (id, status) => {
  const session = terminals.get(id);
  const wsId = session?.wsId;
  if (wsId) toWorkspace(wsId, { t: 'term:status', id, status });
  else toAll({ t: 'term:status', id, status });
});

activity.on('entry', (wsId, entry) => toWorkspace(wsId, { t: 'chat:entry', wsId, entry }));
activity.on('clear', (wsId) => toWorkspace(wsId, { t: 'chat:history', wsId, entries: [] }));

const orchestrator = new Orchestrator({
  notify: (n) => toAll({ t: 'notify', ...n, at: Date.now() }),
  pulse: (ws, edge, on) => edge && toWorkspace(ws.id, { t: 'edge:pulse', id: edge.id, on }),
});

function startWorkspaceTerminals(ws) {
  for (const node of ws.nodes) if (node.type === 'terminal') terminals.ensure(ws, node);
}

// ---- websocket messages from the UI ----------------------------------------------------------------------

function sanitizeNode(input) {
  const allowed = ['type', 'x', 'y', 'w', 'h', 'name', 'color', 'presetId', 'command', 'kind', 'roleId', 'maestro', 'cwd', 'content', 'url', 'points', 'stroke', 'strokeWidth', 'locked', 'pinnedName'];
  const out = {};
  for (const k of allowed) if (input?.[k] !== undefined) out[k] = input[k];
  return out;
}

function handleUiMessage(client, msg) {
  if (msg.t === 'ws:open') {
    const ws = workspaces.get(msg.wsId);
    if (!ws) throw new Error('Workspace não encontrado');
    client.wsId = ws.id;
    startWorkspaceTerminals(ws);
    send(client, snapshotMessage(ws));
    send(client, { t: 'chat:history', wsId: ws.id, entries: activity.list(ws.id) });
    return;
  }
  if (msg.t === 'term:attach') {
    const session = terminals.get(msg.id);
    client.attached.add(msg.id);
    if (session) send(client, { t: 'term:replay', id: msg.id, data: session.serialize(), status: session.status(), cols: session.cols, rows: session.rows });
    return;
  }
  if (msg.t === 'term:detach') {
    client.attached.delete(msg.id);
    return;
  }
  if (msg.t === 'term:input') return terminals.get(msg.id)?.write(String(msg.d));
  if (msg.t === 'term:resize') return terminals.get(msg.id)?.resize(msg.cols, msg.rows);

  const ws = workspaces.get(client.wsId);
  if (!ws) throw new Error('Abra um workspace primeiro');

  switch (msg.t) {
    case 'term:prompt': {
      const node = ws.node(msg.id);
      if (node?.type !== 'terminal') return;
      const images = Array.isArray(msg.images) ? msg.images.map((f) => uploadPath(ws, f)).filter(Boolean).slice(0, 10) : [];
      orchestrator.userPrompt(ws, node, String(msg.text ?? ''), images).catch(() => {});
      return;
    }
    case 'term:restart': {
      const node = ws.node(msg.id);
      if (node) terminals.restart(ws, node);
      return;
    }
    case 'node:add': {
      const node = ws.addNode(sanitizeNode(msg.node));
      if (node.type === 'terminal') terminals.ensure(ws, node);
      if (msg.connectTo && ws.node(msg.connectTo)) ws.addEdge(msg.connectTo, node.id);
      return send(client, { t: 'node:added', id: node.id, reqId: msg.reqId });
    }
    case 'node:update': {
      const before = ws.node(msg.id);
      if (!before) return;
      const roleChanged = 'roleId' in msg.patch && msg.patch.roleId !== before.roleId;
      const commandChanged = 'command' in msg.patch && msg.patch.command !== before.command;
      const node = ws.updateNode(msg.id, sanitizeNode(msg.patch));
      if (node.type === 'terminal' && (roleChanged || commandChanged)) terminals.restart(ws, node);
      return;
    }
    case 'node:remove': {
      for (const id of [].concat(msg.id)) {
        terminals.stop(id);
        ws.removeNode(id);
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
    case 'chat:clear':
      activity.clear(ws.id);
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
      for (const node of ws.nodes) if (node.type === 'terminal') terminals.ensure(ws, node);
      return;
    default:
      throw new Error(`Mensagem desconhecida: ${msg.t}`);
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
ui.use((req, res, next) => (safeEqual(req.headers['x-maestro-token'], UI_TOKEN) ? next() : res.status(401).json({ error: 'Token inválido' })));

ui.get('/workspaces', (req, res) => res.json(workspaces.list()));
ui.post('/workspaces', (req, res) => res.json(workspaces.create(req.body ?? {})));
ui.patch('/workspaces/:id', (req, res) => res.json(workspaces.rename(req.params.id, req.body?.name)));
ui.delete('/workspaces/:id', (req, res) => {
  terminals.stopWorkspace(req.params.id);
  activity.clear(req.params.id);
  workspaces.remove(req.params.id);
  res.json({ ok: true });
});
ui.get('/presets', (req, res) => res.json(config.presets));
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
  if (existing && existing.scope !== role.scope) roles.deleteRole(ws, existing);
  const saved = roles.saveRole(ws, role);
  if (ws) pushSnapshot(ws);
  res.json(saved);
});
ui.delete('/roles/:id', (req, res) => {
  const ws = req.query.ws ? workspaces.get(String(req.query.ws)) : null;
  const role = roles.findRole(ws, req.params.id);
  if (role) roles.deleteRole(ws, role);
  if (ws) pushSnapshot(ws);
  res.json({ ok: true });
});
ui.get('/usage', (req, res, next) => usage().then((u) => res.json(u), next));
ui.post('/usage/claude-bridge', (req, res) => {
  setClaudeBridge(Boolean(req.body?.enable));
  usage().then((u) => res.json(u));
});
ui.post('/workspaces/:id/uploads', express.raw({ type: Object.keys(IMAGE_TYPES), limit: MAX_UPLOAD }), (req, res) => {
  const ws = workspaces.get(req.params.id);
  if (!ws) return res.status(404).json({ error: 'Workspace não encontrado' });
  res.json(saveUpload(ws, req.body, req.headers['content-type']));
});
app.use('/api/ui', ui);

// Pasted images, shown back in the chat. <img> cannot send the token header, so it comes in the query.
app.get('/api/uploads/:ws/:file', (req, res) => {
  if (!safeEqual(req.query.token, UI_TOKEN)) return res.status(401).end();
  const ws = workspaces.get(req.params.ws);
  const file = ws && uploadPath(ws, req.params.file);
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'private, max-age=604800, immutable');
  res.sendFile(file);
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

if (fs.existsSync(WEB_DIST)) {
  app.use(express.static(WEB_DIST));
  app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(WEB_DIST, 'index.html')));
} else {
  app.get('/', (req, res) =>
    res.type('text').send('A interface ainda não foi compilada. Rode `npm run build` (ou use `npm run dev`).'),
  );
}

app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') return res.status(413).json({ error: `Arquivo grande demais (máximo ${Math.round(err.limit / 1048576)} MB)` });
  res.status(400).json({ error: err.message });
});

// ---- boot ------------------------------------------------------------------------------------------------

const server = http.createServer(app);
server.requestTimeout = 0; // `maestro ask` can legitimately wait many minutes for an agent.
server.headersTimeout = 60_000;

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws' || !isLocal(req) || !safeEqual(url.searchParams.get('token'), UI_TOKEN)) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (socket) => {
    const client = { socket, wsId: null, attached: new Set() };
    clients.add(client);
    socket.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
        handleUiMessage(client, msg);
      } catch (e) {
        send(client, { t: 'error', message: e.message, reqId: msg?.reqId });
      }
    });
    socket.on('close', () => clients.delete(client));
  });
});

function openBrowser(url) {
  const cmd = IS_WIN ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

function shutdown() {
  workspaces.saveAll();
  terminals.killAll();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);

installShims();
roles.seedGlobalRoles();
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
  throw e;
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`Maestro Agents rodando em ${url}`);
  console.log(`Dados globais: ${MAESTRO_HOME}`);
  if (skills.length) console.log(`Skills dos agentes em: ${SKILL_DIRS.join(', ')}`);
  if (process.argv.includes('--open')) openBrowser(url);
});
