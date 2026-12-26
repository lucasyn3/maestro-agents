import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api';
import { areaOf } from '../areas';
import { everyone, jobOf } from '../agents';
import { closeDialog, go, openAgent, openArea } from '../nav';
import { getStore, useProject, useStore } from '../store';
import { Feed } from '../talk/Feed';
import { when } from '../time';
import type { ChatEntry } from '../types';
import { Icon, type IconName } from '../ui/Icon';
import { openHelp } from '../help/Help';
import { LESSONS } from '../help/lessons';
import { Modal } from '../ui/Modal';

interface Found {
  type: 'item' | 'note' | 'message';
  wsId: string;
  project: string;
  id: string;
  area?: string;
  agent?: string;
  title: string;
  text: string;
  at: number;
}
interface Result {
  key: string;
  icon: IconName;
  title: string;
  where: string;
  text?: string;
  open: () => void;
}

const flat = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const asResult = (f: Found): Result => ({
  key: `${f.type}-${f.id}`,
  icon: f.type === 'item' ? (areaOf(f.area!)?.icon ?? 'file') : f.type === 'note' ? 'note' : 'chat',
  title: f.title,
  where: [f.type === 'item' && areaOf(f.area!)?.name, f.project, f.at && when(f.at)].filter(Boolean).join(' · '),
  text: f.text,
  open: () =>
    f.type === 'item' ? openArea(f.wsId, f.area!, f.id) : f.type === 'note' ? go({ project: f.wsId, dialog: { kind: 'note', id: f.id } }) : go({ project: f.wsId, agent: f.agent, view: 'talk', dialog: { kind: 'found', id: f.id, agent: f.agent } }),
});

// Places to go, before anything is typed or matching what was.
function places(query: string): Result[] {
  const projects = getStore().projects ?? [];
  const q = flat(query);
  const all: Result[] = [
    ...projects.flatMap((p) =>
      p.areas.map((c) => ({ key: `area-${p.id}-${c.id}`, icon: areaOf(c.id)!.icon, title: areaOf(c.id)!.name, where: [p.name, c.pending && `${c.pending} esperando`].filter(Boolean).join(' · '), open: () => openArea(p.id, c.id) })),
    ),
    ...everyone(projects).map(({ project, agent: a }) => ({ key: a.id, icon: (a.maestro ? 'crown' : 'users') as IconName, title: a.name, where: `${project.name} · ${jobOf(a)}`, open: () => openAgent(project.id, a.id) })),
    { key: 'new', icon: 'plus', title: 'Novo projeto', where: 'Atalho', open: () => go({ dialog: { kind: 'new-project' } }) },
    { key: 'phone', icon: 'phone', title: 'Usar no celular', where: 'Atalho', open: () => go({ dialog: { kind: 'phone' } }) },
    { key: 'settings', icon: 'gear', title: 'Ajustes', where: 'Atalho', open: () => go({ dialog: { kind: 'settings' } }) },
    { key: 'help', icon: 'help', title: 'Como usar o Maestro', where: 'Ajuda', open: () => openHelp() },
    ...(q ? LESSONS.map((l) => ({ key: `help-${l.id}`, icon: l.icon, title: l.title, where: 'Como usar, ajuda', open: () => openHelp(l.id) })) : []),
  ];
  return q ? all.filter((r) => q.split(/\s+/).every((w) => flat(`${r.title} ${r.where}`).includes(w))).slice(0, 6) : all.slice(0, 12);
}

export function Search() {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; list: Found[] }>({ query: '', list: [] });
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const clean = query.trim();

  useEffect(() => {
    if (clean.length < 2) return setFound({ query: clean, list: [] });
    let late = false;
    const timer = window.setTimeout(() => {
      api<Found[]>('GET', `/search?q=${encodeURIComponent(clean)}`).then(
        (l) => !late && setFound({ query: clean, list: l }),
        () => !late && setFound({ query: clean, list: [] }),
      );
    }, 160);
    return () => {
      late = true;
      window.clearTimeout(timer);
    };
  }, [clean]);
  useEffect(() => setAt(0), [clean]);
  useEffect(() => {
    list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const results = [...places(clean), ...(clean.length < 2 ? [] : found.list.map(asResult))];
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') closeDialog();
    else if (e.key === 'ArrowDown') setAt((i) => Math.min(results.length - 1, i + 1));
    else if (e.key === 'ArrowUp') setAt((i) => Math.max(0, i - 1));
    else if (e.key === 'Enter') results[at]?.open();
    else return;
    e.preventDefault();
  };

  return createPortal(
    <div className="modal-backdrop search-back" onMouseDown={(e) => e.target === e.currentTarget && closeDialog()}>
      <div className="search" role="dialog" aria-modal aria-label="Buscar" onKeyDown={onKey}>
        <div className="search-box">
          <Icon name="search" size={18} />
          <input autoFocus value={query} placeholder="Buscar em conversas, categorias, notas e agentes" aria-label="Buscar" onChange={(e) => setQuery(e.target.value)} />
          <button className="icon-btn" title="Fechar" onClick={closeDialog}>
            <Icon name="close" size={16} />
          </button>
        </div>
        <div className="search-list" ref={list}>
          {results.map((r, i) => (
            <button key={r.key} className={i === at ? 'on' : ''} onMouseMove={() => setAt(i)} onClick={r.open}>
              <Icon name={r.icon} size={16} />
              <span>
                <b>{r.title}</b> <small>{r.where}</small>
                {r.text && <p>{r.text}</p>}
              </span>
            </button>
          ))}
          {!results.length && <p className="muted">{found.query === clean ? 'Nada encontrado. Tente outra palavra.' : 'Procurando…'}</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

// A message that was found, with what was said around it: it may be from a conversation that is over.
export function FoundMessage({ wsId, id, agent }: { wsId: string; id: string; agent: string }) {
  const project = useProject(wsId);
  const online = useStore((s) => s.online);
  const [entries, setEntries] = useState<ChatEntry[] | null>(null);
  useEffect(() => {
    if (online) api<ChatEntry[]>('GET', `/workspaces/${wsId}/around/${id}?agent=${agent}`).then(setEntries, () => setEntries([]));
  }, [wsId, id, agent, online]);
  return (
    <Modal title="Trecho da conversa" size="wide" onClose={closeDialog}>
      <div className="found">{entries && project && (entries.length ? <Feed wsId={wsId} entries={entries} agents={project.agents} focus={agent} mark={id} /> : <p className="muted">Essa mensagem não está mais aqui.</p>)}</div>
    </Modal>
  );
}
