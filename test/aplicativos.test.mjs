// The apps the agents can use: what Claude Code says is connected, the page to connect one, and what each agent may
// use. The claude command is a stand-in, so nothing is ever connected here.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, connect, FAKE_CLAUDE, tempDir, until } from './bancada.mjs';

const tmp = tempDir('aplicativos');
process.env.MAESTRO_HOME = path.join(tmp.dir, 'sozinho'); // before the modules below read it
const { appRules, readLink, readServers } = await import('../server/apps.mjs');
const { claude } = await import('../server/agents/claude.mjs');

const LIST = `Checking MCP server health…

claude.ai Claude Docs: https://claude.ai/docs/mcp - ✔ Connected
claude.ai Canva: https://mcp.canva.com/mcp - ✔ Connected
claude.ai Google Drive: https://drivemcp.googleapis.com/mcp/v1 - ! Needs authentication
Neon: https://mcp.neon.tech/mcp?chave=segredo (HTTP) - ✔ Connected
programa: C:/coisas/node.exe servidor.js --key segredo - ✘ Failed to connect
`;
const LINK = 'https://claude.ai/customize/connectors?needed=bling-mcp&return=terminal';

test('lê o que está conectado, sem levar chaves nem comandos', () => {
  const found = readServers(LIST);
  assert.deepEqual(found.map((s) => [s.name, s.state]), [['claude.ai Canva', 'on'], ['claude.ai Google Drive', 'login'], ['Neon', 'on'], ['programa', 'off']]);
  assert.equal(found[2].url, 'https://mcp.neon.tech/mcp');
  assert.equal(found[3].url, null);
  assert.ok(!JSON.stringify(found).includes('segredo'));
  assert.deepEqual(readServers('No MCP servers configured.'), []);
});

test('só aceita a página do site do Claude', () => {
  assert.equal(readLink(`Signed in as alguem@exemplo.com\nOpen this link:\n  ${LINK}\n`).link, LINK);
  assert.equal(readLink('Open this link: https://claude.ai.outro.com/x').link, null);
  assert.equal(readLink('A connector at that address is already connected').already, true);
});

test('regras: o que está desligado some, o que gasta ou mexe na loja sempre pergunta', () => {
  const free = appRules({});
  assert.deepEqual(free.deny, []);
  assert.ok(free.ask.includes('mcp__claude_ai_ElevenLabs__*') && free.ask.includes('mcp__claude_ai_Bling_MCP__*'));
  assert.ok(!free.ask.some((r) => r.includes('Canva')));
  const tied = appRules({ appsOff: ['canva', 'elevenlabs', 'meu programa'] });
  assert.deepEqual(tied.deny, ['mcp__claude_ai_Canva__*', 'mcp__claude_ai_ElevenLabs__*', 'mcp__meu_programa__*']);
  assert.ok(!tied.ask.some((r) => r.includes('ElevenLabs')));
  assert.deepEqual(claude.args({ id: 'x', noApps: tied.deny.join(',') }).slice(-2), ['--disallowedTools', tied.deny.join(',')]);
});

let m, ws, agent;
const home = path.join(tmp.dir, 'casa');
const listFile = path.join(tmp.dir, 'lista.txt');
const rulesOf = (id) => {
  const dir = path.join(home, 'hooks');
  const name = fs.readdirSync(dir).find((f) => f.includes(id));
  return name && JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
};
const appsOf = (id) => m.projects.flatMap((p) => p.agents).find((a) => a.id === id)?.apps;

before(async () => {
  const bin = path.join(tmp.dir, 'bin');
  for (const d of [bin, home, path.join(tmp.dir, 'loja'), path.join(tmp.dir, 'claude')]) fs.mkdirSync(d);
  fs.writeFileSync(listFile, LIST);
  fs.writeFileSync(
    path.join(bin, 'mentira.mjs'),
    `import fs from 'node:fs';
const [a, b, c, name, url] = process.argv.slice(2);
if (a === '--version') console.log('2.1.358 (Claude Code)');
else if (a === 'mcp' && b === 'list') process.stdout.write(fs.readFileSync(${JSON.stringify(listFile)}, 'utf8'));
else if (a === 'mcp' && b === 'add' && c === '--web') console.log(name === 'Bling' ? 'Signed in as alguem@exemplo.com\\nOpen this link:\\n  ${LINK}' : name === 'Meu-Catalogo' ? 'Open this link:\\n  https://claude.ai/customize/connectors?nome=' + name + '&url=' + url : 'A connector at that address is already connected');`,
  );
  if (process.platform === 'win32') fs.writeFileSync(path.join(bin, 'claude.cmd'), `@"${process.execPath}" "%~dp0mentira.mjs" %*\r\n`);
  else fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${bin}/mentira.mjs" "$@"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ presets: [{ id: 'claude', name: 'Claude Code', kind: 'claude', command: FAKE_CLAUDE, color: '#d97757' }] }));
  m = await boot(home, { CLAUDE_CONFIG_DIR: path.join(tmp.dir, 'claude'), PATH: bin + path.delimiter + process.env.PATH });
  ws = await m.ui('POST', '/workspaces', { name: 'Loja', dir: path.join(tmp.dir, 'loja') });
  await m.openProject(ws.id);
  agent = await m.addNode({ type: 'terminal', x: 0, y: 0, name: 'Designer', command: FAKE_CLAUDE, kind: 'claude' });
  await until(() => m.statuses[agent]?.state === 'ready', 'agente pronto');
});
after(async () => {
  await m?.close();
  tmp.remove();
});

