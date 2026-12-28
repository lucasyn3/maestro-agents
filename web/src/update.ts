import { useEffect } from 'react';
import { api, isPhone } from './api';
import { getNav, openDialog, recall, remember } from './nav';
import { tellShell } from './shell';
import { getStore, useStore } from './store';
import type { UpdateStatus } from './types';
import { notify, toast } from './ui/Toasts';

// A new version of Maestro (server/update.mjs): told once, kept at hand in the side bar, and put in place when the
// person says so.
const TOLD = 'maestro.atualizacao.avisada';
const GOING = 'maestro.atualizacao.indo'; // to which version, across the program closing and opening

// The program knows how to close, finish the update and open again. Older ones, and browsers, do not.
export const opensAgain = () => /MaestroAgents\/2/.test(navigator.userAgent);

export const useUpdate = () => useStore((s) => s.update);
export const hasUpdate = (u: UpdateStatus | null) => u !== null && u.state !== 'none' && Boolean(u.next);
export const checkUpdate = () => api<UpdateStatus>('POST', '/update/check');

let asked = false; // from here: only then does it close by itself at the end
export function startUpdate() {
  asked = true;
  void api('POST', '/update/start').catch((e) => toast({ title: 'Não consegui atualizar', message: (e as Error).message, tone: 'error' }));
}
export function restart() {
  const next = getStore().update?.next;
  if (next) remember(GOING, next.id);
  tellShell('update:restart');
}

export function useUpdateNews() {
  const update = useUpdate();
  const { state, next, current } = update ?? {};
  useEffect(() => {
    if (!current) return;
    const going = recall(GOING);
    if (!going) return;
    remember(GOING, '');
    if (going === current.id) toast({ title: 'Maestro atualizado', message: 'Você já está na versão nova.' });
    else toast({ title: 'A atualização não terminou', message: 'O Maestro abriu na versão de antes. Tente de novo pela barra lateral.', tone: 'error' });
  }, [current?.id]);
  useEffect(() => {
    if (isPhone() || state !== 'available' || !next || recall(TOLD) === next.id) return;
    remember(TOLD, next.id);
    notify({ title: 'Atualização nova do Maestro', message: 'Clique para ver e atualizar.', open: () => openDialog({ kind: 'update' }) });
  }, [state, next?.id]);
  useEffect(() => {
    if (state !== 'ready' || !asked) return;
    asked = false;
    if (opensAgain()) restart();
    else if (getNav().dialog?.kind !== 'update') openDialog({ kind: 'update' });
  }, [state]);
}
