import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, conn } from './api';
import { withReady } from './roles';
import type { AgentInfo, ChatEntry, Project, UpdateStatus, VoiceStatus, WorkspaceState } from './types';

// Everything the server tells this page, in one place: how every project stands, the project that is open
// and its conversations.
export interface Store {
  online: boolean;
  projects: Project[] | null; // null until the first news arrives
  workspace: WorkspaceState | null; // the open project
  chat: { wsId: string | null; entries: ChatEntry[] };
  voice: VoiceStatus | null; // the transcription of sound; null until someone asks
  update: UpdateStatus | null; // never told to phones
}

const NO_ENTRIES: ChatEntry[] = [];
const KEEP = 4000;

let state: Store = { online: false, projects: null, workspace: null, chat: { wsId: null, entries: NO_ENTRIES }, voice: null, update: null };
const listeners = new Set<() => void>();

function set(patch: Partial<Store>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

// `pick` must return something that only changes when it changes (a piece of the store, a string, a number).
export function useStore<T>(pick: (s: Store) => T): T {
  return useSyncExternalStore(subscribe, () => pick(state));
}

export const getStore = () => state;

const byTime = (a: ChatEntry, b: ChatEntry) => a.at - b.at;

function add(entries: ChatEntry[]) {
  const known = new Set(state.chat.entries.map((e) => e.id));
  const fresh = entries.filter((e) => !known.has(e.id));
  if (!fresh.length) return 0;
  const last = state.chat.entries.at(-1);
  const all = [...state.chat.entries, ...fresh];
  if (last && fresh[0].at < last.at) all.sort(byTime);
  set({ chat: { ...state.chat, entries: all.slice(-KEEP) } });
  return fresh.length;
}

// What did not change keeps its identity, so only what did is drawn again.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function settle(prev: Project[] | null, next: Project[]): Project[] {
  return next.map((p) => {
    const old = prev?.find((o) => o.id === p.id);
    if (!old || same(old, p)) return old ?? p;
    return { ...p, agents: p.agents.map((a) => old.agents.find((b) => b.id === a.id && same(a, b)) ?? a) };
  });
}

conn.on('open', () => set({ online: true }));
conn.on('close', () => set({ online: false }));
conn.on('projects', (m) => set({ projects: settle(state.projects, m.projects) }));
conn.on('snapshot', (m) => set({ workspace: { snapshot: m.snapshot, statuses: m.statuses, roles: withReady(m.roles), presets: m.presets, calls: m.calls ?? [], areas: m.areas ?? { on: [], items: [] } } }));
conn.on('areas', (m) => {
  const { workspace } = state;
  if (workspace?.snapshot.id === m.wsId) set({ workspace: { ...workspace!, areas: m.areas } });
});
conn.on('update', (m) => set({ update: m.update }));
conn.on('voice', (m) => set({ voice: m.voice }));
conn.on('calls', (m) => {
  const { workspace } = state;
  if (workspace?.snapshot.id === m.wsId) set({ workspace: { ...workspace!, calls: m.calls } });
});
conn.on('term:status', (m) => {
  const { workspace, projects } = state;
  set({
    workspace: workspace && { ...workspace, statuses: { ...workspace.statuses, [m.id]: m.status } },
    projects: projects && projects.map((p) => (p.agents.some((a) => a.id === m.id) ? { ...p, agents: p.agents.map((a) => (a.id === m.id ? { ...a, status: m.status } : a)) } : p)),
  });
});
conn.on('chat:history', (m) => {
  // The same project again (after a reconnection): keep the older messages that had been brought in.
  const old = state.chat.wsId === m.wsId ? state.chat.entries.filter((e) => e.at < (m.entries[0]?.at ?? 0)) : [];
  set({ chat: { wsId: m.wsId, entries: [...old, ...m.entries] } });
});
conn.on('chat:entry', (m) => {
  if (m.wsId === state.chat.wsId) add([m.entry]);
});

export function useEntries(wsId: string): ChatEntry[] {
  return useStore((s) => (s.chat.wsId === wsId ? s.chat.entries : NO_ENTRIES));
}

// The messages of the conversation an agent is in (`talk` is its key).
export const inTalk = (e: ChatEntry, id: string, talk: string | undefined) => (e.from === id || e.to === id) && (!talk || (e.talks?.[id] ?? talk) === talk);

// Brings older messages of a conversation. False when there are no more.
export async function loadOlder(wsId: string, id: string, talk: string | undefined): Promise<boolean> {
  const first = state.chat.entries.find((e) => inTalk(e, id, talk));
  const older = await api<ChatEntry[]>('GET', `/workspaces/${wsId}/agents/${id}/messages?before=${first?.at ?? Date.now()}${talk ? `&talk=${talk}` : ''}`);
  return state.chat.wsId === wsId && add(older) > 0;
}

