import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ClipboardEvent } from 'react';
import { conn, uploadUrl } from '../api';
import { involves, useChat, type ChatEntry } from '../chat';
import { setNav, useNav } from '../nav';
import type { TerminalModel, WorkspaceState } from '../types';
import { TerminalView } from '../terminal/TerminalView';
import { STATE_LABEL, termAccent, termState } from '../terminal/status';
import { tidyTerminalText } from '../terminal/text';
import { useTerminalText } from '../terminal/useTerminalText';
import { copyText } from '../terminal/clipboard';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { Lightbox } from '../ui/Lightbox';
import { TopBar } from '../ui/ViewSwitch';

const PANEL_KEY = 'maestro.chat.terminal';
const KEYS = [
  { label: '↑', d: '\x1b[A', title: 'Seta para cima (navegar opções)' },
  { label: '↓', d: '\x1b[B', title: 'Seta para baixo (navegar opções)' },
  { label: 'Enter', d: '\r', title: 'Confirmar' },
  { label: 'Esc', d: '\x1b', title: 'Cancelar / interromper o agente' },
  { label: 'Tab', d: '\t', title: 'Tab' },
  { label: '⇧Tab', d: '\x1b[Z', title: 'Shift+Tab (no Claude Code, alterna o modo de permissão)' },
  { label: 'Ctrl+C', d: '\x03', title: 'Interromper o processo' },
];
const KIND_LABEL: Partial<Record<ChatEntry['kind'], string>> = {
  ask: 'via maestro',
  reply: 'resposta (ask back)',
  output: 'saída',
  keys: 'teclas',
  routine: 'rotina',
};

const lastSeen = new Map<string, number>();
const openedAt = Date.now();

// One line for the conversation list.
function preview(e: ChatEntry) {
  const n = e.meta?.images?.length ?? 0;
  const pics = n ? `[${n} ${n === 1 ? 'imagem' : 'imagens'}] ` : '';
  return (pics + e.text.replace(/\s+/g, ' ')).slice(0, 60);
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

function useStored(key: string, fallback: boolean): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(() => {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : v === '1';
    } catch {
      return fallback;
    }
  });
  const set = (v: boolean) => {
    setValue(v);
    try {
      localStorage.setItem(key, v ? '1' : '0');
    } catch {
      // Not remembered in private mode.
    }
  };
  return [value, set];
}

function CopyButton({ text, label = 'Copiar' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="link-btn copy-btn"
      onClick={async () => {
        if (await copyText(text)) {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        }
      }}
    >
      <Icon name="copy" size={12} /> {done ? 'Copiado' : label}
    </button>
  );
}

// ---- conversation -------------------------------------------------------------------------------------------

