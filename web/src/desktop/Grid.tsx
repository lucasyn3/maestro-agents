import { useEffect, useRef, useState } from 'react';
import { NEED_LABEL, needOf } from '../agents';
import { openAgent, recall, remember, setNav, useNav } from '../nav';
import { useWorkspace } from '../store';
import { AgentMenu } from '../talk/AgentMenu';
import { Thinking } from '../talk/Thinking';
import { TerminalView } from '../terminal/TerminalView';
import type { AgentInfo, Project } from '../types';
import { Avatar } from '../ui/Avatar';
import { Composer } from '../ui/Composer';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';

const COLS_KEY = 'maestro.overview.cols';
export const savedColumns = () => recall(COLS_KEY) ?? '0';
const MIN_TILE_W = 520;
const MIN_TILE_H = 320;
const GAP = 12;
const COLUMNS = [
  { id: '0', label: 'Auto' },
  { id: '1', label: '1' },
  { id: '2', label: '2' },
  { id: '3', label: '3' },
];

export function Columns({ value, onChange }: { value: string; onChange: (cols: string) => void }) {
  return (
    <div className="grid-columns">
      <span className="fold">Colunas</span>
      <Segmented
        label="Colunas"
        value={value}
        options={COLUMNS}
        onChange={(id) => {
          onChange(id);
          remember(COLS_KEY, id);
        }}
      />
    </div>
  );
}

function Tile({ wsId, a, alone }: { wsId: string; a: AgentInfo; alone: boolean }) {
  const [writing, setWriting] = useState(false);
  const workspace = useWorkspace(wsId);
  const need = needOf(a.status);
  const zoom = () => setNav({ maximized: alone ? null : a.id });
  return (
    <section className={`tile ${need}`}>
      <header onDoubleClick={(e) => e.target === e.currentTarget && zoom()}>
        <Avatar agent={a} size={24} />
        <b>{a.name}</b>
        {a.role && a.role !== a.name && <span className="tag">{a.role}</span>}
        <span className={`need ${need}`}>{NEED_LABEL[need]}</span>
        <span className="spacer" />
        <Thinking wsId={wsId} a={a} short />
        <button className={`icon-btn ${writing ? 'on' : ''}`} title="Escrever uma mensagem" onClick={() => setWriting(!writing)}>
          <Icon name="compose" />
        </button>
        <button className="icon-btn" title="Abrir a conversa" onClick={() => openAgent(wsId, a.id)}>
          <Icon name="chat" />
        </button>
        <button className="icon-btn" title={alone ? 'Voltar a todos (Esc)' : 'Só este'} onClick={zoom}>
          <Icon name={alone ? 'minimize' : 'maximize'} />
        </button>
        <AgentMenu wsId={wsId} a={a} />
      </header>
      <div className="terminal-body">
        <TerminalView id={a.id} autoFocus={alone} />
        {writing && workspace && <Composer id={a.id} snapshot={workspace.snapshot} placeholder={`Mensagem para ${a.name}…`} onClose={() => setWriting(false)} />}
      </div>
    </section>
  );
}

// Every terminal of the project at real size, so reading, selecting and copying behave like in a normal
// terminal. A single one can take the whole space.
export function Grid({ project, cols }: { project: Project; cols: string }) {
  const { maximized } = useNav();
  const [area, setArea] = useState({ w: 0, h: 0 });
  const grid = useRef<HTMLDivElement>(null);
  const alone = project.agents.find((a) => a.id === maximized);

  useEffect(() => {
    const el = grid.current!;
    const observer = new ResizeObserver(() => setArea({ w: el.clientWidth - GAP * 2, h: el.clientHeight - GAP * 2 }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!alone) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.activeElement?.closest('.xterm, textarea, input')) setNav({ maximized: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [alone]);

  // Columns as chosen (Auto: as many as fit), and rows that fill the screen when there are at most two of
  // them; beyond that, two rows per screen and the grid scrolls.
  const shown = alone ? [alone] : project.agents;
  const fit = Math.max(1, Math.floor((area.w + GAP) / (MIN_TILE_W + GAP)));
  const columns = Math.min(Number(cols) || fit, shown.length);
  const rows = Math.min(2, Math.ceil(shown.length / columns));
  const height = Math.max(MIN_TILE_H, Math.floor((area.h - GAP * (rows - 1)) / rows));

  return (
    <div className="grid-view">
      <div ref={grid} className="tile-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: area.h ? `${height}px` : undefined }}>
        {area.w > 0 && shown.map((a) => <Tile key={a.id} wsId={project.id} a={a} alone={Boolean(alone)} />)}
      </div>
    </div>
  );
}
