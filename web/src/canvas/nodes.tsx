import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { colorOf, needOf } from '../agents';
import { go, openAgent, openDialog } from '../nav';
import { question } from '../texts';
import { inkOf } from '../theme';
import { Markdown } from '../talk/Markdown';
import { TerminalView } from '../terminal/TerminalView';
import type { CanvasNode, DrawingModel, NoteModel, PortalModel, TerminalModel } from '../types';
import { Avatar } from '../ui/Avatar';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { useCanvas } from './context';
import { useFlash } from './motion';

type ModelData = { model: CanvasNode; delay: number }; // delay: when it shows up, as the canvas opens

const look = (data: NodeProps['data'], accent: string) => ({ '--accent': accent, '--delay': `${(data as ModelData).delay}ms` }) as CSSProperties;

// Edges need handles to exist; the ropes compute their own attachment points, so these stay invisible.
function HiddenHandles() {
  return (
    <>
      <Handle type="source" position={Position.Top} isConnectable={false} className="hidden-handle" />
      <Handle type="target" position={Position.Top} isConnectable={false} className="hidden-handle" />
    </>
  );
}

function Resizer({ id, selected, minWidth, minHeight }: { id: string; selected: boolean; minWidth: number; minHeight: number }) {
  const { send, many } = useCanvas();
  return (
    <NodeResizer
      isVisible={selected && !many}
      minWidth={minWidth}
      minHeight={minHeight}
      lineClassName="resize-line"
      handleClassName="resize-handle"
      onResizeEnd={(_, p) => send({ t: 'node:update', id, patch: { x: p.x, y: p.y, w: Math.round(p.width), h: Math.round(p.height) } })}
    />
  );
}

function ConnectOverlay({ id }: { id: string }) {
  const { mode, connectFrom } = useCanvas();
  if (mode !== 'connect') return null;
  return <div className={`connect-overlay ${connectFrom === id ? 'source' : ''}`} />;
}

function EditableTitle({ id, name }: { id: string; name: string }) {
  const { send } = useCanvas();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  if (!editing) {
    return (
      <span className="node-title" title="Clique duas vezes para renomear" onDoubleClick={() => setEditing(true)}>
        {name}
      </span>
    );
  }
  const commit = () => {
    setEditing(false);
    if (value.trim() && value.trim() !== name) send({ t: 'node:update', id, patch: { name: value.trim() } });
  };
  return (
    <input
      className="title-input nodrag"
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') {
          setValue(name);
          setEditing(false);
        }
      }}
    />
  );
}

// ---- terminal ----------------------------------------------------------------------------------------------

