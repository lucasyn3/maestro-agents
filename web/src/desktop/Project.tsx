import { useEffect, useState, type ReactNode } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { KIND_NAME, NEED_LABEL, needOf, plural, startingAgent } from '../agents';
import { projectLine } from '../home/ProjectCard';
import { goHome, openDialog, openView, setNav, useNav, type View } from '../nav';
import { useAgent, useGone, useProject, useStore, useWorkspace } from '../store';
import { useAdvanced } from '../mode';
import { AgentMenu, newTalk } from '../talk/AgentMenu';
import { Conversation, TeamTalk } from '../talk/Conversation';
import { Keys } from '../terminal/Keys';
import { TerminalText } from '../terminal/TerminalText';
import { TerminalView } from '../terminal/TerminalView';
import type { AgentInfo } from '../types';
import { Avatar } from '../ui/Avatar';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Canvas } from '../canvas/Canvas';
import { startLead } from '../home/lead';
import { Activity } from './Activity';
import { AreasDesk } from './Areas';
import { Columns, Grid, savedColumns } from './Grid';

// In the simple mode there are no terminals: only the conversation, what it delivers and how it is going.
export const viewsFor = (advanced: boolean) => (advanced ? VIEWS : VIEWS.filter((v) => v.id !== 'grid' && v.id !== 'canvas'));
const VIEWS: { id: View; label: string; icon: 'chat' | 'layers' | 'grid' | 'canvas' | 'activity'; hint: string }[] = [
  { id: 'talk', label: 'Conversa', icon: 'chat', hint: 'A conversa com cada agente' },
  { id: 'areas', label: 'Categorias', icon: 'layers', hint: 'O que os agentes prepararam para você, separado por tipo' },
  { id: 'grid', label: 'Lado a lado', icon: 'grid', hint: 'Todos os terminais ao mesmo tempo' },
  { id: 'canvas', label: 'Canvas', icon: 'canvas', hint: 'O mapa da equipe: terminais, notas e quem conversa com quem' },
  { id: 'activity', label: 'Acompanhar', icon: 'activity', hint: 'O que cada agente fez e está fazendo, ao longo do tempo' },
];

function RemoteButton({ a }: { a: AgentInfo }) {
  const { remote } = a.status;
  if (!remote) return null;
  const label = remote.on ? 'Remoto ligado' : remote.wanted ? 'Ligando…' : 'Controle remoto';
  return (
    <button className={`btn small remote ${remote.on ? 'live' : ''}`} title="A mesma conversa no app do Claude, no celular" onClick={() => openDialog({ kind: 'remote', id: a.id })}>
      <Icon name="remote" size={15} /> <span className="fold">{label}</span>
    </button>
  );
}

function SidePanel({ id }: { id: string }) {
  const { side } = useNav();
  return (
    <section className="side-panel" aria-label="Terminal">
      <header>
        <Segmented
          label="Como ver o terminal"
          value={side === 'text' ? 'text' : 'live'}
          options={[
            { id: 'live', label: 'Terminal', icon: 'terminal' },
            { id: 'text', label: 'Como texto', icon: 'text' },
          ]}
          onChange={(s) => setNav({ side: s })}
        />
        <span className="spacer" />
        <button className="icon-btn" title="Fechar o terminal ao lado" onClick={() => setNav({ side: 'off' })}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className={side === 'text' ? 'side-panel-text' : 'terminal-body'}>{side === 'text' ? <TerminalText key={id} id={id} /> : <TerminalView key={id} id={id} />}</div>
      <Keys id={id} />
    </section>
  );
}

function Empty({ id }: { id: string }) {
  return (
    <div className="center-note">
      <h2>Nenhum agente aqui ainda</h2>
      <p>Comece pelo Maestro: você pede, ele faz ou distribui o trabalho e deixa tudo pronto para você avaliar.</p>
      <button className="btn primary" onClick={() => void startLead(id)}>
        <Icon name="crown" size={16} /> Falar com o Maestro
      </button>
      <button className="text-btn" onClick={() => openDialog({ kind: 'new-agent', id })}>
        Criar outro tipo de agente
      </button>
    </div>
  );
}

