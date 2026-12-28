// Roles ("papéis") are reusable instructions for an agent terminal. Like the original product, a role
// is a folder of its own holding CLAUDE.md / AGENTS.md, where the agent starts, or papel.md, handed over to a
// CLI that takes instructions from a file and so can start where the work is; plus a portable
// sidecar (maestro-role.json) so the role travels with the directory.
import fs from 'node:fs';
import path from 'node:path';
import { MAESTRO_HOME, newId, readJson, writeFileAtomic } from './config.mjs';

const GLOBAL_DIR = path.join(MAESTRO_HOME, 'roles');

// Ready-made roles, by profession (roles-catalog.json, shared with the interface). They are used as they are; saving
// a change to one keeps the id, and the version of the person takes its place until it is deleted.
const catalog = JSON.parse(fs.readFileSync(new URL('./roles-catalog.json', import.meta.url), 'utf8'));
export const READY_ROLES = catalog.groups.flatMap((g) => g.roles.map((r) => ({ ...r, prompt: `${r.prompt}\n\n${catalog.common}`, group: g.name, scope: 'ready' })));

// The roles Maestro used to come with, saved among the ones of the person.
const OLD_ROLES = [
  {
    name: 'Desenvolvedor',
    prompt:
      'Você implementa features e correções no projeto. Escreva código limpo, siga as convenções existentes e rode os testes antes de dizer que terminou. Quando terminar uma entrega, peça revisão a um revisor conectado (veja `maestro list`).',
  },
  {
    name: 'Revisor de Código',
    prompt:
      'Você revisa código procurando bugs, regressões, problemas de segurança e falta de testes. Nunca edite arquivos: responda apenas com achados objetivos, cada um com arquivo:linha, o problema e uma sugestão de correção.',
  },
  {
    name: 'Testador',
    prompt:
      'Você escreve e roda testes automatizados. Para cada mudança recebida, cubra o caminho feliz e os casos de borda, rode a suíte e reporte o que passou e o que falhou com a saída relevante.',
  },
  {
    name: 'Redator de Docs',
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
    // A workspace folder also holds materialized copies of the other roles; those are listed once, where they are from.
    if (scope === 'workspace' && (role?.scope === 'global' || role?.scope === 'ready')) continue;
    if (role?.name) roles.push({ ...role, id: entry.name, scope });
  }
  return roles.sort((a, b) => a.name.localeCompare(b.name));
}

// The old ones that nobody changed get the instructions of the ready-made role of the same name.
export function renewOldRoles() {
  for (const role of readRolesFrom(GLOBAL_DIR, 'global')) {
    const ready = OLD_ROLES.some((o) => o.name === role.name && o.prompt === role.prompt) && READY_ROLES.find((r) => r.name === role.name);
    if (ready) saveRole(null, { ...role, prompt: ready.prompt });
  }
}

// The ones of the person.
export function ownRoles(ws) {
  return [...(ws ? readRolesFrom(workspaceRolesDir(ws), 'workspace') : []), ...readRolesFrom(GLOBAL_DIR, 'global')];
}

export function listRoles(ws) {
  const own = ownRoles(ws);
  return [...own, ...READY_ROLES.filter((r) => !own.some((o) => o.id === r.id))];
}

export function findRole(ws, nameOrId) {
  if (!nameOrId) return null;
  const key = String(nameOrId).toLowerCase();
  return listRoles(ws).find((r) => r.id === nameOrId || r.name.toLowerCase() === key) ?? null;
}

// What a role does, in one line: the one that comes with it or the first sentence of its instructions.
export function summaryOf(role) {
  const ready = READY_ROLES.find((r) => r.id === role.id || r.name.toLowerCase() === role.name.toLowerCase());
  if (ready && ready.prompt === role.prompt) return ready.what;
  const first = String(role.prompt)
    .replace(/\s*\([^)]*[\\/][^)]*\)/g, '') // folders say nothing to whoever is choosing
    .trim()
    .split(/[.:;!?](?=\s|$)|\n/)[0]
    .replace(/^você (é|será)( responsável por)? ?/i, (all, _, duty) => (duty ? 'Responsável por ' : ''))
    .replace(/^(você|(o|a|um|uma)(?= )) ?/i, '')
    .replace(/[*#`]/g, '')
    .trim();
  const text = first.length > 110 ? `${first.slice(0, 109).replace(/\s+\S*$/, '')}…` : first;
  return text ? text[0].toUpperCase() + text.slice(1) : null;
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
    ...(role.shipped ? { shipped: role.shipped } : {}), // see renewLead
  };
  const { id, ...sidecar } = saved;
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
    JSON.stringify({ name: role.name, color: role.color, prompt: role.prompt, scope: role.scope, shipped: role.shipped }, null, 2),
  );
  return { dir, file };
}
