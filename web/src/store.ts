import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, conn } from './api';
import { withReady } from './roles';
import type { AgentInfo, AreaItem, ChatEntry, Level, Project, Subject, Topic, UpdateStatus, VoiceStatus, WorkspaceState } from './types';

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
conn.on('snapshot', (m) => set({ workspace: { snapshot: m.snapshot, statuses: m.statuses, roles: withReady(m.roles), presets: m.presets, calls: m.calls ?? [], areas: { on: [], subjects: [], items: [], ...m.areas } } }));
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

const topicsOf = (e: ChatEntry): Topic[] => (e.meta?.about || e.meta?.also ? [e.meta.about, ...(e.meta.about?.and ?? []), ...(e.meta.also ?? [])].filter((t) => t !== undefined) : []);

// Which conversation something said beside a category belongs to: the subject of the item, or the item itself when it
// has none (the same as in server/areas.mjs).
function threadOf(t: Topic, areas: { subjects: Subject[]; items: AreaItem[] }): string | null {
  const item = t.item && areas.items.find((i) => i.id === t.item);
  if (item) return item.subject ?? item.id;
  return areas.subjects.find((s) => s.id === t.subject || s.was?.includes(t.subject ?? ''))?.id ?? t.item ?? null;
}

// Everything said to an agent, and by it, about a category or one of its subjects, whichever conversation it was in. What came
// before is kept apart from the messages of the project: with holes in them, the main conversation could not tell
// where it goes on from.
export function useTalkAbout(wsId: string, id: string, area: string, thread?: string) {
  const key = [wsId, id, area, thread ?? ''].join('/');
  const areas = useWorkspace(wsId)?.areas;
  const all = useEntries(wsId);
  const [past, setPast] = useState<{ key: string; entries: ChatEntry[] }>({ key, entries: [] });
  const before = useMemo(() => (past.key === key ? past.entries : []), [past, key]);
  const entries = useMemo(() => {
    const live = all.filter((e) => e.kind !== 'file' && (e.from === id || e.to === id) && topicsOf(e).some((t) => (thread ? areas && threadOf(t, areas) === thread : t.area === area)));
    const known = new Set(live.map((e) => e.id));
    return [...before.filter((e) => !known.has(e.id)), ...live].sort(byTime);
  }, [all, before, id, area, thread, areas]);
  const bring = async (at?: number) => {
    const found = await api<ChatEntry[]>('GET', `/workspaces/${wsId}/agents/${id}/messages?area=${area}${thread ? `&thread=${thread}` : ''}${at ? `&before=${at}` : ''}`);
    const kept = found.filter((e) => e.kind !== 'file');
    setPast((p) => {
      const old = p.key === key ? p.entries : [];
      const known = new Set(old.map((e) => e.id));
      return { key, entries: [...old, ...kept.filter((e) => !known.has(e.id))] };
    });
    return found.length > 0;
  };
  useEffect(() => void bring().catch(() => {}), [key]);
  return { entries, older: () => bring(entries[0]?.at) };
}

export interface Thread {
  id: string; // of the subject, or of an item without one
  count: number;
  at: number;
  sent: boolean; // the last word is the person's
}
const NO_THREADS: Thread[] = [];

// The conversations about what is in a category, the latest first.
export function useThreads(wsId: string, id: string | undefined, area: string | undefined): Thread[] {
  const key = `${wsId}/${id}/${area}`;
  const said = useEntries(wsId).filter((e) => (e.kind === 'prompt' || e.kind === 'output') && topicsOf(e).length).length;
  // Moving an item to another subject takes along what was said about it.
  const items = useWorkspace(wsId)?.areas.items;
  const places = useMemo(() => (items ?? []).filter((i) => i.area === area).map((i) => `${i.id}${i.subject ?? ''}`).join(), [items, area]);
  const [found, setFound] = useState({ key, list: NO_THREADS });
  useEffect(() => {
    if (!id || !area) return;
    let on = true;
    api<Thread[]>('GET', `/workspaces/${wsId}/agents/${id}/threads?area=${area}`).then(
      (list) => on && setFound({ key, list }),
      () => {},
    );
    return () => void (on = false);
  }, [key, said, places]);
  return found.key === key ? found.list : NO_THREADS;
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
  think: (wsId: string, id: string, level: Level) => tell('think')(wsId, id, { level }),
  models: tell('models'),
  apps: (wsId: string, id: string, app: string, on: boolean) => tell('apps')(wsId, id, { app, on }),
  reopen: tell('reopen'),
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
  seen: (wsId: string, id: string, items?: string[]) => conn.send({ t: 'area:seen', wsId, id, items }),
  move: (wsId: string, id: string, name: string) => conn.send({ t: 'area:subject', wsId, id, name }),
  rename: (wsId: string, subject: string, name: string) => conn.send({ t: 'area:subject-rename', wsId, id: subject, name }),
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
export const organize = (wsId: string, area: string) => toLead({ t: 'area:organize', wsId, id: area });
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
