import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ViewportPortal,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Edge,
  type EdgeTypes,
  type Node,
  type NodeMouseHandler,
  type NodeTypes,
  type OnBeforeDelete,
  type OnMoveEnd,
} from '@xyflow/react';
import { conn, type Message } from '../api';
import type { CanvasNode, Preset, WorkspaceState } from '../types';
import { CanvasCtx, type CanvasApi, type Mode } from './context';
import { DrawingNode, NoteNode, PortalNode, TerminalNode, smoothPath } from './nodes';
import { RopeEdge } from './RopeEdge';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { NewTerminalDialog, RolesDialog, RoutinesDialog, SettingsDialog, type NewTerminal } from '../ui/Dialogs';
import { toast } from '../ui/Toasts';
import { getNav, setNav } from '../nav';
import { ViewSwitch } from '../ui/ViewSwitch';

const nodeTypes: NodeTypes = { terminal: TerminalNode, note: NoteNode, portal: PortalNode, drawing: DrawingNode };
const edgeTypes: EdgeTypes = { rope: RopeEdge };
const INK = ['#c4b5fd', '#f9a8d4', '#fcd34d', '#86efac', '#7dd3fc', '#f4f4f5'];
const ERASER_RADIUS = 12; // screen pixels

type Dialog = null | 'terminal' | 'roles' | 'routines' | 'settings';
type XY = { x: number; y: number };
type P = [number, number];

