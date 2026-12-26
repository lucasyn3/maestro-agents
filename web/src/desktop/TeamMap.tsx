import { useMemo, useState } from 'react';
import { NEED_LABEL, byNeed, lineOf, needOf } from '../agents';
import { openAgent, openView, recall, remember } from '../nav';
import { useProject, useWorkspace } from '../store';
import type { AgentInfo } from '../types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

const FOLDED = 'maestro.mapa';
const W = 260;
const RX = W / 2 - 30;
const TOP = 24; // from the edge of the map to the center of the highest face
const BELOW = 32; // and from the center of the lowest one, with its name, to the other edge
const FACE_Y = 21; // from the top of a button to the center of its face; the name goes below
const APART = 47; // between neighbors around the circle
const LOOSE_ROW = 50;

type Spot = { x: number; y: number };
type Link = [string, string];

// Neighbors around the circle are the ones who talk to each other: swaps places while that shortens the lines.
function neighbors(ids: string[], links: Link[]): string[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const inside = links.filter(([a, b]) => at.has(a) && at.has(b));
  const cost = () =>
    inside.reduce((sum, [a, b]) => {
      const d = Math.abs(at.get(a)! - at.get(b)!);
      return sum + Math.min(d, ids.length - d) ** 2;
    }, 0);
  const swap = (a: string, b: string) => {
    const [i, j] = [at.get(a)!, at.get(b)!];
    at.set(a, j);
    at.set(b, i);
  };
  let best = cost();
  for (let round = 0, better = true; better && round < 12; round++) {
    better = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        swap(ids[i], ids[j]);
        const now = cost();
        if (now < best) {
          best = now;
          better = true;
        } else swap(ids[i], ids[j]);
      }
    }
  }
  return [...ids].sort((a, b) => at.get(a)! - at.get(b)!);
}

