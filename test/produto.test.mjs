// Talking only to the Maestro: files of any kind, voice, the categories it fills and the search.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Agent } from '../server/agents/agent.mjs';
import { FAKE_CLAUDE, boot, connect, tempDir, until } from './bancada.mjs';

const tmp = tempDir('produto');
const dir = path.join(tmp.dir, 'estudio');
const home = path.join(tmp.dir, 'casa');
let m;
let id;
let shell;

const area = () => m.areas;
const typeIn = (line) => m.send({ t: 'term:input', id: shell, d: `${line}\r` });
const screen = () => m.outputs.get(shell) ?? '';
const counted = (counts) => until(() => JSON.stringify(m.projects.find((p) => p.id === id).areas) === JSON.stringify([{ id: 'propostas', ...counts }]), `contagem ${JSON.stringify(counts)}`, 10_000);
const upload = async (name, body, type = '') => {
  const res = await fetch(`${m.url}/api/ui/workspaces/${id}/uploads?name=${encodeURIComponent(name)}&type=${type}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-maestro-token': m.token }, body });
  return { status: res.status, ...(await res.json()) };
};
const words = (file, body) => fetch(`${m.url}/api/ui/workspaces/${id}/uploads/${file}/words?lang=pt`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-maestro-token': m.token }, body });

before(async () => {
  fs.mkdirSync(dir);
  fs.mkdirSync(home);
  // The person's agent is the stand-in, and the transcription a program that always hears the same.
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ presets: [{ id: 'claude', name: 'Claude Code', kind: 'claude', command: FAKE_CLAUDE, color: '#d97757' }] }));
  const ouvido = path.join(tmp.dir, 'ouvido');
  fs.writeFileSync(ouvido, '#!/bin/sh\necho "  bom dia  "\n', { mode: 0o755 });
  m = await boot(home, { CLAUDE_CONFIG_DIR: path.join(tmp.dir, 'claude'), MAESTRO_WHISPER: ouvido });
  id = (await m.ui('POST', '/workspaces', { name: 'Estúdio', dir })).id;
  await m.openProject(id);
});

after(async () => {
  await m?.close();
  tmp.remove();
});

test('falar com o Maestro cria o Maestro e entrega o pedido', async () => {
  m.send({ t: 'maestro:send', wsId: id, text: 'Olá, tudo certo?', reqId: 1 });
  const lead = await until(() => m.snapshot.nodes.find((n) => n.maestro), 'Maestro criado');
  assert.equal(lead.name, 'Maestro');
  await until(() => m.chat.some((e) => e.from === lead.id && e.text?.includes('Olá, tudo certo?')), 'resposta do Maestro', 60_000);
  assert.equal((await m.ui('POST', `/workspaces/${id}/maestro`)).id, lead.id, 'um só por projeto');
});

test('qualquer tipo de arquivo vai junto, e volta sem poder rodar nada', async () => {
  const song = await upload('Minha música (versão 2).mp3', Buffer.from('ID3 som'));
  const page = await upload('pagina.html', Buffer.from('<script>alert(1)</script>'));
  assert.deepEqual([song.status, song.kind, song.name], [200, 'audio', 'Minha música (versão 2).mp3']);
  assert.equal(page.kind, 'file');
  assert.notEqual((await upload('vazio.txt', Buffer.alloc(0))).status, 200);
  const outside = await upload('../../fora.txt', Buffer.from('x'));
  assert.ok(fs.existsSync(path.join(dir, '.maestro', 'uploads', outside.file)), 'fica na pasta de envios');

  const served = await fetch(`${m.url}/api/uploads/${id}/${page.file}?token=${m.token}`);
  assert.match(served.headers.get('content-disposition'), /^attachment/);
  assert.match(served.headers.get('content-security-policy'), /sandbox/);
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');

  m.send({ t: 'maestro:send', wsId: id, text: 'Veja esta faixa', files: [song.file, '../areas.json'] });
  const entry = await until(() => m.chat.find((e) => e.kind === 'prompt' && e.text === 'Veja esta faixa'), 'pedido na conversa');
  assert.deepEqual(entry.meta.files.map((f) => [f.name, f.kind]), [['Minha música (versão 2).mp3', 'audio']]);
  await until(() => m.chat.some((e) => e.kind !== 'prompt' && e.text?.includes(song.file)), 'o Maestro recebeu o caminho', 60_000);
  assert.equal(m.chat.filter((e) => e.kind === 'prompt' && e.text.includes('Veja esta faixa')).length, 1, 'sem repetir a mensagem');
});

test('transcrição: o que é dito acompanha o arquivo', { skip: process.platform === 'win32' && 'no Windows o programa de mentira não roda sem um .exe' }, async () => {
  const voice = await upload('recado.webm', Buffer.from('som'));
  const res = await words(voice.file, Buffer.from('RIFF'));
  assert.deepEqual([res.status, (await res.json()).text], [200, 'bom dia']);
});

test('o agente enche uma categoria, a pessoa decide e o Maestro fica sabendo', async () => {
  shell = await m.addNode({ type: 'terminal', kind: 'shell', name: 'Ajudante', command: '', x: 700, y: 0 });
  m.send({ t: 'term:attach', id: shell });
  m.send({ t: 'term:resize', id: shell, cols: 160, rows: 40 });
  fs.writeFileSync(path.join(dir, 'capa.png'), 'png');
  fs.writeFileSync(path.join(tmp.dir, 'segredo.txt'), 'fora');
  fs.writeFileSync(path.join(dir, 'lote.json'), JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ title: `Demanda ${n}`, text: `Resposta número ${n}, açaí`, files: n === 1 ? ['capa.png'] : [] }))));
  assert.deepEqual(area(), { on: [], items: [] });

  await until(() => /PS .*>|[$#] ?$/m.test(screen()), 'terminal pronto', 60_000);
  if (process.platform === 'win32') {
    typeIn('Get-Content -Raw -Encoding UTF8 lote.json | maestro area add propostas --batch -');
    await until(() => screen().includes('acentos se perderam'), 'texto estragado recusado', 60_000);
  }
  typeIn('maestro area add propostas --batch lote.json');
  await until(() => area().items.length === 5, 'cinco propostas', 60_000);
  assert.deepEqual(area().on, ['propostas'], 'a categoria acendeu sozinha');
  await counted({ total: 5, pending: 5, fresh: 5 });

  typeIn('maestro area add propostas "Escondida" "x" --file ../segredo.txt');
  await until(() => screen().includes('dentro da pasta do projeto'), 'arquivo de fora recusado', 30_000);
  assert.equal(area().items.length, 5);

  const [one, two] = area().items;
  const file = await fetch(`${m.url}/api/items/${id}/${one.id}/0?token=${m.token}`);
  assert.equal(await file.text(), 'png');
  assert.equal((await fetch(`${m.url}/api/items/${id}/${one.id}/0`)).status, 401);

  m.send({ t: 'area:seen', wsId: id, id: 'propostas' });
  m.send({ t: 'area:decide', wsId: id, id: one.id, state: 'approved' });
  m.send({ t: 'area:decide', wsId: id, id: two.id, state: 'change', note: 'Mais curta' });
  await until(() => area().items.filter((i) => !i.told).length === 2, 'decisões guardadas');
  await counted({ total: 5, pending: 3, fresh: 0 });
  m.send({ t: 'area:tell', wsId: id });
  const told = await until(() => m.chat.find((e) => e.kind === 'prompt' && e.text.startsWith('Avaliei')), 'decisões enviadas');
  assert.equal(told.text, 'Avaliei:\n- Demanda 1: aprovado\n- Demanda 2: ajuste pedido. Mais curta', 'sem códigos à vista');
  const heard = await until(() => m.chat.find((e) => e.kind === 'output' && e.text.includes('Avaliei')), 'o Maestro recebeu', 30_000);
  assert.ok(heard.text.includes(two.id), 'com o que ele precisa para mudar o item certo');
  await until(() => area().items.every((i) => i.told), 'nada por avisar');

  typeIn(`maestro area update ${two.id} --text "Versão curta"`);
  await until(() => area().items.find((i) => i.id === two.id).state === 'pending', 'nova versão volta para avaliar', 30_000);
});

test('a conversa sobre uma categoria leva o assunto na pergunta e na resposta', async () => {
  const [one] = area().items;
  const about = { area: 'propostas', item: one.id };
  const said = (text, kind) => m.chat.find((e) => e.kind === kind && e.text.includes(text));
  m.send({ t: 'maestro:send', wsId: id, text: 'Qual a cor desta?', about });
  const asked = await until(() => said('Qual a cor desta?', 'prompt'), 'pergunta na conversa');
  assert.deepEqual(asked.meta.about, { area: 'propostas', item: one.id, title: one.title });
  assert.equal(asked.text, 'Qual a cor desta?', 'sem o recado que só o agente recebe');
  const heard = await until(() => said('Qual a cor desta?', 'output'), 'resposta', 30_000);
  assert.ok(heard.text.includes(one.id), 'o Maestro sabe de qual item se fala');
  assert.equal(heard.meta.about.area, 'propostas');

  // The next one, in the main conversation, has nothing to do with it.
  await until(() => m.projects.find((p) => p.id === id).agents.find((a) => a.maestro).status.state === 'ready', 'Maestro livre', 20_000);
  m.send({ t: 'maestro:send', wsId: id, text: 'Outro assunto', about: { area: 'inventada', item: one.id } });
  const other = await until(() => said('Outro assunto', 'output'), 'outra resposta', 30_000);
  assert.equal(said('Outro assunto', 'prompt').meta?.about, undefined);
  assert.equal(other.meta.about, undefined);
  assert.equal(m.chat.filter((e) => e.kind === 'prompt' && e.text.includes('Qual a cor')).length, 1, 'sem repetir a pergunta');
});

test('uma mensagem no meio de outro assunto recebe uma resposta que vale para os dois', () => {
  const at = (inTurn, topic, about) => Agent.prototype.topicWith.call({ inTurn, topic }, about);
  const [a, b] = [{ area: 'propostas', item: 'it-1' }, { area: 'tarefas' }];
  assert.equal(at(false, null, null), null);
  assert.deepEqual(at(false, a, b), b, 'turno novo, assunto novo');
  assert.deepEqual(at(true, null, a), { ...a, shared: true });
  assert.deepEqual(at(true, a, null), { ...a, shared: true });
  assert.deepEqual(at(true, a, b), { ...b, shared: true });
  assert.deepEqual(at(true, a, { area: 'propostas' }), { area: 'propostas' });
});

test('busca acha itens e mensagens, sem ligar para acentos', async () => {
  const items = await m.ui('GET', '/search?q=acai%20numero');
  assert.ok(items.length && items.every((r) => r.type === 'item' && r.wsId === id));
  const [message] = (await m.ui('GET', '/search?q=ola%20tudo')).filter((r) => r.type === 'message');
  const near = await m.ui('GET', `/workspaces/${id}/around/${message.id}?agent=${message.agent}`);
  assert.ok(near.some((e) => e.id === message.id));
  assert.deepEqual(await m.ui('GET', '/search?q=nadadisso'), []);
});

test('as categorias também chegam ao celular', async () => {
  await m.ui('POST', '/phone/enabled', { on: true });
  const { code } = await m.ui('POST', '/phone/code');
  const res = await fetch(`${m.door}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: code.value, name: 'Celular' }) });
  const cookie = res.headers.getSetCookie()[0].split(';')[0];
  const phone = await connect({ url: m.door, headers: { cookie, origin: m.door } });
  await phone.openProject(id);
  assert.equal(phone.areas.items.length, 5);
  const [one] = phone.areas.items;
  assert.equal((await fetch(`${m.door}/api/items/${id}/${one.id}/0`)).status, 401);
  assert.equal((await fetch(`${m.door}/api/items/${id}/${one.id}/0`, { headers: { cookie } })).status, 200);
  phone.disconnect();
});
