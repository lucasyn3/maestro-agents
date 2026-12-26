import { countOf, lastActivity, plural, shortDir } from '../agents';
import { when } from '../time';
import type { Project } from '../types';
import { Avatar } from '../ui/Avatar';

const FACES = 6;

export function projectLine(p: Project): string {
  if (p.missing) return 'A pasta não está mais no lugar';
  if (p.problem) return p.problem;
  if (!p.agents.length) return 'Nenhum agente ainda';
  const waiting = countOf(p.agents, 'attention');
  const stopped = countOf(p.agents, 'interrupted');
  const working = countOf(p.agents, 'working');
  const news = countOf(p.agents, 'unread', 'failed');
  return [
    waiting && plural(waiting, 'precisa de você', 'precisam de você'),
    stopped && plural(stopped, 'parou no meio', 'pararam no meio'),
    news && plural(news, 'resposta nova', 'respostas novas'),
    working && `${working} trabalhando`,
    !waiting && !stopped && !news && !working && plural(p.agents.length, 'agente', 'agentes'),
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ProjectCard({ project: p, onOpen }: { project: Project; onOpen: () => void }) {
  const last = lastActivity(p.agents);
  const tone = countOf(p.agents, 'attention') ? 'attention' : countOf(p.agents, 'interrupted') ? 'interrupted' : countOf(p.agents, 'unread', 'failed') ? 'unread' : '';
  return (
    <button className={`project-card ${tone}`} disabled={p.missing} onClick={onOpen} title={p.dir}>
      <span className="project-card-top">
        <b>{p.name}</b>
        {last > 0 && <span>{when(last)}</span>}
      </span>
      <span className="project-card-dir">{shortDir(p.dir)}</span>
      <span className="faces">
        {p.agents.slice(0, FACES).map((a) => (
          <Avatar key={a.id} agent={a} size={30} />
        ))}
        {p.agents.length > FACES && <span className="faces-more">+{p.agents.length - FACES}</span>}
      </span>
      <span className="project-card-line">{projectLine(p)}</span>
    </button>
  );
}
