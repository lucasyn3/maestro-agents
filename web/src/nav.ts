import { useSyncExternalStore } from 'react';
import { conn } from './api';

// Where the person is. It lives in the browser's history, so the back button (and the back gesture of a
// phone) works, and reloading the page comes back to the same place.
export type View = 'talk' | 'areas' | 'grid' | 'canvas' | 'activity';
export type Side = 'off' | 'live' | 'text'; // the terminal next to the conversation: closed, itself, as text
export interface Dialog {
  kind: 'new-project' | 'new-agent' | 'roles' | 'routines' | 'settings' | 'phone' | 'project' | 'agent' | 'past' | 'remote' | 'screen' | 'team' | 'note' | 'handoff' | 'activity' | 'areas' | 'search' | 'found' | 'help' | 'update' | 'news' | 'apps';
  id?: string; // the agent, note, project or message it is about, or the lesson
  agent?: string; // whose conversation the message is in
}

export interface NavState {
  project: string | null; // null: the home screen
  agent: string | null; // whose conversation is open; null: everyone's
  view: View;
  area: string | null; // the category that is open; null: the first with something in it
  item: string | null; // what to show in it
  topic: { subject?: string; item?: string } | null; // the conversation about the open category, maybe about a subject or an item; null: closed
  tab: 'now' | 'projects'; // home of the phone
  dialog: Dialog | null;
  maximized: string | null; // terminal shown alone in the grid
  focus: string | null; // node the canvas should center on when it opens
  side: Side;
}

const KEY = 'maestro.nav';
const LAST = 'maestro.agent.';
export const LAST_PROJECT = 'maestro.projeto';

export function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // private mode
  }
}

export function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered in private mode.
  }
}

const HOME: NavState = { project: null, agent: null, view: 'talk', area: null, item: null, topic: null, tab: 'now', dialog: null, maximized: null, focus: null, side: 'off' };

function initial(): NavState {
  const saved = JSON.parse(recall(KEY) ?? '{}') as Partial<NavState>;
  const here = history.state?.nav as NavState | undefined;
  return { ...HOME, side: saved.side ?? 'off', view: saved.view ?? 'talk', ...here };
}

// Each step of the history knows how many of ours came before it.
const depth = () => (history.state?.depth as number | undefined) ?? 0;
const replace = (nav: NavState) => history.replaceState({ nav, depth: depth() }, '');

let state = initial();
replace(state);
conn.watch(state.project);

const listeners = new Set<() => void>();

function apply(next: NavState) {
  state = next;
  conn.watch(state.project);
  listeners.forEach((l) => l());
}

window.addEventListener('popstate', (e) => apply({ ...HOME, side: state.side, ...(e.state?.nav ?? {}) }));

// Changes something about the current place, without a step to go back to.
export function setNav(patch: Partial<NavState>) {
  const next = { ...state, ...patch };
  replace(next);
  if (patch.side || patch.view) remember(KEY, JSON.stringify({ side: next.side, view: next.view }));
  apply(next);
}

// Goes somewhere else; going back returns here.
export function go(patch: Partial<NavState>) {
  const next = { ...state, dialog: null, maximized: null, focus: null, ...patch };
  if (JSON.stringify(next) === JSON.stringify(state)) return;
  // A dialog that led somewhere is over: going back skips it.
  if (state.dialog) replace(next);
  else history.pushState({ nav: next, depth: depth() + 1 }, '');
  if (patch.view) remember(KEY, JSON.stringify({ side: next.side, view: next.view }));
  if (next.project) remember(LAST_PROJECT, next.project);
  if (next.project && next.agent) remember(LAST + next.project, next.agent);
  apply(next);
}

// The arrow at the top of a phone's screen: where the person came from or, when the page was opened right
// here, what contains it.
export function goBack(up: Partial<NavState>) {
  if (depth() > 0) return history.back();
  const next = { ...state, dialog: null, ...up };
  replace(next);
  apply(next);
}

export const goHome = (tab: NavState['tab'] = 'now') => go({ project: null, agent: null, tab });
export const openAgent = (project: string, agent: string) => go({ project, agent, view: 'talk' });
export const openArea = (project: string, area: string | null, item: string | null = null) => go({ project, area, item, view: 'areas', topic: state.topic && {} });
export const openView = (view: View) => go({ view });
export const lastAgent = (project: string) => recall(LAST + project);

export const openDialog = (dialog: Dialog) => go({ dialog });
// Closing with the button is the same as going back: the dialog leaves no step behind in the history.
export const closeDialog = () => void (state.dialog && history.back());

export const getNav = () => state;

export function useNav(): NavState {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => state,
  );
}
