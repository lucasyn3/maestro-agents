import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  SelectionMode,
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
  type OnEdgesChange,
  type OnMoveEnd,
  useStore,
  useStoreApi,
} from '@xyflow/react';
import { needOf } from '../agents';
import { conn, type Message } from '../api';
import type { CanvasNode, Preset, WorkspaceState } from '../types';
import { BackdropMenu } from './BackdropMenu';
import { useBackdrop } from './backgrounds';
import { CanvasCtx, type CanvasApi, type Mode } from './context';
import { DrawingNode, NoteNode, PortalNode, TerminalNode, smoothPath } from './nodes';
import { RopeEdge } from './RopeEdge';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { toast } from '../ui/Toasts';
import { NewAgent, type NewTerminal } from '../dialogs/NewAgent';
import { inkOf } from '../theme';
import { getNav, openDialog, setNav } from '../nav';
import { ask, leaving } from '../ui/Confirm';

const nodeTypes: NodeTypes = { terminal: TerminalNode, note: NoteNode, portal: PortalNode, drawing: DrawingNode };
const edgeTypes: EdgeTypes = { rope: RopeEdge };
// The rope still in the hand, tied to one block only.
const looseLine = (x: number, y: number, tx: number, ty: number) =>
  `M ${x} ${y} Q ${(x + tx) / 2} ${(y + ty) / 2 + Math.min(60, Math.abs(tx - x) * 0.18)} ${tx} ${ty}`;

const INK = ['#c4b5fd', '#f9a8d4', '#fcd34d', '#86efac', '#7dd3fc', '#f4f4f5'];
const OTHER_BUTTONS = [1, 2]; // the left one picks blocks; the wheel and the right one move around
const GRID = 20; // the same as the server's
const SQUARE = 16; // pixels on the screen, more or less

// Small squares at any zoom: seen from far, each one takes the place of four.
function Squares() {
  const times = useStore((s) => 2 ** Math.round(Math.log2(SQUARE / (GRID * s.transform[2]))));
  return <Background variant={BackgroundVariant.Lines} gap={GRID * times} color="var(--grid)" />;
}
const ERASER_RADIUS = 12; // screen pixels
const ROOM = { top: '86px', right: '28px', bottom: '28px', left: '28px' } as const; // around everything, clear of the toolbar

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

// What was just removed, while it fades away.
type Ghost = Pick<CanvasNode, 'id' | 'x' | 'y' | 'w' | 'h' | 'name'>;

// held: where the person has just left it, until the server says the same.
function toFlowNode(m: CanvasNode, delay: number, prev?: Node, held?: XY): Node {
  return {
    id: m.id,
    type: m.type,
    position: prev?.dragging ? prev.position : (held ?? { x: m.x, y: m.y }),
    dragging: prev?.dragging, // or the next news about any agent would take the block out of the person's hand
    className: prev?.className,
    width: m.w,
    height: m.h,
    measured: prev?.measured, // without it every rope is taken down and tied again
    data: { model: m, delay: prev?.data.delay ?? delay },
    selected: prev?.selected ?? false,
    dragHandle: m.type === 'drawing' ? undefined : '.drag-handle',
    zIndex: m.type === 'drawing' ? 0 : 10,
  };
}

