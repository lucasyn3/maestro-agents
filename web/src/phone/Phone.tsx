import { areaOf } from '../areas';
import { Activity } from '../desktop/Activity';
import { Areas, useOpenArea } from '../desktop/Areas';
import { TeamMap } from '../desktop/TeamMap';
import { useEffect, type ReactNode } from 'react';
import { conn } from '../api';
import { byNeed, countOf, everyone, jobOf, NEED_LABEL, needOf, plural, timeOf } from '../agents';
import { openHelp } from '../help/Help';
import { AgentRow, Now, greeting, summary } from '../home/Now';
import { Ask, Delivered } from '../home/Ask';
import { startLead } from '../home/lead';
import { ProjectCard, projectLine } from '../home/ProjectCard';
import { Welcome } from '../home/Welcome';
import { closeDialog, go, goBack, openArea, openDialog, setNav, useNav } from '../nav';
import { useAgent, useGone, useProject, useStore, useWorkspace } from '../store';
import { AgentMenu } from '../talk/AgentMenu';
import { Conversation, TeamTalk } from '../talk/Conversation';
import { TopicTalk } from '../talk/TopicTalk';
import { useNow } from '../time';
import { Avatar } from '../ui/Avatar';
import { Icon, type IconName } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { UsagePanel } from '../ui/Usage';
import { Screen } from './Screen';

const Back = ({ up }: { up: Parameters<typeof goBack>[0] }) => (
  <button className="icon-btn" title="Voltar" onClick={() => goBack(up)}>
    <Icon name="chevron" size={24} />
  </button>
);

// ---- home --------------------------------------------------------------------------------------------------

function Home() {
  const { tab } = useNav();
  const projects = useStore((s) => s.projects);
  const now = useNow(60_000);
  if (!projects) return null;
  if (!projects.length)
    return (
      <div className="phone">
        <div className="phone-scroll">
          <Welcome />
        </div>
      </div>
    );
  const waiting = countOf(
    projects.flatMap((p) => p.agents),
    'attention',
  );
  const tabs: { id: typeof tab; label: string; icon: IconName; count: number }[] = [
    { id: 'now', label: 'Agora', icon: 'home', count: waiting },
    { id: 'projects', label: 'Projetos', icon: 'folder', count: 0 },
  ];
  const cards = (
    <div className="project-grid">
      {projects.map((p) => (
        <ProjectCard key={p.id} project={p} onOpen={() => go({ project: p.id, agent: null, view: 'talk' })} />
      ))}
      <button className="project-card new" onClick={() => openDialog({ kind: 'new-project' })}>
        <Icon name="plus" size={20} /> Novo projeto
      </button>
    </div>
  );
  return (
    <div className="phone">
      <div className="phone-scroll">
        <header className="phone-title">
          <div>
            <h1>{tab === 'now' ? greeting(now) : 'Projetos'}</h1>
            <p>{tab === 'now' ? summary(projects) : plural(projects.length, 'projeto neste computador', 'projetos neste computador')}</p>
          </div>
          <button className="icon-btn" title="Buscar" onClick={() => openDialog({ kind: 'search' })}>
            <Icon name="search" size={21} />
          </button>
          <button className="icon-btn" title="Como usar" onClick={() => openHelp()}>
            <Icon name="help" size={21} />
          </button>
          <button className="icon-btn" title="Ajustes" onClick={() => openDialog({ kind: 'settings' })}>
            <Icon name="gear" size={21} />
          </button>
        </header>
        {tab === 'now' ? (
          <>
            <Ask projects={projects} />
            <Delivered projects={projects} />
            <Now projects={projects} />
            {!everyone(projects).some((w) => timeOf(w.agent)) && cards}
            <UsagePanel />
          </>
        ) : (
          cards
        )}
      </div>
      <nav className="tabs">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} aria-current={tab === t.id ? 'page' : undefined} onClick={() => setNav({ tab: t.id })}>
            <span className="tab-icon">
              <Icon name={t.icon} size={22} />
              {t.count > 0 && <span className="count attention">{t.count}</span>}
            </span>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}

// ---- a project ---------------------------------------------------------------------------------------------

