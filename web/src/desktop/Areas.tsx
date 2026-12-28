import { useEffect, useRef, useState } from 'react';
import { AREAS, STATE_LABEL, areaOf, dueLabel, type Area } from '../areas';
import { itemFileUrl } from '../api';
import { plural } from '../agents';
import { startLead } from '../home/lead';
import { go, openAgent, setNav, useNav } from '../nav';
import { area as act, tellDecisions, useProject, useWorkspace } from '../store';
import { Conversation } from '../talk/Conversation';
import { Markdown } from '../talk/Markdown';
import { TopicTalk } from '../talk/TopicTalk';
import { useNow, when } from '../time';
import type { AgentInfo, AreaItem } from '../types';
import { Avatar } from '../ui/Avatar';
import { CopyButton } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Files } from '../ui/Files';
import { ask } from '../ui/Confirm';
import { Divider, MIDDLE, share, useSaved, useWidth } from './beside';

const LONG = 900;
const fileKind = (name: string) => (/\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(name) ? 'image' : /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba)$/i.test(name) ? 'audio' : /\.(mp4|mov|webm|m4v)$/i.test(name) ? 'video' : 'file');

function Item({ wsId, item: i, kind, isNew, marked, talking, onTalk, now }: { wsId: string; item: AreaItem; kind: Area['kind']; isNew: boolean; marked: boolean; talking: boolean; onTalk: () => void; now: number }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null); // what to change, while it is being written
  const long = i.text.length > LONG || i.text.split('\n').length > 16;
  const due = i.due ? dueLabel(i.due) : null;
  const decided = i.state !== 'pending';
  const decide = (state: AreaItem['state'], text = '') => act.decide(wsId, i.id, state, text);
  const remove = async () => {
    if (await ask({ title: 'Apagar este item?', text: i.title, yes: 'Apagar', danger: true })) act.remove(wsId, i.id);
  };
  const files = i.files.map((name, n) => ({ name: name.split('/').at(-1)!, kind: fileKind(name) as 'image' | 'audio' | 'video' | 'file', url: itemFileUrl(wsId, i.id, n), download: itemFileUrl(wsId, i.id, n, true) }));

  // Pictures and video come before what is said about them.
  const visual = files.some((f) => f.kind === 'image' || f.kind === 'video');
  const shownFiles = <Files files={files} large={kind !== 'todo'} />;

  return (
    <article data-id={i.id} className={`item is-${i.state} ${marked ? 'marked' : ''} ${talking ? 'talking' : ''}`}>
      <header>
        {kind === 'todo' && (
          <button className={`item-check ${i.state === 'done' ? 'on' : ''}`} role="checkbox" aria-checked={i.state === 'done'} title={i.state === 'done' ? 'Reabrir' : 'Marcar como feito'} onClick={() => decide(i.state === 'done' ? 'pending' : 'done')}>
            {i.state === 'done' && <Icon name="check" size={13} />}
          </button>
        )}
        <div className="item-title">
          <h3>{i.title}</h3>
          <p>
            {isNew && <span className="item-new">Novo</span>}
            {due && <span className={due.late && !decided ? 'late' : 'due'}>{due.text}</span>}
            <span>{i.fromName ? `${i.fromName}, ${when(i.updatedAt, now)}` : when(i.updatedAt, now)}</span>
          </p>
        </div>
        {kind === 'review' && decided && <span className={`item-state is-${i.state}`}>{STATE_LABEL[i.state]}</span>}
        {kind !== 'review' && (
          <button className="icon-btn" title="Conversar sobre isto" onClick={onTalk}>
            <Icon name="chat" size={15} />
          </button>
        )}
        {i.text && <CopyButton text={i.text} className="icon-btn" />}
        <button className="icon-btn" title="Apagar" onClick={remove}>
          <Icon name="trash" size={15} />
        </button>
      </header>
      {visual && shownFiles}
      {i.text && (
        <>
          <div className={long && !open ? 'clipped' : ''}>
            <Markdown text={i.text} />
          </div>
          {long && (
            <button className="text-btn" onClick={() => setOpen(!open)}>
              {open ? 'Recolher' : 'Mostrar tudo'}
            </button>
          )}
        </>
      )}
      {!visual && shownFiles}
      {i.note && note === null && <p className="item-note">Você disse: {i.note}</p>}
      {kind === 'review' &&
        (note !== null ? (
          <form
            className="item-change"
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) return;
              decide('change', note);
              setNote(null);
            }}
          >
            <textarea autoFocus rows={2} value={note} placeholder="O que precisa mudar?" aria-label="O que precisa mudar?" onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn small ghost" onClick={() => setNote(null)}>
              Cancelar
            </button>
            <button className="btn small primary" disabled={!note.trim()}>
              Pedir o ajuste
            </button>
          </form>
        ) : (
          <footer>
            {decided ? (
              <>
                {i.state === 'approved' && i.text && <CopyButton text={i.text} label="Copiar para usar" className="btn small" />}
                <button className="btn small ghost" onClick={() => decide('pending')}>
                  Mudar a decisão
                </button>
              </>
            ) : (
              <>
                <button className="btn small primary" onClick={() => decide('approved')}>
                  <Icon name="check" size={14} /> Aprovar
                </button>
                <button className="btn small" onClick={() => setNote('')}>
                  Pedir ajuste
                </button>
                <button className="btn small ghost" onClick={() => decide('refused')}>
                  Recusar
                </button>
              </>
            )}
            <button className="btn small ghost item-talk" title="Perguntar ou combinar algo sobre este item, sem decidir ainda" onClick={onTalk}>
              <Icon name="chat" size={14} /> Conversar
            </button>
          </footer>
        ))}
    </article>
  );
}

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
  return { current, item };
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
  const { current, item } = useOpenArea(wsId);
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
    if (item) topicPanel.current?.querySelector('textarea')?.focus();
  }, [item?.id]);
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
          {room.middle && <Areas wsId={wsId} onTalk={(id) => setNav({ area: current?.id ?? null, topic: { item: id } })} onLead={room.left === null ? showLead : undefined} onTold={showLead} />}
          {room.right !== null && current && (
            <>
              {room.middle && <Divider side="right" width={room.right} label="Largura da conversa sobre a categoria" onChange={drag(setTopicWidth, room.left, setLeadWidth)} onReset={() => setTopicWidth(TOPIC)} />}
              <section ref={topicPanel} className="beside-panel" style={{ width: room.right }} aria-label={`Conversa sobre ${current.name}`}>
                <header>
                  <Icon name={current.icon} size={17} />
                  <h2>Conversa sobre {current.name}</h2>
                  <button className="icon-btn" title="Fechar esta conversa" onClick={() => setNav({ topic: null })}>
                    <Icon name="close" size={16} />
                  </button>
                </header>
                <TopicTalk key={current.id} wsId={wsId} area={current} item={item} />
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
  onTalk?: (item?: string) => void; // opens the conversation about the category
  onLead?: () => void; // shows the Maestro; given while it is not on the screen
  onTold?: () => void; // the decisions were sent; without it, the Maestro's conversation opens
}

// The categories: what the agents left for the person, sorted by what it is. The ones with something in them are
// listed first; the others wait below, switched off, until an agent or the person uses them.
export function Areas({ wsId, onTalk = (item) => go({ topic: { item } }), onLead, onTold }: Props) {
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
  const open = (area: string) => setNav({ area, item: null, topic: nav.topic && {} });
  const mine = (workspace?.areas.items ?? []).filter((i) => i.area === id);
  for (const i of mine) if (i.fresh) fresh.current.add(i.id);
  const unseen = mine.some((i) => i.fresh);
  useEffect(() => {
    if (id && unseen) act.seen(wsId, id);
  }, [wsId, id, unseen]);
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
    const agent = await tellDecisions(wsId);
    setSending(false);
    if (onTold) onTold();
    else openAgent(wsId, agent);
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
                    <button className="btn small" title={`Conversar só sobre ${current.name}`} onClick={() => onTalk()}>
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
                {untold.length > 0 && (
                  <div className="areas-tell">
                    <span>{untold.length === 1 ? 'O Maestro ainda não sabe da sua decisão. Avise para ele seguir.' : 'O Maestro ainda não sabe das suas decisões. Avise para ele seguir.'}</span>
                    <button className="btn small primary" disabled={sending} onClick={() => void tell()}>
                      <Icon name="send" size={14} /> {plural(untold.length, 'Enviar decisão', 'Enviar decisões').replace(/^(\d+) Enviar/, 'Enviar $1')}
                    </button>
                  </div>
                )}
                {current.kind === 'todo' && <NewTask key={current.id} wsId={wsId} area={current} />}
                {current.kind !== 'library' && over.length > 0 && (
                  <div className="areas-filter">
                    <button className={decided ? '' : 'on'} onClick={() => setDecided(false)}>
                      {current.kind === 'todo' ? 'A fazer' : 'Para avaliar'} ({waiting.length})
                    </button>
                    <button className={decided ? 'on' : ''} onClick={() => setDecided(true)}>
                      {current.kind === 'todo' ? 'Feitas' : 'Já avaliadas'} ({over.length})
                    </button>
                  </div>
                )}
                {shown.map((i) => (
                  <Item key={i.id} wsId={wsId} item={i} kind={current.kind} isNew={fresh.current.has(i.id)} marked={i.id === nav.item} talking={i.id === nav.topic?.item} onTalk={() => onTalk(i.id)} now={now} />
                ))}
                {!shown.length && <p className="muted areas-none">{mine.length ? 'Nada esperando por você aqui.' : 'Ainda não há nada aqui. Peça ao Maestro na conversa, com as suas palavras.'}</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