export function Canvas({ data }: { data: WorkspaceState }) {
  const { snapshot, statuses, roles, presets, calls } = data;
  const rf = useReactFlow();
  const flow = useStoreApi();
  const backdrop = useBackdrop();
  const wrapper = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('select');
  const [connectFrom, setConnectFrom] = useState<string | null>(null);
  const [pointer, setPointer] = useState<XY | null>(null);
  const [ink, setInk] = useState(INK[0]);
  const [stroke, setStroke] = useState<[number, number][] | null>(null);
  const [eraser, setEraser] = useState<XY | null>(null); // cursor ring, in px relative to the canvas
  const eraseLast = useRef<P | null>(null);
  const erased = useRef<Set<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [fresh] = useState(!snapshot.viewport); // nobody has moved around in it yet: show everything
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const picked = nodes.filter((n) => n.selected).length;
  const many = picked > 1;
  // Sweeping over blocks also picks their ropes, and each one would show its buttons.
  const sweeping = useRef(false);
  const onRopesChange: OnEdgesChange = useCallback(
    (changes) => onEdgesChange(sweeping.current ? changes.filter((c) => c.type !== 'select' || !c.selected) : changes),
    [onEdgesChange],
  );
  const letGo = useCallback(() => {
    flow.getState().resetSelectedElements();
    flow.setState({ nodesSelectionActive: false });
  }, [flow]);
  const send = useCallback((msg: Message) => conn.send(msg), []);
  const opened = useRef(Date.now());
  const held = useRef(new Map<string, XY & { until: number }>());
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const shown = useRef(snapshot);
  // As the canvas opens, things show up one after the other; later on, at once.
  const turn = (i: number) => (Date.now() - opened.current < 1500 ? Math.min(i * 70, 560) : 0);

  useEffect(() => {
    const was = shown.current;
    shown.current = snapshot;
    if (was.id !== snapshot.id || was.nodes === snapshot.nodes) return;
    const here = new Set(snapshot.nodes.map((n) => n.id));
    const gone = was.nodes.filter((n) => n.type !== 'drawing' && !here.has(n.id));
    if (gone.length) setGhosts((g) => [...g, ...gone]);
  }, [snapshot]);

  useEffect(() => {
    setNodes((prev) => {
      const byId = new Map(prev.map((n) => [n.id, n]));
      return snapshot.nodes.map((m, i) => {
        const at = held.current.get(m.id);
        if (at && ((m.x === at.x && m.y === at.y) || Date.now() > at.until)) held.current.delete(m.id);
        return toFlowNode(m, turn(i), byId.get(m.id), held.current.get(m.id));
      });
    });
  }, [snapshot.nodes, setNodes]);

  useEffect(() => {
    const nameOf = (id: string) => snapshot.nodes.find((n) => n.id === id)?.name ?? '?';
    setEdges((prev) => {
      const delays = new Map(prev.map((e) => [e.id, e.data?.delay]));
      const selected = new Set(prev.filter((e) => e.selected).map((e) => e.id));
      return snapshot.edges.map((e, i) => {
        const call = calls.filter((c) => c.edge === e.id).at(-1);
        return {
        id: e.id,
        source: e.a,
        target: e.b,
        type: 'rope',
        selected: selected.has(e.id),
        data: {
          style: e.style ?? 'rope',
          lit: Boolean(call),
          back: call?.from === e.b,
          call: call && { from: nameOf(call.from), to: nameOf(call.to), text: call.text },
          delay: delays.get(e.id) ?? turn(i + 4),
        },
        };
      });
    });
  }, [snapshot.edges, snapshot.nodes, calls, setEdges]);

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
    const id = getNav().focus;
    if (!id) return;
    const t = window.setTimeout(() => {
      setNav({ focus: null });
      focusOnOpen.current(id);
    }, 60);
    return () => window.clearTimeout(t);
  }, []);

  const removeNode = useCallback(
    async (id: string) => {
      const n = snapshot.nodes.find((x) => x.id === id);
      if (n?.type === 'terminal' && !(await ask(leaving(n.name)))) return;
      send({ t: 'node:remove', id });
    },
    [snapshot.nodes, send],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelModes();
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape' && (!el || el === document.body || el.closest('.canvas'))) letGo();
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
  }, [rf, cancelModes, startConnect, letGo]);

  const onNodeClick: NodeMouseHandler = useCallback(
    (e, node) => {
      // A plain click on one of several: only that one stays.
      if (many && mode !== 'connect' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        flow.getState().addSelectedNodes([node.id]);
        flow.setState({ nodesSelectionActive: false });
      }
      if (mode !== 'connect' || node.type === 'drawing') return;
      if (!connectFrom) return setConnectFrom(node.id);
      if (node.id !== connectFrom) send({ t: 'edge:add', a: connectFrom, b: node.id });
      cancelModes();
    },
    [mode, connectFrom, send, cancelModes, many, flow],
  );

  const land = useCallback(
    (dragged: Node[]) => {
      // It follows the mouse freely and only finds its place on the grid when it is let go.
      const landed = new Map<string, XY>();
      for (const n of dragged) {
        const snap = n.type === 'drawing' ? Math.round : (v: number) => Math.round(v / GRID) * GRID;
        const at = { x: snap(n.position.x), y: snap(n.position.y) };
        landed.set(n.id, at);
        held.current.set(n.id, { ...at, until: Date.now() + 3000 });
        send({ t: 'node:update', id: n.id, patch: at });
      }
      setNodes((all) => all.map((n) => (landed.has(n.id) ? { ...n, dragging: false, position: landed.get(n.id)!, className: 'landing' } : n)));
      window.setTimeout(() => setNodes((all) => all.map((n) => (landed.has(n.id) ? { ...n, className: undefined } : n))), 200);
    },
    [send, setNodes],
  );

  // The arrow keys move what is picked: when let go, on to the next square that way.
  const onArrowUp = (e: ReactKeyboardEvent) => {
    if (!e.key.startsWith('Arrow') || !(e.target as HTMLElement).matches('.react-flow__node, .react-flow__nodesselection-rect')) return;
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.ceil : Math.floor;
    const flat = e.key === 'ArrowRight' || e.key === 'ArrowLeft';
    const on = (v: number) => next(v / GRID) * GRID;
    const { x, y } = { x: flat ? on : Math.round, y: flat ? Math.round : on };
    land(rf.getNodes().filter((n) => n.selected).map((n) => ({ ...n, position: { x: x(n.position.x), y: y(n.position.y) } })));
  };

  const onBeforeDelete: OnBeforeDelete = useCallback(async ({ nodes: doomed }) => {
    const count = doomed.filter((n) => n.type === 'terminal').length;
    if (doomed.length > 1) {
      return ask({
        title: `Remover ${doomed.length} itens do canvas?`,
        text: count ? `${count === 1 ? 'Um deles é um agente: o programa dele é encerrado' : `${count} são agentes: os programas deles são encerrados`} e as mensagens deixam de aparecer aqui.` : undefined,
        yes: 'Remover',
        danger: true,
      });
    }
    if (!count) return true;
    return ask(leaving((doomed.find((n) => n.type === 'terminal')!.data.model as CanvasNode).name));
  }, []);

  const onDelete = useCallback(
    ({ nodes: gone, edges: cut }: { nodes: Node[]; edges: Edge[] }) => {
      const ids = new Set(gone.map((n) => n.id));
      if (ids.size) send({ t: 'node:remove', id: [...ids] });
      for (const e of cut) if (!ids.has(e.source) && !ids.has(e.target)) send({ t: 'edge:remove', id: e.id });
    },
    [send],
  );

  // What the canvas does by itself as it opens is not where the person left it.
  const onMoveEnd: OnMoveEnd = useCallback((e, viewport) => void ((e || Date.now() - opened.current > 1500) && send({ t: 'viewport', viewport })), [send]);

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
  const quickTerminal = (p: Preset) => addTerminal({ name: p.name, presetId: p.id, command: p.command, kind: p.kind, color: p.color, roleId: null, maestro: false, cwd: null });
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
  const clearDrawings = async () => {
    const n = drawingIds.length;
    if (!n || !(await ask({ title: n === 1 ? 'Apagar o desenho do canvas?' : `Apagar todos os ${n} desenhos do canvas?`, yes: 'Apagar', danger: true }))) return;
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
    () => ({ snapshot, statuses, roles, presets, calls, mode, connectFrom, many, send, focusNode, startConnect, removeNode }),
    [snapshot, statuses, roles, presets, calls, mode, connectFrom, many, send, focusNode, startConnect, removeNode],
  );

  const working = (id: string) => needOf(statuses[id]) === 'working';
  const busy = snapshot.nodes.some((n) => n.type === 'terminal' && working(n.id));
  const source = connectFrom ? snapshot.nodes.find((n) => n.id === connectFrom) : null;

  return (
    <CanvasCtx.Provider value={api}>
      <div
        ref={wrapper}
        className={`canvas mode-${mode} ${busy ? 'busy' : ''}`}
        data-bg={backdrop.id}
        onKeyUp={onArrowUp}
        onClick={(e) => (e.target as HTMLElement).matches('.react-flow__nodesselection-rect') && letGo()}
        onMouseMove={(e) => mode === 'connect' && connectFrom && setPointer(rf.screenToFlowPosition({ x: e.clientX, y: e.clientY }))}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onRopesChange}
          onNodeClick={onNodeClick}
          onNodeDragStop={(_, __, dragged) => (land(dragged), dragged.length > 1 && flow.setState({ nodesSelectionActive: true }))}
          onSelectionDragStop={(_, dragged) => land(dragged)}
          onSelectionStart={() => (sweeping.current = true)}
          onSelectionEnd={() => (sweeping.current = false)}
          selectionOnDrag={mode === 'select'}
          selectionMode={SelectionMode.Partial}
          selectionKeyCode={null} // Shift is for picking one more
          panOnDrag={mode === 'select' ? OTHER_BUTTONS : true}
          onBeforeDelete={onBeforeDelete}
          onDelete={onDelete}
          onMoveEnd={onMoveEnd}
          onPaneClick={() => mode === 'connect' && cancelModes()}
          defaultViewport={snapshot.viewport ?? { x: 80, y: 80, zoom: 0.8 }}
          fitView={fresh}
          fitViewOptions={{ padding: ROOM, minZoom: 0.3, maxZoom: 0.9 }}
          minZoom={0.1}
          maxZoom={2.5}
          autoPanSpeed={4} // counted per frame: the default runs away on fast screens
          panOnScroll
          deleteKeyCode={['Delete']}
          multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
          proOptions={{ hideAttribution: true }}
          nodesConnectable={false}
          elevateNodesOnSelect
        >
          {backdrop.pattern === 'dots' && <Background variant={BackgroundVariant.Dots} gap={GRID} size={1.2} color="var(--dots)" />}
          {backdrop.pattern === 'squares' && <Squares />}
          <MiniMap pannable zoomable className="minimap" nodeClassName={(n) => `${n.type} ${n.type === 'terminal' && working(n.id) ? 'working' : ''}`} maskColor="var(--map-shade)" />
          <Controls showInteractive={false} className="controls" fitViewOptions={{ padding: ROOM, duration: 300 }} />
          {ghosts.length > 0 && (
            <ViewportPortal>
              {ghosts.map((g) => (
                <div
                  key={g.id}
                  className="node node-ghost"
                  style={{ left: g.x, top: g.y, width: g.w, height: g.h }}
                  onAnimationEnd={() => setGhosts((all) => all.filter((x) => x !== g))}
                >
                  <header className="node-header">
                    <span className="node-title">{g.name}</span>
                  </header>
                </div>
              ))}
            </ViewportPortal>
          )}
          {mode === 'connect' && source && pointer && (
            <ViewportPortal>
              <svg className="connect-preview">
                <path d={looseLine(source.x + source.w / 2, source.y + source.h / 2, pointer.x, pointer.y)} />
              </svg>
            </ViewportPortal>
          )}
          {stroke && (
            <ViewportPortal>
              <svg className="draw-preview">
                <path d={smoothPath(stroke)} style={{ stroke: inkOf(ink) }} strokeWidth={3} fill="none" strokeLinecap="round" strokeLinejoin="round" />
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
            <Menu
              className="tb-btn main"
              label={
                <>
                  <Icon name="plus" /> <span>Agente</span>
                </>
              }
            >
              {(close) => (
                <>
                  {presets.map((p) => (
                    <button key={p.id} onClick={() => (quickTerminal(p), close())}>
                      <span className="swatch" style={{ background: p.color }} /> {p.name}
                    </button>
                  ))}
                  <hr />
                  <button onClick={() => (setCreating(true), close())}>
                    <Icon name="gear" /> Escolher nome, papel…
                  </button>
                </>
              )}
            </Menu>
            <button className="tb-btn" onClick={addNote} title="Nova nota">
              <Icon name="note" /> <span>Nota</span>
            </button>
            <button className="tb-btn" onClick={addPortal} title="Uma página da internet dentro do canvas">
              <Icon name="globe" /> <span>Portal</span>
            </button>
          </div>
          <div className="tb-group">
            <button
              className={`tb-btn ${mode === 'hand' ? 'active' : ''}`}
              title="Andar pelo canvas arrastando o fundo. Sem ela: botão direito, ou Espaço apertado"
              onClick={() => (mode === 'hand' ? cancelModes() : (cancelModes(), setMode('hand')))}
            >
              <Icon name="hand" /> <span>Mão</span>
            </button>
            <button
              className={`tb-btn ${mode === 'connect' ? 'active' : ''}`}
              title="Ligar um agente a outro, ou a uma nota (Ctrl+L com um selecionado)"
              onClick={() => (mode === 'connect' ? cancelModes() : (setMode('connect'), setConnectFrom(rf.getNodes().find((n) => n.selected && n.type !== 'drawing')?.id ?? null)))}
            >
              <Icon name="link" /> <span>Ligar</span>
            </button>
            <button className={`tb-btn ${mode === 'draw' ? 'active' : ''}`} title="Desenhar à mão livre" onClick={() => (mode === 'draw' ? cancelModes() : (cancelModes(), setMode('draw')))}>
              <Icon name="pen" /> <span>Desenhar</span>
            </button>
            <button
              className={`tb-btn ${mode === 'erase' ? 'active' : ''}`}
              title="Borracha: passe sobre um traço para apagá-lo"
              onClick={() => (mode === 'erase' ? cancelModes() : (cancelModes(), setMode('erase')))}
            >
              <Icon name="eraser" /> <span>Borracha</span>
            </button>
            {mode === 'draw' && (
              <div className="inks">
                {INK.map((c) => (
                  <button key={c} className={`ink ${c === ink ? 'on' : ''}`} style={{ background: inkOf(c) }} onClick={() => setInk(c)} title={c} />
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
            <button className="tb-btn" onClick={() => openDialog({ kind: 'roles' })} title="Papéis dos agentes">
              <Icon name="role" /> <span>Papéis</span>
            </button>
            <button className="tb-btn" onClick={() => openDialog({ kind: 'routines' })} title="Pedidos com hora marcada">
              <Icon name="clock" /> <span>Rotinas</span>
            </button>
            <Menu
              className="tb-btn"
              align="right"
              title="Guardar esta equipe em um arquivo para usar em outro projeto"
              label={
                <>
                  <Icon name="score" /> <span>Partitura</span>
                </>
              }
            >
              {(close) => (
                <>
                  <button onClick={() => (exportArrangement(), close())}>
                    <Icon name="down" /> Salvar a equipe em um arquivo
                  </button>
                  <button onClick={() => (fileInput.current?.click(), close())}>
                    <Icon name="folder" /> Abrir uma equipe salva…
                  </button>
                </>
              )}
            </Menu>
            <BackdropMenu />
          </div>
        </div>

        {mode === 'connect' && (
          <div className="mode-hint">{connectFrom ? 'Agora clique em quem vai conversar com ele' : 'Clique em um agente ou nota'} · Esc cancela</div>
        )}
        {mode === 'hand' && <div className="mode-hint">Arraste o fundo para andar pelo canvas · Esc volta a selecionar</div>}
        {mode === 'select' && many && <div className="mode-hint">{picked} selecionados · Arraste para mover todos · Delete remove · Esc solta</div>}
        {mode === 'draw' && <div className="mode-hint">Arraste para desenhar · Esc sai do modo desenho</div>}
        {mode === 'erase' && <div className="mode-hint">Passe a borracha sobre um traço para apagá-lo (só apaga desenhos) · Esc sai</div>}
        {!snapshot.nodes.length && (
          <div className="canvas-empty">
            <h2>O mapa da equipe</h2>
            <p>Crie agentes e ligue um ao outro com uma corda: quem está ligado pode conversar e dividir o trabalho. Notas ligadas são lidas por todos.</p>
            <div className="card-actions">
              {presets.slice(0, 2).map((p) => (
                <button key={p.id} className="btn primary" onClick={() => quickTerminal(p)}>
                  <Icon name="plus" /> {p.name}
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
      </div>
      {creating && <NewAgent workspace={data} onClose={() => setCreating(false)} onCreate={addTerminal} />}
    </CanvasCtx.Provider>
  );
}
