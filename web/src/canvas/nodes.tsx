import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import type { CanvasNode, DrawingModel, NoteModel, PortalModel, TerminalModel } from '../types';
import { connectedNames, useCanvas } from './context';
import { TerminalView } from './TerminalView';
import { Icon } from '../ui/Icon';

type ModelData = { model: CanvasNode };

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
  const { send } = useCanvas();
  return (
    <NodeResizer
      isVisible={selected}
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

const drafts = new Map<string, string>();

function Composer({ id, onClose }: { id: string; onClose: () => void }) {
  const { snapshot, send } = useCanvas();
  const [text, setText] = useState(() => drafts.get(id) ?? '');
  const [query, setQuery] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const names = connectedNames(snapshot, id);
  const suggestions = query === null ? [] : names.filter((n) => n.toLowerCase().includes(query.toLowerCase())).slice(0, 6);

  const update = (value: string) => {
    setText(value);
    drafts.set(id, value);
    const caret = area.current?.selectionStart ?? value.length;
    const match = value.slice(0, caret).match(/@([^\s@]*)$/);
    setQuery(match ? match[1] : null);
  };
  const mention = (name: string) => {
    const caret = area.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([^\s@]*)$/, `@${name} `);
    update(before + text.slice(caret));
    setQuery(null);
    area.current?.focus();
  };
  const submit = () => {
    if (!text.trim()) return;
    send({ t: 'term:prompt', id, text });
    update('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (suggestions.length && query !== null) mention(suggestions[0]);
      else submit();
    }
    if (e.key === 'Escape') onClose();
  };

  return (
    <div className="composer nodrag nowheel">
      {suggestions.length > 0 && (
        <div className="mentions">
          {suggestions.map((n) => (
            <button key={n} onMouseDown={(e) => (e.preventDefault(), mention(n))}>
              @{n}
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        autoFocus
        rows={3}
        value={text}
        placeholder="Escreva o prompt… (@ menciona um nó conectado · Enter envia · Shift+Enter quebra linha)"
        onChange={(e) => update(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="composer-actions">
        <button className="btn ghost" onClick={onClose}>
          Fechar
        </button>
        <button className="btn primary" onClick={submit}>
          Enviar
        </button>
      </div>
    </div>
  );
}

export function TerminalNode({ id, data, selected }: NodeProps) {
  const m = (data as ModelData).model as TerminalModel;
  const { statuses, roles, presets, send, focusNode, startConnect, removeNode } = useCanvas();
  const [composer, setComposer] = useState(false);
  const status = statuses[id];
  const role = roles.find((r) => r.id === m.roleId);
  const preset = presets.find((p) => p.id === m.presetId);
  const accent = m.color ?? preset?.color ?? '#7c5cff';
  const state = !status ? 'starting' : !status.running ? 'off' : status.busy ? 'busy' : 'idle';
  const stateLabel = { starting: 'Iniciando', off: 'Encerrado', busy: 'Trabalhando', idle: 'Livre' }[state];

  const changeRole = (roleId: string) => {
    if (!window.confirm('Trocar o papel reinicia o agente (o histórico da conversa é perdido). Continuar?')) return;
    send({ t: 'node:update', id, patch: { roleId: roleId || null } });
  };

  return (
    <div className={`node terminal-node ${selected ? 'selected' : ''} ${m.maestro ? 'is-maestro' : ''}`} style={{ '--accent': accent } as CSSProperties}>
      <Resizer id={id} selected={selected} minWidth={380} minHeight={220} />
      <HiddenHandles />
      <header className="node-header drag-handle">
        <span className={`status-dot ${state}`} title={stateLabel} />
        <EditableTitle id={id} name={m.name} />
        {preset && <span className="chip">{preset.name}</span>}
        <select
          className="role-select nodrag"
          value={m.roleId ?? ''}
          style={{ '--role': role?.color ?? 'transparent' } as CSSProperties}
          onChange={(e) => changeRole(e.target.value)}
          title="Papel do agente"
        >
          <option value="">sem papel</option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button
          className={`icon-btn crown nodrag ${m.maestro ? 'on' : ''}`}
          title={m.maestro ? 'Modo Maestro ativo (pode recrutar e gerenciar a equipe)' : 'Ativar Modo Maestro'}
          onClick={() => send({ t: 'node:update', id, patch: { maestro: !m.maestro } })}
        >
          <Icon name="crown" />
        </button>
        <button className={`icon-btn nodrag ${composer ? 'on' : ''}`} title="Compositor de prompt" onClick={() => setComposer((c) => !c)}>
          <Icon name="compose" />
        </button>
        <button className="icon-btn nodrag" title="Conectar (Ctrl+L)" onClick={() => startConnect(id)}>
          <Icon name="link" />
        </button>
        <button className="icon-btn nodrag" title="Focar (zoom 100%)" onClick={() => focusNode(id)}>
          <Icon name="focus" />
        </button>
        <button className="icon-btn nodrag" title="Reiniciar o processo" onClick={() => send({ t: 'term:restart', id })}>
          <Icon name="refresh" />
        </button>
        <button className="icon-btn nodrag danger" title="Fechar terminal" onClick={() => removeNode(id)}>
          <Icon name="close" />
        </button>
      </header>
      <div className="terminal-body nodrag nowheel nopan">
        <TerminalView id={id} />
        {state === 'off' && (
          <div className="terminal-exited">
            <span>Processo encerrado{status?.exitCode != null ? ` (código ${status.exitCode})` : ''}</span>
            <button className="btn primary" onClick={() => send({ t: 'term:restart', id })}>
              Reiniciar
            </button>
          </div>
        )}
      </div>
      {composer && <Composer id={id} onClose={() => setComposer(false)} />}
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
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(m.content || '', { async: false }) as string), [m.content]);

  const save = (value: string, now = false) => {
    window.clearTimeout(timer.current);
    if (now) send({ t: 'note:content', id, content: value });
    else timer.current = window.setTimeout(() => send({ t: 'note:content', id, content: value }), 400);
  };

  return (
    <div className={`node note-node ${selected ? 'selected' : ''}`} style={{ '--accent': m.color ?? '#facc15' } as CSSProperties}>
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
        <div
          className="note-view nowheel"
          title="Clique duas vezes para editar"
          onDoubleClick={() => setEditing(true)}
          dangerouslySetInnerHTML={{ __html: html || '<p class="muted">Nota vazia — clique duas vezes para escrever.</p>' }}
        />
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
  const { send, startConnect, removeNode } = useCanvas();
  const [url, setUrl] = useState(m.url);
  const [reload, setReload] = useState(0);
  useEffect(() => setUrl(m.url), [m.url]);

  return (
    <div className={`node portal-node ${selected ? 'selected' : ''}`} style={{ '--accent': '#38bdf8' } as CSSProperties}>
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
        {!selected && <div className="iframe-shield" title="Selecione o portal para interagir" />}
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
        <path d={smoothPath(m.points)} stroke={m.stroke} strokeWidth={m.strokeWidth} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
