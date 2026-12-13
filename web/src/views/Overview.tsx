import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { conn } from '../api';
import type { TerminalModel, WorkspaceState } from '../types';
import { connectedNames } from '../canvas/context';
import { TerminalView } from '../terminal/TerminalView';
import { STATE_LABEL, termAccent, termState } from '../terminal/status';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { openChat, setNav, showOnCanvas, useNav } from '../nav';
import { TopBar } from '../ui/ViewSwitch';

const COLS_KEY = 'maestro.overview.cols';
const MIN_TILE_W = 560;
const MIN_TILE_H = 340;
const GAP = 12;
const LAYOUTS = [
  { cols: 0, label: 'Auto' },
  { cols: 1, label: '1' },
  { cols: 2, label: '2' },
  { cols: 3, label: '3' },
];

function savedCols() {
  try {
    return Number(localStorage.getItem(COLS_KEY)) || 0;
  } catch {
    return 0;
  }
}

function Tile({ m, data, maximized }: { m: TerminalModel; data: WorkspaceState; maximized: boolean }) {
  const [composer, setComposer] = useState(false);
  const { snapshot, statuses, roles, presets } = data;
  const status = statuses[m.id];
  const state = termState(status);
  const role = roles.find((r) => r.id === m.roleId);
  const preset = presets.find((p) => p.id === m.presetId);
  const links = connectedNames(snapshot, m.id);

  return (
    <section className={`tile ${m.maestro ? 'is-maestro' : ''}`} style={{ '--accent': termAccent(m, presets) } as CSSProperties}>
      <header className="tile-header" onDoubleClick={(e) => e.target === e.currentTarget && setNav({ maximized: maximized ? null : m.id })}>
        <span className={`status-dot ${state}`} title={STATE_LABEL[state]} />
        <span className="tile-title">{m.name}</span>
        {m.maestro && (
          <span className="crown-mark" title="Modo Maestro">
            <Icon name="crown" size={13} />
          </span>
        )}
        {preset && <span className="chip">{preset.name}</span>}
        {role && (
          <span className="chip role-chip" style={{ '--role': role.color } as CSSProperties}>
            {role.name}
          </span>
        )}
        <span className={`state-label ${state}`}>{STATE_LABEL[state]}</span>
        <span className="spacer" />
        <button className={`icon-btn ${composer ? 'on' : ''}`} title="Compositor de prompt" onClick={() => setComposer((c) => !c)}>
          <Icon name="compose" />
        </button>
        <button className="icon-btn" title="Abrir no chat" onClick={() => openChat(m.id)}>
          <Icon name="chat" />
        </button>
        <button className="icon-btn" title="Ver no canvas" onClick={() => showOnCanvas(m.id)}>
          <Icon name="canvas" />
        </button>
        <button className="icon-btn" title="Reiniciar o processo" onClick={() => conn.send({ t: 'term:restart', id: m.id })}>
          <Icon name="refresh" />
        </button>
        <button className="icon-btn" title={maximized ? 'Voltar à grade (Esc)' : 'Tela cheia'} onClick={() => setNav({ maximized: maximized ? null : m.id })}>
          <Icon name={maximized ? 'minimize' : 'maximize'} />
        </button>
      </header>
      <div className="tile-body">
        <TerminalView id={m.id} autoFocus={maximized} />
        {state === 'off' && (
          <div className="terminal-exited">
            <span>Processo encerrado{status?.exitCode != null ? ` (código ${status.exitCode})` : ''}</span>
            <button className="btn primary" onClick={() => conn.send({ t: 'term:restart', id: m.id })}>
              Reiniciar
            </button>
          </div>
        )}
        {composer && <Composer id={m.id} snapshot={snapshot} onClose={() => setComposer(false)} />}
      </div>
      {links.length > 0 && (
        <footer className="tile-links" title="Ligado por corda a">
          <Icon name="link" size={12} />
          {links.join(' · ')}
        </footer>
      )}
    </section>
  );
}

// Every terminal of the workspace in a grid, at real size: nothing is zoomed, so reading, selecting and
// copying behave like in a normal terminal. A tile can take the whole area.
export function Overview({ data }: { data: WorkspaceState }) {
  const { maximized } = useNav();
  const [cols, setCols] = useState(savedCols);
  const grid = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const terminals = data.snapshot.nodes.filter((n): n is TerminalModel => n.type === 'terminal');
  const states = terminals.map((t) => termState(data.statuses[t.id]));
  const busy = states.filter((s) => s === 'busy').length;
  const idle = states.filter((s) => s === 'idle').length;
  const solo = maximized ? terminals.find((t) => t.id === maximized) : null;

  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setArea({ w: el.clientWidth - GAP * 2, h: el.clientHeight - GAP * 2 }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [terminals.length > 0]);

  useEffect(() => {
    if (!solo) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !(document.activeElement as HTMLElement | null)?.closest('.xterm, textarea, input')) setNav({ maximized: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [solo]);

  const pickCols = (n: number) => {
    setCols(n);
    try {
      localStorage.setItem(COLS_KEY, String(n));
    } catch {
      // Not remembered in private mode.
    }
  };

  // Columns as chosen (Auto: as many as fit), and rows that fill the screen when there are at most two of
  // them; beyond that, two rows per screen and the grid scrolls.
  const shown = solo ? [solo] : terminals;
  const fit = Math.max(1, Math.floor((area.w + GAP) / (MIN_TILE_W + GAP)));
  const columns = solo ? 1 : Math.min(cols || fit, Math.max(1, shown.length));
  const rows = Math.ceil(shown.length / columns);
  const rowH = Math.max(MIN_TILE_H, Math.floor((area.h - GAP * (Math.min(rows, 2) - 1)) / Math.min(rows, 2)));

  return (
    <div className="overview">
      <TopBar
        left={
          <>
            <h2>{data.snapshot.name}</h2>
            <span className="muted small">
              {terminals.length} {terminals.length === 1 ? 'terminal' : 'terminais'}
              {busy > 0 && <> · <b className="txt-busy">{busy} trabalhando</b></>}
              {idle > 0 && <> · {idle} livre{idle > 1 ? 's' : ''}</>}
            </span>
          </>
        }
        right={
          solo ? (
            <button className="btn small" onClick={() => setNav({ maximized: null })}>
              <Icon name="grid" size={14} /> Voltar à grade
            </button>
          ) : (
            terminals.length > 1 && (
              <div className="segmented" title="Colunas da grade">
                {LAYOUTS.map((l) => (
                  <button key={l.cols} className={cols === l.cols ? 'on' : ''} onClick={() => pickCols(l.cols)}>
                    {l.label}
                  </button>
                ))}
              </div>
            )
          )
        }
      />
      {terminals.length === 0 ? (
        <div className="view-empty">
          <h3>Nenhum terminal neste workspace</h3>
          <p>Crie terminais no canvas; eles aparecem aqui lado a lado.</p>
          <button className="btn primary" onClick={() => setNav({ view: 'canvas' })}>
            <Icon name="canvas" /> Ir para o canvas
          </button>
        </div>
      ) : (
        <div ref={grid} className="tile-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: area.h ? `${rowH}px` : undefined }}>
          {shown.map((t) => (
            <Tile key={t.id} m={t} data={data} maximized={Boolean(solo)} />
          ))}
        </div>
      )}
    </div>
  );
}