export function TerminalNode({ id, data, selected }: NodeProps) {
  const m = (data as ModelData).model as TerminalModel;
  const { snapshot, statuses, roles, calls, send, focusNode, startConnect, removeNode } = useCanvas();
  const [composer, setComposer] = useState(false);
  const status = statuses[id];
  const role = roles.find((r) => r.id === m.roleId);
  const need = needOf(status);
  const color = role?.color ?? m.color;
  const accent = colorOf({ color, kind: m.kind });
  const called = calls.some((c) => c.to === id);

  const [done, celebrate] = useFlash(2600);
  const before = useRef(need);
  useEffect(() => {
    if (before.current === 'working' && (need === 'ready' || need === 'unread')) celebrate();
    before.current = need;
  }, [need, celebrate]);

  return (
    <div className={`node terminal-node ${need} ${called ? 'called' : ''} ${done ? 'done' : ''} ${selected ? 'selected' : ''}`} style={look(data, accent)}>
      {need === 'working' && (
        <span className="node-orbit" aria-hidden>
          <i />
        </span>
      )}
      <Resizer id={id} selected={selected} minWidth={380} minHeight={220} />
      <HiddenHandles />
      <header className="node-header drag-handle">
        <Avatar agent={{ name: m.name, color, kind: m.kind, maestro: Boolean(m.maestro), status }} size={24} />
        <EditableTitle id={id} name={m.name} />
        {role && role.name !== m.name && <span className="tag">{role.name}</span>}
        {done && (
          <span className="node-done">
            <Icon name="check" size={13} /> Terminou
          </span>
        )}
        <span className="spacer" title="Clique duas vezes para centralizar" onDoubleClick={() => focusNode(id)} />
        <button className={`icon-btn nodrag ${composer ? 'on' : ''}`} title="Escrever uma mensagem" onClick={() => setComposer((c) => !c)}>
          <Icon name="compose" />
        </button>
        <button className="icon-btn nodrag" title="Abrir a conversa" onClick={() => openAgent(snapshot.id, id)}>
          <Icon name="chat" />
        </button>
        <button className="icon-btn nodrag" title="Abrir em tela cheia" onClick={() => go({ view: 'grid', maximized: id })}>
          <Icon name="maximize" />
        </button>
        <button className="icon-btn nodrag" title="Ligar a outro agente ou nota (Ctrl+L)" onClick={() => startConnect(id)}>
          <Icon name="link" />
        </button>
        <button className="icon-btn nodrag" title="Ajustes do agente" onClick={() => openDialog({ kind: 'agent', id })}>
          <Icon name="gear" />
        </button>
        <button className="icon-btn nodrag danger" title="Remover do projeto" onClick={() => removeNode(id)}>
          <Icon name="close" />
        </button>
      </header>
      {status?.menu && (
        <button className="node-ask nodrag" onClick={() => openAgent(snapshot.id, id)}>
          <span>{question(status.menu).text}</span>
          <b>Responder</b>
        </button>
      )}
      <div className="terminal-body nodrag nowheel nopan">
        <TerminalView id={id} />
        {need === 'off' && (
          <div className="terminal-exited">
            <span>{status?.problem ?? (status?.talk?.lastPromptAt ? 'Fechado. A conversa está guardada.' : 'Fechado')}</span>
            <button className="btn primary" onClick={() => send({ t: 'agent:open', wsId: snapshot.id, id })}>
              <Icon name="power" size={15} /> Abrir
            </button>
          </div>
        )}
      </div>
      {composer && <Composer id={id} snapshot={snapshot} onClose={() => setComposer(false)} />}
      <ConnectOverlay id={id} />
    </div>
  );
}

// ---- note --------------------------------------------------------------------------------------------------

export function NoteNode({ id, data, selected }: NodeProps) {
  const m = (data as ModelData).model as NoteModel;
  const { send, startConnect, removeNode } = useCanvas();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.content);
  const timer = useRef<number>(0);
  useEffect(() => {
    if (!editing) setDraft(m.content);
  }, [m.content, editing]);

  // Lights up when somebody else, usually an agent, writes on it.
  const [written, light] = useFlash(1800);
  const known = useRef(m.content);
  useEffect(() => {
    if (m.content !== known.current) light();
    known.current = m.content;
  }, [m.content, light]);

  const save = (value: string, now = false) => {
    window.clearTimeout(timer.current);
    known.current = value;
    if (now) send({ t: 'note:content', id, content: value });
    else timer.current = window.setTimeout(() => send({ t: 'note:content', id, content: value }), 400);
  };

  return (
    <div className={`node note-node ${written ? 'written' : ''} ${selected ? 'selected' : ''}`} style={look(data, m.color ?? '#facc15')}>
      <Resizer id={id} selected={selected} minWidth={200} minHeight={140} />
      <HiddenHandles />
      <header className="node-header drag-handle">
        <Icon name="note" size={14} />
        <span className="node-title" title={m.pinnedName ? 'Nome fixo' : 'O nome vem da primeira linha'}>
          {m.name}
        </span>
        <span className="spacer" />
        <button
          className={`icon-btn nodrag ${m.locked ? 'on' : ''}`}
          title={m.locked ? 'Travada: agentes só podem ler' : 'Travar (agentes só leem)'}
          onClick={() => send({ t: 'node:update', id, patch: { locked: !m.locked } })}
        >
          <Icon name={m.locked ? 'lock' : 'unlock'} size={14} />
        </button>
        <button className="icon-btn nodrag" title="Conectar (Ctrl+L)" onClick={() => startConnect(id)}>
          <Icon name="link" size={14} />
        </button>
        <button className="icon-btn nodrag danger" title="Remover nota" onClick={() => removeNode(id)}>
          <Icon name="close" size={14} />
        </button>
      </header>
      {editing ? (
        <textarea
          className="note-editor nodrag nowheel"
          autoFocus
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            save(e.target.value);
          }}
          onBlur={() => {
            save(draft, true);
            setEditing(false);
          }}
          onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget as HTMLTextAreaElement).blur()}
        />
      ) : (
        <div className="note-view nowheel" title="Clique duas vezes para editar" onDoubleClick={() => setEditing(true)}>
          {m.content.trim() ? <Markdown text={m.content} /> : <p className="muted">Nota vazia. Clique duas vezes para escrever.</p>}
        </div>
      )}
      <ConnectOverlay id={id} />
    </div>
  );
}

