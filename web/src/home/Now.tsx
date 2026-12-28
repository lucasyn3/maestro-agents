import { useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import { byNeed, everyone, lineOf, needOf, plural, timeOf, type Need, type Whose, teamLineOf } from '../agents';
import { openAgent, setNav } from '../nav';
import { agent } from '../store';
import { QuestionCard } from '../talk/Cards';
import { lasting, useNow, when } from '../time';
import type { Project } from '../types';
import { Avatar } from '../ui/Avatar';
import { Icon } from '../ui/Icon';

const RECENT = 6;

// An agent and where its conversation is. `where` tells the project too, for lists that mix several.
export function AgentRow({ project, agent: a, now, where = true, children }: Whose & { now: number; where?: boolean; children?: ReactNode }) {
  const need = needOf(a.status);
  const at = timeOf(a);
  return (
    <div className={`agent-row ${need}`}>
      <button className="agent-row-main" onClick={() => openAgent(project.id, a.id)}>
        <Avatar agent={a} size={38} />
        <span className="agent-row-text">
          <span className="agent-row-name">
            <b>{a.name}</b>
            {where ? <span>{project.name}</span> : a.role && a.role !== a.name && <span>{a.role}</span>}
          </span>
          <span className="agent-row-line">{where || a.maestro ? lineOf(a) : teamLineOf(a)}</span>
        </span>
        <span className="agent-row-time">{need === 'working' ? lasting(now - a.status.since) : at && when(at, now)}</span>
      </button>
      {children}
    </div>
  );
}

function Section({ title, tone, count, action, children }: { title: string; tone?: Need; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`now-section ${tone ?? ''}`}>
      <header>
        <h2>{title}</h2>
        {count !== undefined && <span className="count">{count}</span>}
        <span className="spacer" />
        {action}
      </header>
      <div className="now-list">{children}</div>
    </section>
  );
}

// The questions, in two columns when they fit. Each one stays in its column until it is answered: moving it
// would throw away what the person is typing in it.
function Questions({ waiting, now }: { waiting: Whose[]; now: number }) {
  const columns = useRef(new Map<string, number>());
  const known = columns.current;
  for (const id of known.keys()) if (!waiting.some((w) => w.agent.id === id)) known.delete(id);
  for (const { agent: a } of waiting) {
    if (known.has(a.id)) continue;
    const right = [...known.values()].filter((c) => c === 1).length;
    known.set(a.id, known.size - right > right ? 1 : 0);
  }
  return (
    <div className="ask-columns">
      {[0, 1].map((column) => (
        <div key={column} className="ask-column">
          {waiting.map(
            ({ project, agent: a }, i) =>
              known.get(a.id) === column && (
                <div key={a.id} className="ask-group" style={{ '--order': i } as CSSProperties}>
                  <button className="ask-who" onClick={() => openAgent(project.id, a.id)}>
                    <Avatar agent={a} size={30} mark={false} />
                    <b>{a.name}</b>
                    <span>{project.name}</span>
                    <span className="spacer" />
                    <span>{when(a.status.since, now)}</span>
                  </button>
                  <QuestionCard
                    key={a.status.menu!.id}
                    wsId={project.id}
                    id={a.id}
                    q={a.status.menu!}
                    onTerminal={() => {
                      openAgent(project.id, a.id);
                      setNav({ side: 'live' });
                    }}
                  />
                </div>
              ),
          )}
        </div>
      ))}
    </div>
  );
}

// What deserves the person's attention right now, in every project, most urgent first: questions can be
// answered and work resumed from here, without opening anything.
export function Now({ projects }: { projects: Project[] }) {
  const now = useNow(1000 * 10);
  const all = useMemo(() => everyone(projects).sort((a, b) => byNeed(a.agent, b.agent)), [projects]);
  const having = (...needs: Need[]) => all.filter((w) => needs.includes(needOf(w.agent.status)));
  const waiting = having('attention');
  const stopped = having('interrupted');
  const news = having('unread', 'failed');
  const working = having('working');
  const recent = having('ready', 'starting', 'off')
    .filter((w) => timeOf(w.agent))
    .sort((a, b) => timeOf(b.agent)! - timeOf(a.agent)!)
    .slice(0, RECENT);

  return (
    <div className="now">
      {waiting.length > 0 && (
        <Section title="Precisa de você" tone="attention" count={waiting.length}>
          <Questions waiting={waiting} now={now} />
        </Section>
      )}

      {stopped.length > 0 && (
        <Section
          title="Parou no meio"
          tone="interrupted"
          count={stopped.length}
          action={
            stopped.length > 1 && (
              <button className="btn small" onClick={() => stopped.forEach((w) => agent.continue(w.project.id, w.agent.id))}>
                <Icon name="play" size={13} /> Continuar todos
              </button>
            )
          }
        >
          {stopped.map((w) => (
            <AgentRow key={w.agent.id} {...w} now={now}>
              <button className="btn small" onClick={() => agent.continue(w.project.id, w.agent.id)}>
                Continuar
              </button>
            </AgentRow>
          ))}
        </Section>
      )}

      {news.length > 0 && (
        <Section title="Respostas novas" tone="unread" count={news.length}>
          {news.map((w) => (
            <AgentRow key={w.agent.id} {...w} now={now} />
          ))}
        </Section>
      )}

      {working.length > 0 && (
        <Section title="Trabalhando agora" tone="working" count={working.length}>
          {working.map((w) => (
            <AgentRow key={w.agent.id} {...w} now={now}>
              <button className="icon-btn" title={`Parar ${w.agent.name}`} onClick={() => agent.stop(w.project.id, w.agent.id)}>
                <Icon name="stop" size={16} />
              </button>
            </AgentRow>
          ))}
        </Section>
      )}

      {recent.length > 0 && (
        <Section title="Conversas recentes">
          {recent.map((w) => (
            <AgentRow key={w.agent.id} {...w} now={now} />
          ))}
        </Section>
      )}
    </div>
  );
}

export function greeting(now: number) {
  const h = new Date(now).getHours();
  return h >= 5 && h < 12 ? 'Bom dia' : h >= 12 && h < 18 ? 'Boa tarde' : 'Boa noite';
}

// The situation in one sentence.
export function summary(projects: Project[]): string {
  const all = everyone(projects).map((w) => needOf(w.agent.status));
  const count = (...needs: Need[]) => all.filter((n) => needs.includes(n)).length;
  const parts = [
    count('attention') && plural(count('attention'), 'agente precisa de você', 'agentes precisam de você'),
    count('interrupted') && plural(count('interrupted'), 'conversa parou no meio', 'conversas pararam no meio'),
    count('unread', 'failed') && plural(count('unread', 'failed'), 'resposta nova', 'respostas novas'),
    count('working') && plural(count('working'), 'trabalhando agora', 'trabalhando agora'),
  ].filter(Boolean) as string[];
  return parts.length ? `${parts.join(' · ')}.` : 'Tudo em ordem. Nenhum agente está esperando por você.';
}
