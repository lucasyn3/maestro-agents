import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { NEED_LABEL, byNeed, colorOf, initials, lineOf, needOf } from '../agents';
import { clamp, endOf, type Box } from '../canvas/rope';
import { openAgent, openView, recall, remember } from '../nav';
import { useProject, useWorkspace } from '../store';
import { still } from '../canvas/motion';
import type { AgentInfo, Call } from '../types';
import { Mark } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

const FOLDED = 'maestro.mapa';
const W = 260;
const PAD = 9;
const GAP = 5; // between two cards
const NAME = 13; // the height of a name, below its card
const TALL = 240; // as high as the map may get
const LEVEL = 130; // blocks this close to the same height, or to the same column, are drawn aligned
const FAR = 200; // an empty stretch of the canvas is never longer than this here
const LARGEST = 0.1; // of the size on the canvas
// Cards as large as the team lets them be, with their names while there is room for those. Being where they are on the
// canvas comes first: seven side by side there are seven side by side here.
const SIZES = [
  { w: 58, h: 36, named: true },
  { w: 48, h: 30, named: true },
  { w: 40, h: 25, named: true },
  { w: 30, h: 22, named: false },
  { w: 25, h: 20, named: false },
  { w: 21, h: 18, named: false },
];
const FEW = 9; // blocks: with more, notes and portals are left out
const MANY = 16; // agents: with more, places and ropes say nothing at this size, and the team stands in rows
const TIDY = 3; // rows on the canvas: a team of more than FEW standing in more than these is a tangle here, too
// The rows of a large team: how many side by side, by how many there are.
const ROWS = [
  { upTo: 20, across: 4, h: 25, named: true },
  { upTo: 30, across: 5, h: 23, named: true },
  { upTo: 36, across: 6, h: 21, named: true },
  { upTo: Infinity, across: 8, h: 19, named: false },
];

type Link = [string, string];
type Block = Box & { id: string; type: string; lead?: boolean };
type Card = { id: string; type: string; box: Box };
interface Layout {
  cards: Card[];
  height: number;
  named: boolean;
  rows: boolean; // side by side in rows, and not where they are on the canvas
}

// The middle of each block along one direction, with the long empty stretches of the canvas shortened: one agent
// left far away does not make all the others tiny.
function closer(blocks: Block[], at: 'x' | 'y', size: 'w' | 'h'): number[] {
  const order = blocks.map((_, i) => i).sort((i, j) => blocks[i][at] - blocks[j][at]);
  const middles: number[] = [];
  let end = blocks[order[0]][at];
  let cut = end;
  for (const i of order) {
    const b = blocks[i];
    cut += Math.max(0, b[at] - end - FAR);
    end = Math.max(end, b[at] + b[size]);
    middles[i] = b[at] + b[size] / 2 - cut;
  }
  let line = -Infinity;
  for (const i of blocks.map((_, k) => k).sort((a, b) => middles[a] - middles[b])) {
    if (middles[i] - line > LEVEL) line = middles[i];
    middles[i] = line;
  }
  const first = Math.min(...middles);
  return middles.map((m) => m - first);
}

