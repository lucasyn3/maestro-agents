import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { colorOf, lineOf, needOf, plural } from '../agents';
import { openAgent, recall, remember } from '../nav';
import { useEntries, useWorkspace } from '../store';
import { hhmm, lasting, useNow, when } from '../time';
import type { AgentInfo, ChatEntry, Project } from '../types';
import { Avatar } from '../ui/Avatar';
import { Segmented } from '../ui/controls';
import { Icon, type IconName } from '../ui/Icon';

const RANGE = 'maestro.periodo';
const RANGES = [
  { id: '30', label: '30 min' },
  { id: '120', label: '2 h' },
  { id: '480', label: '8 h' },
  { id: '1440', label: '24 h' },
];
const MIN = 60_000;

interface Span {
  from: number;
  to: number;
  text: string;
  live: boolean;
}

const asks = (e: ChatEntry) => ['prompt', 'ask', 'routine'].includes(e.kind);

// When an agent was at work: from each message it got to the answer it gave.
function spansOf(a: AgentInfo, entries: ChatEntry[], now: number): Span[] {
  const out: Span[] = [];
  let open: Span | null = null;
  const close = (at: number) => {
    if (open) out.push({ ...open, to: at });
    open = null;
  };
  for (const e of entries) {
    if (asks(e) && e.to === a.id) open ??= { from: e.at, to: e.at, text: e.text, live: false };
    else if (e.from !== a.id) continue;
    else if (e.kind === 'output' || e.kind === 'system') close(e.at);
    else if (open) open.to = e.at;
  }
  const working = ['working', 'attention'].includes(needOf(a.status));
  if (working) out.push({ ...(open ?? { from: a.status.since, text: lineOf(a) }), to: now, live: true });
  else if (open) out.push(open);
  return out;
}

function Lanes({ agents, entries, minutes, now, picked, onPick }: { agents: AgentInfo[]; entries: ChatEntry[]; minutes: number; now: number; picked: string | null; onPick: (id: string | null) => void }) {
  // Starts where the work started, so that a short stretch is not squeezed against the edge.
  const first = entries.find((e) => e.at > now - minutes * MIN)?.at ?? now;
  const start = Math.max(now - minutes * MIN, Math.min(now - 10 * MIN, first - (now - first) * 0.04));
  const at = (t: number) => ((Math.max(start, Math.min(now, t)) - start) / (now - start)) * 100;
  const calls = entries.filter((e) => e.kind === 'ask' && e.at > start && agents.some((a) => a.id === e.from) && agents.some((a) => a.id === e.to));
  const row = (id: string | null) => agents.findIndex((a) => a.id === id);
  return (
    <div className="lanes" style={{ '--lanes': agents.length } as CSSProperties}>
      {agents.map((a) => (
        <div key={a.id} className={`lane ${picked && picked !== a.id ? 'dim' : ''}`}>
          <button className="lane-who" aria-pressed={picked === a.id} title={picked === a.id ? 'Mostrar todos' : `Mostrar só ${a.name}`} onClick={() => onPick(picked === a.id ? null : a.id)}>
            <Avatar agent={a} size={28} />
            <span>
              <b>{a.name}</b>
              <small>{lineOf(a)}</small>
            </span>
          </button>
          <div className="lane-track">
            {spansOf(a, entries, now)
              .filter((s) => s.to > start)
              .map((s) => (
                <span
                  key={s.from}
                  className={`lane-span ${s.live ? needOf(a.status) : ''}`}
                  style={{ '--who': colorOf(a), left: `${at(s.from)}%`, width: `${at(s.to) - at(s.from)}%` } as CSSProperties}
                  title={`${hhmm(s.from)} · ${lasting(s.to - s.from)}\n${s.text.slice(0, 200)}`}
                />
              ))}
          </div>
        </div>
      ))}
      <div className="lane-calls" aria-hidden>
        {calls.map((e) => {
          const [a, b] = [row(e.from), row(e.to)];
          return <span key={e.id} className={a < b ? 'down' : 'up'} title={`${e.fromName} chamou ${e.toName}`} style={{ '--top': Math.min(a, b), '--span': Math.abs(a - b), left: `${at(e.at)}%` } as CSSProperties} />;
        })}
      </div>
      <div className="lane-axis" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <span key={i}>{hhmm(start + ((now - start) * i) / 4)}</span>
        ))}
        <span>agora</span>
      </div>
    </div>
  );
}

const EVENT: Partial<Record<ChatEntry['kind'], { icon: IconName; says: (e: ChatEntry) => string }>> = {
  prompt: { icon: 'chat', says: (e) => `Você pediu a ${e.toName ?? '?'}` },
  routine: { icon: 'clock', says: (e) => `A rotina “${e.meta?.routine ?? ''}” chamou ${e.toName ?? '?'}` },
  ask: { icon: 'arrow', says: (e) => `${e.fromName ?? '?'} chamou ${e.toName ?? '?'}` },
  reply: { icon: 'arrow', says: (e) => `${e.fromName ?? '?'} respondeu a ${e.toName ?? '?'}` },
  output: { icon: 'check', says: (e) => `${e.fromName ?? '?'} terminou` },
  file: { icon: 'file', says: (e) => `${e.fromName ?? '?'} alterou` },
  system: { icon: 'warning', says: (e) => e.fromName ?? 'Maestro' },
};