test('mostra os aplicativos e abre a página para conectar', async () => {
  const { apps, others } = await m.ui('POST', '/apps/look', {});
  assert.deepEqual(apps.map((a) => [a.id, a.state, a.ask]), [['canva', 'on', false], ['drive', 'login', false], ['elevenlabs', 'none', true], ['bling', 'none', true], ['tripo', 'none', true]]);
  assert.deepEqual(others.map((a) => a.name), ['Neon', 'programa']);
  assert.deepEqual(await m.ui('POST', '/apps/bling/connect'), { link: LINK });
  assert.deepEqual(await m.ui('POST', '/apps/canva/connect'), { link: null });
  assert.equal((await m.ui('POST', '/apps/drive/connect')).link, 'https://claude.ai/customize/connectors'); // there, waiting for the login
  await assert.rejects(m.ui('POST', '/apps/outro/connect'), /desconhecido/);
  assert.equal((await m.ui('POST', '/apps/other', { name: 'Meu Catálogo', url: 'https://mcp.exemplo.com/mcp?loja=1&b=2' })).link, 'https://claude.ai/customize/connectors?nome=Meu-Catalogo&url=https://mcp.exemplo.com/mcp?loja=1&b=2');
  for (const url of ['http://exemplo.com/mcp', 'https://a.com/" & calc', 'https://a.com/%PATH%', 'https://eu:senha@a.com/mcp', 'https://localhost/mcp', '-x', '']) await assert.rejects(m.ui('POST', '/apps/other', { name: 'x', url }), /Cole o endereço/, url);
  await assert.rejects(m.ui('POST', '/apps/other', { name: '" &', url: 'https://a.com/mcp' }), /Dê um nome/);
  fs.writeFileSync(listFile, 'algo estranho');
  await assert.rejects(m.ui('POST', '/apps/look', { force: true }), /não respondeu/);
  assert.equal((await m.ui('GET', '/apps')).apps[0].state, 'on'); // what was known stays
  fs.writeFileSync(listFile, `${LIST}claude.ai Bling MCP: https://mcp.bling.com.br/mcp - ✔ Connected\n`);
  assert.equal((await m.ui('POST', '/apps/look', { force: true })).apps[3].state, 'on');
});

test('desligar um aplicativo vale quando o agente reabre, sem perder os avisos do Maestro', async () => {
  const before = rulesOf(agent);
  assert.ok(before.hooks.Stop && !before.permissions.deny.length);
  m.send({ t: 'agent:apps', wsId: ws.id, id: agent, app: 'canva', on: false });
  await until(() => appsOf(agent)?.late, 'aviso de que falta reabrir');
  assert.deepEqual(appsOf(agent).off, ['canva']);
  m.send({ t: 'agent:reopen', wsId: ws.id, id: agent });
  await until(() => appsOf(agent) && !appsOf(agent).late && m.statuses[agent].state === 'ready', 'reabrir com a regra');
  const now = rulesOf(agent);
  assert.deepEqual(now.permissions.deny, ['mcp__claude_ai_Canva__*']);
  assert.deepEqual(now.permissions.allow, before.permissions.allow);
  assert.deepEqual(now.hooks, before.hooks);
  assert.equal(appsOf(agent).loose, false);

  await m.ui('PUT', '/apps/ask', { key: 'drive', on: true });
  await until(() => appsOf(agent).late, 'a confirmação também espera');
  m.send({ t: 'agent:apps', wsId: ws.id, id: agent, app: 'canva', on: true });
  await m.ui('PUT', '/apps/ask', { key: 'drive', on: false });
  await until(() => !appsOf(agent).off.length, 'ligar de novo');
});

test('quem é chamado por um agente herda os limites dele', async () => {
  const lead = await m.addNode({ type: 'terminal', x: 600, y: 0, name: 'Chefe', command: '', kind: 'shell', maestro: true });
  await until(() => m.statuses[lead]?.running, 'terminal abrir');
  m.send({ t: 'agent:apps', wsId: ws.id, id: lead, app: 'bling', on: false });
  await until(() => m.snapshot.nodes.find((n) => n.id === lead)?.appsOff?.length, 'limite salvo');
  m.send({ t: 'term:attach', id: lead });
  m.send({ t: 'term:input', id: lead, d: 'maestro recruit "Ajudante" --preset "Claude Code"\r' });
  const helper = await until(() => m.snapshot.nodes.find((n) => n.name === 'Ajudante'), 'ajudante');
  assert.deepEqual(helper.appsOff, ['bling']);
  await until(() => rulesOf(helper.id)?.permissions.deny.includes('mcp__claude_ai_Bling_MCP__*'), 'regra do ajudante');
});

test('o celular não mexe nos aplicativos', async () => {
  await m.ui('POST', '/phone/enabled', { on: true });
  const { code } = await m.ui('POST', '/phone/code');
  const entered = await fetch(`${m.door}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.value, name: 'Celular' }) });
  const headers = { cookie: entered.headers.getSetCookie()[0].split(';')[0] };
  assert.equal((await fetch(`${m.door}/api/ui/workspaces`, { headers })).status, 200);
  assert.equal((await fetch(`${m.door}/api/ui/apps`, { headers })).status, 403);
  assert.equal((await fetch(`${m.door}/api/ui/apps/bling/connect`, { method: 'POST', headers })).status, 403);
  const phone = await connect({ url: m.door, headers });
  phone.send({ t: 'agent:apps', wsId: ws.id, id: agent, app: 'bling', on: false });
  await until(() => phone.errors.some((e) => /no computador/.test(e)), 'recusa');
  assert.deepEqual(appsOf(agent).off, []);
  phone.disconnect();
});