// The canvas in miniature: everyone where the person left them. Cards have to be readable, so they are larger than
// the real scale would have them; the ones that would touch move apart along the direction they already are,
// and up or down a whole row goes together. Nothing when they do not fit.
function inPlace(blocks: Block[], sizes: typeof SIZES): Layout | null {
  const xs = closer(blocks, 'x', 'w');
  const ys = closer(blocks, 'y', 'h');
  const [wide, high] = [Math.max(...xs), Math.max(...ys)];
  const sameRow = (i: number, j: number) => {
    const [a, b] = [blocks[i], blocks[j]];
    return ys[i] === ys[j] || Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > Math.min(a.h, b.h) * 0.3;
  };

  for (const size of sizes) {
    const cell = { w: size.w + GAP, h: size.h + GAP + (size.named ? NAME : 5) };
    const room = { x: W - PAD * 2 - size.w, y: TALL - PAD * 2 - cell.h + GAP };
    const kx = Math.min(LARGEST, room.x / (wide || 1));
    const ky = Math.min(LARGEST, room.y / (high || 1), Math.max(kx, cell.h / 520));
    const left = (room.x - wide * kx) / 2;
    const at = blocks.map((_, i) => ({ x: left + xs[i] * kx, y: ys[i] * ky }));
    let touching = true;
    for (let round = 0; touching && round < 400; round++) {
      touching = false;
      for (let i = 0; i < at.length; i++) {
        for (let j = i + 1; j < at.length; j++) {
          const [a, b] = [at[i], at[j]];
          const over = { x: cell.w - Math.abs(a.x - b.x), y: cell.h - Math.abs(a.y - b.y) };
          if (over.x < 0.5 || over.y < 0.5) continue;
          touching = true;
          const axis = sameRow(i, j) ? 'x' : 'y';
          const real = axis === 'x' ? xs[j] - xs[i] : ys[j] - ys[i];
          const push = (over[axis] / 2) * (real < 0 ? -1 : 1);
          a[axis] = clamp(a[axis] - push, 0, room[axis]);
          b[axis] = clamp(b[axis] + push, 0, room[axis]);
          if (axis === 'y') at.forEach((p, k) => (p.y = ys[k] === ys[i] ? a.y : ys[k] === ys[j] ? b.y : p.y));
        }
      }
    }
    if (touching) continue;
    const top = Math.min(...at.map((p) => p.y));
    return {
      cards: blocks.map((b, i) => ({ id: b.id, type: b.type, box: { x: PAD + at[i].x, y: PAD + at[i].y - top, w: size.w, h: size.h } })),
      height: PAD * 2 + Math.max(...at.map((p) => p.y)) - top + cell.h - GAP,
      named: size.named,
      rows: false,
    };
  }
  return null;
}

// Everyone in rows, in the order they have on the canvas and, if that does not make too many, each row of the canvas
// starting one here. Otherwise the Maestro comes first.
function inRows(agents: Block[]): Layout {
  const { across, h, named } = ROWS.find((r) => agents.length <= r.upTo)!;
  const xs = closer(agents, 'x', 'w');
  const ys = closer(agents, 'y', 'h');
  const order = agents.map((_, i) => i).sort((i, j) => Number(agents[j].lead ?? false) - Number(agents[i].lead ?? false) || ys[i] - ys[j] || xs[i] - xs[j]);
  const gap = 7;
  const w = (W - PAD * 2 - gap * (across - 1)) / across;
  const step = h + gap + (named ? NAME : 0);
  const lines: number[][] = [];
  for (const y of [...new Set(ys)].sort((a, b) => a - b)) {
    const row = agents.map((_, i) => i).filter((i) => ys[i] === y).sort((i, j) => xs[i] - xs[j]);
    for (let n = 0; n < row.length; n += across) lines.push(row.slice(n, n + across));
  }
  if (lines.length > Math.ceil(agents.length / across) + 1) lines.splice(0, Infinity, ...Array.from({ length: Math.ceil(agents.length / across) }, (_, n) => order.slice(n * across, (n + 1) * across)));
  const top = PAD + 3; // the crown stands above its card
  return {
    // Every row in the middle, as whoever leads usually is on the canvas.
    cards: lines.flatMap((row, r) => row.map((i, n) => ({ id: agents[i].id, type: agents[i].type, box: { x: (W - row.length * (w + gap) + gap) / 2 + n * (w + gap), y: top + r * step, w, h } }))),
    height: top + lines.length * step - gap + PAD,
    named,
    rows: true,
  };
}

// Notes and portals are the first to go when there is no room.
function arrange(blocks: Block[]): Layout | null {
  const agents = blocks.filter((b) => b.type === 'terminal');
  if (!agents.length) return null;
  if (agents.length > MANY || (agents.length > FEW && new Set(closer(agents, 'y', 'h')).size > TIDY)) return inRows(agents);
  for (const named of [true, false]) {
    const sizes = SIZES.filter((s) => s.named === named);
    const found = (blocks.length <= FEW && inPlace(blocks, sizes)) || inPlace(agents, sizes);
    if (found) return found;
  }
  return inRows(agents);
}

// A rope like the ones of the canvas, a little loose.
function line(a: Box, b: Box): string {
  const [from, to] = [endOf(a, b, 7), endOf(b, a, 7)];
  const dx = Math.abs(to.x - from.x);
  const dist = Math.hypot(dx, to.y - from.y) || 1;
  const reach = clamp(dist * 0.42, 3, 46);
  const sag = Math.min(12, dist * 0.14) * (dx / dist);
  return `M${from.x} ${from.y}C${from.x + from.nx * reach} ${from.y + from.ny * reach + sag} ${to.x + to.nx * reach} ${to.y + to.ny * reach + sag} ${to.x} ${to.y}`;
}

