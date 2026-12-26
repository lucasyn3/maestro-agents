import { useSyncExternalStore } from 'react';

// Screens too small for the layout of the computer.
const SMALL = window.matchMedia('(max-width: 819px), (max-height: 480px) and (pointer: coarse)');
export const useSmall = () =>
  useSyncExternalStore(
    (l) => (SMALL.addEventListener('change', l), () => SMALL.removeEventListener('change', l)),
    () => SMALL.matches,
  );