function Bubble({ e, data, focus }: { e: ChatEntry; data: WorkspaceState; focus: string }) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState<string | null>(null);
  const images = e.meta?.images ?? [];
  const node = (id: string | null) => (id ? (data.snapshot.nodes.find((n) => n.id === id) as TerminalModel | undefined) : undefined);
  const name = (id: string | null, fallback: string | null) => node(id)?.name ?? fallback ?? 'agente removido';
  const color = (id: string | null) => {
    const n = node(id);
    return n?.type === 'terminal' ? termAccent(n, data.presets) : '#64748b';
  };

  if (e.kind === 'system') {
    return <div className="bubble-system">{e.text}</div>;
  }

  const mine = e.kind === 'prompt' || e.kind === 'routine';
  const lines = e.text.split('\n').length;
  const long = lines > 30 || e.text.length > 2400;
  const mono = e.kind === 'output' || e.kind === 'keys';

  let who: string;
  if (e.kind === 'prompt') who = focus === 'all' ? `Você → ${name(e.to, e.toName)}` : 'Você';
  else if (e.kind === 'routine') who = `Rotina “${e.meta?.routine ?? ''}” → ${name(e.to, e.toName)}`;
  else if (e.to) who = `${name(e.from, e.fromName)} → ${name(e.to, e.toName)}`;
  else who = name(e.from, e.fromName);

  return (
    <div className={`bubble-row ${mine ? 'mine' : ''}`}>
      <div className={`bubble ${e.kind} ${long && !open ? 'clipped' : ''}`} style={{ '--who': mine ? 'var(--brand)' : color(e.from) } as CSSProperties}>
        <div className="bubble-head">
          {!mine && <span className="who-dot" />}
          <b>{who}</b>
          {KIND_LABEL[e.kind] && <span className="bubble-kind">{KIND_LABEL[e.kind]}</span>}
          {e.meta?.partial && <span className="bubble-kind">parcial</span>}
          <span className="bubble-time">{hhmm(e.at)}</span>
          {e.text && <CopyButton text={e.text} />}
        </div>
        {images.length > 0 && (
          <div className="bubble-images">
            {images.map((f) => (
              <img key={f} src={uploadUrl(data.snapshot.id, f)} alt={f} title="Clique para ampliar" loading="lazy" onClick={() => setZoom(f)} onError={(ev) => ev.currentTarget.classList.add('missing')} />
            ))}
          </div>
        )}
        {(e.text || !images.length) && <div className={`bubble-text ${mono ? 'mono' : ''}`}>{e.text || <span className="muted">(sem texto)</span>}</div>}
        {long && (
          <button className="link-btn bubble-more" onClick={() => setOpen((o) => !o)}>
            {open ? 'Recolher' : `Mostrar tudo (${lines} linhas)`}
          </button>
        )}
      </div>
      {zoom && <Lightbox src={uploadUrl(data.snapshot.id, zoom)} name={zoom} onClose={() => setZoom(null)} />}
    </div>
  );
}

function Feed({ entries, data, focus, working }: { entries: ChatEntry[]; data: WorkspaceState; focus: string; working: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [entries.length, working.length, focus]);

  const onScroll = () => {
    const el = box.current!;
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    setAway(!stick.current);
  };

  return (
    <div className="feed-wrap">
      <div className="feed" ref={box} onScroll={onScroll}>
        {entries.length === 0 && (
          <div className="view-empty small">
            <h3>Nada por aqui ainda</h3>
            <p>
              {focus === 'all'
                ? 'Os prompts que você manda e as mensagens que os agentes trocam pelo maestro aparecem aqui, em ordem.'
                : 'Mande um prompt abaixo: ele aparece aqui, e a resposta do agente também, assim que ele terminar. O que ele trocar com outros agentes pelo maestro também entra nesta conversa.'}
            </p>
          </div>
        )}
        {entries.map((e) => (
          <Bubble key={e.id} e={e} data={data} focus={focus} />
        ))}
        {working.map((name) => (
          <div key={name} className="bubble-row">
            <div className="bubble typing">
              <span className="dots">
                <i />
                <i />
                <i />
              </span>
              {name} está trabalhando…
            </div>
          </div>
        ))}
      </div>
      {away && (
        <button
          className="jump-btn"
          onClick={() => {
            stick.current = true;
            setAway(false);
            box.current!.scrollTop = box.current!.scrollHeight;
          }}
        >
          <Icon name="down" size={14} /> Ir para o fim
        </button>
      )}
    </div>
  );
}

// ---- live terminal text ------------------------------------------------------------------------------------

