import { createContext, useContext } from 'react';
import type { Message } from '../api';
import type { AgentStatus, Call, Preset, Role, Snapshot } from '../types';

export type Mode = 'select' | 'hand' | 'connect' | 'draw' | 'erase';

export interface CanvasApi {
  snapshot: Snapshot;
  statuses: Record<string, AgentStatus>;
  roles: Role[];
  presets: Preset[];
  calls: Call[];
  mode: Mode;
  connectFrom: string | null;
  many: boolean; // more than one block picked: they move and go together
  send: (msg: Message) => void;
  focusNode: (id: string) => void;
  startConnect: (id: string) => void;
  removeNode: (id: string) => void;
}

export const CanvasCtx = createContext<CanvasApi | null>(null);

export function useCanvas(): CanvasApi {
  const ctx = useContext(CanvasCtx);
  if (!ctx) throw new Error('useCanvas fora do canvas');
  return ctx;
}

// Names of everything wired to a node, used for @mentions in the composer.
export function connectedNames(snapshot: Snapshot, id: string): string[] {
  const names: string[] = [];
  for (const e of snapshot.edges) {
    const other = e.a === id ? e.b : e.b === id ? e.a : null;
    const node = other ? snapshot.nodes.find((n) => n.id === other) : null;
    if (node) names.push(node.name);
  }
  return names;
}
