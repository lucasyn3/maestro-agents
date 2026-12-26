import { useState, type FormEvent } from 'react';
import { api, getBoot } from '../api';
import { startSimple } from '../mode';
import { openDialog } from '../nav';
import { openHelp } from '../help/Help';
import { startFirstTour } from '../help/Tour';
import { Icon } from '../ui/Icon';
import { startLead } from './lead';

export const folderName = (name: string) =>
  name
    .trim()
    .replace(/[<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '');

// Opens a project with its Maestro in it, ready to talk.
export async function startProject(input: { name?: string; dir: string; createDir: boolean }) {
  const made = await api<{ id: string }>('POST', '/workspaces', input);
  await startLead(made.id);
}

// What someone who has just installed it sees.
export function Welcome() {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const { home } = getBoot();
  const sep = home.includes('\\') ? '\\' : '/';
  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setProblem('');
    try {
      startSimple();
      await startProject({ name: name.trim(), dir: [home, 'Maestro', folderName(name)].join(sep), createDir: true });
      startFirstTour();
    } catch (err) {
      setProblem((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="welcome">
      <img src="/favicon.svg" alt="" />
      <h1>Peça. O Maestro organiza.</h1>
      <p>Você conversa com um só. Ele faz o trabalho, chama ajudantes quando precisa e deixa cada coisa pronta no lugar certo para você avaliar.</p>
      <form className="welcome-form" onSubmit={(e) => void start(e)}>
        <input autoFocus value={name} aria-label="Nome do seu trabalho" placeholder="Nome do seu trabalho, ex.: Estúdio da Ana" onChange={(e) => setName(e.target.value)} />
        <button className="btn primary big" disabled={busy || !folderName(name)}>
          Começar
        </button>
      </form>
      {problem && <p className="form-error">{problem}</p>}
      <div className="welcome-more">
        <button className="text-btn" onClick={() => openHelp()}>
          <Icon name="help" size={14} /> Ver como funciona
        </button>
        <button className="text-btn" onClick={() => openDialog({ kind: 'new-project' })}>
          <Icon name="folder" size={14} /> Já tenho uma pasta
        </button>
      </div>
    </div>
  );
}