function pointSegDist(p: P, a: P, b: P) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Shortest distance between segments ab and cd (0 when they cross).
function segSegDist(a: P, b: P, c: P, d: P) {
  const cross = (o: P, p: P, q: P) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  if (cross(c, d, a) * cross(c, d, b) < 0 && cross(a, b, c) * cross(a, b, d) < 0) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

function toFlowNode(m: CanvasNode, prev?: Node): Node {
  return {
    id: m.id,
    type: m.type,
    position: prev?.dragging ? prev.position : { x: m.x, y: m.y },
    width: m.w,
    height: m.h,
    data: { model: m },
    selected: prev?.selected ?? false,
    dragHandle: m.type === 'drawing' ? undefined : '.drag-handle',
    zIndex: m.type === 'drawing' ? 0 : 10,
  };
}

export function Canvas({ data }: { data: WorkspaceState }) {
  const { snapshot, statuses, roles, presets } = data;
  const rf = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('select');
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [pointer, setPointer] = useState<XY | null>(null);
  const [lit, setLit] = useState<Set<string>>(() => new Set());
  const [ink, setInk] = useState(INK[0]);
  const [stroke, setStroke] = useState<[number, number][] | null>(null);
  const [eraser, setEraser] = useState<XY | null>(null); // cursor ring, in px relative to the canvas
  const eraseLast = useRef<P | null>(null);
  const erased = useRef<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const send = useCallback((msg: Message) => conn.send(msg), []);

  useEffect(() => {
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return snapshot.nodes.map((m) => toFlowNode(m, byId.get(m.id)));
    });
  }, [snapshot.nodes, setNodes]);

  useEffect(() => {
    setEdges((prev) => {
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return snapshot.edges.map((e) => ({
        id: e.id,
        source: e.a,
        target: e.b,
        type: 'rope',
        selected: selected.has(e.id),
        data: { style: e.style ?? 'rope', lit: lit.has(e.id) },
      }));
    });
  }, [snapshot.edges, lit, setEdges]);

  useEffect(
    () =>
      conn.on('edge:pulse', (m) =>
        setLit((prev) => {
          const next = new Set(prev);
          if (m.on) next.add(m.id);
          else next.delete(m.id);
          return next;
        }),
      ),
    [],
  );

  const cancelModes = useCallback(() => {
    setMode('select');
    setConnectFrom(null);
    setPointer(null);
    setStroke(null);
    setEraser(null);
    eraseLast.current = null;
  }, []);

  const startConnect = useCallback((id: string) => {
    setMode('connect');
    setConnectFrom(id);
  }, []);

  const focusNode = useCallback(
    (id: string) => {
      const n = snapshot.nodes.find((x) => x.id === id);
      if (n) void rf.setCenter(n.x + n.w / 2, n.y + n.h / 2, { zoom: 1, duration: 350 });
    },
    [snapshot.nodes, rf],
  );

  // Another view asked to show a node here ("Ver no canvas").
  const focusOnOpen = useRef(focusNode);
  useEffect(() => {
    const id = getNav().focusRequest;
    if (!id) return;
    const t = window.setTimeout(() => {
      setNav({ focusRequest: null });
      focusOnOpen.current(id);
    }, 60);
    return () => window.clearTimeout(t);
  }, []);

  const removeNode = useCallback(
    (id: string) => {
      const n = snapshot.nodes.find((x) => x.id === id);
      if (n?.type === 'terminal' && !window.confirm(`Fechar o terminal "${n.name}"? O processo será encerrado.`)) return;
      send({ t: 'node:remove', id });
    },
    [snapshot.nodes, send],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelModes();
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
        const sel = rf.getNodes().find((n) => n.selected && n.type !== 'drawing');
        if (sel) {
          e.preventDefault();
          startConnect(sel.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rf, cancelModes, startConnect]);

  const onNodeClick: NodeMouseHandler = useCallback(
    (_, node) => {
      if (mode !== 'connect' || node.type === 'drawing') return;
      if (!connectFrom) return setConnectFrom(node.id);
      if (node.id !== connectFrom) send({ t: 'edge:add', a: connectFrom, b: node.id });
      cancelModes();
    },
    [mode, connectFrom, send, cancelModes],
  );

  const onNodeDragStop = useCallback(
    (_: unknown, __: Node, dragged: Node[]) => {
      for (const n of dragged) send({ t: 'node:update', id: n.id, patch: { x: n.position.x, y: n.position.y } });
    },
    [send],
  );

  const onBeforeDelete: OnBeforeDelete = useCallback(async ({ nodes: doomed }) => {
    const count = doomed.filter((n) => n.type === 'terminal').length;
    if (!count) return true;
    return window.confirm(count === 1 ? 'Fechar o terminal selecionado? O processo será encerrado.' : `Fechar ${count} terminais? Os processos serão encerrados.`);
  }, []);

  const onDelete = useCallback(
    ({ nodes: gone, edges: cut }: { nodes: Node[]; edges: Edge[] }) => {
      const ids = new Set(gone.map((n) => n.id));
      if (ids.size) send({ t: 'node:remove', id: [...ids] });
      for (const e of cut) if (!ids.has(e.source) && !ids.has(e.target)) send({ t: 'edge:remove', id: e.id });
    },
    [send],
  );

  const onMoveEnd: OnMoveEnd = useCallback((_, viewport) => send({ t: 'viewport', viewport }), [send]);

  // ---- creating things -----------------------------------------------------------------------------------

  // The free spot closest to the middle of the screen, searched in growing rings around it.
  const placeAt = useCallback(
    (w: number, h: number): XY => {
      const rect = wrapper.current!.getBoundingClientRect();
      const c = rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
      const x0 = Math.round((c.x - w / 2) / 20) * 20;
      const y0 = Math.round((c.y - h / 2) / 20) * 20;
      const gap = 40;
      const free = (x: number, y: number) =>
        !snapshot.nodes.some((n) => n.type !== 'drawing' && x < n.x + n.w + gap && x + w + gap > n.x && y < n.y + n.h + gap && y + h + gap > n.y);
      const step = 100;
      for (let r = 0; r < 30; r++) {
        const ring: XY[] = [];
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) if (Math.max(Math.abs(dx), Math.abs(dy)) === r) ring.push({ x: x0 + dx * step, y: y0 + dy * step });
        }
        ring.sort((a, b) => Math.hypot(a.x - x0, a.y - y0) - Math.hypot(b.x - x0, b.y - y0));
        const spot = ring.find((p) => free(p.x, p.y));
        if (spot) return spot;
      }
      return { x: x0, y: y0 };
    },
    [rf, snapshot.nodes],
  );

  const addTerminal = (t: NewTerminal) => send({ t: 'node:add', node: { type: 'terminal', ...placeAt(720, 440), w: 720, h: 440, ...t } });
  const quickTerminal = (p: Preset) => addTerminal({ name: p.name, presetId: p.id, command: p.command, kind: p.kind, color: p.color, roleId: null, maestro: false });
  const addNote = () => send({ t: 'node:add', node: { type: 'note', ...placeAt(320, 280), content: '# Nova nota\n\n' } });
  const addPortal = () => send({ t: 'node:add', node: { type: 'portal', ...placeAt(900, 600), url: 'http://localhost:3000', name: 'Portal' } });

  // ---- drawing -------------------------------------------------------------------------------------------

  const flowPoint = (e: ReactPointerEvent) => {
    const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    return [p.x, p.y] as [number, number];
  };
  const drawStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setStroke([flowPoint(e)]);
  };
  const drawMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!stroke) return;
    const p = flowPoint(e);
    const last = stroke[stroke.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 2) setStroke([...stroke, p]);
  };
  const drawEnd = () => {
    if (stroke && stroke.length > 1) {
      const pad = 8;
      const xs = stroke.map((p) => p[0]);
      const ys = stroke.map((p) => p[1]);
      const minX = Math.min(...xs);
      const minY = Math.min(...ys);
      send({
        t: 'node:add',
        node: {
          type: 'drawing',
          name: 'Desenho',
          x: minX - pad,
          y: minY - pad,
          w: Math.max(16, Math.ceil(Math.max(...xs) - minX + pad * 2)),
          h: Math.max(16, Math.ceil(Math.max(...ys) - minY + pad * 2)),
          points: stroke.map(([x, y]) => [Math.round(x - minX + pad), Math.round(y - minY + pad)]),
          stroke: ink,
          strokeWidth: 3,
        },
      });
    }
    setStroke(null);
  };

  // ---- eraser: any stroke the eraser touches is removed whole --------------------------------------------

  const drawingIds = snapshot.nodes.filter((n) => n.type === 'drawing').map((n) => n.id);

  const strokesUnder = (a: P, b: P) => {
    const r = ERASER_RADIUS / rf.getViewport().zoom;
    const ids: string[] = [];
    for (const n of snapshot.nodes) {
      if (n.type !== 'drawing' || erased.current.has(n.id)) continue;
      const reach = r + n.strokeWidth / 2;
      if (
        Math.max(a[0], b[0]) < n.x - reach ||
        Math.min(a[0], b[0]) > n.x + n.w + reach ||
        Math.max(a[1], b[1]) < n.y - reach ||
        Math.min(a[1], b[1]) > n.y + n.h + reach
      )
        continue;
      const pts = n.points.map(([x, y]) => [n.x + x, n.y + y] as P);
      for (let i = 1; i < pts.length; i++) {
        if (segSegDist(a, b, pts[i - 1], pts[i]) <= reach) {
          ids.push(n.id);
          break;
        }
      }
    }
    return ids;
  };
  const eraseAlong = (a: P, b: P) => {
    const ids = strokesUnder(a, b);
    if (!ids.length) return;
    for (const id of ids) erased.current.add(id);
    send({ t: 'node:remove', id: ids });
  };
  const eraseStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = flowPoint(e);
    eraseLast.current = p;
    erased.current = new Set();
    eraseAlong(p, p);
  };
  const eraseMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = wrapper.current!.getBoundingClientRect();
    setEraser({ x: e.clientX - rect.left, y: e.clientY - rect.top });
    if (!eraseLast.current) return;
    const p = flowPoint(e);
    eraseAlong(eraseLast.current, p);
    eraseLast.current = p;
  };
  const eraseEnd = () => {
    eraseLast.current = null;
  };
  const clearDrawings = () => {
    const n = drawingIds.length;
    if (!n || !window.confirm(n === 1 ? 'Apagar o desenho do canvas?' : `Apagar todos os ${n} desenhos do canvas?`)) return;
    send({ t: 'node:remove', id: drawingIds });
  };

  // ---- partituras (saved arrangements) -------------------------------------------------------------------

  const exportArrangement = () => {
    const picked = new Set(rf.getNodes().filter((n) => n.selected).map((n) => n.id));
    const chosen = snapshot.nodes.filter((n) => !picked.size || picked.has(n.id));
    if (!chosen.length) return toast({ title: 'Partitura', message: 'O canvas está vazio.' });
    const ids = new Set(chosen.map((n) => n.id));
    const minX = Math.min(...chosen.map((n) => n.x));
    const minY = Math.min(...chosen.map((n) => n.y));
    const usedRoles = new Set(chosen.map((n) => (n.type === 'terminal' ? n.roleId : null)).filter(Boolean));
    const arrangement = {
      format: 'maestro-agents/partitura',
      version: 1,
      name: snapshot.name,
      nodes: chosen.map((n) => ({ ...n, x: n.x - minX, y: n.y - minY })),
      edges: snapshot.edges.filter((e) => ids.has(e.a) && ids.has(e.b)),
      roles: roles.filter((r) => usedRoles.has(r.id)),
    };
    const blob = new Blob([JSON.stringify(arrangement, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `partitura-${snapshot.name.replace(/[^\w-]+/g, '-').toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast({ title: 'Partitura salva', message: `${chosen.length} nó(s) e ${arrangement.edges.length} conexão(ões).` });
  };

  const importArrangement = async (file: File) => {
    try {
      const arrangement = JSON.parse(await file.text());
      if (arrangement.format !== 'maestro-agents/partitura') throw new Error('Arquivo não é uma partitura do Maestro Agents');
      send({ t: 'arrangement:import', arrangement, offset: placeAt(0, 0) });
    } catch (e) {
      toast({ title: 'Partitura', message: (e as Error).message, tone: 'error' });
    }
  };

  const api: CanvasApi = useMemo(
    () => ({ snapshot, statuses, roles, presets, mode, connectFrom, send, focusNode, startConnect, removeNode }),
    [snapshot, statuses, roles, presets, mode, connectFrom, send, focusNode, startConnect, removeNode],
  );

  const source = connectFrom ? snapshot.nodes.find((n) => n.id === connectFrom) : null;

  return (
    <CanvasCtx.Provider value={api}>
      <div
        ref={wrapper}
        className={`canvas mode-${mode}`}
        onMouseMove={(e) => mode === 'connect' && connectFrom && setPointer(rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }))}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onNodeDragStop={onNodeDragStop}
          onBeforeDelete={onBeforeDelete}
          onDelete={onDelete}
          onMoveEnd={onMoveEnd}
          onPaneClick={() => mode === 'connect' && cancelModes()}
          defaultViewport={snapshot.viewport ?? { x: 80, y: 80, zoom: 0.8 }}
          minZoom={0.1}
          maxZoom={2.5}
          snapToGrid
          snapGrid={[20, 20]}
          panOnScroll
          deleteKeyCode={['Delete']}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          proOptions={{ hideAttribution: true }}
          nodesConnectable={false}
          elevateNodesOnSelect
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#2a2a3a" />
          <MiniMap pannable zoomable className="minimap" nodeColor={(n) => (n.type === 'terminal' ? '#7c5cff' : n.type === 'note' ? '#facc15' : n.type === 'portal' ? '#38bdf8' : '#555')} maskColor="rgba(8,8,12,0.7)" />
          <Controls showInteractive={false} className="controls" fitViewOptions={{ padding: 0.2, duration: 300 }} />
          {mode === 'connect' && source && pointer && (
            <ViewportPortal>
              <svg className="connect-preview">
                <path d={`M ${source.x + source.w / 2} ${source.y + source.h / 2} L ${pointer.x} ${pointer.y}`} />
              </svg>
            </ViewportPortal>
          )}
          {stroke && (
            <ViewportPortal>
              <svg className="draw-preview">
                <path d={smoothPath(stroke)} stroke={ink} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </ViewportPortal>
          )}
        </ReactFlow>

        {mode === 'draw' && <div className="draw-overlay" onPointerDown={drawStart} onPointerMove={drawMove} onPointerUp={drawEnd} />}
        {mode === 'erase' && (
          <div
            className="draw-overlay erase-overlay"
            onPointerDown={eraseStart}
            onPointerMove={eraseMove}
            onPointerUp={eraseEnd}
            onPointerCancel={eraseEnd}
            onPointerLeave={() => setEraser(null)}
          />
        )}
        {mode === 'erase' && eraser && (
          <div className="eraser-ring" style={{ left: eraser.x, top: eraser.y, width: ERASER_RADIUS * 2, height: ERASER_RADIUS * 2 }} />
        )}

        <div className="toolbar">
          <div className="tb-group">
            <ViewSwitch compact />
          </div>
          <div className="tb-group">
            <Menu
              label={
                <>
                  <Icon name="terminal" /> Terminal
                </>
              }
            >
              {(close) => (
                <>
                  {presets.map((p) => (
                    <button key={p.id} onClick={() => (quickTerminal(p), close())}>
                      <span className="swatch" style={{ background: p.color }} /> {p.name}
                      <span className="menu-hint">{p.command || 'shell'}</span>
                    </button>
                  ))}
                  <hr />
                  <button onClick={() => (setDialog('terminal'), close())}>Personalizar…</button>
                </>
              )}
            </Menu>
            <button className="tb-btn" onClick={addNote} title="Nova nota">
              <Icon name="note" /> Nota
            </button>
            <button className="tb-btn" onClick={addPortal} title="Novo portal (navegador embutido)">
              <Icon name="globe" /> Portal
            </button>
          </div>
          <div className="tb-group">
            <button
              className={`tb-btn ${mode === 'connect' ? 'active' : ''}`}
              title="Conectar dois nós (Ctrl+L com um nó selecionado)"
              onClick={() => (mode === 'connect' ? cancelModes() : (setMode('connect'), setConnectFrom(rf.getNodes().find((n) => n.selected && n.type !== 'drawing')?.id ?? null)))}
            >
              <Icon name="link" /> Conectar
            </button>
            <button className={`tb-btn ${mode === 'draw' ? 'active' : ''}`} title="Desenhar à mão livre" onClick={() => (mode === 'draw' ? cancelModes() : (cancelModes(), setMode('draw')))}>
              <Icon name="pen" /> Desenhar
            </button>
            <button
              className={`tb-btn ${mode === 'erase' ? 'active' : ''}`}
              title="Borracha: passe sobre um traço para apagá-lo"
              onClick={() => (mode === 'erase' ? cancelModes() : (cancelModes(), setMode('erase')))}
            >
              <Icon name="eraser" /> Borracha
            </button>
            {mode === 'draw' && (
              <div className="inks">
                {INK.map((c) => (
                  <button key={c} className={`ink ${c === ink ? 'on' : ''}`} style={{ background: c }} onClick={() => setInk(c)} title={c} />
                ))}
              </div>
            )}
            {(mode === 'draw' || mode === 'erase') && drawingIds.length > 0 && (
              <button className="tb-btn icon-only" title="Apagar todos os desenhos" onClick={clearDrawings}>
                <Icon name="trash" />
              </button>
            )}
          </div>
          <div className="tb-group">
            <button className="tb-btn" onClick={() => setDialog('roles')} title="Papéis dos agentes">
              <Icon name="users" /> Papéis
            </button>
            <button className="tb-btn" onClick={() => setDialog('routines')} title="Rotinas agendadas">
              <Icon name="clock" /> Rotinas
            </button>
            <Menu
              label={
                <>
                  <Icon name="score" /> Partitura
                </>
              }
            >
              {(close) => (
                <>
                  <button onClick={() => (exportArrangement(), close())}>Salvar seleção (ou tudo) como partitura</button>
                  <button onClick={() => (fileInput.current?.click(), close())}>Abrir partitura…</button>
                </>
              )}
            </Menu>
            <button className="tb-btn icon-only" onClick={() => setDialog('settings')} title="Configurações">
              <Icon name="gear" />
            </button>
          </div>
        </div>

        {mode === 'connect' && (
          <div className="mode-hint">{connectFrom ? 'Clique no nó de destino' : 'Clique no primeiro nó'} · Esc cancela</div>
        )}
        {mode === 'draw' && <div className="mode-hint">Arraste para desenhar · Esc sai do modo desenho</div>}
        {mode === 'erase' && <div className="mode-hint">Passe a borracha sobre um traço para apagá-lo (só apaga desenhos) · Esc sai</div>}
        {!snapshot.nodes.length && (
          <div className="canvas-empty">
            <h2>Canvas vazio</h2>
            <p>Crie um terminal com o Claude Code ou o Codex, ligue-o a outro agente com uma corda e deixe que conversem pelo CLI <code>maestro</code>.</p>
            <div className="row">
              {presets.slice(0, 2).map((p) => (
                <button key={p.id} className="btn primary" onClick={() => quickTerminal(p)}>
                  <Icon name="terminal" /> {p.name}
                </button>
              ))}
              <button className="btn" onClick={addNote}>
                <Icon name="note" /> Nota
              </button>
            </div>
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void importArrangement(f);
            e.target.value = '';
          }}
        />

        {dialog === 'terminal' && <NewTerminalDialog presets={presets} roles={roles} onClose={() => setDialog(null)} onCreate={addTerminal} />}
        {dialog === 'roles' && <RolesDialog wsId={snapshot.id} roles={roles} onClose={() => setDialog(null)} />}
        {dialog === 'routines' && <RoutinesDialog snapshot={snapshot} onClose={() => setDialog(null)} />}
        {dialog === 'settings' && <SettingsDialog presets={presets} onClose={() => setDialog(null)} />}
      </div>
    </CanvasCtx.Provider>
  );
}