// The same until something about a category turns up, or a good stretch has been looked through. Everything read
// on the way stays: with holes in it, the whole conversation could not tell where it goes on from.
export async function loadOlderAbout(wsId: string, id: string, talk: string | undefined, area: string): Promise<boolean> {
  const count = () => state.chat.entries.filter((e) => e.meta?.about?.area === area).length;
  const before = count();
  for (let i = 0; i < 6; i++) {
    if (!(await loadOlder(wsId, id, talk))) return count() > before;
    if (count() > before) return true;
  }
  return false;
}

// ---- what can be asked of an agent -------------------------------------------------------------------------

const tell = (t: string) => (wsId: string, id: string, more: object = {}) => conn.send({ t: `agent:${t}`, wsId, id, ...more });

export const agent = {
  open: tell('open'),
  close: tell('close'),
  stop: tell('stop'),
  resume: (wsId: string, id: string, talk: string) => tell('resume')(wsId, id, { talk }),
  continue: tell('continue'),
  dismiss: tell('dismiss'),
  fresh: tell('new'),
  handoff: (wsId: string, id: string, goal: string) => tell('handoff')(wsId, id, { goal }),
  cancelHandoff: tell('handoff-cancel'),
  renew: (wsId: string, id: string, text: string) => tell('renew')(wsId, id, { text }),
  seen: tell('seen'),
  remote: (wsId: string, id: string, on: boolean) => tell('remote')(wsId, id, { on }),
  answer: (wsId: string, id: string, answer: { menuId: string; option?: number; checked?: number[]; text?: string }) => tell('answer')(wsId, id, answer),
  restart: (id: string) => conn.send({ t: 'term:restart', id }),
  keys: (id: string, d: string) => conn.send({ t: 'term:input', id, d }),
};

// Whether sound can be turned into text on the computer.
export function useVoice(): VoiceStatus | null {
  const voice = useStore((s) => s.voice);
  useEffect(() => {
    if (!state.voice)
      api<VoiceStatus>('GET', '/voice').then(
        (v) => set({ voice: state.voice ?? v }),
        () => {},
      );
  }, []);
  return voice;
}

// What the person does with the categories and asks of the Maestro, in any project.
export const area = {
  toggle: (wsId: string, id: string, on: boolean) => conn.send({ t: 'area:toggle', wsId, id, on }),
  add: (wsId: string, area: string, item: { title: string; text?: string; due?: string }) => conn.send({ t: 'area:add', wsId, area, ...item }),
  decide: (wsId: string, id: string, state: string, note = '') => conn.send({ t: 'area:decide', wsId, id, state, note }),
  remove: (wsId: string, id: string) => conn.send({ t: 'area:remove', wsId, id }),
  seen: (wsId: string, id: string) => conn.send({ t: 'area:seen', wsId, id }),
};

// Resolves with the agent that got it.
function toLead(msg: { t: string; wsId: string; [k: string]: unknown }): Promise<string> {
  const reqId = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const off = conn.on('maestro:sent', (m) => {
      if (m.reqId !== reqId) return;
      off();
      resolve(m.id);
    });
    conn.send({ ...msg, reqId });
  });
}
export const askLead = (wsId: string, text: string, files: string[], about?: { area: string; item?: string }) => toLead({ t: 'maestro:send', wsId, text, files, about });
export const tellDecisions = (wsId: string) => toLead({ t: 'area:tell', wsId });

export const useProject = (id: string | null) => useStore((s) => s.projects?.find((p) => p.id === id) ?? null);
export const useAgent = (wsId: string, id: string | null): AgentInfo | null => useStore((s) => s.projects?.find((p) => p.id === wsId)?.agents.find((a) => a.id === id) ?? null);
// Whether what the page is about is not in the lists anymore: right away when it was there before and, when it
// never was, after a moment, since the news about something just created may still be on the way.
export function useGone(id: string | null, found: boolean): boolean {
  const seen = useRef<string | null>(null);
  const [late, setLate] = useState<string | null>(null);
  if (found) seen.current = id;
  useEffect(() => {
    if (!id || found) return;
    const timer = window.setTimeout(() => setLate(id), 2500);
    return () => window.clearTimeout(timer);
  }, [id, found]);
  return id !== null && !found && (seen.current === id || late === id);
}
// The open project, once everything about it has arrived.
export const useWorkspace = (id: string | null) => useStore((s) => (s.workspace && s.workspace.snapshot.id === id ? s.workspace : null));
