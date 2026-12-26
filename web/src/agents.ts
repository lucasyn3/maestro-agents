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

export const KIND_NAME: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', shell: 'Terminal', custom: 'Outro programa' };
// What it is there for: its role or, without one that says more than its name, the program it is.
export const jobOf = (a: AgentInfo) => (a.maestro && (!a.role || a.role === a.name) ? 'Você pede, ele organiza' : a.role && a.role !== a.name ? a.role : (KIND_NAME[a.kind] ?? ''));
const KIND_COLOR: Record<string, string> = { claude: '#d97757', codex: '#10a37f', opencode: '#6366f1' };
export const colorOf = (a: { color?: string; kind: string }) => a.color ?? KIND_COLOR[a.kind] ?? '#7a7a8c';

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