// ---- portal ------------------------------------------------------------------------------------------------

function normalizeUrl(value: string) {
  const v = value.trim();
  if (!v) return v;
  if (/^[a-z]+:\/\//i.test(v)) return v;
  return /^(localhost|127\.|\d+\.\d+\.\d+\.\d+)/.test(v) ? `http://${v}` : `https://${v}`;
}

export function PortalNode({ id, data, selected }: NodeProps) {
  const m = (data as ModelData).model as PortalModel;
  const { send, startConnect, removeNode, many } = useCanvas();
  const [url, setUrl] = useState(m.url);
  const [reload, setReload] = useState(0);
  useEffect(() => setUrl(m.url), [m.url]);

  return (
    <div className={`node portal-node ${selected ? 'selected' : ''}`} style={look(data, '#38bdf8')}>
      <Resizer id={id} selected={selected} minWidth={320} minHeight={220} />
      <HiddenHandles />
      <header className="node-header drag-handle">
        <Icon name="globe" size={14} />
        <EditableTitle id={id} name={m.name} />
        <form
          className="url-form nodrag"
          onSubmit={(e) => {
            e.preventDefault();
            send({ t: 'node:update', id, patch: { url: normalizeUrl(url) } });
          }}
        >
          <input value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} />
        </form>
        <button className="icon-btn nodrag" title="Recarregar" onClick={() => setReload((r) => r + 1)}>
          <Icon name="refresh" size={14} />
        </button>
        <a className="icon-btn nodrag" title="Abrir no navegador" href={m.url} target="_blank" rel="noreferrer">
          <Icon name="external" size={14} />
        </a>
        <button className="icon-btn nodrag" title="Conectar a um agente" onClick={() => startConnect(id)}>
          <Icon name="link" size={14} />
        </button>
        <button className="icon-btn nodrag danger" title="Fechar portal" onClick={() => removeNode(id)}>
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="portal-body">
        {m.url ? (
          <iframe
            key={reload}
            src={m.url}
            title={m.name}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            referrerPolicy="no-referrer"
          />
        ) : (
          <div className="portal-empty">Digite uma URL acima</div>
        )}
        {(!selected || many) && <div className="iframe-shield" title="Selecione o portal para interagir" />}
      </div>
      <ConnectOverlay id={id} />
    </div>
  );
}

// ---- drawing -----------------------------------------------------------------------------------------------

export function smoothPath(points: [number, number][]) {
  if (points.length < 2) return '';
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += ` Q ${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last[0]} ${last[1]}`;
}

export function DrawingNode({ data, selected }: NodeProps) {
  const m = (data as ModelData).model as DrawingModel;
  return (
    <div className={`drawing-node ${selected ? 'selected' : ''}`}>
      <HiddenHandles />
      <svg width={m.w} height={m.h}>
        <path d={smoothPath(m.points)} style={{ stroke: inkOf(m.stroke) }} strokeWidth={m.strokeWidth} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
