// Bringing a new version of Maestro: from GitHub, by git, or through the setup program of a release.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Updater, newer } from '../server/update.mjs';
import { boot, tempDir } from './bancada.mjs';

const tmp = tempDir('atualizar');
const origin = path.join(tmp.dir, 'origem.git');
const author = path.join(tmp.dir, 'autor');
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=teste@exemplo.invalid', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (dir, name, text) => fs.writeFileSync(path.join(dir, name), text);
const has = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');
const publish = (message, files) => {
  for (const [name, text] of Object.entries(files)) put(author, name, text);
  git(author, 'add', '-A');
  git(author, 'commit', '-qm', message);
  git(author, 'push', '-q', 'origin', 'main');
};
const friend = (name) => {
  git(tmp.dir, 'clone', '-q', origin, name);
  const dir = path.join(tmp.dir, name);
  git(dir, 'config', 'core.autocrlf', 'false');
  return { dir, u: new Updater({ root: dir, installed: false }) };
};

before(() => {
  git(tmp.dir, 'init', '-q', '--bare', '-b', 'main', origin);
  git(tmp.dir, 'clone', '-q', origin, 'autor');
  git(author, 'checkout', '-q', '-B', 'main');
  publish('Começo', { 'package.json': '{"version":"0.1.0"}', 'package-lock.json': '{"a":1}', 'tela.txt': 'um' });
});
after(() => tmp.remove());

test('pela pasta do GitHub: acha, mostra o que mudou e traz', async () => {
  const { dir, u } = friend('amigo');
  assert.equal((await u.check()).state, 'none');
  publish('Mapa novo, com ação', { 'tela.txt': 'dois' });
  publish('Mais cores', { 'package.json': '{"version":"0.2.0"}', 'package-lock.json': '{"a":2}' });
  // What npm leaves behind does not get in the way, nor do the person's own files.
  put(dir, 'package-lock.json', '{"a":1,"npm":true}');
  put(dir, 'anotacoes.txt', 'minhas');
  const found = await u.check();
  assert.equal(found.state, 'available');
  assert.deepEqual([found.next.version, found.next.changes], ['0.2.0', ['Mais cores', 'Mapa novo, com ação']]);
  assert.equal(has(dir, 'tela.txt'), 'um', 'procurar não muda nada');

  const seen = [];
  u.on('change', () => seen.push(u.state));
  assert.equal((await u.start()).state, 'ready');
  assert.ok(seen.includes('working'));
  assert.deepEqual([has(dir, 'tela.txt'), has(dir, 'package-lock.json'), has(dir, 'anotacoes.txt')], ['dois', '{"a":2}', 'minhas']);
  assert.equal((await u.check()).state, 'ready', 'continua pronta até abrir de novo');
  assert.equal((await new Updater({ root: dir, installed: false }).check()).state, 'none', 'depois de abrir, está em dia');
});

test('mostra as novidades das versões que faltam, em palavras da própria lista', async () => {
  const { dir, u } = friend('novidades');
  fs.mkdirSync(path.join(author, 'server'), { recursive: true });
  const entry = (version, ...items) => ({ version, date: '2026-01-01', title: 't', items });
  publish('mensagem técnica', { 'package.json': '{"version":"0.4.0"}', 'server/novidades.json': JSON.stringify([entry('0.4.0', 'Quatro'), entry('0.3.0', 'Três'), entry('0.2.0', 'Já tem')]) });
  assert.equal(u.version, '0.2.0');
  assert.deepEqual((await u.check()).next.changes, ['Quatro', 'Três']);
  await u.start();
  publish('Conserto pequeno', { 'tela.txt': 'consertada' });
  assert.deepEqual((await new Updater({ root: dir, installed: false }).check()).next.changes, ['Conserto pequeno'], 'sem versão nova, vale o que foi enviado');
});

