// How every project stands, opened or not. It is what the home screen and the phone show first, so it only
// reads what is already on disk: looking at a project starts nothing.
import { providerOf } from './agents/index.mjs';
import { appRules } from './apps.mjs';
import { areasOf } from './areas.mjs';
import { pruneVault } from './conversations.mjs';
import * as roles from './roles.mjs';
import { terminals } from './terminals.mjs';
import { workspaces } from './workspace.mjs';

// The apps an agent may not use, whether that changed after it opened, and whether it opened in a way that cannot be
// made to ask before each use. null: they are not for this program.
function appsOf(n) {
  if (providerOf(n)?.id !== 'claude') return null;
  const session = terminals.get(n.id);
  return { off: n.appsOff ?? [], late: Boolean(session?.running && session.agent.apps !== JSON.stringify(appRules(n))), loose: Boolean(session?.running && !session.agent.asksApps) };
}

const known = new Map(); // workspace id -> { at, byId }

function rolesOf(ws) {
  const cached = known.get(ws.id);
  if (cached && Date.now() - cached.at < 5000) return cached.byId;
  const byId = new Map(roles.listRoles(ws).map((r) => [r.id, { ...r, summary: roles.summaryOf(r) }]));
  known.set(ws.id, { at: Date.now(), byId });
  return byId;
}

// A role was created or changed: the next look reads them again.
export const forgetRoles = (ws) => known.delete(ws.id);

function describe(project) {
  const base = { id: project.id, name: project.name, dir: project.dir, aliases: project.aliases, missing: project.missing, active: false, agents: [], areas: [], notes: 0 };
  if (project.missing) return base;
  try {
    const ws = workspaces.get(project.id);
    const byId = rolesOf(ws);
    const agents = ws.nodes
      .filter((n) => n.type === 'terminal')
      .map((n) => {
        const role = byId.get(n.roleId);
        return { id: n.id, name: n.name, kind: n.kind, color: role?.color ?? n.color, maestro: Boolean(n.maestro), role: role?.name ?? null, does: role ? role.summary : null, apps: appsOf(n), status: terminals.status(ws, n) };
      });
    return { ...base, active: ws.active, agents, areas: areasOf(ws).counts(), notes: ws.nodes.filter((n) => n.type === 'note').length };
  } catch (e) {
    return { ...base, problem: e.message };
  }
}

let pruned = false;

export function situation() {
  const out = workspaces.list().map(describe);
  // Every project's conversations are known at this point, so the vault can tell which files nobody uses.
  // With one of them out of reach (a drive that is not connected), nothing can be called unused.
  if (!pruned && out.every((p) => !p.missing && !p.problem)) {
    pruned = true;
    setTimeout(pruneVault, 60_000).unref();
  }
  return out;
}