// The way of a message: the rope itself or, between two cards side by side, an arch over them, long enough to be seen.
function way(a: Box, b: Box): string {
  const [from, to] = [endOf(a, b, 7), endOf(b, a, 7)];
  if (Math.hypot(to.x - from.x, to.y - from.y) > 16) return line(a, b);
  const top = Math.min(a.y, b.y);
  return `M${a.x + a.w / 2} ${a.y}C${a.x + a.w / 2} ${top - 15} ${b.x + b.w / 2} ${top - 15} ${b.x + b.w / 2} ${b.y}`;
}

// A message on its way: the rope lights up and a row of lights runs along it, always at the same pace. Going out they
// have the color of Maestro; when the call ends, green ones come back to whoever called.
function Flow({ from, to, back }: { from: Box; to: Box; back?: boolean }) {
  const d = back ? way(to, from) : way(from, to);
  const time = Math.max(0.9, Math.min(2.2, (Math.hypot(to.x - from.x, to.y - from.y) + 20) / 75));
  const count = time > 1.4 ? 4 : 3;
  return (
    <g className={`map-flow ${back ? 'back' : ''}`}>
      <path className="map-flow-glow" d={d} />
      <path className="map-flow-line" d={d} />
      {!still() &&
        Array.from({ length: count }, (_, i) => (
          <circle key={i} r="2.7">
            <animateMotion dur={`${time}s`} begin={`${(-i * time) / count}s`} repeatCount="indefinite" path={d} />
          </circle>
        ))}
    </g>
  );
}

// The calls that have just ended, for as long as their light takes to come back.
function useEnded(calls: Call[]): Call[] {
  const before = useRef(calls);
  const [ended, setEnded] = useState<Call[]>([]);
  const timers = useRef(new Set<number>());
  useEffect(() => {
    const over = before.current.filter((c) => !calls.some((x) => x.id === c.id));
    before.current = calls;
    if (!over.length) return;
    setEnded((list) => [...list, ...over]);
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      setEnded((list) => list.filter((c) => !over.includes(c)));
    }, 2600);
    timers.current.add(timer);
  }, [calls]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  return ended;
}

const NO_CALLS: Call[] = [];

// What the team is up to, in one sentence.
function Caption({ agents, wsId, over }: { agents: AgentInfo[]; wsId: string; over: string | null }) {
  const calls = useWorkspace(wsId)?.calls ?? [];
  const pointed = agents.find((a) => a.id === over);
  if (pointed)
    return (
      <p>
        <b>{pointed.name}</b> · {NEED_LABEL[needOf(pointed.status)]}
      </p>
    );
  const name = (id: string) => agents.find((a) => a.id === id)?.name ?? '?';
  const call = calls.at(-1);
  if (call)
    return (
      <p title={call.text}>
        <b>{name(call.from)}</b> chamou <b>{name(call.to)}</b>: {call.text}
      </p>
    );
  const first = [...agents].sort(byNeed)[0];
  const need = first && needOf(first.status);
  if (need === 'attention')
    return (
      <p className="attention">
        <b>{first.name}</b> precisa de você
      </p>
    );
  const working = agents.filter((a) => needOf(a.status) === 'working');
  if (working.length === 1)
    return (
      <p title={lineOf(working[0])}>
        <b>{working[0].name}</b>: {lineOf(working[0])}
      </p>
    );
  return <p>{working.length ? `${working.length} agentes trabalhando` : 'Ninguém trabalhando agora'}</p>;
}

