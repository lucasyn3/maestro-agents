// Which conversation belongs to which agent when nobody says so, with session files as Codex writes them.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './bancada.mjs';

const tmp = tempDir('identidade');
const home = path.join(tmp.dir, 'casa');
const codexHome = path.join(tmp.dir, 'codex');
Object.assign(process.env, { MAESTRO_HOME: home, CODEX_HOME: codexHome, MAESTRO_SKILLS_DIR: '' });

// Vault files, before the server modules read the index. The big one is what makes the cleanup act.
const GB = 1024 ** 3;
const vault = path.join(home, 'conversas');
fs.mkdirSync(vault, { recursive: true });
const index = {};
for (const [id, at, size] of [['passada', 1, 10], ['solta', 2, 10], ['atual', 0, 10], ['grande', 3, GB + 1]]) {
  const file = path.join(vault, `${id}.jsonl`);
  fs.writeFileSync(file, '');
  fs.truncateSync(file, size);
  index[id] = { home: 'x', cwd: 'y', at };
}
fs.writeFileSync(path.join(vault, 'indice.json'), JSON.stringify(index));

const { Workspace } = await import('../server/workspace.mjs');
const { Agent } = await import('../server/agents/agent.mjs');
const { activity } = await import('../server/activity.mjs');
const { conversations, pruneVault } = await import('../server/conversations.mjs');

after(() => tmp.remove());

let count = 0;
function project() {
  const dir = path.join(tmp.dir, `loja${++count}`);
  fs.mkdirSync(dir);
  const ws = new Workspace({ id: `ws-${count}`, name: 'Loja', dir });
  const agent = (name) => {
    const node = ws.addNode({ type: 'terminal', kind: 'codex', command: 'codex', name });
    const a = new Agent(ws, node, { startedAt: Date.now(), running: true });
    a.launch();
    return a;
  };
  const session = (text) => {
    const id = crypto.randomUUID();
    const now = new Date();
    const day = path.join(codexHome, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'));
    fs.mkdirSync(day, { recursive: true });
    const line = (type, payload) => `${JSON.stringify({ timestamp: now.toISOString(), type, payload })}\n`;
    fs.writeFileSync(path.join(day, `rollout-x-${id}.jsonl`), line('session_meta', { id, cwd: dir, source: 'cli' }) + line('event_msg', { type: 'user_message', message: text }));
    return id;
  };
  return { ws, agent, session };
}

test('um agente não fica com a conversa que outro começou no terminal', () => {
  const { agent, session } = project();
  const [a, b] = [agent('A'), agent('B')];
  session('digitado no terminal de A');
  b.asked('mensagem para B');
  a.read();
  b.read();
  assert.equal(b.record.id, null);
  const own = session('mensagem para B');
  b.read();
  assert.equal(b.record.id, own);
});

test('dois agentes que começam juntos ficam cada um com a sua', () => {
  const { agent, session } = project();
  const [a, b] = [agent('A'), agent('B')];
  a.asked('Escreva a legenda');
  b.asked('Revise o texto');
  const second = session('Revise o texto');
  const first = session('Escreva a legenda');
  a.read();
  b.read();
  assert.deepEqual([a.record.id, b.record.id], [first, second]);
});

test('na dúvida ninguém fica com ela; depois de uma queda, a mensagem diz qual era', () => {
  const { agent, session } = project();
  const [a, b, c] = [agent('A'), agent('B'), agent('C')];
  a.asked('Oi');
  b.asked('Oi');
  session('Oi');
  a.read();
  assert.equal(a.record.id, null);

  c.asked('Só para C');
  const id = session('Só para C');
  c.launch(); // Maestro closed before looking
  assert.deepEqual(c.plan, { id, resume: true });
});

test('o que foi lido da tela dá lugar à resposta de verdade, no assunto em que se perguntou', () => {
  const { ws } = project();
  const node = ws.addNode({ type: 'terminal', kind: 'claude', command: 'claude', name: 'Maestro' });
  const t = Date.now() - 600_000;
  const about = { area: 'tarefas', item: 'it-1', title: 'Prazo' };
  const log = (kind, text, at, meta = null) => activity.log(ws, { kind, text, meta, at, ...(kind === 'prompt' ? { to: node.id } : { from: node.id }) });
  log('prompt', 'De outra conversa', t - 9000);
  log('output', 'Resposta boa de antes', t - 8000, { md: true });
  const asked = log('prompt', 'Recomendado', t, { about });
  log('output', '⎿ tela picotada', t + 5000);
  log('prompt', '/status', t + 6000);
  log('output', 'Versão 2', t + 7000);
  log('prompt', 'E agora?', t + 20_000);
  log('output', '⎿ outra tela', t + 25_000);
  const m = (kind, text, at) => ({ kind, text, at, ...(kind === 'prompt' ? { to: node.id, meta: { via: 'transcript' } } : { from: node.id, meta: { md: true } }) });
  activity.import(ws, [m('prompt', 'Bem antes', t - 90_000), m('output', 'Ok', t - 80_000), m('prompt', 'Recomendado', t + 1000), m('output', 'Fica por 5 anos.', t + 4000), m('prompt', 'E agora?', t + 21_000), m('output', 'Agora é esperar.', t + 24_000)], { id: node.id, key: 'cv-certa' });

  const now = () => activity.of(ws).entries;
  const right = ['Bem antes', 'Ok', 'De outra conversa', 'Resposta boa de antes', 'Recomendado', 'Fica por 5 anos.', '/status', 'Versão 2', 'E agora?', 'Agora é esperar.'];
  assert.deepEqual(now().map((e) => e.text), right);
  const answer = now().find((e) => e.text === 'Fica por 5 anos.');
  assert.deepEqual(answer.meta.about, about);
  assert.equal(now().at(-1).meta.about, undefined, 'a seguinte é da conversa principal');
  assert.deepEqual(activity.before(ws, node.id, Date.now(), { about: { area: 'tarefas', thread: 'it-1' } }).map((e) => e.text), ['Recomendado', 'Fica por 5 anos.']);
  assert.equal(now().find((e) => e.id === asked.id).talks[node.id], 'cv-certa');
  // The same after closing, with the file as it was kept beside it.
  activity.forget(ws.id);
  assert.deepEqual(now().map((e) => e.text), right);
  assert.match(fs.readFileSync(path.join(ws.dir, '.maestro', 'local', 'chat-antes.jsonl'), 'utf8'), /tela picotada/);
});

test('a limpeza poupa a conversa atual e as anteriores de cada agente', () => {
  const { ws, agent } = project();
  const a = agent('A');
  Object.assign(a.record, { id: 'atual', past: [{ id: 'passada', provider: 'codex' }] });
  assert.ok(conversations(ws).allIds().includes('passada'));
  pruneVault();
  assert.deepEqual(fs.readdirSync(vault).sort(), ['atual.jsonl', 'indice.json', 'passada.jsonl']);
});