test('a versão do Maestro está contada em Novidades', () => {
  const read = (file) => JSON.parse(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
  const [latest] = read('server/novidades.json');
  assert.equal(latest.version, read('package.json').version);
  assert.equal(latest.version, read('package-lock.json').version);
  assert.ok(latest.title && latest.items.length && /^\d{4}-\d\d-\d\d$/.test(latest.date));
});

test('não passa por cima do que a pessoa mudou no próprio Maestro', async () => {
  const { dir, u } = friend('mexeu');
  publish('Outra tela', { 'tela.txt': 'três' });
  put(dir, 'tela.txt', 'do meu jeito');
  const end = await u.start();
  assert.equal(end.state, 'failed');
  assert.match(end.problem, /tela\.txt/);
  assert.equal(has(dir, 'tela.txt'), 'do meu jeito');
  fs.rmSync(path.join(dir, 'tela.txt'));
  git(dir, 'checkout', '--', 'tela.txt');
  assert.equal((await u.start()).state, 'ready', 'dá para tentar de novo');
});

test('quem trabalha no Maestro não é incomodado', async () => {
  const branch = friend('ramo');
  const ahead = friend('na-frente');
  git(branch.dir, 'checkout', '-q', '-b', 'minha-ideia');
  put(ahead.dir, 'tela.txt', 'local');
  git(ahead.dir, 'commit', '-qam', 'Só meu');
  publish('Mais uma', { 'outro.txt': 'x' });
  assert.equal((await branch.u.check()).state, 'none');
  assert.equal((await ahead.u.check()).state, 'none');
  await ahead.u.start();
  assert.equal(has(ahead.dir, 'tela.txt'), 'local');
});

test('pelo instalador: só usa o arquivo que confere com o publicado', async () => {
  const setup = crypto.randomBytes(300_000);
  let digest = `sha256:${crypto.createHash('sha256').update(setup).digest('hex')}`;
  let release = true;
  const server = http.createServer((req, res) => {
    if (req.url === '/arquivo') return res.writeHead(200, { 'content-length': setup.length }).end(setup);
    if (!release) return res.writeHead(404).end('{}');
    res.end(JSON.stringify({ tag_name: 'v0.2.0', body: '- Mapa novo\n- Mais cores', assets: [{ name: 'Maestro-Agents-Instalador-0.2.0.exe', digest, browser_download_url: `http://127.0.0.1:${server.address().port}/arquivo` }] }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const root = path.join(tmp.dir, 'instalado');
    const home = path.join(tmp.dir, 'casa');
    fs.mkdirSync(root);
    put(root, 'package.json', '{"version":"0.1.0"}');
    const make = () => new Updater({ root, home, installed: true, releases: `http://127.0.0.1:${server.address().port}/` });
    const ready = path.join(home, 'atualizacao', 'pronto.json');

    release = false;
    assert.equal((await make().check()).state, 'none', 'nada publicado ainda');
    release = true;
    const good = digest;
    digest = `sha256:${'0'.repeat(64)}`;
    const bad = await make().start();
    assert.equal(bad.state, 'failed');
    assert.match(bad.problem, /diferente/);
    assert.equal(fs.existsSync(ready), false);
    digest = undefined;
    assert.equal((await make().check()).state, 'none', 'sem conferência, não é oferecido');

    digest = good;
    const u = make();
    assert.deepEqual((await u.check()).next, { id: '0.2.0', version: '0.2.0', changes: ['Mapa novo', 'Mais cores'] });
    assert.equal((await u.start()).state, 'ready');
    const { file } = JSON.parse(fs.readFileSync(ready, 'utf8'));
    assert.ok(fs.readFileSync(file).equals(setup));

    put(root, 'package.json', '{"version":"0.2.0"}');
    assert.equal((await make().check()).state, 'none', 'já é a mesma versão');
  } finally {
    server.close();
  }
});

test('versões se comparam por número', () => {
  assert.deepEqual([newer('0.10.0', '0.9.9'), newer('v1.0.0', '1.0.0'), newer('0.1.0', '0.2.0')], [true, false, false]);
});

test('o celular não atualiza o computador', async () => {
  const home = path.join(tmp.dir, 'servidor');
  const m = await boot(home);
  try {
    await m.ui('POST', '/phone/enabled', { on: true });
    const { code } = await m.ui('POST', '/phone/code');
    const paired = await fetch(`${m.door}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.value, name: 'Celular' }) });
    const cookie = paired.headers.getSetCookie()[0].split(';')[0];
    const ask = (p) => fetch(`${m.door}/api/ui${p}`, { method: 'POST', headers: { cookie } });
    assert.equal((await ask('/update/start')).status, 403);
    assert.equal((await ask('/update/check')).status, 403);
  } finally {
    await m.close();
  }
});
