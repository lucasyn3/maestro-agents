// End-to-end: boots the server in an isolated home, wires two shell terminals together and drives the
// real `maestro` CLI from inside one of them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-e2e-'));
const projectDir = path.join(tmp, 'projeto');
fs.mkdirSync(projectDir);

let server;
let token;
let socket;
const outputs = new Map();
let snapshot = null;
let chat = [];
const sizes = new Map();
const waiters = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, label, timeout = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const v = fn();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`timeout esperando: ${label}`);
}

function send(msg) {
  socket.send(JSON.stringify(msg));
}

async function ui(method, p, body) {
  const res = await fetch(`${BASE}/api/ui${p}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-maestro-token': token },
    body: body && JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error);
  return json;
}

const plain = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

before(async () => {
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    env: { ...process.env, MAESTRO_PORT: String(PORT), MAESTRO_HOME: path.join(tmp, 'home'), MAESTRO_SKILLS_DIR: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));
  await until(() => log.includes('rodando em'), 'servidor subir');
  token = (await (await fetch(`${BASE}/api/bootstrap`)).json()).token;
  socket = new WebSocket(`ws://127.0.0.1:${PORT}/ws?token=${token}`);
  await new Promise((r) => socket.once('open', r));
  socket.on('message', (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === 'snapshot') snapshot = msg.snapshot;
    if (msg.t === 'term:data') outputs.set(msg.id, (outputs.get(msg.id) ?? '') + msg.d);
    if (msg.t === 'term:replay') outputs.set(msg.id, msg.data);
    if (msg.t === 'node:added') waiters.shift()?.(msg.id);
    if (msg.t === 'chat:history') chat = msg.entries;
    if (msg.t === 'chat:entry') chat.push(msg.entry);
    if (msg.t === 'term:size' || (msg.t === 'term:replay' && msg.cols)) sizes.set(msg.id, `${msg.cols}x${msg.rows}`);
  });
});

