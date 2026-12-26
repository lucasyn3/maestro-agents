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

test('a limpeza poupa a conversa atual e as anteriores de cada agente', () => {
  const { ws, agent } = project();
  const a = agent('A');
  Object.assign(a.record, { id: 'atual', past: [{ id: 'passada', provider: 'codex' }] });
  assert.ok(conversations(ws).allIds().includes('passada'));
  pruneVault();
  assert.deepEqual(fs.readdirSync(vault).sort(), ['atual.jsonl', 'indice.json', 'passada.jsonl']);
});
