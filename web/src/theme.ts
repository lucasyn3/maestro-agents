import { useSyncExternalStore } from 'react';
import { recall, remember } from './nav';
import { tellShell } from './shell';

// The two looks of Maestro. The choice belongs to the device: a phone may differ from the computer.
export type Theme = 'dark' | 'light';
const KEY = 'maestro.tema'; // also read by public/tema.js, so that the page does not start in the wrong color
const listeners = new Set<() => void>();

export const currentTheme = (): Theme => (recall(KEY) === 'light' ? 'light' : 'dark');

export function applyTheme() {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#fbf8f1' : '#232220');
  tellShell(`theme:${theme}`);
}

export function setTheme(theme: Theme) {
  if (theme === currentTheme()) return;
  remember(KEY, theme);
  const change = () => {
    applyTheme();
    listeners.forEach((l) => l());
  };
  if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(change);
  else change();
}

// A stroke picked on the dark canvas, darkened enough to be seen on the light one.
export const inkOf = (color: string) => `light-dark(color-mix(in srgb, ${color} 58%, #2a1f10), ${color})`;

export const useTheme = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), currentTheme);