function Item({ icon, title, note, onOpen }: { icon: IconName; title: string; note?: ReactNode; onOpen: () => void }) {
  return (
    <button className="talk-row" onClick={onOpen}>
      <span className="row-icon">
        <Icon name={icon} size={17} />
      </span>
      <span className="row-text">
        <span className="row-title">{title}</span>
        {note && <span className="row-note">{note}</span>}
      </span>
      <span className="row-go">
        <Icon name="chevron" size={16} />
      </span>
    </button>
  );
}

function ProjectPage({ id }: { id: string }) {
  const project = useProject(id);
  const workspace = useWorkspace(id);
  const now = useNow(10_000);
  if (!project) return null;
  const notes = workspace?.snapshot.nodes.filter((n) => n.type === 'note') ?? [];
  const routines = workspace?.snapshot.routines ?? [];
  const active = routines.filter((r) => r.enabled).length;
  const remote = project.agents.filter((a) => a.status.remote);
  const newNote = () => {
    const reqId = Math.random().toString(36).slice(2);
    const off = conn.on('node:added', (m) => {
      if (m.reqId !== reqId) return;
      off();
      openDialog({ kind: 'note', id: m.id });
    });
    conn.send({ t: 'node:add', reqId, node: { type: 'note', content: '# Nova nota\n\n' } });
  };
  return (
    <div className="phone">
      <header className="phone-head">
        <Back up={{ project: null, tab: 'projects' }} />
        <div className="head-who">
          <h1>{project.name}</h1>
          <p>{projectLine(project)}</p>
        </div>
        <button className="icon-btn" title="Ajustes do projeto" onClick={() => openDialog({ kind: 'project' })}>
          <Icon name="gear" size={20} />
        </button>
      </header>
      <div className="phone-scroll">
        {project.agents.length > 1 && <TeamMap wsId={id} />}
        <section className="now-section">
          <header>
            <h2>Categorias</h2>
          </header>
          <div className="now-list">
            {project.areas.map((c) => (
              <Item key={c.id} icon={areaOf(c.id)!.icon} title={areaOf(c.id)!.name} note={c.pending ? plural(c.pending, 'esperando você', 'esperando você') : plural(c.total, 'item', 'itens')} onOpen={() => openArea(id, c.id)} />
            ))}
            <Item icon="layers" title={project.areas.length ? 'Ver todas' : 'Ver as categorias'} note="Acendem sozinhas conforme você pede" onOpen={() => openArea(id, null)} />
          </div>
        </section>
        <section className="now-section">
          <header>
            <h2>Agentes</h2>
            <span className="spacer" />
            <button className="btn small" onClick={() => openDialog({ kind: 'new-agent' })}>
              <Icon name="plus" size={14} /> Novo
            </button>
          </header>
          <div className="now-list">
            {[...project.agents].sort(byNeed).map((a) => (
              <AgentRow key={a.id} project={project} agent={a} now={now} where={false} />
            ))}
            {!project.agents.some((a) => a.maestro) && <Item icon="crown" title="Falar com o Maestro" note="Você pede, ele organiza" onOpen={() => void startLead(id)} />}
          </div>
        </section>
        <section className="now-section">
          <header>
            <h2>Equipe</h2>
          </header>
          <div className="now-list">
            {project.agents.length > 0 && <Item icon="activity" title="Acompanhar" note="O que cada um fez e está fazendo" onOpen={() => openDialog({ kind: 'activity' })} />}
            {project.agents.length > 1 && <Item icon="users" title="Conversa da equipe" note="Tudo o que foi dito, em ordem" onOpen={() => openDialog({ kind: 'team' })} />}
            {remote.length > 0 && (
              <Item
                icon="remote"
                title="Controle remoto"
                note={`${remote.filter((a) => a.status.remote!.on).length} de ${plural(remote.length, 'agente ligado', 'agentes ligados')} ao app do Claude`}
                onOpen={() => openDialog({ kind: 'remote' })}
              />
            )}
            <Item icon="clock" title="Rotinas" note={active ? plural(active, 'ativa', 'ativas') : 'Pedidos com hora marcada'} onOpen={() => openDialog({ kind: 'routines' })} />
            <Item icon="role" title="Papéis" note="O que cada agente deve ser" onOpen={() => openDialog({ kind: 'roles' })} />
          </div>
        </section>
        <section className="now-section">
          <header>
            <h2>Notas</h2>
            <span className="spacer" />
            <button className="btn small" disabled={!workspace} onClick={newNote}>
              <Icon name="plus" size={14} /> Nova
            </button>
          </header>
          <div className="now-list">
            {notes.map((n) => (
              <Item key={n.id} icon="note" title={n.name} onOpen={() => openDialog({ kind: 'note', id: n.id })} />
            ))}
            {!notes.length && <p className="muted">Notas são lidas pelos agentes ligados a elas: regras, listas, combinados.</p>}
          </div>
        </section>
      </div>
    </div>
  );
}

