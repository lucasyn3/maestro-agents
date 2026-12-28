// Boots the server in an isolated home and talks to it the way the interface does.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function until(fn, label, timeout = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = await fn();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timeout esperando: ${label}`);
}

// A temporary folder that goes away with the tests. Agents take a moment to let go of theirs.
export function tempDir(name) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), `maestro-${name}-`)));
  return { dir, remove: () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }) };
}

// How a terminal opens the stand-in for Claude Code (claude-de-mentira.mjs).
export const FAKE_CLAUDE = `& '${process.execPath}' '${path.join(ROOT, 'test', 'claude-de-mentira.mjs')}'`.replace(process.platform === 'win32' ? '' : /^& /, '');

// The web interface connected to a server: keeps the latest of everything it is told.
export async function connect({ url, query = '', headers = {} }) {
  const m = { projects: [], snapshot: null, areas: null, statuses: {}, chat: [], calls: [], errors: [], notices: [], outputs: new Map(), sizes: new Map(), closed: false };
  const added = [];
  const socket = new WebSocket(`${url.replace('http', 'ws')}/ws${query}`, { headers });
  socket.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'projects') m.projects = msg.projects;
    if (msg.t === 'snapshot') ((m.snapshot = msg.snapshot), (m.statuses = msg.statuses), (m.areas = msg.areas));
    if (msg.t === 'areas') m.areas = msg.areas;
    if (msg.t === 'calls') m.calls = msg.calls;
    if (msg.t === 'term:status') m.statuses[msg.id] = msg.status;
    if (msg.t === 'term:data') m.outputs.set(msg.id, (m.outputs.get(msg.id) ?? '') + msg.d);
    if (msg.t === 'term:replay') m.outputs.set(msg.id, msg.data);
    if (msg.t === 'term:size' || (msg.t === 'term:replay' && msg.cols)) m.sizes.set(msg.id, `${msg.cols}x${msg.rows}`);
    if (msg.t === 'chat:history') m.chat = msg.entries;
    if (msg.t === 'chat:entry') m.chat.push(msg.entry);
    if (msg.t === 'node:added') added.shift()?.(msg.id);
    if (msg.t === 'error') m.errors.push(msg.message);
    if (msg.t === 'notify') m.notices.push(msg);
  });
  socket.on('close', () => (m.closed = true));
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  m.send = (msg) => socket.send(JSON.stringify(msg));
  m.addNode = (node) => new Promise((resolve) => (added.push(resolve), m.send({ t: 'node:add', node })));
  m.openProject = async (id) => {
    m.send({ t: 'ws:open', wsId: id });
    await until(() => m.snapshot?.id === id, 'projeto abrir');
  };
  m.disconnect = () => socket.close();
  return m;
}

// A port nobody is using.
const freePort = () =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

export async function boot(home, env = {}) {
  const [port, phonePort] = [await freePort(), await freePort()];
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, MAESTRO_PORT: String(port), MAESTRO_PHONE_PORT: String(phonePort), MAESTRO_PHONE_HOST: '127.0.0.1', MAESTRO_HOME: home, MAESTRO_SKILLS_DIR: '', MAESTRO_UPDATES: '0', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  await until(() => log.includes('rodando em'), 'servidor subir').catch((e) => {
    throw new Error(`${e.message}\n${log}`);
  });
  const { token } = await (await fetch(`${url}/api/bootstrap`)).json();
  const m = await connect({ url, query: `?token=${token}` });

  m.url = url;
  m.door = `http://127.0.0.1:${phonePort}`; // where phones come in
  m.token = token;
  m.log = () => log;
  m.ui = async (method, p, body) => {
    const res = await fetch(`${url}/api/ui${p}`, { method, headers: { 'content-type': 'application/json', 'x-maestro-token': token }, body: body && JSON.stringify(body) });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error);
    return json;
  };
  // Like the power going out: nothing gets a chance to save.
  m.kill = async () => {
    m.disconnect();
    server.kill('SIGKILL');
    await sleep(700);
  };
  // Closes the agents first, so nothing is left running or holding a folder.
  m.close = async () => {
    const terms = m.snapshot?.nodes.filter((n) => n.type === 'terminal').map((n) => n.id) ?? [];
    if (terms.length) m.send({ t: 'node:remove', id: terms });
    await sleep(1000);
    await m.kill();
  };
  return m;
}
