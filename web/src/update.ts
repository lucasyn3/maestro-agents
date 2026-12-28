import { useEffect, useState } from 'react';
import news from '../../server/novidades.json';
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

// What changed in each version, the newest (this one) first.
export const NEWS: { version: string; date: string; title: string; items: string[] }[] = news;
const READ = 'maestro.novidades';
const readers = new Set<(fresh: boolean) => void>();
export function sawNews() {
  remember(READ, NEWS[0].version);
  readers.forEach((tell) => tell(false));
}
// Whether this version has news the person did not open yet. For who has just arrived, everything is new: no mark.
export function useFreshNews() {
  const [fresh, setFresh] = useState(() => recall(READ) !== NEWS[0].version);
  const settled = useStore((s) => (s.projects ?? []).length > 0);
  useEffect(() => {
    readers.add(setFresh);
    return () => void readers.delete(setFresh);
  }, []);
  return fresh && settled;
}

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
    if (going === current.id) toast({ title: 'Maestro atualizado', message: 'Clique para ver o que mudou.', open: () => openDialog({ kind: 'news' }) });
    else toast({ title: 'A atualização não terminou', message: 'O Maestro abriu na versão de antes. Tente de novo pela barra lateral.', tone: 'error' });
  }, [current?.id]);
  useEffect(() => {
    if (isPhone() || state !== 'available' || !next || recall(TOLD) === next.id) return;
    remember(TOLD, next.id);
    notify({ title: 'Atualização nova do Maestro', message: next.version === current?.version ? 'Clique para ver o que mudou.' : `Chegou a versão ${next.version}. Clique para ver o que tem de novo.`, open: () => openDialog({ kind: 'update' }) });
  }, [state, next?.id]);
  useEffect(() => {
    if (state !== 'ready' || !asked) return;
    asked = false;
    if (opensAgain()) restart();
    else if (getNav().dialog?.kind !== 'update') openDialog({ kind: 'update' });
  }, [state]);
}