// The terminal as plain text that updates live. While something is selected in it, updates wait, so the
// selection is not pulled from under the mouse; copying gives tidied text (see tidyTerminalText).
function Transcript({ id }: { id: string }) {
  const { text, cols } = useTerminalText(id);
  const pre = useRef<HTMLPreElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(text);
  const stick = useRef(true);
  const [shown, setShown] = useState(text);
  const [paused, setPaused] = useState(false);
  const [away, setAway] = useState(false);
  latest.current = text;

  const selecting = () => {
    const sel = document.getSelection();
    return Boolean(sel && !sel.isCollapsed && pre.current?.contains(sel.anchorNode));
  };

  useEffect(() => {
    if (selecting()) setPaused(true);
    else setShown(text);
  }, [text]);

  useEffect(() => {
    const onChange = () => {
      if (selecting()) return;
      setPaused(false);
      setShown(latest.current);
    };
    document.addEventListener('selectionchange', onChange);
    return () => document.removeEventListener('selectionchange', onChange);
  }, []);

  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [shown]);

  const onCopy = (e: ClipboardEvent<HTMLPreElement>) => {
    const sel = document.getSelection()?.toString();
    if (!sel) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', tidyTerminalText(sel, cols));
  };

  return (
    <div className="feed-wrap">
      <div className="transcript-bar">
        <span className="muted small">Texto do terminal, ao vivo · selecione e copie normalmente</span>
        {paused && <span className="paused-chip">pausado enquanto há seleção</span>}
        <span className="spacer" />
        <CopyButton text={tidyTerminalText(latest.current, cols)} label="Copiar tudo" />
      </div>
      <div
        className="transcript"
        ref={box}
        onScroll={() => {
          const el = box.current!;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          setAway(!stick.current);
        }}
      >
        <pre ref={pre} onCopy={onCopy}>
          {shown || 'Carregando…'}
        </pre>
      </div>
      {away && (
        <button
          className="jump-btn"
          onClick={() => {
            stick.current = true;
            setAway(false);
            box.current!.scrollTop = box.current!.scrollHeight;
          }}
        >
          <Icon name="down" size={14} /> Ir para o fim
        </button>
      )}
    </div>
  );
}

// ---- the view ----------------------------------------------------------------------------------------------

