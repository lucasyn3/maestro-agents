import { BaseEdge, EdgeLabelRenderer, Position, getSmoothStepPath, useInternalNode, type EdgeProps, type InternalNode } from '@xyflow/react';
import { useCanvas } from './context';
import { Icon } from '../ui/Icon';

type Box = { x: number; y: number; w: number; h: number };

function box(n: InternalNode): Box {
  return {
    x: n.internals.positionAbsolute.x,
    y: n.internals.positionAbsolute.y,
    w: n.measured.width ?? n.width ?? 0,
    h: n.measured.height ?? n.height ?? 0,
  };
}

const center = (b: Box): [number, number] => [b.x + b.w / 2, b.y + b.h / 2];

// Point where the line from the box centre towards `to` leaves the box.
function borderPoint(b: Box, to: [number, number]): [number, number] {
  const [cx, cy] = center(b);
  const dx = to[0] - cx;
  const dy = to[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const scale = Math.min(b.w / 2 / Math.abs(dx || 1e-9), b.h / 2 / Math.abs(dy || 1e-9));
  return [cx + dx * scale, cy + dy * scale];
}

function sideOf(b: Box, [x, y]: [number, number]): Position {
  const eps = 1;
  if (Math.abs(y - b.y) < eps) return Position.Top;
  if (Math.abs(y - (b.y + b.h)) < eps) return Position.Bottom;
  if (Math.abs(x - b.x) < eps) return Position.Left;
  return Position.Right;
}

type RopeData = { style: 'rope' | 'circuit'; lit: boolean };

// A cable between two nodes: a sagging rope by default, or an orthogonal "circuit" trace.
export function RopeEdge({ id, source, target, data, selected }: EdgeProps) {
  const { send } = useCanvas();
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  if (!s || !t) return null;
  const { style, lit } = data as RopeData;
  const sb = box(s);
  const tb = box(t);
  const start = borderPoint(sb, center(tb));
  const end = borderPoint(tb, center(sb));

  let path: string;
  let lx: number;
  let ly: number;
  if (style === 'circuit') {
    [path, lx, ly] = getSmoothStepPath({
      sourceX: start[0],
      sourceY: start[1],
      targetX: end[0],
      targetY: end[1],
      sourcePosition: sideOf(sb, start),
      targetPosition: sideOf(tb, end),
      borderRadius: 18,
    });
  } else {
    const dx = end[0] - start[0];
    const dist = Math.hypot(dx, end[1] - start[1]) || 1;
    const sag = Math.min(180, 24 + dist * 0.2);
    // Gravity pulls the rope down; a mostly vertical rope also bows sideways so it still reads as slack.
    const bow = sag * 0.6 * (1 - Math.abs(dx) / dist);
    const cx = (start[0] + end[0]) / 2 + bow;
    const cy = (start[1] + end[1]) / 2 + sag;
    path = `M ${start[0]} ${start[1]} Q ${cx} ${cy} ${end[0]} ${end[1]}`;
    lx = (start[0] + end[0]) / 2 + bow / 2;
    ly = (start[1] + end[1]) / 2 + sag / 2;
  }

  return (
    <>
      <BaseEdge id={id} path={path} className={`rope ${selected ? 'selected' : ''} ${lit ? 'lit' : ''}`} interactionWidth={18} />
      {lit && <path d={path} className="rope-pulse" fill="none" />}
      <circle cx={start[0]} cy={start[1]} r={4} className="rope-plug" />
      <circle cx={end[0]} cy={end[1]} r={4} className="rope-plug" />
      <EdgeLabelRenderer>
        <div className={`edge-tools nodrag nopan ${selected ? 'visible' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}>
          <button
            className="icon-btn"
            title={style === 'rope' ? 'Estilo circuito' : 'Estilo corda'}
            onClick={() => send({ t: 'edge:update', id, patch: { style: style === 'rope' ? 'circuit' : 'rope' } })}
          >
            <Icon name={style === 'rope' ? 'circuit' : 'rope'} size={14} />
          </button>
          <button className="icon-btn danger" title="Cortar a conexão" onClick={() => send({ t: 'edge:remove', id })}>
            <Icon name="close" size={14} />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
