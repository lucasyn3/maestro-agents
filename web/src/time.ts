import { useEffect, useState } from 'react';

const DAY = 86_400_000;
const midnight = (t: number) => new Date(t).setHours(0, 0, 0, 0);
const daysAgo = (t: number, now: number) => Math.round((midnight(now) - midnight(t)) / DAY);
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const hhmm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

// For lists: "agora", "5 min", "14:20", "ontem", "seg", "12/11".
export function when(t: number, now = Date.now()): string {
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'agora';
  if (min < 60) return `${min} min`;
  const days = daysAgo(t, now);
  if (days <= 0) return hhmm(t);
  if (days === 1) return 'ontem';
  if (days < 7) return new Date(t).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  return new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
}

// The same inside a sentence: "há 5 min", "às 14:20", "ontem às 14:20", "em 12/11".
export function ago(t: number, now = Date.now()): string {
  const min = Math.floor((now - t) / 60_000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  const days = daysAgo(t, now);
  if (days <= 0) return `às ${hhmm(t)}`;
  if (days === 1) return `ontem às ${hhmm(t)}`;
  return `em ${new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}`;
}

// Between the messages of two days: "Hoje", "Ontem", "Quarta-feira, 12 de novembro".
export function dayName(t: number, now = Date.now()): string {
  const days = daysAgo(t, now);
  if (days <= 0) return 'Hoje';
  if (days === 1) return 'Ontem';
  return capital(new Date(t).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }));
}

export const sameDay = (a: number, b: number) => midnight(a) === midnight(b);

// How long something has been going on: "12 s", "4 min", "1 h 05".
export function lasting(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

export function useNow(stepMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), stepMs);
    return () => window.clearInterval(id);
  }, [stepMs]);
  return now;
}