// Follow the workspace as a conversation: one thread per agent (or all of them), what you sent, what they
// asked each other through `maestro`, and what each one answered, as real text that selects and copies
// cleanly. The live terminal can stay open alongside for menus and permission prompts.
export function ChatView({ data }: { data: WorkspaceState }) {
  const { chatTarget, chatTab } = useNav();
  const entries = useChat(data.snapshot.id);
  const [panel, setPanel] = useStored(PANEL_KEY, true);
  const terminals = data.snapshot.nodes.filter((n): n is TerminalModel => n.type === 'terminal');
  const agent = terminals.find((t) => t.id === chatTarget) ?? null;
  const focus = agent ? agent.id : 'all';
  const [, rerender] = useState(0);

  const shown = useMemo(() => (agent ? entries.filter((e) => involves(e, agent.id)) : entries), [entries, agent]);
  const working = (agent ? [agent] : terminals).filter((t) => termState(data.statuses[t.id]) === 'busy').map((t) => t.name);

  // What has been read: the open thread is always read.
  useEffect(() => {
    lastSeen.set(focus, Date.now());
  }, [focus, entries.length]);

  const unread = (id: string) => {
    const since = lastSeen.get(id) ?? openedAt;
    return entries.filter((e) => e.at > since && e.kind !== 'prompt' && (id === 'all' || involves(e, id))).length;
  };
  const lastOf = (id: string) => {
    for (let i = entries.length - 1; i >= 0; i--) if (involves(entries[i], id)) return entries[i];
    return null;
  };
  const pick = (id: string) => {
    lastSeen.set(focus, Date.now());
    setNav({ chatTarget: id, chatTab: id === 'all' ? 'conversa' : chatTab });
    rerender((n) => n + 1);
  };

  const tab = agent ? chatTab : 'conversa';
  const state = agent ? termState(data.statuses[agent.id]) : null;
  const role = agent ? data.roles.find((r) => r.id === agent.roleId) : null;

  return (
    <div className="chat-page">
      <TopBar
        left={
          <>
            <h2>{data.snapshot.name}</h2>
            <span className="muted small">{entries.length ? `${entries.length} mensagens` : 'sem mensagens ainda'}</span>
          </>
        }
        right={
          <>
            {entries.length > 0 && (
              <button className="btn small ghost" onClick={() => window.confirm('Limpar o histórico de conversas deste workspace? Os terminais não são afetados.') && conn.send({ t: 'chat:clear' })}>
                <Icon name="trash" size={14} /> Limpar histórico
              </button>
            )}
            {agent && (
              <button className={`btn small ${panel ? 'on' : ''}`} title="Mostrar o terminal de verdade ao lado da conversa" onClick={() => setPanel(!panel)}>
                <Icon name="panel" size={14} /> Terminal ao lado
              </button>
            )}
          </>
        }
      />
      <div className={`chat-view ${agent && panel ? 'with-panel' : ''}`}>
        <aside className="chat-list">
          <div className="section-title">Conversas</div>
          <button className={`chat-item ${focus === 'all' ? 'on' : ''}`} onClick={() => pick('all')}>
            <span className="chat-avatar all">
              <Icon name="users" size={14} />
            </span>
            <span className="chat-item-text">
              <span className="chat-item-name">Tudo</span>
              <span className="chat-item-sub">{entries.length ? `${entries.length} mensagens` : 'nenhuma mensagem'}</span>
            </span>
          </button>
          {terminals.map((t) => {
            const st = termState(data.statuses[t.id]);
            const last = lastOf(t.id);
            const count = focus === t.id ? 0 : unread(t.id);
            return (
              <button key={t.id} className={`chat-item ${focus === t.id ? 'on' : ''}`} onClick={() => pick(t.id)} style={{ '--accent': termAccent(t, data.presets) } as CSSProperties}>
                <span className="chat-avatar">
                  {t.name.slice(0, 1).toUpperCase()}
                  <span className={`status-dot ${st}`} />
                </span>
                <span className="chat-item-text">
                  <span className="chat-item-name">{t.name}</span>
                  <span className="chat-item-sub">{st === 'busy' ? 'trabalhando…' : last ? preview(last) : STATE_LABEL[st]}</span>
                </span>
                {count > 0 && <span className="badge">{count}</span>}
              </button>
            );
          })}
          {terminals.length === 0 && <p className="muted small pad">Nenhum terminal. Crie um no canvas.</p>}
        </aside>

        <section className="chat-main">
          <header className="view-header">
            {agent ? (
              <>
                <span className={`status-dot ${state}`} />
                <h2>{agent.name}</h2>
                {role && (
                  <span className="chip role-chip" style={{ '--role': role.color } as CSSProperties}>
                    {role.name}
                  </span>
                )}
                <span className={`state-label ${state}`}>{STATE_LABEL[state!]}</span>
                <div className="segmented">
                  <button className={tab === 'conversa' ? 'on' : ''} onClick={() => setNav({ chatTab: 'conversa' })}>
                    <Icon name="chat" size={14} /> Conversa
                  </button>
                  <button className={tab === 'texto' ? 'on' : ''} onClick={() => setNav({ chatTab: 'texto' })}>
                    <Icon name="text" size={14} /> Texto do terminal
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>Todas as conversas</h2>
                <span className="muted small">o que você mandou e o que os agentes trocaram</span>
              </>
            )}
          </header>

          {tab === 'texto' && agent ? <Transcript key={agent.id} id={agent.id} /> : <Feed entries={shown} data={data} focus={focus} working={working} />}

          {agent ? (
            <div className="chat-input">
              <div className="quick-keys">
                <span className="muted small">Teclas:</span>
                {KEYS.map((k) => (
                  <button key={k.label} className="kbd-btn" title={k.title} onClick={() => conn.send({ t: 'term:input', id: agent.id, d: k.d })}>
                    {k.label}
                  </button>
                ))}
              </div>
              <Composer key={agent.id} id={agent.id} snapshot={data.snapshot} variant="inline" />
            </div>
          ) : (
            <div className="chat-input hint">Escolha um agente à esquerda para conversar com ele e ver o texto do terminal.</div>
          )}
        </section>

        {agent && panel && (
          <section className="chat-terminal">
            <div className="terminal-body">
              <TerminalView key={agent.id} id={agent.id} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