export function ProjectView({ id, lead }: { id: string; lead: ReactNode }) {
  const nav = useNav();
  const advanced = useAdvanced();
  const known = useStore((s) => s.projects !== null);
  const project = useProject(id);
  const workspace = useWorkspace(id);
  const a = useAgent(id, nav.agent);
  const [cols, setCols] = useState(savedColumns);

  // The project left the list, or the agent of the open conversation is gone.
  const lost = useGone(id, !known || Boolean(project && !project.missing));
  const orphan = useGone(nav.agent, !project || a !== null);
  useEffect(() => {
    if (lost) goHome();
    else if (orphan && project) setNav({ agent: startingAgent(project, null) });
  }, [lost, orphan, project]);

  if (!project)
    return (
      <div className="center-note">
        <span className="spinner" />
      </div>
    );
  const views = viewsFor(advanced);
  const view = views.some((v) => v.id === nav.view) ? nav.view : 'talk';
  const empty = project.agents.length === 0;
  const about = view === 'talk' ? a : null;

  return (
    <div className="project">
      <header className={`head ${advanced ? '' : 'simple'}`}>
        {lead}
        {about ? (
          <>
            <Avatar agent={about} size={36} />
            <div className="head-who">
              <h1>
                {about.name} {about.role && about.role !== about.name && <span className="tag">{about.role}</span>}
              </h1>
              <p>
                <span className={`need ${needOf(about.status)}`}>{NEED_LABEL[needOf(about.status)]}</span>
                <span>{about.status.talk?.title ?? about.does ?? KIND_NAME[about.kind]}</span>
              </p>
            </div>
          </>
        ) : (
          <div className="head-who">
            <h1>{view === 'talk' && !empty ? 'Conversa da equipe' : project.name}</h1>
            <p>
              <span>{view === 'talk' && !empty ? `${project.name} · ${plural(project.agents.length, 'agente', 'agentes')}` : projectLine(project)}</span>
            </p>
          </div>
        )}
        <Segmented label="Modo de ver o projeto" value={view} options={views.map((v, i) => ({ ...v, hint: `${v.hint} (Alt+${i + 1})` }))} onChange={openView} />
        <div className="head-tools">
          {view === 'grid' && !nav.maximized && project.agents.length > 1 && <Columns value={cols} onChange={setCols} />}
          {about && (
            <>
              {advanced && <RemoteButton a={about} />}
              {!advanced && Boolean(about.status.talk?.lastPromptAt) && (
                <button className="btn small" title="Começar do zero. A atual fica guardada em Conversas anteriores." onClick={() => newTalk(id, about)}>
                  <Icon name="plus" size={15} /> <span className="fold">Nova conversa</span>
                </button>
              )}
              {(advanced || nav.side !== 'off') && <button className={`btn small ${nav.side !== 'off' ? 'on' : ''}`} title="Mostrar o terminal de verdade ao lado da conversa" onClick={() => setNav({ side: nav.side === 'off' ? 'live' : 'off' })}>
                <Icon name="terminal" size={15} /> <span className="fold">Terminal</span>
              </button>}
              <AgentMenu wsId={id} a={about} />
            </>
          )}
        </div>
      </header>

      {view === 'talk' ? (
        empty ? (
          <Empty id={id} />
        ) : a ? (
          <div className={`talk ${nav.side !== 'off' ? 'with-panel' : ''}`}>
            <Conversation key={a.id} wsId={id} id={a.id} onTerminal={() => setNav({ side: 'live' })} />
            {nav.side !== 'off' && workspace && <SidePanel id={a.id} />}
          </div>
        ) : (
          <TeamTalk wsId={id} />
        )
      ) : view === 'areas' ? (
        <AreasDesk key={id} wsId={id} />
      ) : view === 'activity' ? (
        empty ? (
          <Empty id={id} />
        ) : (
          <Activity project={project} />
        )
      ) : !workspace ? (
        <div className="center-note">
          <span className="spinner" />
        </div>
      ) : view === 'grid' ? (
        empty ? (
          <Empty id={id} />
        ) : (
          <Grid project={project} cols={cols} />
        )
      ) : (
        <ReactFlowProvider key={id}>
          <Canvas data={workspace} />
        </ReactFlowProvider>
      )}
    </div>
  );
}
