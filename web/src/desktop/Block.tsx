import { useEffect, useRef, useState } from 'react';
import { plural } from '../agents';
import { itemFileUrl } from '../api';
import { STATE_LABEL, type Area } from '../areas';
import { getNav, setNav, useNav } from '../nav';
import { area as act, type Thread } from '../store';
import { when } from '../time';
import type { AreaItem, Subject } from '../types';
import { Icon } from '../ui/Icon';
import { Item, fileKind } from './Item';

export interface Group {
  id: string;
  name: string;
  subject: string | null; // null: the ones without a subject
  now: AreaItem[]; // what waits for the person (or for the Maestro to be told) or, in a category that only keeps things, what is new
  before: AreaItem[]; // the earlier rounds
}

const latest = (a: AreaItem, b: AreaItem) => b.updatedAt - a.updatedAt;
const byDate = (a: AreaItem, b: AreaItem) => (a.due ?? '9').localeCompare(b.due ?? '9') || latest(a, b);

// The items of a category by subject: first the ones with something waiting, then the latest ones.
export function groupsOf(subjects: Subject[], items: AreaItem[], area: Area): Group[] {
  const make = (id: string, name: string, subject: string | null, mine: AreaItem[]): Group => {
    const sorted = [...mine].sort(area.kind === 'todo' ? byDate : latest);
    const waits = (i: AreaItem) => (area.kind === 'library' ? i.fresh : i.state === 'pending' || !i.told);
    return { id, name, subject, now: sorted.filter(waits), before: sorted.filter((i) => !waits(i)).sort(latest) };
  };
  const age = (g: Group) => Math.max(...[...g.now, ...g.before].map((i) => i.updatedAt));
  const groups = subjects
    .map((s) => make(s.id, s.name, s.id, items.filter((i) => i.subject === s.id)))
    .filter((g) => g.now.length + g.before.length)
    .sort((a, b) => Number(b.now.length > 0) - Number(a.now.length > 0) || age(b) - age(a));
  const loose = items.filter((i) => !subjects.some((s) => s.id === i.subject));
  return loose.length ? [...groups, make(`${area.id}-sem`, 'Sem assunto', null, loose)] : groups;
}

// An earlier round, in one line until it is opened.
function Line({ wsId, item, onOpen, now }: { wsId: string; item: AreaItem; onOpen: () => void; now: number }) {
  const picture = item.files.findIndex((f) => fileKind(f) === 'image');
  return (
    <button className="item-line" data-id={item.id} onClick={onOpen}>
      {picture >= 0 ? <img src={itemFileUrl(wsId, item.id, picture)} alt="" loading="lazy" /> : <Icon name="file" size={16} />}
      <b>{item.title}</b>
      {item.state !== 'pending' && <span className={`item-state is-${item.state}`}>{STATE_LABEL[item.state]}</span>}
      <time>{when(item.updatedAt, now)}</time>
    </button>
  );
}

const opened = new Map<string, boolean>(); // while the page lives, a block stays as the person left it

interface Props {
  wsId: string;
  area: Area;
  group: Group;
  threads: Thread[];
  news: Set<string>;
  onTalk: (about: { subject?: string; item?: string }) => void;
  now: number;
}

