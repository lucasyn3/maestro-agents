import { useEffect, useRef, useState } from 'react';
import { countOf, lineOf, needOf, plural, roleOf, startingAgent, teamLineOf, timeOf } from '../agents';
import { areaOf } from '../areas';
import { go, goHome, lastAgent, openAgent, openArea, openDialog, recall, remember, useNav } from '../nav';
import { useStore } from '../store';
import { hhmm, useNow, when } from '../time';
import type { AgentInfo, Project } from '../types';
import { removeProject } from '../dialogs/Projects';
import { openHelp } from '../help/Help';
import { useAdvanced } from '../mode';
import { setTheme, useTheme } from '../theme';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';
import { TeamMap } from './TeamMap';
import { UsagePanel } from '../ui/Usage';
import { hasUpdate, useFreshNews, useUpdate } from '../update';

const CLOSED = 'maestro.grupos';
const savedClosed = () => JSON.parse(recall(CLOSED) ?? '[]') as string[];

const OPEN_TEAMS = 'maestro.equipes';
const savedTeams = () => JSON.parse(recall(OPEN_TEAMS) ?? '[]') as string[];

// What the person would miss with the agents folded: who waits for them, who has news and who is at work.
function TeamState({ agents }: { agents: AgentInfo[] }) {
  const waiting = countOf(agents, 'attention', 'interrupted', 'failed');
  const news = countOf(agents, 'unread');
  const working = countOf(agents, 'working');
  return (
    <span className="side-team-state">
      {working > 0 && (
        <span className="working" title={plural(working, 'agente trabalhando', 'agentes trabalhando')}>
          <i /> {working}
        </span>
      )}
      {news > 0 && (
        <span className="count" title={plural(news, 'agente respondeu', 'agentes responderam')}>
          {news}
        </span>
      )}
      {waiting > 0 && (
        <span className="count attention" title={plural(waiting, 'agente precisa de você', 'agentes precisam de você')}>
          {waiting}
        </span>
      )}
    </span>
  );
}

function Clock() {
  const now = useNow(1000);
  return (
    <span className="clock">
      <b>{hhmm(now)}</b>
      <span>{new Date(now).toLocaleDateString('pt-BR', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '')}</span>
    </span>
  );
}

