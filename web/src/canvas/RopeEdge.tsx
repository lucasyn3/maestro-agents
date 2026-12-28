import { useEffect, useRef, type CSSProperties } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useInternalNode, type EdgeProps, type InternalNode } from '@xyflow/react';
import { useCanvas } from './context';
import { still, useFlash, useSpring } from './motion';
import { clamp, endOf, type Box } from './rope';
import { Icon } from '../ui/Icon';

function box(n: InternalNode): Box {
  return {
    x: n.internals.positionAbsolute.x,
    y: n.internals.positionAbsolute.y,
    w: n.measured.width ?? n.width ?? 0,
    h: n.measured.height ?? n.height ?? 0,
  };
}

// The ends glide along the blocks; the middle hangs loose and floats after them.
const ENDS = { pull: 260, drag: 32, reach: 4000 };
const SLACK = { pull: 46, drag: 8, reach: 110 };

// back: the call goes from the end to the start. delay: when the rope shows up, as the canvas opens.
type RopeData = { style: 'rope' | 'circuit'; lit: boolean; back: boolean; call?: { from: string; to: string; text: string }; delay: number };

// The message on its way: a spark and its tail.
function Spark({ path, back }: { path: string; back: boolean }) {
  return (
    <g className="rope-spark">
      {[3.8, 3.1, 2.4, 1.7].map((r, i) => (
        <circle key={r} r={r} opacity={1 - i * 0.22}>
          <animateMotion dur="2.2s" begin={`${i * 0.05 - 2.2}s`} repeatCount="indefinite" calcMode="linear" keyTimes="0;1" keyPoints={back ? '1;0' : '0;1'} path={path} />
        </circle>
      ))}
    </g>
  );
}

// A cable between two nodes: a sagging rope by default, or an orthogonal "circuit" trace.
export function RopeEdge(props: EdgeProps) {
  const s = useInternalNode(props.source);
  const t = useInternalNode(props.target);
  return s && t ? <Rope {...props} sb={box(s)} tb={box(t)} /> : null;
}

function Rope({ id, data, selected, sb, tb }: EdgeProps & { sb: Box; tb: Box }) {
  const { send } = useCanvas();
  const { style, lit, back, call, delay } = data as RopeData;
  const from = endOf(sb, tb);
  const to = endOf(tb, sb);

  const dx = to.x - from.x;
  const dist = Math.hypot(dx, to.y - from.y) || 1;
  const reach = clamp(dist * 0.42, 14, 190);
  // A little slack: it hangs where it runs sideways, and bows where it runs down.
  const across = Math.abs(dx) / dist;
  const sag = Math.min(64, dist * 0.16) * across;
  const bow = Math.min(26, dist * 0.12) * (1 - across);

  // Relative to each block, so that the ends never come off while one is dragged.
  const [ax, ay, bx, by] = useSpring([from.x - sb.x, from.y - sb.y, to.x - tb.x, to.y - tb.y], ENDS);
  const start = [sb.x + ax, sb.y + ay];
  const end = [tb.x + bx, tb.y + by];
  const [px, py, qx, qy] = useSpring(
    [from.x + from.nx * reach + bow, from.y + from.ny * reach + sag, to.x + to.nx * reach + bow, to.y + to.ny * reach + sag],
    SLACK,
    lit,
  );

  // When the call ends, a light goes back to whoever called.
  const [returning, giveBack] = useFlash(1100);
  const before = useRef({ lit, back });
  useEffect(() => {
    if (before.current.lit && !lit) giveBack();
    if (lit || !before.current.lit) before.current = { lit, back };
    else before.current = { lit, back: before.current.back };
  }, [lit, back, giveBack]);

  const called = back ? sb : tb;

  let path: string;
  let lx: number;
  let ly: number;
  if (style === 'circuit') {
    [path, lx, ly] = getSmoothStepPath({
      sourceX: start[0],
      sourceY: start[1],
      targetX: end[0],
      targetY: end[1],
      sourcePosition: from.side,
      targetPosition: to.side,
      borderRadius: 18,
    });
  } else {
    path = `M ${start[0]} ${start[1]} C ${px} ${py} ${qx} ${qy} ${end[0]} ${end[1]}`;
    lx = (start[0] + end[0] + 3 * (px + qx)) / 8;
    ly = (start[1] + end[1] + 3 * (py + qy)) / 8;
  }

  return (
    <g className="rope-group" style={{ '--delay': `${delay}ms` } as CSSProperties}>
      {lit && <path d={path} className="rope-halo" fill="none" />}
      <BaseEdge id={id} path={path} pathLength={1} className={`rope ${selected ? 'selected' : ''} ${lit ? 'lit' : ''}`} interactionWidth={18} />
      {lit && !still() && <Spark path={path} back={back} />}
      {returning && <path d={path} pathLength={100} className={`rope-return ${before.current.back ? '' : 'back'}`} fill="none" />}
      <circle cx={start[0]} cy={start[1]} r={3} className={`rope-plug ${lit ? 'lit' : ''}`} />
      <circle cx={end[0]} cy={end[1]} r={3} className={`rope-plug ${lit ? 'lit' : ''}`} />
      <EdgeLabelRenderer>
        {call && (
          <div className="call-chip" style={{ transform: `translate(${called.x}px, ${called.y - 9}px) translateY(-100%)`, maxWidth: called.w }}>
            <div>
              <b>
                {call.from} → {call.to}
              </b>
              <span>{call.text}</span>
            </div>
          </div>
        )}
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
    </g>
  );
}
