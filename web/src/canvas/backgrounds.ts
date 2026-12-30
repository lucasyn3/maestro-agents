import { useSyncExternalStore } from 'react';
import { recall, remember } from '../nav';

// What is behind the team on the canvas. The colors are in canvas.css, by `data-bg`; a light one keeps the ropes
// and the texts readable even when the rest of Maestro is dark, and the other way around. The choice belongs to
// the device, like the theme.
export type Pattern = 'dots' | 'squares' | 'plain';
export const BACKGROUNDS = [
  { id: 'tema', name: 'Do tema', pattern: 'dots' },
  { id: 'branco', name: 'Branco', pattern: 'squares' },
  { id: 'preto', name: 'Preto', pattern: 'squares' },
  { id: 'grafite', name: 'Grafite', pattern: 'squares' },
  { id: 'planta', name: 'Planta baixa', pattern: 'squares' },
  { id: 'ceu', name: 'Céu', pattern: 'plain' },
  { id: 'entardecer', name: 'Entardecer', pattern: 'plain' },
  { id: 'menta', name: 'Menta', pattern: 'plain' },
  { id: 'lavanda', name: 'Lavanda', pattern: 'plain' },
  { id: 'noite', name: 'Noite', pattern: 'plain' },
  { id: 'aurora', name: 'Aurora', pattern: 'plain' },
  { id: 'brasa', name: 'Brasa', pattern: 'plain' },
] as const satisfies { id: string; name: string; pattern: Pattern }[];
export type BackgroundId = (typeof BACKGROUNDS)[number]['id'];

export interface Backdrop {
  id: BackgroundId;
  pattern: Pattern;
}

// Each one comes with the drawing that suits it, which can be changed afterwards.
export const chosen = (id: BackgroundId): Backdrop => ({ id, pattern: BACKGROUNDS.find((b) => b.id === id)!.pattern });

function kept(key: string) {
  const listeners = new Set<() => void>();
  const read = (): Backdrop | null => {
    const [id, pattern] = (recall(key) ?? '').split(' ');
    const known = BACKGROUNDS.find((b) => b.id === id);
    if (!known) return null;
    return { id: known.id, pattern: pattern === 'dots' || pattern === 'squares' || pattern === 'plain' ? pattern : known.pattern };
  };
  let current = read();
  return {
    set: (next: Backdrop | null) => {
      current = next;
      remember(key, next ? `${next.id} ${next.pattern}` : '');
      listeners.forEach((l) => l());
    },
    use: () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), () => current),
  };
}

const canvas = kept('maestro.fundo');
const map = kept('maestro.mapa-fundo');
const THEME = chosen('tema');

export const setBackdrop = canvas.set;
export const useBackdrop = () => canvas.use() ?? THEME;
// The miniature of the team: null is the same as the canvas.
export const setMapBackdrop = map.set;
export const useMapBackdrop = map.use;