// Points at the same distance from each other along an ellipse, from the top.
function around(count: number, ry: number): Spot[] {
  const steps = 720;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (i / steps) * Math.PI * 2 - Math.PI / 2;
    return { x: Math.cos(angle) * RX, y: Math.sin(angle) * ry };
  });
  const walked = [0];
  for (let i = 1; i <= steps; i++) walked.push(walked[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const start = count === 2 ? 0.25 : 0; // two of them stand side by side
  return Array.from({ length: count }, (_, k) => points[walked.findIndex((d) => d >= ((k / count + start) % 1) * walked[steps])]);
}

// Whoever is connected to most of the team in the middle, the others around, and in a row below those who are
// connected to nobody.
function arrange(agents: { id: string; maestro?: boolean }[], links: Link[]) {
  const degree = (id: string) => links.filter((l) => l.includes(id)).length;
  const tied = agents.filter((a) => degree(a.id));
  const loose = agents.filter((a) => !degree(a.id));
  const [first] = [...tied].sort((a, b) => degree(b.id) - degree(a.id) || Number(b.maestro ?? false) - Number(a.maestro ?? false));
  const hub = first && tied.length > 3 && degree(first.id) >= (tied.length - 1) * 0.6 ? first.id : null;
  const ring = neighbors(tied.map((a) => a.id).filter((id) => id !== hub), links);

  const pair = ring.length === 2; // side by side, and not so far from each other
  let ry = hub ? 62 : pair ? 0 : 34;
  while (!pair && ry < 170 && Math.PI * (3 * (RX + ry) - Math.sqrt((3 * RX + ry) * (RX + 3 * ry))) < ring.length * APART) ry += 4;
  const middle = { x: W / 2, y: TOP + ry };
  const spots = new Map<string, Spot>();
  if (hub) spots.set(hub, middle);
  around(ring.length, ry).forEach((p, i) => spots.set(ring[i], { x: middle.x + p.x * (pair ? 0.55 : 1), y: middle.y + p.y }));

  const circle = ring.length ? TOP + ry * 2 + BELOW : 0;
  const perRow = Math.min(5, loose.length);
  loose.forEach((a, i) => {
    const inRow = Math.min(perRow, loose.length - Math.floor(i / perRow) * perRow);
    spots.set(a.id, { x: W / 2 + ((i % perRow) - (inRow - 1) / 2) * 50, y: circle + 4 + FACE_Y + Math.floor(i / perRow) * LOOSE_ROW });
  });
  return { spots, middle: hub ? middle : null, height: circle + (loose.length ? 8 + Math.ceil(loose.length / perRow) * LOOSE_ROW : 0) };
}

// Lines bend a little inwards, and go around the one in the middle when it is not about them.
function line(a: Spot, b: Spot, middle: Spot | null): string {
  let [cx, cy] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  if (middle && a !== middle && b !== middle) {
    const [dx, dy] = [cx - middle.x, cy - middle.y];
    const far = Math.hypot(dx, dy) || 0.1;
    const keep = Math.max(far * 0.72, 44);
    [cx, cy] = [middle.x + (dx / far) * keep, middle.y + (dy / far) * keep];
  }
  return `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`;
}

// What the team is up to, in one sentence.
function Caption({ agents, wsId }: { agents: AgentInfo[]; wsId: string }) {
  const calls = useWorkspace(wsId)?.calls ?? [];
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

// The team at a glance: who is connected to whom, who is at work, who needs the person and who is calling whom.
// The agent under the mouse has its connections lit.
export function TeamMap({ wsId }: { wsId: string }) {
  const project = useProject(wsId);
  const workspace = useWorkspace(wsId);
  const [folded, setFolded] = useState(() => recall(FOLDED) === '0');
  const [over, setOver] = useState<string | null>(null);
  // Placing everyone takes some work, and only changes with the team and its ropes.
  const team = JSON.stringify(project?.agents.map((a) => ({ id: a.id, maestro: a.maestro })) ?? []);
  const known = new Set(project?.agents.map((a) => a.id));
  const ties = JSON.stringify(workspace?.snapshot.edges.filter((e) => known.has(e.a) && known.has(e.b)).map((e) => [e.a, e.b]) ?? []);
  const map = useMemo(() => arrange(JSON.parse(team), JSON.parse(ties)), [team, ties]);
  if (!project || !workspace || !project.agents.length) return null;
  const { calls } = workspace;
  const { spots, middle, height } = map;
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
        <div className="team-map-field" style={{ aspectRatio: `${W} / ${height}` }}>
          <svg viewBox={`0 0 ${W} ${height}`} aria-hidden>
            {links.map(([a, b]) => (
              <path key={`${a} ${b}`} className={`map-line ${over ? (a === over || b === over ? 'near' : 'aside') : ''}`} d={line(spots.get(a)!, spots.get(b)!, middle)} />
            ))}
            {calls.map((c) => {
              const [a, b] = [spots.get(c.from), spots.get(c.to)];
              if (!a || !b) return null;
              const d = line(a, b, middle);
              return (
                <g key={c.id}>
                  <path className="map-call" d={d} />
                  <circle className="map-signal" r="3.2">
                    <animateMotion dur="1.3s" repeatCount="indefinite" path={d} />
                  </circle>
                </g>
              );
            })}
          </svg>
          {project.agents.map((a) => {
            const at = spots.get(a.id);
            if (!at) return null;
            const need = needOf(a.status);
            const called = calls.some((c) => c.to === a.id);
            return (
              <button
                key={a.id}
                className={`map-face ${need} ${called ? 'called' : ''} ${over && !near.has(a.id) ? 'aside' : ''}`}
                style={{ left: `${(at.x / W) * 100}%`, top: `${((at.y - FACE_Y) / height) * 100}%` }}
                onPointerEnter={(e) => e.pointerType === 'mouse' && setOver(a.id)}
                onPointerLeave={() => setOver(null)}
                title={`${a.name} · ${NEED_LABEL[need]}`}
                aria-label={`${a.name}: ${NEED_LABEL[need]}`}
                onClick={() => openAgent(wsId, a.id)}
              >
                <Avatar agent={a} size={26} />
                <span className="map-name">{a.name}</span>
              </button>
            );
          })}
        </div>
      )}
      <Caption agents={project.agents} wsId={wsId} />
    </section>
  );
}