// The answers that are only the summary for a clean conversation.
function summaries(entries: ChatEntry[]) {
  const asked = new Set<string | null>();
  const out = new Set<string>();
  for (const e of entries) {
    if (e.meta?.handoff === 'ask') asked.add(e.to);
    else if (e.kind === 'output' && asked.delete(e.from)) out.add(e.id);
  }
  return out;
}

const flat = (text: string) => text.replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);

function Files({ entries, agents, now }: { entries: ChatEntry[]; agents: AgentInfo[]; now: number }) {
  const files = new Map<string, { at: number; times: number; who: Set<string> }>();
  for (const e of entries) {
    if (e.kind !== 'file') continue;
    const f = files.get(e.text) ?? { at: 0, times: 0, who: new Set<string>() };
    f.at = Math.max(f.at, e.at);
    f.times++;
    if (e.from) f.who.add(e.from);
    files.set(e.text, f);
  }
  const list = [...files].sort((a, b) => b[1].at - a[1].at).slice(0, 60);
  if (!list.length) return <p className="muted">Nenhum arquivo alterado neste período.</p>;
  return (
    <ul className="file-list">
      {list.map(([name, f]) => {
        const cut = name.lastIndexOf('/') + 1;
        return (
          <li key={name} title={name}>
            <span className="file-name">
              <b>{name.slice(cut)}</b>
              <small>{name.slice(0, cut) || 'na pasta do projeto'}</small>
            </span>
            <span className="file-who">{agents.filter((a) => f.who.has(a.id)).map((a) => <Avatar key={a.id} agent={a} size={20} mark={false} />)}</span>
            <small>
              {plural(f.times, 'vez', 'vezes')} · {when(f.at, now)}
            </small>
          </li>
        );
      })}
    </ul>
  );
}

// How the work is going: when each agent was busy, who called whom, what came out of it.
export function Activity({ project }: { project: Project }) {
  const all = useEntries(project.id);
  const workspace = useWorkspace(project.id);
  const [range, setRange] = useState(() => recall(RANGE) ?? '120');
  const [picked, setPicked] = useState<string | null>(null);
  const now = useNow(range === '30' ? 2000 : 10_000);
  const minutes = Number(range);
  useEffect(() => remember(RANGE, range), [range]);

  const { agents } = project;
  const recent = useMemo(() => all.filter((e) => e.at > now - minutes * MIN), [all, now, minutes]);
  const mine = picked ? recent.filter((e) => e.from === picked || e.to === picked) : recent;
  const events = mine.filter((e) => EVENT[e.kind] && !e.meta?.handoff).slice(-120).reverse();
  const resumes = useMemo(() => summaries(all), [all]);
  const working = agents.filter((a) => needOf(a.status) === 'working').length;
  const waiting = agents.filter((a) => needOf(a.status) === 'attention').length;

  return (
    <div className="activity">
      <div className="activity-inner">
        <div className="activity-head">
          <dl>
            <div>
              <dt>Trabalhando</dt>
              <dd>{working}</dd>
            </div>
            <div className={waiting ? 'attention' : ''}>
              <dt>Esperando você</dt>
              <dd>{waiting}</dd>
            </div>
            <div>
              <dt>Chamadas entre agentes</dt>
              <dd>{recent.filter((e) => e.kind === 'ask').length}</dd>
            </div>
            <div>
              <dt>Arquivos alterados</dt>
              <dd>{new Set(recent.filter((e) => e.kind === 'file').map((e) => e.text)).size}</dd>
            </div>
          </dl>
          <Segmented label="Período" value={range} options={RANGES} onChange={setRange} />
        </div>
        <Lanes agents={agents} entries={all} minutes={minutes} now={now} picked={picked} onPick={setPicked} />
        <div className="activity-lists">
          <section>
            <h2>O que aconteceu</h2>
            {!events.length && <p className="muted">{workspace ? 'Nada neste período.' : 'Carregando…'}</p>}
            <ol className="event-list">
              {events.map((e) => {
                const kind = EVENT[e.kind]!;
                const who = e.kind === 'prompt' || e.kind === 'routine' ? e.to : e.from;
                return (
                  <li key={e.id}>
                    <button className={e.meta?.error ? 'failed' : e.kind} disabled={!who || !agents.some((a) => a.id === who)} onClick={() => openAgent(project.id, who!)}>
                      <Icon name={e.meta?.error ? 'warning' : kind.icon} size={15} />
                      <span>
                        <b>{resumes.has(e.id) ? `${e.fromName ?? '?'} resumiu a conversa` : kind.says(e)}</b> <span>{flat(e.text)}</span>
                      </span>
                      <time>{hhmm(e.at)}</time>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
          <section>
            <h2>Arquivos alterados</h2>
            <Files entries={mine} agents={agents} now={now} />
          </section>
        </div>
      </div>
    </div>
  );
}
