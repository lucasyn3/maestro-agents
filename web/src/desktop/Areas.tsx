import { useEffect, useRef, useState } from 'react';
import { AREAS, areaOf, type Area } from '../areas';
import { plural } from '../agents';
import { startLead } from '../home/lead';
import { go, openAgent, setNav, useNav } from '../nav';
import { area as act, organize, tellDecisions, useProject, useThreads, useWorkspace } from '../store';
import { Conversation } from '../talk/Conversation';
import { TopicTalk, threadFor } from '../talk/TopicTalk';
import { useNow } from '../time';
import type { AgentInfo, AreaItem } from '../types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { toast } from '../ui/Toasts';
import { Block, groupsOf } from './Block';
import { Item } from './Item';
import { Divider, MIDDLE, share, useSaved, useWidth } from './beside';

function NewTask({ wsId, area }: { wsId: string; area: Area }) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  return (
    <form
      className="item-new-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!title.trim()) return;
        act.add(wsId, area.id, { title, due });
        setTitle('');
        setDue('');
      }}
    >
      <input value={title} placeholder={area.id === 'agenda' ? 'Novo compromisso ou prazo' : 'Nova tarefa'} aria-label="Título" onChange={(e) => setTitle(e.target.value)} />
      <input type="date" value={due} aria-label="Data" onChange={(e) => setDue(e.target.value)} />
      <button className="btn" disabled={!title.trim()}>
        Adicionar
      </button>
    </form>
  );
}

// The category that is open or, before the person picks one, the first with something waiting.
export function useOpenArea(wsId: string) {
  const { area, topic } = useNav();
  const project = useProject(wsId);
  const workspace = useWorkspace(wsId);
  const counts = project?.areas ?? [];
  const current = areaOf(area) ?? areaOf(counts.find((c) => c.pending || c.fresh)?.id ?? counts[0]?.id ?? null);
  const item = (topic?.item && workspace?.areas.items.find((i) => i.id === topic.item && i.area === current?.id)) || null;
  const thread = workspace && current && topic ? threadFor(workspace.areas, topic) : null;
  return { current, item, thread };
}

const MAESTRO = 330;
const TOPIC = 330;

function LeadPanel({ wsId, lead, beside, onClose }: { wsId: string; lead: AgentInfo; beside: string | null; onClose: () => void }) {
  return (
    <>
      <header>
        <Avatar agent={lead} size={26} />
        <h2>{lead.name}</h2>
        <button className="icon-btn" title="Abrir a conversa inteira" onClick={() => openAgent(wsId, lead.id)}>
          <Icon name="maximize" size={15} />
        </button>
        <button className="icon-btn" title={`Esconder a conversa com ${lead.name}`} onClick={onClose}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <Conversation wsId={wsId} id={lead.id} beside={beside} onTerminal={() => (openAgent(wsId, lead.id), setNav({ side: 'live' }))} />
    </>
  );
}

