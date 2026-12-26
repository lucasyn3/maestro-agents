import { useState } from 'react';
import { AREAS } from '../areas';
import { LAST_PROJECT, openArea, openAgent, recall } from '../nav';
import { askLead } from '../store';
import type { Project } from '../types';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';

// The first thing on the home screen: ask, and the Maestro of the project takes it from there.
export function Ask({ projects }: { projects: Project[] }) {
  const usable = projects.filter((p) => !p.missing && !p.problem);
  const [chosen, setChosen] = useState(() => recall(LAST_PROJECT));
  const project = usable.find((p) => p.id === chosen) ?? usable[0];
  if (!project) return null;
  const send = async (text: string, files: string[]) => openAgent(project.id, await askLead(project.id, text, files));
  return (
    <section className="ask-lead">
      <Composer key={project.id} id={`inicio:${project.id}`} wsId={project.id} variant="inline" placeholder="O que você precisa? Peça do seu jeito, pode mandar várias coisas de uma vez." onSend={(t, f) => void send(t, f)} />
      <label className="ask-where">
        <Icon name="folder" size={14} /> no projeto
        <select value={project.id} onChange={(e) => setChosen(e.target.value)}>
          {usable.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </section>
  );
}

// What is waiting in the categories of every project.
export function Delivered({ projects }: { projects: Project[] }) {
  const list = projects.flatMap((p) => p.areas.filter((c) => c.fresh || (c.pending && AREAS.find((a) => a.id === c.id)?.kind === 'review')).map((c) => ({ project: p, count: c, area: AREAS.find((a) => a.id === c.id)! })));
  if (!list.length) return null;
  return (
    <section className="now-section delivered">
      <header>
        <h2>Pronto para você ver</h2>
      </header>
      <div className="delivered-grid">
        {list.map(({ project, count, area }) => (
          <button key={project.id + area.id} onClick={() => openArea(project.id, area.id)}>
            <Icon name={area.icon} size={18} />
            <span>
              <b>{area.name}</b>
              <small>{project.name}</small>
            </span>
            <span className="count">{count.pending || count.fresh}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
