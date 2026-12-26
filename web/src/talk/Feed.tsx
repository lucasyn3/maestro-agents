import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { uploadUrl } from '../api';
import { Files } from '../ui/Files';
import { colorOf, plural } from '../agents';
import { friendlyError } from '../texts';
import { dayName, hhmm, sameDay } from '../time';
import type { AgentInfo, ChatEntry } from '../types';
import { CopyButton } from '../ui/controls';
import { refill } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { Markdown } from './Markdown';

type Item = { key: string; day: number } | { key: string; steps: ChatEntry[]; over: boolean } | { key: string; entry: ChatEntry };

const PAGE = 80;

// What the agent says between one step and the next is kept together, apart from its answers.
function arrange(entries: ChatEntry[], team: boolean): Item[] {
  const out: Item[] = [];
  let last = 0;
  for (const e of entries) {
    if (e.kind === 'file' || (team && e.kind === 'step')) continue;
    if (!last || !sameDay(last, e.at)) out.push({ key: `day-${e.id}`, day: e.at });
    last = e.at;
    const prev = out.at(-1)!;
    if (e.kind !== 'step') {
      if ('steps' in prev) prev.over = true;
      out.push({ key: e.id, entry: e });
    } else if ('steps' in prev && prev.steps[0].from === e.from) prev.steps.push(e);
    else out.push({ key: e.id, steps: [e], over: false });
  }
  return out;
}

// ---- pieces ------------------------------------------------------------------------------------------------

const isLong = (text: string, lines: number) => text.length > lines * 90 || text.split('\n').length > lines;

function Long({ children, long }: { children: ReactNode; long: boolean }) {
  const [open, setOpen] = useState(false);
  if (!long) return children;
  return (
    <>
      <div className={open ? '' : 'clipped'}>{children}</div>
      <button className="text-btn" onClick={() => setOpen(!open)}>
        {open ? 'Recolher' : 'Mostrar tudo'}
      </button>
    </>
  );
}

function Trouble({ text }: { text: string }) {
  const known = friendlyError(text);
  return (
    <div className="trouble">
      <Icon name="warning" size={18} />
      <div>
        <strong>{known?.title ?? 'Deu problema'}</strong>
        <p>{known?.help ?? text}</p>
        {known && (
          <details>
            <summary>Ver a mensagem original</summary>
            <pre>{text}</pre>
          </details>
        )}
      </div>
    </div>
  );
}

function Steps({ steps, over }: { steps: ChatEntry[]; over: boolean }) {
  const [open, setOpen] = useState(false);
  const shown = open ? steps : over ? [] : steps.slice(-1);
  const hidden = steps.length - shown.length;
  return (
    <div className="steps">
      {(hidden > 0 || open) && (
        <button className={`steps-toggle ${open ? 'open' : ''}`} onClick={() => setOpen(!open)}>
          <Icon name="chevron" size={14} />
          {open ? 'Esconder os passos' : over ? plural(hidden, 'passo até a resposta', 'passos até a resposta') : plural(hidden, 'passo antes deste', 'passos antes deste')}
        </button>
      )}
      {shown.map((s) => (
        <div key={s.id} className="step">
          <Markdown text={s.text} />
        </div>
      ))}
    </div>
  );
}

interface Person {
  name: string;
  color: string;
}

const Name = ({ who }: { who: Person }) => (
  <b className="msg-name" style={{ '--who': who.color } as CSSProperties}>
    {who.name}
  </b>
);

const FRAME = /-quadro-\d+\.jpg$/; // taken from a video that is in the message too
const VIA: Record<string, string> = { phone: 'pelo celular', terminal: 'fora do Maestro' };