// On the computer, the categories have the Maestro on one side and, on the other, the conversation about what is
// being evaluated. Each as wide as the person wants; what is being evaluated gets the rest.
export function AreasDesk({ wsId }: { wsId: string }) {
  const { topic } = useNav();
  const lead = useProject(wsId)?.agents.find((a) => a.maestro) ?? null;
  const { current, item, thread } = useOpenArea(wsId);
  const box = useRef<HTMLDivElement>(null);
  const total = useWidth(box);
  const [beside, setBeside] = useSaved<string>('maestro.categorias.maestro', 'on');
  const [leadWidth, setLeadWidth] = useSaved<number>('maestro.categorias.maestro.largura', MAESTRO);
  const [topicWidth, setTopicWidth] = useSaved<number>('maestro.categorias.assunto.largura', TOPIC);
  const right = topic && current ? topicWidth : null;
  const room = share(total, beside === 'on' && lead ? leadWidth : null, right);
  // The line stops where the middle would get too small, instead of pushing the panel on the other side.
  const drag = (set: (width: number) => void, other: number | null, setOther: (width: number) => void) => (width: number) => {
    if (other !== null) setOther(other);
    set(Math.min(width, total - MIDDLE - (other ?? 0)));
  };
  const topicPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (thread) topicPanel.current?.querySelector('textarea')?.focus();
  }, [item?.id, thread?.id]);
  const showLead = () => {
    setBeside('on');
    if (!lead) return void startLead(wsId);
    if (share(total, leadWidth, right).left !== null) return;
    if (share(total, leadWidth, null).left === null) return openAgent(wsId, lead.id); // no room beside
    setNav({ topic: null });
  };

  return (
    <div className="beside" ref={box}>
      {total > 0 && (
        <>
          {room.left !== null && lead && (
            <>
              <section className="beside-panel" style={{ width: room.left }} aria-label={`Conversa com ${lead.name}`}>
                <LeadPanel key={lead.id} wsId={wsId} lead={lead} beside={room.right !== null && current ? current.id : null} onClose={() => setBeside('off')} />
              </section>
              <Divider side="left" width={room.left} label={`Largura da conversa com ${lead.name}`} onChange={drag(setLeadWidth, room.right, setTopicWidth)} onReset={() => setLeadWidth(MAESTRO)} />
            </>
          )}
          {room.middle && <Areas wsId={wsId} onTalk={(about) => setNav({ area: current?.id ?? null, topic: about })} onLead={room.left === null ? showLead : undefined} />}
          {room.right !== null && current && (
            <>
              {room.middle && <Divider side="right" width={room.right} label="Largura da conversa sobre a categoria" onChange={drag(setTopicWidth, room.left, setLeadWidth)} onReset={() => setTopicWidth(TOPIC)} />}
              <section ref={topicPanel} className="beside-panel" style={{ width: room.right }} aria-label={`Conversa sobre ${thread?.name ?? current.name}`}>
                <header>
                  <Icon name={current.icon} size={17} />
                  <h2 title={thread?.name}>Conversa sobre {thread?.name ?? current.name}</h2>
                  <button className="icon-btn" title="Fechar esta conversa" onClick={() => setNav({ topic: null })}>
                    <Icon name="close" size={16} />
                  </button>
                </header>
                <TopicTalk key={current.id} wsId={wsId} area={current} thread={thread} item={item} />
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

interface Props {
  wsId: string;
  onTalk?: (about: { subject?: string; item?: string }) => void; // opens the conversation about the category
  onLead?: () => void; // shows the Maestro; given while it is not on the screen
}

// The categories: what the agents left for the person, sorted by what it is. The ones with something in them are
// listed first; the others wait below, switched off, until an agent or the person uses them.
export function Areas({ wsId, onTalk = (topic) => go({ topic }), onLead }: Props) {
  const nav = useNav();
  const project = useProject(wsId);
  const workspace = useWorkspace(wsId);
  const now = useNow(30_000);
  const [decided, setDecided] = useState(false); // showing what was already decided
  const [sending, setSending] = useState(false);
  const fresh = useRef(new Set<string>()); // what was new when the person got here stays marked while they read

  const counts = project?.areas ?? [];
  const { current } = useOpenArea(wsId);
  const id = current?.id;
  const threads = useThreads(wsId, project?.agents.find((a) => a.maestro)?.id, id);
  const open = (area: string) => setNav({ area, item: null, topic: nav.topic && {} });
  const mine = (workspace?.areas.items ?? []).filter((i) => i.area === id);
  for (const i of mine) if (i.fresh) fresh.current.add(i.id);
  const unseen = mine.some((i) => i.fresh);
  // Put together by subject once something in it has one; what is folded away was not seen yet.
  const bySubject = mine.some((i) => i.subject);
  useEffect(() => {
    if (id && unseen && !bySubject) act.seen(wsId, id);
  }, [wsId, id, unseen, bySubject]);
  // Something that was looked for is shown wherever it is.
  const target = mine.find((i) => i.id === nav.item);
  const shelved = Boolean(target && target.state !== 'pending');
  useEffect(() => setDecided(shelved), [id, nav.item, shelved]);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (target) page.current?.querySelector(`[data-id="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'center' });
  }, [target?.id, decided]);

  if (!project || !workspace)
    return (
      <div className="center-note">
        <span className="spinner" />
      </div>
    );

  const on = AREAS.filter((a) => workspace.areas.on.includes(a.id));
  const off = AREAS.filter((a) => !workspace.areas.on.includes(a.id));
  const waiting = mine.filter((i) => i.state === 'pending');
  const over = mine.filter((i) => i.state !== 'pending');
  const byDate = (a: AreaItem, b: AreaItem) => (a.due ?? '9').localeCompare(b.due ?? '9') || b.updatedAt - a.updatedAt;
  const shown = [...(decided ? over : waiting)].sort(current?.kind === 'todo' ? byDate : (a, b) => b.updatedAt - a.updatedAt);
  const untold = workspace.areas.items.filter((i) => !i.told);
  const tell = async () => {
    setSending(true);
    await tellDecisions(wsId);
    setSending(false);
    // The person stays where they are, evaluating.
    const [one] = untold;
    toast({
      title: untold.length === 1 ? 'Decisão enviada ao Maestro' : 'Decisões enviadas ao Maestro',
      message: 'Pode continuar aqui. Clique para ver a conversa.',
      open: () => go({ project: wsId, view: 'areas', area: one.area, item: one.id, topic: untold.length === 1 ? { item: one.id } : one.subject && untold.every((i) => i.subject === one.subject) ? { subject: one.subject } : {} }),
    });
  };
  const loose = mine.filter((i) => !i.subject).length;
  const arrange = async () => {
    await organize(wsId, id!);
    toast({ title: 'Pedido enviado ao Maestro', message: 'Ele vai separar os itens por assunto. Os blocos aparecem aqui sozinhos.' });
  };
  const leadButton = onLead && (
    <button className="btn small" title="Mostrar a conversa com o Maestro ao lado" onClick={onLead}>
      <Icon name="crown" size={15} /> Maestro
    </button>
  );

  return (
    <div className="areas-room">
      <div className="areas">
        <nav className="areas-list" aria-label="Categorias">
          {on.map((a) => {
            const c = counts.find((x) => x.id === a.id);
            return (
              <button key={a.id} className={a === current ? 'on' : ''} aria-current={a === current ? 'page' : undefined} onClick={() => open(a.id)}>
                <Icon name={a.icon} size={16} />
                <span>{a.name}</span>
                {c && (c.pending > 0 || c.fresh > 0) && <span className="count">{c.pending || c.fresh}</span>}
              </button>
            );
          })}
          {off.length > 0 && <p>Apagadas. Acendem sozinhas quando o Maestro precisar delas.</p>}
          {off.map((a) => (
            <button key={a.id} className={`dim ${a === current ? 'on' : ''}`} title={a.hint} onClick={() => open(a.id)}>
              <Icon name={a.icon} size={16} />
              <span>{a.name}</span>
            </button>
          ))}
        </nav>
        <div className="areas-body" ref={page}>
          <div className="areas-inner">
            {!current ? (
              <div className="areas-empty">
                <Icon name="layers" size={30} />
                <h2>Aqui aparece o que o Maestro preparar para você</h2>
                <p>Peça na conversa do seu jeito, por exemplo: “veja estas cinco demandas e me mostre as respostas para eu aprovar”. Ele acende a categoria certa e deixa tudo separado aqui.</p>
                {leadButton}
              </div>
            ) : (
              <>
                <header className="areas-head">
                  <div>
                    <h2>{current.name}</h2>
                    <p>{current.hint}</p>
                  </div>
                  {leadButton}
                  {!nav.topic && (
                    <button className="btn small" title={`Conversar só sobre ${current.name}`} onClick={() => onTalk({})}>
                      <Icon name="chat" size={15} /> Conversar
                    </button>
                  )}
                  {!workspace.areas.on.includes(current.id) ? (
                    <button className="btn small" onClick={() => act.toggle(wsId, current.id, true)}>
                      Acender
                    </button>
                  ) : (
                    !mine.length && (
                      <button className="btn small ghost" onClick={() => act.toggle(wsId, current.id, false)}>
                        Apagar esta categoria
                      </button>
                    )
                  )}
                </header>
                {loose >= 4 && project.agents.some((a) => a.maestro) && (
                  <div className="areas-tip">
                    <span>{bySubject ? `${loose} itens ainda estão sem assunto.` : 'Muita coisa junta? O Maestro separa por assunto, cada um com a sua conversa.'}</span>
                    <button className="btn small" onClick={() => void arrange()}>
                      <Icon name="folder" size={14} /> Organizar por assunto
                    </button>
                  </div>
                )}
                {untold.length > 0 && (
                  <div className="areas-tell">
                    <span>{untold.length === 1 ? 'O Maestro ainda não sabe da sua decisão. Avise para ele seguir.' : 'O Maestro ainda não sabe das suas decisões. Avise para ele seguir.'}</span>
                    <button className="btn small primary" disabled={sending} onClick={() => void tell()}>
                      <Icon name="send" size={14} /> {plural(untold.length, 'Enviar decisão', 'Enviar decisões').replace(/^(\d+) Enviar/, 'Enviar $1')}
                    </button>
                  </div>
                )}
                {current.kind === 'todo' && <NewTask key={current.id} wsId={wsId} area={current} />}
                {!bySubject && current.kind !== 'library' && over.length > 0 && (
                  <div className="areas-filter">
                    <button className={decided ? '' : 'on'} onClick={() => setDecided(false)}>
                      {current.kind === 'todo' ? 'A fazer' : 'Para avaliar'} ({waiting.length})
                    </button>
                    <button className={decided ? 'on' : ''} onClick={() => setDecided(true)}>
                      {current.kind === 'todo' ? 'Feitas' : 'Já avaliadas'} ({over.length})
                    </button>
                  </div>
                )}
                {bySubject
                  ? groupsOf(workspace.areas.subjects, mine, current).map((g) => <Block key={`${current.id}/${g.id}`} wsId={wsId} area={current} group={g} threads={threads} news={fresh.current} onTalk={onTalk} now={now} />)
                  : shown.map((i) => (
                      <Item key={i.id} wsId={wsId} item={i} kind={current.kind} isNew={fresh.current.has(i.id)} marked={i.id === nav.item} talking={i.id === nav.topic?.item} said={threads.find((t) => t.id === i.id)?.count ?? 0} onTalk={() => onTalk({ item: i.id })} now={now} />
                    ))}
                {!bySubject && !shown.length && <p className="muted areas-none">{mine.length ? 'Nada esperando por você aqui.' : 'Ainda não há nada aqui. Peça ao Maestro na conversa, com as suas palavras.'}</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
