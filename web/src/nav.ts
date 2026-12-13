import { useSyncExternalStore } from 'react';

// Which face of the workspace is showing, shared by every component that can switch it.
export type View = 'canvas' | 'overview' | 'chat';
export type ChatTab = 'conversa' | 'texto';

export interface NavState {
  view: View;
  chatTarget: string; // 'all' or a terminal id
  chatTab: ChatTab;
  maximized: string | null; // terminal shown alone in the overview
  focusRequest: string | null; // node the canvas should center on when it opens
}

const KEY = 'maestro.view';
const VIEWS: View[] = ['canvas', 'overview', 'chat'];

function initialView(): View {
  try {
    const v = localStorage.getItem(KEY) as View | null;
    return v && VIEWS.includes(v) ? v : 'canvas';
  } catch {
    return 'canvas';
  }
}

let state: NavState = { view: initialView(), chatTarget: 'all', chatTab: 'conversa', maximized: null, focusRequest: null };
const listeners = new Set<() => void>();

export function setNav(patch: Partial<NavState>) {
  state = { ...state, ...patch };
  if (patch.view) {
    try {
      localStorage.setItem(KEY, patch.view);
    } catch {
      // Private mode: the view just isn't remembered.
    }
  }
  listeners.forEach((l) => l());
}

export function getNav() {
  return state;
}

export function useNav(): NavState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => state,
  );
}

export const openChat = (id: string, tab: ChatTab = 'conversa') => setNav({ view: 'chat', chatTarget: id, chatTab: tab });
export const openMaximized = (id: string) => setNav({ view: 'overview', maximized: id });
export const showOnCanvas = (id: string) => setNav({ view: 'canvas', focusRequest: id });
