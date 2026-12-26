import { useSyncExternalStore } from 'react';
import { recall, remember } from './nav';

// Whether the terminals, the canvas and the numbers are in view. Someone who starts with an empty Maestro only
// sees the conversation and what it delivers, until they switch this on in the settings; whoever already worked
// with the terminals keeps them.
const KEY = 'maestro.avancado';
const listeners = new Set<() => void>();

export const isAdvanced = () => recall(KEY) !== '0';
export function setAdvanced(on: boolean) {
  remember(KEY, on ? '1' : '0');
  listeners.forEach((l) => l());
}
export const startSimple = () => void (recall(KEY) === null && setAdvanced(false));
export const useAdvanced = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), isAdvanced);
