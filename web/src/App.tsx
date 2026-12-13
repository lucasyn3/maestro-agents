import { useCallback, useEffect, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { api, bootstrap, conn, type Bootstrap } from './api';
import type { WorkspaceMeta, WorkspaceState } from './types';
import { Canvas } from './canvas/Canvas';
import { Sidebar, WorkspaceForm, type NewWorkspace } from './ui/Sidebar';
import { Toasts, notify, toast } from './ui/Toasts';
import { Icon } from './ui/Icon';
import { Clock } from './ui/Usage';
import { useViewShortcuts } from './ui/ViewSwitch';
import { Overview } from './views/Overview';
import { ChatView } from './views/ChatView';
import { setNav, useNav } from './nav';

const LAST_WS = 'maestro.lastWorkspace';

function remembered(): string | null {
  try {
    return localStorage.getItem(LAST_WS);
  } catch {
    return null;
  }
}

export default function App() {
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceMeta[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [online, setOnline] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const { view } = useNav();
  useViewShortcuts();

  const refresh = useCallback(async () => {
    const list = await api<WorkspaceMeta[]>('GET', '/workspaces');
    setWorkspaces(list);
    return list;
  }, []);

  useEffect(() => {
    const offs = [
      conn.on('open', () => setOnline(true)),
      conn.on('close', () => setOnline(false)),
      conn.on('snapshot', (m) => setState({ snapshot: m.snapshot, statuses: m.statuses, roles: m.roles, presets: m.presets })),
      conn.on('term:status', (m) => setState((s) => s && { ...s, statuses: { ...s.statuses, [m.id]: m.status } })),
      conn.on('error', (m) => toast({ title: 'Erro', message: m.message, tone: 'error' })),
      conn.on('notify', (m) => notify(m.title ?? 'Maestro Agents', m.message)),
    ];
    bootstrap()
      .then(async (b) => {
        setBoot(b);
        conn.connect();
        const list = await refresh();
        const last = remembered();
        const pick = list.find((w) => w.id === last && !w.missing) ?? list.find((w) => !w.missing);
        if (pick) setCurrent(pick.id);
      })
      .catch((e) => setFatal(e.message));
    return () => offs.forEach((off) => off());
  }, [refresh]);

  useEffect(() => {
    if (!current) return;
    setState(null);
    setNav({ chatTarget: 'all', maximized: null, focusRequest: null });
    conn.openWorkspace(current);
    try {
      localStorage.setItem(LAST_WS, current);
    } catch {
      // Private mode: the last workspace just isn't remembered.
    }
  }, [current]);

  const create = async (w: NewWorkspace) => {
    const meta = await api<WorkspaceMeta>('POST', '/workspaces', w);
    await refresh();
    setCurrent(meta.id);
  };

  const remove = async (id: string) => {
    await api('DELETE', `/workspaces/${id}`);
    const list = await refresh();
    if (id === current) setCurrent(list.find((w) => !w.missing)?.id ?? null);
  };

  if (fatal) {
    return (
      <div className="fatal">
        <h2>Não consegui falar com o servidor</h2>
        <p>{fatal}</p>
        <p>
          Rode <code>npm start</code> na pasta do Maestro Agents e recarregue a página.
        </p>
      </div>
    );
  }
  if (!boot) return <div className="loading">Carregando…</div>;

  const active = state && state.snapshot.id === current ? state : null;

  return (
    <div className={`app ${collapsed ? 'sidebar-collapsed' : ''} view-${view}`}>
      {!collapsed && (
        <Sidebar boot={boot} workspaces={workspaces} current={current} online={online} onSelect={setCurrent} onCreate={create} onRemove={remove} onCollapse={() => setCollapsed(true)} />
      )}
      <main className="main">
        {collapsed && (
          <button className="expand-sidebar icon-btn" title="Mostrar workspaces" onClick={() => setCollapsed(false)}>
            <Icon name="chevron" />
          </button>
        )}
        {collapsed && <Clock compact />}
        {active ? (
          view === 'overview' ? (
            <Overview data={active} />
          ) : view === 'chat' ? (
            <ChatView data={active} />
          ) : (
            <ReactFlowProvider key={active.snapshot.id}>
              <Canvas data={active} />
            </ReactFlowProvider>
          )
        ) : workspaces.length === 0 ? (
          <div className="onboarding">
            <img src="/favicon.svg" alt="" className="hero-icon" />
            <h1>Isso sim é orquestração.</h1>
            <p>
              Um canvas infinito onde cada agente de IA ganha um terminal, um papel e cordas para conversar com os outros. Comece escolhendo a pasta do projeto em que
              os agentes vão trabalhar.
            </p>
            <WorkspaceForm boot={boot} onSubmit={create} />
          </div>
        ) : (
          <div className="loading">{current ? 'Abrindo workspace…' : 'Escolha um workspace na barra lateral.'}</div>
        )}
        {!online && boot && <div className="offline-banner">Reconectando ao servidor…</div>}
      </main>
      <Toasts />
    </div>
  );
}
