import { useSyncExternalStore } from 'react';
import { conn } from './api';

// One entry of the workspace's conversation log (server/activity.mjs).
export interface ChatEntry {
  id: string;
  at: number;
  kind: 'prompt' | 'ask' | 'reply' | 'output' | 'keys' | 'routine' | 'system';
  from: string | null;
  fromName: string | null;
  to: string | null;
  toName: string | null;
  text: string;
  meta: { routine?: string; partial?: boolean; images?: string[] } | null;
}

interface ChatState {
  wsId: string | null;
  entries: ChatEntry[];
}

const EMPTY: ChatEntry[] = [];
let state: ChatState = { wsId: null, entries: EMPTY };
const listeners = new Set<() => void>();

function publish(next: ChatState) {
  state = next;
  listeners.forEach((l) => l());
}

conn.on('chat:history', (m) => publish({ wsId: m.wsId, entries: m.entries }));
conn.on('chat:entry', (m) => {
  if (m.wsId !== state.wsId) return;
  publish({ wsId: state.wsId, entries: [...state.entries, m.entry].slice(-600) });
});

export function useChat(wsId: string): ChatEntry[] {
  const s = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
  return s.wsId === wsId ? s.entries : EMPTY;
}

// Entries that involve a terminal, as sender or receiver.
export function involves(e: ChatEntry, id: string) {
  return e.from === id || e.to === id;
}