function AreasPage({ id }: { id: string }) {
  const project = useProject(id);
  const { topic } = useNav();
  const { current, item, thread } = useOpenArea(id);
  if (topic && current)
    return (
      <div className="phone">
        <header className="phone-head">
          <Back up={{ topic: null }} />
          <div className="head-who">
            <h1>{current.name}</h1>
            <p>{thread ? `Conversa sobre ${thread.name}` : 'Conversa só sobre esta categoria'}</p>
          </div>
        </header>
        <TopicTalk key={current.id} wsId={id} area={current} thread={thread} item={item} />
      </div>
    );
  return (
    <div className="phone">
      <header className="phone-head">
        <Back up={{ agent: null, view: 'talk' }} />
        <div className="head-who">
          <h1>Categorias</h1>
          <p>{project?.name}</p>
        </div>
      </header>
      <Areas wsId={id} />
    </div>
  );
}

// ---- a conversation ----------------------------------------------------------------------------------------

function TalkPage({ wsId, id }: { wsId: string; id: string }) {
  const project = useProject(wsId);
  const a = useAgent(wsId, id);
  const gone = useGone(id, !project || a !== null);
  useEffect(() => {
    if (gone) setNav({ agent: null });
  }, [gone]);
  if (!project || !a) return null;
  const need = needOf(a.status);
  const { remote } = a.status;
  return (
    <div className="phone">
      <header className="phone-head">
        <Back up={{ agent: null }} />
        <Avatar agent={a} size={36} />
        <div className="head-who">
          <h1>{a.name}</h1>
          <p>
            <span className={`need ${need}`}>{NEED_LABEL[need]}</span>
            <span>{a.status.talk?.title ?? jobOf(a)}</span>
          </p>
        </div>
        {remote && (
          <button className={`icon-btn remote ${remote.on ? 'live' : ''}`} title={remote.on ? 'Controle remoto ligado' : 'Controle remoto'} onClick={() => openDialog({ kind: 'remote', id })}>
            <Icon name="remote" size={20} />
          </button>
        )}
        <AgentMenu wsId={wsId} a={a} phone />
      </header>
      <Conversation key={id} wsId={wsId} id={id} onTerminal={() => openDialog({ kind: 'screen', id })} />
    </div>
  );
}

// iPhones cover the page with the keyboard instead of shrinking it: keep the page to what is left.
function useVisibleHeight() {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const root = document.documentElement;
    const fit = () => {
      root.style.setProperty('--visible', `${view.height}px`);
      if (view.scale === 1) window.scrollTo(0, 0);
    };
    fit();
    view.addEventListener('resize', fit);
    return () => {
      view.removeEventListener('resize', fit);
      root.style.removeProperty('--visible');
    };
  }, []);
}

export function Phone() {
  const { project, agent, dialog, view } = useNav();
  const known = useStore((s) => s.projects !== null);
  const p = useProject(project);
  const lost = useGone(project, !known || Boolean(p && !p.missing));
  useVisibleHeight();
  useEffect(() => {
    if (lost) goBack({ project: null, agent: null });
  }, [lost]);
  return (
    <>
      {project && view === 'areas' ? <AreasPage key={project} id={project} /> : project && agent ? <TalkPage wsId={project} id={agent} /> : project ? <ProjectPage key={project} id={project} /> : <Home />}
      {project && dialog?.kind === 'screen' && dialog.id && <Screen wsId={project} id={dialog.id} onClose={closeDialog} />}
      {p && dialog?.kind === 'activity' && (
        <Modal title="Acompanhar" size="full" onClose={closeDialog}>
          <Activity project={p} />
        </Modal>
      )}
      {project && dialog?.kind === 'team' && (
        <Modal title="Conversa da equipe" size="full" onClose={closeDialog}>
          <TeamTalk wsId={project} />
        </Modal>
      )}
    </>
  );
}
