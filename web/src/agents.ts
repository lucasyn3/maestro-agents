import { friendlyError, plain, question } from './texts';
import type { AgentInfo, AgentStatus, Project } from './types';

// Where an agent stands from the point of view of the person: what, if anything, it is waiting for.
export type Need = 'attention' | 'interrupted' | 'failed' | 'unread' | 'working' | 'ready' | 'starting' | 'off';

const URGENCY: Need[] = ['attention', 'interrupted', 'failed', 'unread', 'working', 'ready', 'starting', 'off'];

export const NEED_LABEL: Record<Need, string> = {
  attention: 'Precisa de você',
  interrupted: 'Parou no meio',
  failed: 'Deu problema',
  unread: 'Respondeu',
  working: 'Trabalhando',
  ready: 'Pronto',
  starting: 'Abrindo',
  off: 'Fechado',
};

export function needOf(s: AgentStatus | undefined): Need {
  if (!s) return 'off';
  if (s.menu) return 'attention';
  if (s.state === 'working') return 'working';
  if (s.talk?.interrupted) return 'interrupted';
  if (s.talk?.unread) return s.talk.failed ? 'failed' : 'unread';
  return s.state === 'attention' ? 'ready' : s.state;
}

const lastAt = (s: AgentStatus) => Math.max(s.talk?.lastPromptAt ?? 0, s.talk?.lastAnswerAt ?? 0);
export const lastActivity = (agents: AgentInfo[]) => Math.max(0, ...agents.map((a) => lastAt(a.status)));

// Whoever needs the person first; among equals, the latest conversation.
export const byNeed = (a: AgentInfo, b: AgentInfo) =>
  URGENCY.indexOf(needOf(a.status)) - URGENCY.indexOf(needOf(b.status)) || lastAt(b.status) - lastAt(a.status) || a.name.localeCompare(b.name);

export const KIND_NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', grok: 'Grok', copilot: 'GitHub Copilot', qwen: 'Qwen Code', opencode: 'OpenCode', shell: 'Terminal', custom: 'Outro programa' };
// What it is there for: its role or, without one that says more than its name, the program it is.
export const jobOf = (a: AgentInfo) => (a.maestro && (!a.role || a.role === a.name) ? 'Você pede, ele organiza' : a.role && a.role !== a.name ? a.role : (KIND_NAME[a.kind] ?? ''));
// The name of its role, when that says something its own name does not.
export const roleOf = (a: AgentInfo) => (a.role && a.role !== a.name ? a.role : null);
const KIND_COLOR: Record<string, string> = { claude: '#d97757', codex: '#10a37f', gemini: '#4796e3', grok: '#d3a13b', copilot: '#d16ba5', qwen: '#8b5cf6', opencode: '#6366f1' };
export const colorOf = (a: { color?: string; kind: string }) => a.color ?? KIND_COLOR[a.kind] ?? '#7a7a8c';

// The AI behind an agent, short enough for a small card.
const AI_NAME: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', grok: 'Grok', copilot: 'Copilot', qwen: 'Qwen', opencode: 'OpenCode', shell: 'Terminal' };
export const aiOf = (a: { kind: string }) => AI_NAME[a.kind] ?? 'Outro';

// What each one of a team does, which says more than a name at a glance. Two with the same role also have their names.
export function jobsOf(agents: AgentInfo[]): Map<string, string> {
  const job = (a: AgentInfo) => a.role ?? (a.maestro ? 'Maestro' : a.name);
  const count = new Map<string, number>();
  for (const a of agents) count.set(job(a), (count.get(job(a)) ?? 0) + 1);
  return new Map(agents.map((a) => [a.id, count.get(job(a))! > 1 && job(a) !== a.name ? `${job(a)} ${a.name}` : job(a)]));
}

export function initials(name: string) {
  const words = name.split(/[\s_-]+/).filter((w) => /^[\p{L}\p{N}]/u.test(w) && !/^(de|da|do|das|dos|e|o|a)$/i.test(w));
  return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase();
}

// One line saying where the conversation is.
export function lineOf(a: AgentInfo): string {
  const { status } = a;
  const { talk } = status;
  switch (needOf(status)) {
    case 'attention':
      return question(status.menu!).text;
    case 'working':
      return status.doing ?? 'Pensando…';
    case 'interrupted':
      return talk!.interrupted!.prompt ? `Parou em: ${talk!.interrupted!.prompt}` : 'Parou antes de terminar';
  }
  if (status.problem) return status.problem;
  if (talk?.lastAnswer && talk.lastAnswerAt >= talk.lastPromptAt) return (talk.failed && friendlyError(talk.lastAnswer)?.title) || plain(talk.lastAnswer);
  if (talk?.lastPrompt) return `Você: ${talk.lastPrompt}`;
  if (talk?.suggestion) return 'Tem uma conversa antiga para retomar';
  return jobOf(a);
}

// The same, for the ones the person does not talk to all the time: at rest, what they are there for.
export const teamLineOf = (a: AgentInfo) => (a.does && ['ready', 'starting', 'off'].includes(needOf(a.status)) && !a.status.problem ? a.does : lineOf(a));

export const timeOf = (a: AgentInfo) => lastAt(a.status) || null;

// The conversation to show when a project opens: whoever is waiting, or the one that was open last.
export function startingAgent(p: Project, last: string | null): string | null {
  const sorted = [...p.agents].sort(byNeed);
  const waiting = sorted.find((a) => ['attention', 'interrupted', 'failed', 'unread'].includes(needOf(a.status)));
  return (waiting ?? sorted.find((a) => a.id === last) ?? sorted[0])?.id ?? null;
}

export interface Whose {
  project: Project;
  agent: AgentInfo;
}

export const everyone = (projects: Project[]): Whose[] => projects.flatMap((project) => project.agents.map((agent) => ({ project, agent })));

export const countOf = (agents: AgentInfo[], ...needs: Need[]) => agents.filter((a) => needs.includes(needOf(a.status))).length;

// The end of a path is what tells one folder from another.
export function shortDir(dir: string) {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  return parts.length > 3 ? `…${dir.includes('\\') ? '\\' : '/'}${parts.slice(-2).join(dir.includes('\\') ? '\\' : '/')}` : dir;
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
