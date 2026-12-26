import catalog from '../../server/areas-catalog.json';
import type { AreaItem } from './types';
import type { IconName } from './ui/Icon';

// The ready-made categories (server/areas.mjs).
export interface Area {
  id: string;
  name: string;
  icon: IconName;
  kind: 'review' | 'todo' | 'library';
  hint: string;
}

export const AREAS = catalog as Area[];
export const areaOf = (id: string | null) => AREAS.find((a) => a.id === id) ?? null;

export const STATE_LABEL: Record<AreaItem['state'], string> = { pending: 'Para avaliar', approved: 'Aprovado', change: 'Ajuste pedido', refused: 'Recusado', done: 'Feito' };

// "2026-12-24 15:00" as a person would say it.
export function dueLabel(due: string) {
  const [day, time] = due.split(' ');
  const [y, m, d] = day.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((date.getTime() - today.getTime()) / 86_400_000);
  const name = days === 0 ? 'hoje' : days === 1 ? 'amanhã' : days === -1 ? 'ontem' : date.toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
  return { text: time ? `${name}, ${time}` : name, late: days < 0 };
}