const Message = memo(function Message({ e, wsId, focus, from, to }: { e: ChatEntry; wsId: string; focus: string | null; from: Person; to: Person }) {
  const { kind, meta, text } = e;
  if (kind === 'system') return meta?.error ? <Trouble text={text} /> : <div className="msg-system">{focus || !e.from ? text : `${from.name}: ${text}`}</div>;
  if (kind === 'keys') return <div className="msg-system">{`${from.name} apertou teclas em ${to.name}`}</div>;

  if (meta?.handoff)
    return (
      <details className="msg-handoff">
        <summary>
          <Icon name="renew" size={15} /> {meta.handoff === 'ask' ? 'Você pediu o resumo desta conversa' : 'Continua a partir do resumo da conversa anterior'}
        </summary>
        <Markdown text={text} />
      </details>
    );

  const sent = [
    ...(meta?.images ?? []).filter((f) => !FRAME.test(f)).map((f) => ({ name: 'Imagem enviada', kind: 'image' as const, url: uploadUrl(wsId, f), download: uploadUrl(wsId, f, true) })),
    ...(meta?.files ?? []).map((f) => ({ ...f, url: uploadUrl(wsId, f.file), download: uploadUrl(wsId, f.file, true) })),
  ];
  const foot = (
    <div className="msg-foot">
      <span>{hhmm(e.at)}</span>
      {meta?.via && VIA[meta.via] && <span>{VIA[meta.via]}</span>}
      {meta?.partial && <span>resposta incompleta</span>}
      {text && <CopyButton text={text} />}
      {text && focus && kind === 'prompt' && (
        <button className="quiet-btn" title="Editar e mandar de novo" onClick={() => refill(focus, text)}>
          <Icon name="compose" size={14} />
        </button>
      )}
    </div>
  );

  // What came in: from the person, from a routine or, in the conversation of one agent, from another.
  if (kind === 'prompt' || kind === 'routine' || (kind === 'ask' && e.to === focus)) {
    return (
      <div className={`msg mine ${kind}`}>
        {kind === 'ask' && (
          <div className="msg-label">
            <Name who={from} /> pediu
          </div>
        )}
        {kind === 'routine' && <div className="msg-label">Rotina “{meta?.routine}”</div>}
        {!focus && (
          <div className="msg-label">
            para <Name who={to} />
          </div>
        )}
        <Files files={sent} />
        {text && (
          <div className="bubble">
            <Long long={isLong(text, 14)}>
              <div className="plain">{text}</div>
            </Long>
          </div>
        )}
        {foot}
      </div>
    );
  }

  const body = meta?.error ? <Trouble text={text} /> : meta?.md || kind !== 'output' ? <Markdown text={text} /> : <pre className="raw">{text}</pre>;

  // An answer of the agent whose conversation this is.
  if (kind === 'output' && (!e.to || e.from === focus)) {
    return (
      <div className="msg theirs">
        {(!focus || e.to) && (
          <div className="msg-label">
            <Name who={from} />
            {e.to && <span>para {to.name}</span>}
          </div>
        )}
        {meta?.md ? body : <Long long={isLong(text, 30)}>{body}</Long>}
        {foot}
      </div>
    );
  }

  // Between agents.
  return (
    <div className="msg relay">
      <div className="msg-label">
        <Name who={from} /> <Icon name="arrow" size={13} /> <Name who={to} />
      </div>
      <Long long={isLong(text, 10)}>{body}</Long>
      {foot}
    </div>
  );
});

// ---- the feed ----------------------------------------------------------------------------------------------

interface Props {
  wsId: string;
  entries: ChatEntry[]; // in order
  agents: AgentInfo[]; // of the project
  focus: string | null; // whose conversation this is; null: everyone's
  mark?: string; // the message to show, instead of the end
  older?: () => Promise<boolean>; // brings what came before; false when there is nothing else
  children?: ReactNode; // what comes after the last message
}