function Group({ project: p }: { project: Project }) {
  const nav = useNav();
  const now = useNow(30_000);
  const [closed, setClosed] = useState(() => savedClosed().includes(p.id));
  const [team, setTeam] = useState(() => savedTeams().includes(p.id));
  const here = nav.project === p.id;
  const urgent = countOf(p.agents, 'attention', 'interrupted');

  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (here) box.current?.scrollIntoView({ block: 'nearest' });
  }, [here]);

  const fold = () => {
    remember(CLOSED, JSON.stringify(closed ? savedClosed().filter((id) => id !== p.id) : [...savedClosed(), p.id]));
    setClosed(!closed);
  };
  const open = () => !p.missing && go({ project: p.id, agent: startingAgent(p, lastAgent(p.id)) });
  // These windows are about a project, so it opens behind them.
  const about = (kind: 'new-agent' | 'roles' | 'routines' | 'project') => go({ project: p.id, agent: here ? nav.agent : startingAgent(p, lastAgent(p.id)), dialog: { kind } });

  // The Maestro in view and everyone else in a group of their own, that opens with a click. Closed, it still shows the
  // one whose conversation is on the screen.
  const leads = p.agents.filter((a) => a.maestro);
  const others = p.agents.filter((a) => !a.maestro);
  const isOpen = (a: AgentInfo) => here && nav.view === 'talk' && nav.agent === a.id;
  const foldTeam = () => {
    remember(OPEN_TEAMS, JSON.stringify(team ? savedTeams().filter((id) => id !== p.id) : [...savedTeams(), p.id]));
    setTeam(!team);
  };
  const row = (a: AgentInfo) => {
    const at = a.maestro ? timeOf(a) : null;
    const job = a.maestro ? null : roleOf(a);
    return (
      <button key={a.id} className={`side-agent ${needOf(a.status)} ${isOpen(a) ? 'on' : ''}`} title={[job ?? a.name, a.does].filter(Boolean).join(': ')} onClick={() => openAgent(p.id, a.id)}>
        <Avatar agent={a} size={30} />
        <span className="side-agent-text">
          <span className="side-agent-name">
            {a.name}
            {job && <span className="side-agent-job">{job}</span>}
          </span>
          <span className="side-agent-line">{a.maestro ? lineOf(a) : teamLineOf(a)}</span>
        </span>
        {at && <span className="side-agent-time">{when(at, now)}</span>}
      </button>
    );
  };
  const together = (
    <button className={`side-agent team ${here && nav.view === 'talk' && !nav.agent ? 'on' : ''}`} onClick={() => go({ project: p.id, agent: null, view: 'talk' })}>
      <span className="team-face">
        <Icon name="users" size={15} />
      </span>
      <span className="side-agent-text">
        <span className="side-agent-name">Conversa da equipe</span>
      </span>
    </button>
  );

  return (
    <div ref={box} className={`group ${here ? 'here' : ''} ${p.missing ? 'missing' : ''}`}>
      <div className="group-head">
        <button className={`group-fold ${closed ? 'closed' : ''}`} title={closed ? 'Mostrar os agentes' : 'Esconder os agentes'} onClick={fold}>
          <Icon name="chevron" size={13} />
        </button>
        <button className="group-name" title={p.missing ? 'A pasta não está mais no lugar' : p.dir} onClick={open}>
          {p.name}
        </button>
        {closed && urgent > 0 && <span className="count attention">{urgent}</span>}
        <span className="group-tools">
          <button className="icon-btn" title="Novo agente" disabled={p.missing} onClick={() => about('new-agent')}>
            <Icon name="plus" size={15} />
          </button>
          <Menu label={<Icon name="more" size={15} />} title="Opções do projeto" align="right">
            {(close) => (
              <>
                {!p.missing && (
                  <>
                    <button onClick={() => (close(), about('new-agent'))}>
                      <Icon name="plus" size={16} /> Novo agente
                    </button>
                    <button onClick={() => (close(), about('roles'))}>
                      <Icon name="role" size={16} /> Papéis
                    </button>
                    <button onClick={() => (close(), about('routines'))}>
                      <Icon name="clock" size={16} /> Rotinas
                    </button>
                    <hr />
                  </>
                )}
                <button onClick={() => (close(), p.missing ? openDialog({ kind: 'project', id: p.id }) : about('project'))}>
                  <Icon name="gear" size={16} /> Ajustes do projeto
                </button>
                <button className="danger" onClick={() => (close(), void removeProject(p))}>
                  <Icon name="trash" size={16} /> Remover projeto
                </button>
              </>
            )}
          </Menu>
        </span>
      </div>
      {!closed && !p.missing && (
        <div className="group-list">
          {leads.map(row)}
          {others.length > 1 ? (
            <>
              <button className="side-team" aria-expanded={team} title={team ? 'Esconder os agentes' : 'Mostrar os agentes'} onClick={foldTeam}>
                <span className="team-face">
                  <Icon name="users" size={16} />
                </span>
                <span className="side-team-name">
                  Agentes <span>{others.length}</span>
                </span>
                {!team && <TeamState agents={others} />}
                <Icon name="chevron" size={13} />
              </button>
              {(team || others.some(isOpen)) && (
                <div className="side-team-list">
                  {others.filter((a) => team || isOpen(a)).map(row)}
                  {team && together}
                </div>
              )}
            </>
          ) : (
            <>
              {others.map(row)}
              {p.agents.length > 1 && together}
            </>
          )}
          {p.areas.map((c) => (
            <button key={c.id} className={`side-area ${c.fresh ? 'fresh' : ''} ${here && nav.view === 'areas' && nav.area === c.id ? 'on' : ''}`} onClick={() => openArea(p.id, c.id)}>
              <Icon name={areaOf(c.id)!.icon} size={15} />
              <span>{areaOf(c.id)!.name}</span>
              {(c.pending > 0 || c.fresh > 0) && <span className="count">{c.pending || c.fresh}</span>}
            </button>
          ))}
          {!p.agents.length && (
            <button className="side-agent team" onClick={() => about('new-agent')}>
              <span className="team-face">
                <Icon name="plus" size={15} />
              </span>
              <span className="side-agent-text">
                <span className="side-agent-name">Criar o primeiro agente</span>
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function UpdateCard() {
  const update = useUpdate();
  if (!hasUpdate(update)) return null;
  const { state, next, current } = update!;
  const name = next!.version === current?.version ? 'Atualização nova' : `Maestro ${next!.version}`;
  return (
    <button className="update-card" onClick={() => openDialog({ kind: 'update' })}>
      {state === 'working' ? <span className="spinner small" /> : <Icon name="down" size={17} />}
      <span>
        <b>{state === 'working' ? 'Atualizando o Maestro…' : state === 'ready' ? 'Atualização pronta' : name}</b>
        <small>{state === 'failed' ? 'Não deu certo. Tentar de novo' : state === 'ready' ? 'Falta fechar e abrir' : state === 'working' ? 'Pode continuar usando' : 'Atualização nova: veja o que mudou'}</small>
      </span>
    </button>
  );
}

export function Sidebar({ onHide }: { onHide: () => void }) {
  const nav = useNav();
  const projects = useStore((s) => s.projects) ?? [];
  const online = useStore((s) => s.online);
  const advanced = useAdvanced();
  const theme = useTheme();
  const freshNews = useFreshNews();
  const team = (projects.find((p) => p.id === nav.project)?.agents.length ?? 0) > 1; // nobody calls anybody otherwise
  const waiting = countOf(
    projects.flatMap((p) => p.agents),
    'attention',
  );
  return (
    <aside className="sidebar">
      <div className="brand">
        <img src="/favicon.svg" alt="" />
        <span>Maestro</span>
        <button className="icon-btn" title="Esconder a barra lateral" onClick={onHide}>
          <Icon name="sidebar" size={17} />
        </button>
      </div>
      <button className={`side-link ${nav.project ? '' : 'on'}`} onClick={() => goHome()}>
        <Icon name="home" size={17} /> Início
        {waiting > 0 && <span className="count attention">{waiting}</span>}
      </button>
      <button className="side-link" data-tour="search" onClick={() => openDialog({ kind: 'search' })}>
        <Icon name="search" size={17} /> Buscar <kbd>Ctrl K</kbd>
      </button>
      <button className="side-link" onClick={() => openDialog({ kind: 'apps' })}>
        <Icon name="apps" size={17} /> Aplicativos
      </button>
      <button className="side-link" data-tour="help" onClick={() => openHelp()}>
        <Icon name="help" size={17} /> Como usar
      </button>
      <button className="side-link" onClick={() => openDialog({ kind: 'news' })}>
        <Icon name="history" size={17} /> Novidades
        {freshNews && <span className="news-mark">Novo</span>}
      </button>
      <nav className="side-scroll" aria-label="Projetos">
        {projects.map((p) => (
          <Group key={p.id} project={p} />
        ))}
        <button className="side-link quiet" onClick={() => openDialog({ kind: 'new-project' })}>
          <Icon name="plus" size={16} /> Novo projeto
        </button>
      </nav>
      {nav.project && team && <TeamMap key={nav.project} wsId={nav.project} />}
      <UpdateCard />
      <div className="side-foot">
        {advanced && <UsagePanel />}
        <div className="side-tools">
          <button className="side-tool" data-tour="phone" title="Usar o Maestro no celular" onClick={() => openDialog({ kind: 'phone' })}>
            <Icon name="phone" size={16} /> Celular
          </button>
          <button className="side-tool" title="Ajustes" onClick={() => openDialog({ kind: 'settings' })}>
            <Icon name="gear" size={16} /> Ajustes
          </button>
          <button className="side-tool" title={theme === 'dark' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro'} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
          </button>
          <span className="spacer" />
          {online ? <Clock /> : <span className="offline">Reconectando…</span>}
        </div>
      </div>
    </aside>
  );
}
