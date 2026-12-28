// The ready-made roles and the programs offered when creating an agent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { boot, tempDir, until } from './bancada.mjs';

const tmp = tempDir('papeis');
const home = path.join(tmp.dir, 'casa');
const dir = path.join(tmp.dir, 'loja');
const catalog = JSON.parse(fs.readFileSync(new URL('../server/roles-catalog.json', import.meta.url), 'utf8'));
const OLD = 'Você mantém README, changelog e documentação em dia com o código. Escreva de forma curta e clara, com exemplos que funcionam.';
const saved = (file) => JSON.parse(fs.readFileSync(path.join(home, file), 'utf8'));
let m;
let id;

before(async () => {
  fs.mkdirSync(dir);
  // A home from an older version: its own list of programs, one role nobody touched and one the person changed.
  for (const [folder, name, prompt] of [['role-a', 'Redator de Docs', OLD], ['role-b', 'Testador', 'Do meu jeito.']]) {
    fs.mkdirSync(path.join(home, 'roles', folder), { recursive: true });
    fs.writeFileSync(path.join(home, 'roles', folder, 'maestro-role.json'), JSON.stringify({ name, color: '#123456', prompt, scope: 'global' }));
  }
  const presets = [
    { id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude', color: '#d97757' },
    { id: 'meu-gemini', name: 'Meu Gemini', kind: 'custom', command: 'gemini', color: '#111111' },
    { id: 'shell', name: 'Shell', kind: 'shell', command: '', color: '#64748b' },
  ];
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ presets }));
  m = await boot(home, { CLAUDE_CONFIG_DIR: path.join(tmp.dir, 'claude') });
  id = (await m.ui('POST', '/workspaces', { name: 'Loja', dir })).id;
  await m.openProject(id);
});

after(async () => {
  await m?.close();
  tmp.remove();
});

test('o catálogo está completo e sem repetição', () => {
  const all = catalog.groups.flatMap((g) => g.roles);
  assert.equal(new Set(all.map((r) => r.id)).size, all.length);
  assert.equal(new Set(all.map((r) => r.name.toLowerCase())).size, all.length);
  for (const r of all) assert.ok(r.what && r.color && ['Como trabalhar', 'O que entregar', 'Está pronto quando'].every((t) => r.prompt.includes(`## ${t}`)), r.name);
});

test('programas novos entram uma vez na lista antiga, e o que a pessoa tirou não volta', async () => {
  const list = await m.ui('GET', '/presets');
  assert.deepEqual(list.map((p) => p.id), ['claude', 'meu-gemini', 'grok', 'copilot', 'qwen', 'shell']);
  await m.ui('PUT', '/presets', list.filter((p) => p.id !== 'grok'));
  const { offered, presets } = saved('config.json');
  assert.ok(offered.includes('grok') && !presets.some((p) => p.id === 'grok'));
  const missing = await m.ui('GET', '/presets/missing');
  assert.ok(!missing.shell && !missing['meu-gemini'], 'só fala dos programas que conhece');
  for (const p of Object.values(missing)) assert.match(p.url, /^https:/);
});

test('o papel antigo que ninguém mudou é renovado; o da pessoa fica', () => {
  assert.match(saved('roles/role-a/maestro-role.json').prompt, /## Como trabalhar/);
  assert.equal(saved('roles/role-b/maestro-role.json').prompt, 'Do meu jeito.');
});

test('um papel pronto funciona, pode ser mudado e volta ao original', async () => {
  const roleId = 'pronto-contador';
  const node = await m.addNode({ type: 'terminal', name: 'Conta', presetId: 'shell', kind: 'shell', command: '', roleId });
  const file = path.join(dir, '.maestro', 'roles', roleId, 'papel.md');
  await until(() => fs.existsSync(file), 'instruções entregues');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /# Papel: Assistente do Contador[\s\S]*## Em qualquer pedido/);
  await until(() => m.projects.find((p) => p.id === id)?.agents.find((a) => a.id === node)?.role === 'Assistente do Contador', 'nome do papel');
  assert.equal(m.projects.find((p) => p.id === id).agents.find((a) => a.id === node).does, 'Classifica lançamentos e prepara o fechamento');
  assert.ok(!m.snapshot.nodes.some((n) => n.id === node && !n.roleId));

  await m.ui('DELETE', `/roles/${roleId}?ws=${id}`); // nothing to delete yet
  await m.ui('POST', '/roles', { wsId: id, role: { id: roleId, name: 'Assistente do Contador', color: '#10b981', prompt: 'Só o Simples.', scope: 'global' } });
  assert.equal(saved(`roles/${roleId}/maestro-role.json`).prompt, 'Só o Simples.');
  // Without a ready summary, the first sentence says what it does, with no folders in it.
  const own = await m.ui('POST', '/roles', { wsId: id, role: { name: 'Vitrine', prompt: 'Você é o responsável pela vitrine da loja (C:\\loja\\fotos). Leia tudo.', scope: 'workspace' } });
  const other = await m.addNode({ type: 'terminal', name: 'Lia', presetId: 'shell', kind: 'shell', command: '', roleId: own.id });
  await until(() => m.projects.find((p) => p.id === id).agents.find((a) => a.id === other)?.does === 'Responsável pela vitrine da loja', 'resumo do papel', 15_000);
  await m.ui('DELETE', `/roles/${roleId}?ws=${id}`);
  assert.ok(!fs.existsSync(path.join(home, 'roles', roleId)));
});