// The messages, always at the latest one unless the person scrolled up to read. Older ones appear as they
// scroll, first the ones already here and then the ones on the server.
export function Feed({ wsId, entries, agents, focus, mark, older, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const stick = useRef(!mark);
  const top = useRef(0);
  const fromEnd = useRef<number | null>(null); // where to stay while messages come in on top
  const loading = useRef(false);
  const [away, setAway] = useState(false);
  const [first, setFirst] = useState<string | null>(null); // the oldest message shown; null: the latest page
  const [done, setDone] = useState(!older);

  const found = first ? entries.findIndex((e) => e.id === first) : -1;
  const start = found >= 0 ? found : Math.max(0, entries.length - PAGE);
  const items = useMemo(() => arrange(entries.slice(start), !focus), [entries, start, focus]);

  const signature = agents.map((a) => `${a.id}|${a.name}|${colorOf(a)}`).join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const people = useMemo(() => new Map(agents.map((a) => [a.id, { name: a.name, color: colorOf(a) }])), [signature]);
  const gone = useMemo(() => new Map<string, Person>(), []);
  const person = (id: string | null, name: string | null): Person => {
    const key = id ?? '';
    if (people.has(key)) return people.get(key)!;
    if (!gone.has(key)) gone.set(key, { name: name ?? 'Agente removido', color: '#7a7a8c' });
    return gone.get(key)!;
  };

  const toEnd = () => {
    stick.current = true;
    setAway(false);
    box.current!.scrollTop = box.current!.scrollHeight;
  };

  const latest = useRef({ entries, start });
  latest.current = { entries, start };

  const showOlder = async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      if (latest.current.start === 0) {
        if (done) return;
        const top = latest.current.entries[0];
        if (top) setFirst(top.id);
        if (!(await older!().catch(() => false))) return setDone(true);
        await new Promise(requestAnimationFrame);
      }
      const { entries: all, start: at } = latest.current;
      const el = box.current;
      if (!el || !at) return;
      fromEnd.current = el.scrollHeight - el.scrollTop;
      setFirst(all[Math.max(0, at - PAGE)].id);
    } finally {
      loading.current = false;
    }
  };

  const onScroll = () => {
    const el = box.current!;
    // Only going up leaves the end: when it is further away because something grew, such as an image, it is followed.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) stick.current = true;
    else if (el.scrollTop < top.current - 1) stick.current = false;
    top.current = el.scrollTop;
    setAway(!stick.current);
    // New messages must not push out the ones being read.
    if (!stick.current && !first && entries[start]) setFirst(entries[start].id);
    if (el.scrollTop < 200) void showOlder();
  };

  useLayoutEffect(() => {
    const el = box.current!;
    if (fromEnd.current !== null) el.scrollTop = el.scrollHeight - fromEnd.current;
    fromEnd.current = null;
  }, [start]);

  useLayoutEffect(() => {
    if (mark) box.current!.querySelector(`[data-id="${CSS.escape(mark)}"]`)?.scrollIntoView({ block: 'center' });
  }, [mark]);

  // What the person has just sent is always shown, wherever they were reading.
  const newest = entries.at(-1);
  const sentNow = newest?.kind === 'prompt' && Date.now() - newest.at < 5000 ? newest.id : null;
  useLayoutEffect(() => {
    if (sentNow && !mark) toEnd();
  }, [sentNow, mark]);

  useLayoutEffect(() => {
    const el = box.current!;
    const follow = () => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="feed">
      <div className="feed-scroll" ref={box} onScroll={onScroll}>
        <div className="feed-inner" ref={inner}>
          {items.map((item) =>
            'day' in item ? (
              <div key={item.key} className="msg-day">
                {dayName(item.day)}
              </div>
            ) : 'steps' in item ? (
              <Steps key={item.key} steps={item.steps} over={item.over} />
            ) : (
              <div key={item.key} data-id={item.key} className={`msg-row ${item.key === mark ? 'marked' : ''}`}>
                <Message e={item.entry} wsId={wsId} focus={focus} from={person(item.entry.from, item.entry.fromName)} to={person(item.entry.to, item.entry.toName)} />
              </div>
            ),
          )}
          {children}
        </div>
      </div>
      {away && (
        <button className="jump-btn" onClick={toEnd}>
          <Icon name="down" size={14} /> Ir para o fim
        </button>
      )}
    </div>
  );
}
