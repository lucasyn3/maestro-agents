import { useState } from 'react';
import { NEED_LABEL, byNeed, lineOf, needOf } from '../agents';
import { openAgent, openView, recall, remember } from '../nav';
import { useProject, useWorkspace } from '../store';
import type { AgentInfo } from '../types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

const FOLDED = 'maestro.mapa';
const W = 260;
const ROW = 50;
const PER_ROW = 5;
const FACE_Y = 21; // from the top of a row to the center of the face; the name goes below

type Spot = { x: number; y: number; row: number; col: number };

// Everyone in tidy rows, in the same order as the list: it has to be readable with two agents or with twenty.
function arrange(agents: AgentInfo[]) {
  const rows = Math.ceil(agents.length / PER_ROW);
  const cols = Math.ceil(agents.length / rows);
  const cell = Math.min(68, (W - 8) / cols);
  const left = (W - cell * cols) / 2;
  const spots = new Map<string, Spot>();
  agents.forEach((a, i) => {
    const [row, col] = [Math.floor(i / cols), i % cols];
    spots.set(a.id, { row, col, x: left + cell * (col + 0.5), y: 6 + row * ROW + FACE_Y });
  });
  return { spots, cell, height: 12 + rows * ROW };
}

// Over the heads of whoever is in between.
const line = (a: Spot, b: Spot) => {
  const between = a.row === b.row && Math.abs(a.col - b.col) > 1;
  return `M${a.x} ${a.y}Q${(a.x + b.x) / 2} ${(a.y + b.y) / 2 - (between ? 42 : 0)} ${b.x} ${b.y}`;
};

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

// The team at a glance: who is at work, who needs the person and who is calling whom. Who is connected to whom only
// shows for the agent under the mouse; the ropes themselves are on the canvas.
export function TeamMap({ wsId }: { wsId: string }) {
  const project = useProject(wsId);
  const workspace = useWorkspace(wsId);
  const [folded, setFolded] = useState(() => recall(FOLDED) === '0');
  const [over, setOver] = useState<string | null>(null);
  if (!project || !workspace || !project.agents.length) return null;
  const { calls, snapshot } = workspace;
  const { spots, cell, height } = arrange(project.agents);
  const near = new Set(over ? [over, ...snapshot.edges.flatMap((e) => (e.a === over ? [e.b] : e.b === over ? [e.a] : []))] : []);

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
            {calls.map((c) => {
              const [a, b] = [spots.get(c.from), spots.get(c.to)];
              if (!a || !b) return null;
              const d = line(a, b);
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
                style={{ left: `${(at.x / W) * 100}%`, top: `${((at.y - FACE_Y) / height) * 100}%`, width: `${(cell / W) * 100}%` }}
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
