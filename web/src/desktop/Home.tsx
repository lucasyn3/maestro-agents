import type { ReactNode } from 'react';
import { startingAgent } from '../agents';
import { go, lastAgent, openDialog } from '../nav';
import { useStore } from '../store';
import { Now, greeting, summary } from '../home/Now';
import { Ask, Delivered } from '../home/Ask';
import { ProjectCard } from '../home/ProjectCard';
import { Welcome } from '../home/Welcome';
import { useNow } from '../time';
import { Icon } from '../ui/Icon';

export function Home({ lead }: { lead: ReactNode }) {
  const projects = useStore((s) => s.projects);
  const now = useNow(60_000);
  if (!projects) return null;
  return (
    <div className="home">
      <div className="home-lead">{lead}</div>
      <div className="home-inner">
        {projects.length === 0 ? (
          <Welcome />
        ) : (
          <>
            <header className="home-head">
              <h1>{greeting(now)}</h1>
              <p>{summary(projects)}</p>
            </header>
            <Ask projects={projects} />
            <Delivered projects={projects} />
            <Now projects={projects} />
            <section className="now-section">
              <header>
                <h2>Projetos</h2>
              </header>
              <div className="project-grid">
                {projects.map((p) => (
                  <ProjectCard key={p.id} project={p} onOpen={() => go({ project: p.id, agent: startingAgent(p, lastAgent(p.id)) })} />
                ))}
                <button className="project-card new" onClick={() => openDialog({ kind: 'new-project' })}>
                  <Icon name="plus" size={20} /> Novo projeto
                </button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