// The canvas in miniature: where everyone is, who is connected to whom, who is at work, who needs the person and who is calling whom.
// A large team stands in rows. The agent under the mouse has its connections lit.
export function TeamMap({ wsId }: { wsId: string }) {
  const project = useProject(wsId);
  const workspace = useWorkspace(wsId);
  const [folded, setFolded] = useState(() => recall(FOLDED) === '0');
  const [over, setOver] = useState<string | null>(null);
  const ended = useEnded(workspace?.calls ?? NO_CALLS);
  // Placing everyone takes some work, and only changes when something moves on the canvas.
  const shown = workspace?.snapshot.nodes.filter((n) => n.type !== 'drawing') ?? [];
  const blocks = JSON.stringify(shown.map(({ id, type, x, y, w, h }) => ({ id, type, x, y, w, h, lead: project?.agents.some((a) => a.id === id && a.maestro) })));
  const known = new Set(shown.map((n) => n.id));
  const ties = JSON.stringify(workspace?.snapshot.edges.filter((e) => known.has(e.a) && known.has(e.b)).map((e) => [e.a, e.b]) ?? []);
  const map = useMemo(() => arrange(JSON.parse(blocks)), [blocks]);
  if (!project || !workspace || !map || !project.agents.length) return null;
  const { calls } = workspace;
  const { cards, height, named, rows } = map;
  const spots = new Map(cards.map((c) => [c.id, c.box]));
  const links = JSON.parse(ties) as Link[];
  const near = new Set(over ? [over, ...links.filter((l) => l.includes(over)).flat()] : []);

  const fold = () => {
    remember(FOLDED, folded ? '1' : '0');
    setFolded(!folded);
  };

  return (
    <section className={`team-map ${folded ? 'folded' : ''}`} aria-label="Equipe ao vivo">
      <header>
        <button className="team-map-title" aria-expanded={!folded} onClick={fold}>
          <Icon name="chevron" size={12} /> Equipe ao vivo
        </button>
        <button className="icon-btn" title="Abrir o canvas" onClick={() => openView('canvas')}>
          <Icon name="maximize" size={13} />
        </button>
      </header>
      {!folded && (
        <div className={`team-map-field ${rows ? 'in-rows' : ''}`} style={{ aspectRatio: `${W} / ${height}` }}>
          <svg viewBox={`0 0 ${W} ${height}`} aria-hidden>
            {!rows &&
              links.map(([a, b]) => {
                const [from, to] = [spots.get(a), spots.get(b)];
                return from && to && <path key={`${a} ${b}`} className={`map-line ${over ? (a === over || b === over ? 'near' : 'aside') : ''}`} d={line(from, to)} />;
              })}
          </svg>
          {cards.map(({ id, type, box }) => {
            const place = { left: `${(box.x / W) * 100}%`, top: `${(box.y / height) * 100}%`, width: `${(box.w / W) * 100}%`, '--card': `${W} / ${(box.h * W) / box.w}` };
            const aside = over && !near.has(id) ? 'aside' : '';
            const a = project.agents.find((x) => x.id === id);
            if (!a) {
              const name = shown.find((n) => n.id === id)?.name ?? '';
              if (type === 'terminal') return null; // just gone from the team
              return (
                <button key={id} className={`map-card ${type} ${aside}`} style={place as CSSProperties} title={name} aria-label={name} onClick={() => openView('canvas')}>
                  <Icon name={type === 'portal' ? 'globe' : 'note'} size={13} />
                </button>
              );
            }
            const need = needOf(a.status);
            const called = calls.some((c) => c.to === id);
            return (
              <button
                key={id}
                className={`map-card ${need} ${called ? 'called' : ''} ${aside}`}
                style={{ ...place, '--who': colorOf(a) } as CSSProperties}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(id)}
                onPointerLeave={() => setOver(null)}
                title={`${a.name} · ${NEED_LABEL[need]}`}
                aria-label={`${a.name}: ${NEED_LABEL[need]}`}
                onClick={() => openAgent(wsId, id)}
              >
                <span className="map-screen">
                  {named ? initials(a.name) : a.name.trim().slice(0, 2)}
                  {a.maestro && <Icon name="crown" size={9} />}
                </span>
                <Mark need={need} />
                {named && <span className="map-name">{a.name}</span>}
              </button>
            );
          })}
          <svg className="map-flows" viewBox={`0 0 ${W} ${height}`} aria-hidden>
            {[...calls, ...ended].map((c, i) => {
              const [from, to] = [spots.get(c.from), spots.get(c.to)];
              const back = i >= calls.length;
              return from && to && <Flow key={`${c.id} ${back}`} from={from} to={to} back={back} />;
            })}
          </svg>
        </div>
      )}
      <Caption agents={project.agents} wsId={wsId} over={over} />
    </section>
  );
}
