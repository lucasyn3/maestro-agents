// The phone's door: shut until the user opens it, and only for phones paired with a code shown on the computer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { FAKE_CLAUDE, boot, connect, tempDir, until } from './bancada.mjs';

const tmp = tempDir('celular');
const dir = path.join(tmp.dir, 'loja');
let m;
let project;

before(async () => {
  fs.mkdirSync(dir);
  m = await boot(path.join(tmp.dir, 'casa'), { CLAUDE_CONFIG_DIR: path.join(tmp.dir, 'claude') });
  project = await m.ui('POST', '/workspaces', { name: 'Loja', dir });
});

after(async () => {
  await m?.close();
  tmp.remove();
});

const get = (p, headers = {}) => fetch(`${m.door}${p}`, { headers });
const pair = (code, headers = {}) => fetch(`${m.door}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ code, name: 'Celular de teste' }) });
const status = (options) => new Promise((resolve, reject) => http.get(options, (res) => resolve(res.resume().statusCode)).on('error', reject));

async function paired() {
  const { code } = await m.ui('POST', '/phone/code');
  const res = await pair(code.value);
  assert.equal(res.status, 200);
  const [cookie] = res.headers.getSetCookie();
  assert.match(cookie, /HttpOnly; SameSite=Strict/);
  return { cookie: cookie.split(';')[0] };
}

test('a porta fica fechada até alguém abrir', async () => {
  await assert.rejects(get('/api/bootstrap'));
  await assert.rejects(m.ui('POST', '/phone/code'), /Ative o acesso/);
  const state = await m.ui('POST', '/phone/enabled', { on: true });
  assert.equal(state.enabled, true);
  assert.equal(state.problem, null);
  const boot = await (await get('/api/bootstrap')).json();
  assert.notEqual((await get('/', { 'sec-fetch-dest': 'document' })).status, 403, 'no celular é pelo navegador mesmo');
  assert.equal(boot.paired, false);
  assert.equal(boot.token, undefined, 'a senha da interface do computador não sai por aqui');
});

test('sem parear não entra; o código vale uma vez', async () => {
  assert.equal((await get('/api/ui/workspaces')).status, 401);
  assert.equal((await get('/api/ui/workspaces', { 'x-maestro-token': m.token })).status, 401);
  await assert.rejects(connect({ url: m.door }));

  const { code } = await m.ui('POST', '/phone/code');
  assert.equal((await pair('ERRADO22')).status, 400);
  const res = await pair(` ${code.value.slice(0, 4)}-${code.value.slice(4).toLowerCase()} `);
  assert.equal(res.status, 200, 'aceita o código como as pessoas digitam');
  assert.equal((await pair(code.value)).status, 400, 'o mesmo código de novo');

  const { devices } = await m.ui('GET', '/phone');
  assert.equal(devices.length, 1);
  assert.equal(devices[0].name, 'Celular de teste');
  assert.ok(!fs.readFileSync(path.join(tmp.dir, 'casa', 'celular.json'), 'utf8').includes(res.headers.getSetCookie()[0].split('.')[1].split(';')[0]), 'o segredo não fica gravado');
});

test('adivinhar o código não funciona', async () => {
  const { code } = await m.ui('POST', '/phone/code');
  for (let i = 0; i < 8; i++) assert.equal((await pair('AAAAAAAA')).status, 400);
  assert.equal((await pair(code.value)).status, 400, 'depois de muitos erros o código deixa de valer');
});

test('outros sites e outros endereços são recusados', async () => {
  const { hostname, port } = new URL(m.door);
  assert.equal(await status({ hostname, port, path: '/api/bootstrap', headers: { host: `maestro.exemplo.com:${port}` } }), 403);
  assert.equal((await get('/api/bootstrap', { origin: 'http://192.168.0.1' })).status, 403);
  assert.equal((await pair('AAAAAAAA', { origin: 'https://exemplo.com' })).status, 403);
});

test('o celular conversa, responde perguntas e pode ser desconectado', { timeout: 120_000 }, async () => {
  const headers = await paired();
  const cel = await connect({ url: m.door, headers });
  await until(() => cel.projects.length, 'projetos no celular');
  await cel.openProject(project.id);
  const id = await cel.addNode({ type: 'terminal', kind: 'claude', name: 'Atendente', command: FAKE_CLAUDE, x: 0, y: 0 });
  await until(() => cel.statuses[id]?.state === 'ready', 'agente abrir');

  cel.send({ t: 'term:prompt', id, text: 'uma pergunta' });
  const menu = await until(() => cel.statuses[id].menu, 'pergunta no celular');
  cel.send({ t: 'agent:answer', id, menuId: menu.id, option: 0 });
  await until(() => cel.chat.some((e) => e.text === 'Autorizado: uma pergunta'), 'resposta no celular');
  assert.equal(cel.chat.find((e) => e.kind === 'prompt').meta.via, 'phone');

  // The terminal keeps the size it has on the computer.
  await m.openProject(project.id);
  m.send({ t: 'term:attach', id });
  m.send({ t: 'term:resize', id, cols: 120, rows: 30 });
  await until(() => m.sizes.get(id) === '120x30', 'tamanho no computador');
  cel.send({ t: 'term:resize', id, cols: 40, rows: 60 });
  cel.send({ t: 'term:prompt', id, text: 'Oi' });
  await until(() => cel.chat.some((e) => e.text === 'Recebi: Oi'), 'outra resposta');
  assert.equal(m.sizes.get(id), '120x30');

  // Only the computer decides who comes in.
  assert.equal((await get('/api/ui/phone', headers)).status, 403);
  const list = await m.ui('GET', '/phone');
  const device = list.devices.find((d) => d.online);
  await m.ui('DELETE', `/phone/devices/${device.id}`);
  await until(() => cel.closed, 'celular desconectado');
  assert.equal((await get('/api/ui/workspaces', headers)).status, 401);
});

test('tirar um aparelho vale na hora, mesmo sem conseguir salvar', async () => {
  const { cookie } = await paired();
  const phone = await connect({ url: m.door, headers: { cookie, origin: m.door } });
  const { devices } = await m.ui('GET', '/phone');
  const file = path.join(tmp.dir, 'casa', 'celular.json');
  fs.rmSync(file);
  fs.mkdirSync(file); // nothing can be written over a folder
  await assert.rejects(m.ui('DELETE', `/phone/devices/${devices.at(-1).id}`));
  await until(() => phone.closed, 'desconectar');
  assert.equal((await (await get('/api/bootstrap', { cookie })).json()).paired, false);
  fs.rmdirSync(file);
});

test('fechar a porta derruba quem está dentro', async () => {
  const cel = await connect({ url: m.door, headers: await paired() });
  await m.ui('POST', '/phone/enabled', { on: false });
  await until(() => cel.closed, 'celular desconectado');
  await assert.rejects(get('/api/bootstrap'));
});
