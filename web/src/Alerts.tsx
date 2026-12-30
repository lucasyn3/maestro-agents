import { useEffect, useRef } from 'react';
import { conn, isPhone } from './api';
import { countOf, everyone, lineOf, needOf, type Need } from './agents';
import { areaOf } from './areas';
import { getNav, go, openAgent, openArea } from './nav';
import { useStore } from './store';
import { isOwn } from './texts';
import type { AgentInfo } from './types';
import { Ring } from './ring';
import { ring, soundChoice, wakeSound } from './sounds';
import { isInView } from './talk/Conversation';
import { notify, toast } from './ui/Toasts';
import { useUpdateNews } from './update';

// The person already has it in front of them.
function inSight(wsId: string, id: string) {
  const nav = getNav();
  if (document.hidden || nav.dialog) return false;
  if (nav.project === wsId && isInView(id)) return true;
  return nav.project === null ? nav.tab === 'now' : nav.project === wsId && nav.agent === id && nav.view === 'talk';
}

const isOwnOf = (a: AgentInfo) => Boolean(a.status.menu && isOwn(a.status.menu));

// Calls the person when an agent starts needing them, and when one finishes while Maestro is out of sight. The
// sound has rules of its own (ring.ts): it is for whoever is not looking at the screen, even with Maestro on it.
export function Alerts() {
  const projects = useStore((s) => s.projects);
  useUpdateNews();
  const before = useRef<Map<string, Need> | null>(null);
  const bell = useRef(new Ring());
  const delivered = useRef<Map<string, number> | null>(null);

  useEffect(wakeSound, []);

  useEffect(() => {
    if (!projects) return;
    const all = everyone(projects);
    const heard = bell.current.look(
      all.map(({ project, agent: a }) => ({ id: a.id, project: project.id, kind: a.kind, need: needOf(a.status), own: isOwnOf(a), status: a.status })),
      soundChoice(),
    );
    if (heard) ring(heard);
    const waiting = countOf(
      all.map((w) => w.agent),
      'attention',
    );
    document.title = waiting ? `(${waiting}) Maestro` : 'Maestro';
    const counts = new Map(projects.flatMap((p) => p.areas.map((c) => [`${p.id}/${c.id}`, c.fresh] as const)));
    const had = delivered.current;
    delivered.current = counts;
    if (had) {
      for (const p of projects) {
        for (const c of p.areas) {
          const more = c.fresh - (had.get(`${p.id}/${c.id}`) ?? 0);
          const nav = getNav();
          if (more <= 0 || (!document.hidden && nav.project === p.id && nav.view === 'areas' && nav.area === c.id)) continue;
          notify({ title: `${areaOf(c.id)!.name}: ${more} ${more === 1 ? 'item novo' : 'itens novos'}`, message: p.name, open: () => openArea(p.id, c.id) });
        }
      }
    }
    const was = before.current;
    before.current = new Map(all.map((w) => [w.agent.id, isOwnOf(w.agent) ? 'ready' : needOf(w.agent.status)]));
    if (!was) return;
    for (const { project, agent: a } of all) {
      const need = needOf(a.status);
      const old = was.get(a.id);
      if (!old || old === need || isOwnOf(a) || inSight(project.id, a.id)) continue;
      const open = () => openAgent(project.id, a.id);
      if (need === 'attention') {
        notify({ title: `${a.name} precisa de você`, message: lineOf(a), tone: 'wait', open });
        if (isPhone()) navigator.vibrate?.(120);
      } else if (old === 'working' && document.hidden && (need === 'unread' || need === 'failed')) {
        notify({ title: need === 'failed' ? `${a.name} teve um problema` : `${a.name} respondeu`, message: lineOf(a), tone: need === 'failed' ? 'error' : 'info', open });
      }
    }
  }, [projects]);

  useEffect(() => {
    const offs = [
      conn.on('error', (m) => toast({ title: 'Não deu certo', message: m.message, tone: 'error' })),
      conn.on('notify', (m) => notify({ title: m.title ?? 'Maestro', message: m.message, open: m.wsId ? () => go({ project: m.wsId }) : undefined })),
    ];
    return () => offs.forEach((off) => off());
  }, []);
  return null;
}