after(async () => {
  const terms = snapshot?.nodes.filter((n) => n.type === 'terminal').map((n) => n.id) ?? [];
  if (terms.length) send({ t: 'node:remove', id: terms });
  await sleep(1000);
  socket?.close();
  server?.kill();
  await sleep(500);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

function addNode(node) {
  return new Promise((resolve) => {
    waiters.push(resolve);
    send({ t: 'node:add', node });
  });
}

test('rejeita origem de outro site', async () => {
  const res = await fetch(`${BASE}/api/bootstrap`, { headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
});

test('dois shells conectados conversam pelo CLI maestro', { timeout: 120_000 }, async () => {
  const ws = await ui('POST', '/workspaces', { name: 'E2E', dir: projectDir });
  send({ t: 'ws:open', wsId: ws.id });
  await until(() => snapshot?.id === ws.id, 'snapshot do workspace');

  const a = await addNode({ type: 'terminal', name: 'Alfa', command: '', kind: 'shell', x: 0, y: 0, maestro: true });
  const b = await addNode({ type: 'terminal', name: 'Beta', command: '', kind: 'shell', x: 800, y: 0 });
  send({ t: 'edge:add', a, b });
  for (const id of [a, b]) {
    send({ t: 'term:attach', id });
    send({ t: 'term:resize', id, cols: 160, rows: 40 });
  }
  await until(() => snapshot.edges.length === 1, 'conexão criada');
  const prompt = process.platform === 'win32' ? /PS .*>/ : /[$#] ?$/m;
  await until(() => prompt.test(plain(outputs.get(a) ?? '')) && prompt.test(plain(outputs.get(b) ?? '')), 'shells prontos');

  const typeIn = (id, line) => send({ t: 'term:input', id, d: `${line}\r` });

  typeIn(a, 'maestro list');
  await until(() => /Agentes conectados:[\s\S]*Beta/.test(plain(outputs.get(a))), 'maestro list mostrar Beta');

  typeIn(a, 'maestro ask "Beta" "echo PONG-4242"');
  await until(() => plain(outputs.get(b)).includes('PONG-4242'), 'Beta executar o comando');
  await until(() => /\[Beta terminou · saída\][\s\S]*PONG-4242/.test(plain(outputs.get(a))), 'resposta voltar para Alfa', 60_000);

  // The chat log has the question and the answer, between the right terminals.
  await until(() => chat.some((e) => e.kind === 'ask' && e.from === a && e.to === b && e.text === 'echo PONG-4242'), 'pergunta no chat');
  await until(() => chat.some((e) => e.kind === 'output' && e.from === b && e.to === a && e.text.includes('PONG-4242')), 'saída no chat');
  assert.equal(sizes.get(b), '160x40', 'tamanho do PTY informado à interface');

  // A prompt sent from the UI (composer/chat) is logged, and so is what the terminal printed after it.
  send({ t: 'term:prompt', id: b, text: 'echo CHAT-7777' });
  await until(() => chat.some((e) => e.kind === 'prompt' && e.to === b && e.text === 'echo CHAT-7777'), 'prompt do usuário no chat');
  await until(() => chat.some((e) => e.kind === 'output' && e.from === b && !e.to && e.text.includes('CHAT-7777')), 'saída do prompt no chat', 60_000);

  // A pasted image is saved in the project (ignored by git), shown back to the UI with its token only, and
  // handed over with the prompt (a shell gets the quoted path at the end of the command).
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${BASE}/api/ui/workspaces/${ws.id}/uploads`, { method: 'POST', headers: { 'content-type': 'image/png', 'x-maestro-token': token }, body: png });
  assert.equal(up.status, 200);
  const { file } = await up.json();
  assert.match(file, /^print-[\w-]+\.png$/);
  const uploads = path.join(projectDir, '.maestro', 'uploads');
  assert.deepEqual(fs.readFileSync(path.join(uploads, file)), png);
  assert.equal(fs.readFileSync(path.join(uploads, '.gitignore'), 'utf8'), '*\n');
  assert.equal((await fetch(`${BASE}/api/uploads/${ws.id}/${file}`)).status, 401, 'imagem sem token');
  const served = await fetch(`${BASE}/api/uploads/${ws.id}/${file}?token=${token}`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
  assert.equal((await fetch(`${BASE}/api/uploads/${ws.id}/..%2Fcanvas.json?token=${token}`)).status, 404, 'só arquivos de upload');
  const bad = await fetch(`${BASE}/api/ui/workspaces/${ws.id}/uploads`, { method: 'POST', headers: { 'content-type': 'text/plain', 'x-maestro-token': token }, body: 'oi' });
  assert.equal(bad.status, 400, 'só imagens');

  send({ t: 'term:prompt', id: b, text: 'echo IMG-3131', images: [file, '../canvas.json'] });
  await until(() => chat.some((e) => e.kind === 'prompt' && e.to === b && e.text === 'echo IMG-3131'), 'prompt com imagem no chat');
  const withImage = chat.find((e) => e.kind === 'prompt' && e.text === 'echo IMG-3131');
  assert.deepEqual(withImage.meta?.images, [file], 'só a imagem enviada, sem caminhos de fora');
  await until(() => chat.some((e) => e.kind === 'output' && e.from === b && e.text.includes('IMG-3131') && e.text.includes(file)), 'shell recebeu o caminho da imagem', 60_000);

  typeIn(a, 'maestro note create "# Plano do time" --name "Plano"');
  await until(() => snapshot.nodes.some((n) => n.type === 'note' && n.name === 'Plano'), 'nota criada');
  const note = snapshot.nodes.find((n) => n.name === 'Plano');
  assert.ok(snapshot.edges.some((e) => (e.a === a && e.b === note.id) || (e.b === a && e.a === note.id)), 'nota conectada a Alfa');
  assert.ok(fs.existsSync(path.join(projectDir, '.maestro', 'notes', `${note.id}.md`)), 'nota salva como .md');

  typeIn(a, 'maestro note edit "Plano" "Plano do time" "Plano revisado"');
  await until(() => snapshot.nodes.find((n) => n.id === note.id)?.content === '# Plano revisado', 'nota editada');

  typeIn(b, 'maestro recruit "Gama"');
  await until(() => /não é o Maestro/.test(plain(outputs.get(b))), 'recrutar sem Modo Maestro ser recusado');

  typeIn(a, 'maestro recruit "Gama" --preset "Shell"');
  await until(() => snapshot.nodes.some((n) => n.type === 'terminal' && n.name === 'Gama'), 'Gama recrutado');
  const gama = snapshot.nodes.find((n) => n.name === 'Gama');
  assert.equal(gama.recruitedBy, a);
  assert.ok(snapshot.edges.some((e) => (e.a === a && e.b === gama.id) || (e.b === a && e.a === gama.id)), 'recruta conectado ao Maestro');
});
