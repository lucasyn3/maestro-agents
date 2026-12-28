import { useEffect, useRef, type ReactNode } from 'react';
import { itemFileUrl } from '../api';
import type { Area } from '../areas';
import { setNav } from '../nav';
import { askLead, useProject, useTalkAbout, useThreads, useWorkspace } from '../store';
import type { AreaItem, Subject } from '../types';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { Conversation } from './Conversation';

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

// What the next message is about, over the box where it is written.
function About({ wsId, item, thread }: { wsId: string; item: AreaItem; thread: TopicThread | null }) {
  const picture = item.files.findIndex((f) => IMAGE.test(f));
  return (
    <div className="topic-item">
      {picture >= 0 && <img src={itemFileUrl(wsId, item.id, picture)} alt="" />}
      <span>
        <small>Falando de</small>
        <b title={item.title}>{item.title}</b>
      </span>
      <button className="icon-btn" title={thread?.subject ? `Falar de ${thread.name} em geral` : 'Falar da categoria toda'} onClick={() => setNav({ topic: thread?.subject ? { subject: thread.subject } : {} })}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

// What a conversation beside a category is about: a subject or an item without one.
export interface TopicThread {
  id: string;
  name: string;
  subject: string | null;
}

export function threadFor(areas: { subjects: Subject[]; items: AreaItem[] }, topic: { subject?: string; item?: string } | null): TopicThread | null {
  const item = topic?.item && areas.items.find((i) => i.id === topic.item);
  const id = item ? item.subject : topic?.subject;
  const subject = id && areas.subjects.find((s) => s.id === id || s.was?.includes(id));
  if (subject) return { id: subject.id, name: subject.name, subject: subject.id };
  return item ? { id: item.id, name: item.title, subject: null } : null;
}

// Each subject has its conversation here, to go back to at any time.
function Threads({ wsId, lead, area, thread }: { wsId: string; lead: string; area: Area; thread: TopicThread | null }) {
  const threads = useThreads(wsId, lead, area.id);
  const areas = useWorkspace(wsId)?.areas;
  const known = areas ? threads.flatMap((t) => threadFor(areas, t.id.startsWith('as-') ? { subject: t.id } : { item: t.id }) ?? []) : [];
  const list = thread && !known.some((t) => t.id === thread.id) ? [thread, ...known] : known;
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    strip.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // gives a promise in newer browsers: not for the effect to return
  }, [thread?.id, list.length]);
  if (!list.length) return null;
  return (
    <div className="topic-tabs" role="tablist" aria-label="Assuntos" ref={strip}>
      <button role="tab" aria-selected={!thread} className={thread ? '' : 'on'} onClick={() => setNav({ topic: {} })}>
        Tudo
      </button>
      {list.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === thread?.id} className={t.id === thread?.id ? 'on' : ''} title={t.name} onClick={() => setNav({ topic: t.subject ? { subject: t.subject } : { item: t.id }, item: t.subject ? null : t.id })}>
          {t.name}
        </button>
      ))}
    </div>
  );
}

interface Talk {
  wsId: string;
  area: Area;
  thread: TopicThread | null; // null: everything about the category
  item: AreaItem | null; // what the next message is about
}

function LeadTalk({ wsId, area, thread, lead, ...box }: Omit<Talk, 'item'> & { lead: string; box: string; over: ReactNode; hello: ReactNode; send: (text: string, files: string[]) => void }) {
  const { entries, older } = useTalkAbout(wsId, lead, area.id, thread?.id);
  return <Conversation wsId={wsId} id={lead} topic={{ area: area.id, entries, older, ...box }} onTerminal={() => setNav({ agent: lead, view: 'talk', side: 'live' })} />;
}

// The conversation about one category, or about one subject of it: the same Maestro, but only what was said about that.
export function TopicTalk({ wsId, area, thread, item }: Talk) {
  const lead = useProject(wsId)?.agents.find((a) => a.maestro);
  const snapshot = useWorkspace(wsId)?.snapshot;
  const about = { area: area.id, subject: thread?.subject ?? undefined, item: item?.id };
  const box = [wsId, area.id, ...(thread ? [thread.id] : [])].join('/');
  const over = item && <About wsId={wsId} item={item} thread={thread} />;
  const send = (text: string, files: string[]) => void askLead(wsId, text, files, about);
  const hello = (
    <div className="topic-hello">
      {thread ? (
        <p>Ainda não há conversa sobre “{thread.name}”. O que você escrever aqui fica guardado neste assunto, para rever quando quiser.</p>
      ) : (
        <>
          <p>Aqui você fala só sobre o que está em {area.name}. Pergunte, compare ou peça mudanças sem misturar com a conversa principal.</p>
          <p className="muted">{area.kind === 'review' ? 'Para falar de um item ou de um assunto, clique em Conversar nele.' : 'Para falar de um item, clique no balão ao lado do nome dele. Cada assunto também tem a sua conversa.'}</p>
        </>
      )}
    </div>
  );
  if (lead)
    return (
      <>
        <Threads wsId={wsId} lead={lead.id} area={area} thread={thread} />
        <LeadTalk key={box} wsId={wsId} area={area} thread={thread} lead={lead.id} box={box} over={over} hello={hello} send={send} />
      </>
    );
  return (
    <div className="conversation">
      <div className="feed">
        <div className="feed-scroll">{hello}</div>
      </div>
      <div className="dock">
        {over}
        <Composer id={box} wsId={wsId} snapshot={snapshot} variant="inline" placeholder={`Mensagem sobre ${area.name}…`} onSend={send} />
      </div>
    </div>
  );
}