// Everything about one subject: what waits for the person on top, the earlier rounds folded, and its conversation.
export function Block({ wsId, area, group: g, threads, news, onTalk, now }: Props) {
  const nav = useNav();
  const all = [...g.now, ...g.before];
  const sought = all.some((i) => i.id === nav.item);
  const place = `${area.id}/${g.id}`; // one subject has a block in each category
  const [open, setOpen] = useState(() => opened.get(place) ?? sought);
  const [past, setPast] = useState(false);
  const [shown, setShown] = useState<string[]>([]); // the earlier ones that are open
  const [kept, setKept] = useState<string[]>([]); // what was new when it was opened stays on top while the person reads
  const [name, setName] = useState<string | null>(null);
  const toggle = (on: boolean) => {
    opened.set(place, on);
    setOpen(on);
    // The conversation beside follows what the person is looking at.
    if (on && g.subject && getNav().topic) setNav({ topic: { subject: g.subject } });
  };
  useEffect(() => {
    if (!sought) return;
    setOpen(true);
    if (g.before.some((i) => i.id === nav.item)) {
      setPast(true);
      setShown((s) => [...s, nav.item!]);
    }
  }, [sought, nav.item]);
  // Shows it once, as soon as it is on the page.
  const box = useRef<HTMLElement>(null);
  const found = useRef<string | null>(null);
  useEffect(() => {
    const it = sought && nav.item !== found.current && box.current?.querySelector(`[data-id="${CSS.escape(nav.item!)}"]`);
    if (it) {
      found.current = nav.item;
      it.scrollIntoView({ block: 'center' });
    } else if (!sought) found.current = null;
  });
  const fresh = open ? all.filter((i) => i.fresh).map((i) => i.id) : [];
  useEffect(() => {
    if (!fresh.length) return;
    if (area.kind === 'library') setKept((k) => [...k, ...fresh]);
    act.seen(wsId, area.id, fresh);
  }, [fresh.join()]);

  const top = area.kind === 'library' ? all.filter((i) => i.fresh || kept.includes(i.id)) : g.now;
  const rest = all.filter((i) => !top.includes(i));
  const thread = threads.find((t) => t.id === g.subject);
  const talking = nav.topic?.subject === g.subject || all.some((i) => i.id === nav.topic?.item);
  const waiting = g.now.filter((i) => area.kind === 'library' || i.state === 'pending').length;
  const about = [waiting > 0 && (area.kind === 'review' ? `${waiting} esperando você` : area.kind === 'todo' ? `${waiting} a fazer` : plural(waiting, 'novo', 'novos')), g.before.length > 0 && (area.kind === 'todo' ? plural(g.before.length, 'feita', 'feitas') : plural(g.before.length, 'anterior', 'anteriores'))].filter(Boolean).join(' · ');
  const card = (i: AreaItem, onFold?: () => void) => (
    <Item key={i.id} wsId={wsId} item={i} kind={area.kind} isNew={news.has(i.id)} marked={i.id === nav.item} talking={i.id === nav.topic?.item} said={g.subject ? 0 : (threads.find((t) => t.id === i.id)?.count ?? 0)} onTalk={() => onTalk({ item: i.id })} onFold={onFold} now={now} />
  );

  return (
    <section ref={box} className={`block ${open ? 'open' : ''} ${talking && g.subject ? 'talking' : ''}`} aria-label={g.name}>
      <header>
        {name !== null ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && name.trim() !== g.name) act.rename(wsId, g.subject!, name);
              setName(null);
            }}
          >
            <input autoFocus value={name} maxLength={80} aria-label="Nome do assunto" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setName(null))} />
            <button className="btn small primary">Salvar</button>
          </form>
        ) : (
          <button className="block-name" aria-expanded={open} onClick={() => toggle(!open)}>
            <Icon name="chevron" size={15} />
            <b>{g.name}</b>
            <span>{about}</span>
          </button>
        )}
        {waiting > 0 && <span className="count">{waiting}</span>}
        {thread?.sent && <span className="block-sent" title="Você falou por último neste assunto">Enviado</span>}
        {g.subject && name === null && (
          <>
            <button className="btn small ghost" title={`Conversa só sobre ${g.name}`} onClick={() => onTalk({ subject: g.subject! })}>
              <Icon name="chat" size={14} /> {thread ? `Conversa (${thread.count})` : 'Conversar'}
            </button>
            <button className="icon-btn" title="Mudar o nome do assunto" onClick={() => setName(g.name)}>
              <Icon name="pen" size={14} />
            </button>
          </>
        )}
      </header>
      {open && (
        <div className="block-body">
          {top.map((i) => card(i))}
          {top.length > 0 && rest.length > 0 && (
            <button className="text-btn" aria-expanded={past} onClick={() => setPast(!past)}>
              {past ? 'Esconder' : 'Ver'} {plural(rest.length, area.kind === 'todo' ? 'feita' : 'anterior', area.kind === 'todo' ? 'feitas' : 'anteriores')}
            </button>
          )}
          {(past || !top.length) && rest.map((i) => (shown.includes(i.id) ? card(i, () => setShown(shown.filter((x) => x !== i.id))) : <Line key={i.id} wsId={wsId} item={i} onOpen={() => setShown([...shown, i.id])} now={now} />))}
        </div>
      )}
    </section>
  );
}
