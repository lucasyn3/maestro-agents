// End-to-end: boots the server in an isolated home, wires two shell terminals together and drives the
// real `maestro` CLI from inside one of them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, tempDir, until } from './bancada.mjs';

const tmp = tempDir('e2e');
const projectDir = path.join(tmp.dir, 'projeto');
fs.mkdirSync(projectDir);
let m;

const plain = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');

before(async () => {
  m = await boot(path.join(tmp.dir, 'home'));
});

after(async () => {
  await m?.close();
  tmp.remove();
});

test('rejeita origem de outro site', async () => {
  const res = await fetch(`${m.url}/api/bootstrap`, { headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
});

test('no Windows a interface só abre no programa', { skip: process.platform !== 'win32' }, async () => {
  const open = (headers) => fetch(`${m.url}/`, { headers: { 'sec-fetch-dest': 'document', ...headers } });
  const browser = await open({ 'sec-ch-ua': '"Microsoft Edge";v="143", "Chromium";v="143"' });
  assert.equal(browser.status, 403);
  assert.match(await browser.text(), /O Maestro abre no programa/);
  assert.notEqual((await open({ 'sec-ch-ua': '"Microsoft Edge";v="143", "Microsoft Edge WebView2";v="143"' })).status, 403);
  assert.notEqual((await open({ 'user-agent': 'Mozilla/5.0 MaestroAgents' })).status, 403);
});

test('dois shells conectados conversam pelo CLI maestro', { timeout: 120_000 }, async () => {
  const { send, addNode, outputs, sizes, token } = m;
  const ws = await m.ui('POST', '/workspaces', { name: 'E2E', dir: projectDir });
  await m.openProject(ws.id);

  const a = await addNode({ type: 'terminal', name: 'Alfa', command: '', kind: 'shell', x: 0, y: 0, maestro: true });
  const b = await addNode({ type: 'terminal', name: 'Beta', command: '', kind: 'shell', x: 800, y: 0 });
  send({ t: 'edge:add', a, b });
  for (const id of [a, b]) {
    send({ t: 'term:attach', id });
    send({ t: 'term:resize', id, cols: 160, rows: 40 });
  }
  await until(() => m.snapshot.edges.length === 1, 'conexão criada');
  const prompt = process.platform === 'win32' ? /PS .*>/ : /[$#] ?$/m;
  await until(() => prompt.test(plain(outputs.get(a) ?? '')) && prompt.test(plain(outputs.get(b) ?? '')), 'shells prontos');

  const typeIn = (id, line) => send({ t: 'term:input', id, d: `${line}\r` });

  typeIn(a, 'maestro list');
  await until(() => /Agentes conectados:[\s\S]*Beta/.test(plain(outputs.get(a))), 'maestro list mostrar Beta');

  typeIn(a, 'maestro ask "Beta" "echo PONG-4242"');
  await until(() => plain(outputs.get(b)).includes('PONG-4242'), 'Beta executar o comando');
  await until(() => /\[Beta terminou · saída\][\s\S]*PONG-4242/.test(plain(outputs.get(a))), 'resposta voltar para Alfa', 60_000);

  // The chat log has the question and the answer, between the right terminals.
  await until(() => m.chat.some((e) => e.kind === 'ask' && e.from === a && e.to === b && e.text === 'echo PONG-4242'), 'pergunta no chat');
  await until(() => m.chat.some((e) => e.kind === 'output' && e.from === b && e.to === a && e.text.includes('PONG-4242')), 'saída no chat');
  assert.equal(sizes.get(b), '160x40', 'tamanho do PTY informado à interface');

  // A prompt sent from the UI (composer/chat) is logged, and so is what the terminal printed after it.
  send({ t: 'term:prompt', id: b, text: 'echo CHAT-7777' });
  await until(() => m.chat.some((e) => e.kind === 'prompt' && e.to === b && e.text === 'echo CHAT-7777'), 'prompt do usuário no chat');
  await until(() => m.chat.some((e) => e.kind === 'output' && e.from === b && !e.to && e.text.includes('CHAT-7777')), 'saída do prompt no chat', 60_000);

  // A pasted image is saved in the project (ignored by git), shown back to the UI with its token only, and
  // handed over with the prompt (a shell gets the quoted path at the end of the command).
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await fetch(`${m.url}/api/ui/workspaces/${ws.id}/uploads?type=image/png`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-maestro-token': token }, body: png });
  assert.equal(up.status, 200);
  const { file } = await up.json();
  assert.match(file, /^[\w-]+-print\.png$/);
  const uploads = path.join(projectDir, '.maestro', 'uploads');
  assert.deepEqual(fs.readFileSync(path.join(uploads, file)), png);
  assert.equal(fs.readFileSync(path.join(uploads, '.gitignore'), 'utf8'), '*\n');
  assert.equal((await fetch(`${m.url}/api/uploads/${ws.id}/${file}`)).status, 401, 'imagem sem token');
  const served = await fetch(`${m.url}/api/uploads/${ws.id}/${file}?token=${token}`);
  assert.equal(served.status, 200);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
  assert.equal((await fetch(`${m.url}/api/uploads/${ws.id}/..%2Fcanvas.json?token=${token}`)).status, 404, 'só arquivos de upload');

  send({ t: 'term:prompt', id: b, text: 'echo IMG-3131', files: [file, '../canvas.json'] });
  await until(() => m.chat.some((e) => e.kind === 'prompt' && e.to === b && e.text === 'echo IMG-3131'), 'prompt com imagem no chat');
  const withImage = m.chat.find((e) => e.kind === 'prompt' && e.text === 'echo IMG-3131');
  assert.deepEqual(withImage.meta?.images, [file], 'só a imagem enviada, sem caminhos de fora');
  await until(() => m.chat.some((e) => e.kind === 'output' && e.from === b && e.text.includes('IMG-3131') && e.text.includes(file)), 'shell recebeu o caminho da imagem', 60_000);

  typeIn(a, 'maestro note create "# Plano do time" --name "Plano"');
  await until(() => m.snapshot.nodes.some((n) => n.type === 'note' && n.name === 'Plano'), 'nota criada');
  const note = m.snapshot.nodes.find((n) => n.name === 'Plano');
  assert.ok(m.snapshot.edges.some((e) => (e.a === a && e.b === note.id) || (e.b === a && e.a === note.id)), 'nota conectada a Alfa');
  assert.ok(fs.existsSync(path.join(projectDir, '.maestro', 'notes', `${note.id}.md`)), 'nota salva como .md');

  typeIn(a, 'maestro note edit "Plano" "Plano do time" "Plano revisado"');
  await until(() => m.snapshot.nodes.find((n) => n.id === note.id)?.content === '# Plano revisado', 'nota editada');

  typeIn(b, 'maestro recruit "Gama"');
  await until(() => /não é o Maestro/.test(plain(outputs.get(b))), 'recrutar sem Modo Maestro ser recusado');

  typeIn(a, 'maestro recruit "Gama" --preset "Shell"');
  await until(() => m.snapshot.nodes.some((n) => n.type === 'terminal' && n.name === 'Gama'), 'Gama recrutado');
  const gama = m.snapshot.nodes.find((n) => n.name === 'Gama');
  assert.equal(gama.recruitedBy, a);
  assert.ok(m.snapshot.edges.some((e) => (e.a === a && e.b === gama.id) || (e.b === a && e.a === gama.id)), 'recruta conectado ao Maestro');
});
