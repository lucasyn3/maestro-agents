// Roles ("papéis") are reusable instructions for an agent terminal. Like the original product, a role
// is a folder of its own holding CLAUDE.md / AGENTS.md, where the agent starts, or papel.md, handed over to a
// CLI that takes instructions from a file and so can start where the work is; plus a portable
// sidecar (maestro-role.json) so the role travels with the directory.
import fs from 'node:fs';
import path from 'node:path';
import { MAESTRO_HOME, newId, readJson, writeFileAtomic } from './config.mjs';

const GLOBAL_DIR = path.join(MAESTRO_HOME, 'roles');

const SEED_ROLES = [
  {
    name: 'Desenvolvedor',
    color: '#3b82f6',
    prompt:
      'Você implementa features e correções no projeto. Escreva código limpo, siga as convenções existentes e rode os testes antes de dizer que terminou. Quando terminar uma entrega, peça revisão a um revisor conectado (veja `maestro list`).',
  },
  {
    name: 'Revisor de Código',
    color: '#f59e0b',
    prompt:
      'Você revisa código procurando bugs, regressões, problemas de segurança e falta de testes. Nunca edite arquivos: responda apenas com achados objetivos, cada um com arquivo:linha, o problema e uma sugestão de correção.',
  },
  {
    name: 'Testador',
    color: '#10b981',
    prompt:
      'Você escreve e roda testes automatizados. Para cada mudança recebida, cubra o caminho feliz e os casos de borda, rode a suíte e reporte o que passou e o que falhou com a saída relevante.',
  },
  {
    name: 'Redator de Docs',
    color: '#a855f7',
    prompt:
      'Você mantém README, changelog e documentação em dia com o código. Escreva de forma curta e clara, com exemplos que funcionam.',
  },
];

function workspaceRolesDir(ws) {
  return path.join(ws.dataDir, 'roles');
}

function readRolesFrom(dir, scope) {
  if (!fs.existsSync(dir)) return [];
  const roles = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const role = readJson(path.join(dir, entry.name, 'maestro-role.json'), null);
    // A workspace folder also holds materialized copies of global roles; those are listed once, as global.
    if (scope === 'workspace' && role?.scope === 'global') continue;
    if (role?.name) roles.push({ ...role, id: entry.name, scope });
  }
  return roles.sort((a, b) => a.name.localeCompare(b.name));
}

export function seedGlobalRoles() {
  if (fs.existsSync(GLOBAL_DIR)) return;
  for (const role of SEED_ROLES) saveRole(null, { ...role, scope: 'global' });
}

export function listRoles(ws) {
  return [...(ws ? readRolesFrom(workspaceRolesDir(ws), 'workspace') : []), ...readRolesFrom(GLOBAL_DIR, 'global')];
}

export function findRole(ws, nameOrId) {
  if (!nameOrId) return null;
  const key = String(nameOrId).toLowerCase();
  return listRoles(ws).find((r) => r.id === nameOrId || r.name.toLowerCase() === key) ?? null;
}

function roleDir(ws, role) {
  return path.join(role.scope === 'global' ? GLOBAL_DIR : workspaceRolesDir(ws), role.id);
}

export function saveRole(ws, role) {
  const saved = {
    id: role.id || newId('role-'),
    name: String(role.name).trim(),
    color: role.color || '#7c5cff',
    prompt: String(role.prompt ?? ''),
    scope: role.scope === 'global' || !ws ? 'global' : 'workspace',
  };
  const sidecar = { name: saved.name, color: saved.color, prompt: saved.prompt, scope: saved.scope };
  writeFileAtomic(path.join(roleDir(ws, saved), 'maestro-role.json'), JSON.stringify(sidecar, null, 2));
  return saved;
}

export function deleteRole(ws, role) {
  fs.rmSync(roleDir(ws, role), { recursive: true, force: true });
}

// Writes the role folder: { dir, file }, to start in the first or be given the second. `folder` is where the work
// is. Global roles are copied into the workspace so the agent's instruction files sit inside the project tree.
export function materializeRole(ws, role, folder) {
  const dir = path.join(ws.dataDir, 'roles', role.id);
  const body = (place) => [
    `# Papel: ${role.name}`,
    '',
    role.prompt,
    '',
    '---',
    '',
    '## Contexto do Maestro Agents',
    '',
    `- O diretório do projeto é \`${folder}\`. ${place}`,
    '- Você roda dentro do Maestro Agents, um canvas onde agentes conversam entre si.',
    '- Rode `maestro list` para ver quem você é, seus colegas conectados e as notas compartilhadas.',
    '- Rode `maestro help` para ver todos os comandos (`ask`, `check`, `note ...`).',
    '',
  ].join('\n');
  const outside = body('Você foi iniciado na pasta do seu papel; trabalhe nos arquivos do projeto usando caminhos absolutos.');
  writeFileAtomic(path.join(dir, 'CLAUDE.md'), outside);
  writeFileAtomic(path.join(dir, 'AGENTS.md'), outside);
  const file = path.join(dir, 'papel.md');
  writeFileAtomic(file, body('Você já está nele.'));
  writeFileAtomic(
    path.join(dir, 'maestro-role.json'),
    JSON.stringify({ name: role.name, color: role.color, prompt: role.prompt, scope: role.scope }, null, 2),
  );
  return { dir, file };
}
