import { useState } from 'react';
import { api, type Bootstrap } from '../api';
import { startProject, folderName } from '../home/Welcome';
import { countOf } from '../agents';
import { closeDialog, getNav, goHome } from '../nav';
import type { Project } from '../types';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { FolderPicker } from './FolderPicker';
import { ask } from '../ui/Confirm';
import { toast } from '../ui/Toasts';

const lastPart = (dir: string) => dir.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

export function NewProject({ boot, onClose }: { boot: Bootstrap; onClose: () => void }) {
  const [kind, setKind] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState('');
  const [dir, setDir] = useState(boot.suggestedDir);
  const [choosing, setChoosing] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  const folder = folderName(name);
  const sep = dir.includes('\\') ? '\\' : '/';
  const target = kind === 'new' ? `${dir.replace(/[\\/]$/, '')}${sep}${folder || '…'}` : dir;

  const create = async () => {
    setBusy(true);
    setProblem('');
    try {
      await startProject({ name: name.trim() || undefined, dir: target, createDir: kind === 'new' });
    } catch (e) {
      setProblem((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Novo projeto"
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={busy || (kind === 'new' && !folder)} onClick={() => void create()}>
            {kind === 'new' ? 'Criar projeto' : 'Usar esta pasta'}
          </button>
        </>
      }
    >
      <Segmented
        label="Onde fica o projeto"
        value={kind}
        options={[
          { id: 'new', label: 'Pasta nova' },
          { id: 'existing', label: 'Pasta que já existe' },
        ]}
        onChange={setKind}
      />
      <label className="field">
        <span>Nome do projeto</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'new' ? 'ex.: Loja da Ana' : lastPart(dir)} />
      </label>
      {kind === 'new' ? (
        <>
          <p className="note">
            <Icon name="folder" size={15} />
            <span>
              Vai ficar em <b className="selectable">{target}</b>
            </span>
            <button className="text-btn" onClick={() => setChoosing(!choosing)}>
              {choosing ? 'Pronto' : 'Mudar o lugar'}
            </button>
          </p>
          {choosing && <FolderPicker dir={dir} onPick={setDir} />}
        </>
      ) : (
        <div className="field">
          <span>Pasta</span>
          <FolderPicker dir={dir} onPick={setDir} />
        </div>
      )}
      {problem && <p className="form-error">{problem}</p>}
    </Modal>
  );
}

// Only out of the list: nothing on the disk is touched, and the same folder brings it all back.
export async function removeProject(project: Project) {
  const working = countOf(project.agents, 'working');
  const text = [
    working > 0 && (working === 1 ? 'Um agente está trabalhando agora e vai parar.' : `${working} agentes estão trabalhando agora e vão parar.`),
    'Ele sai do Maestro, mas nada é apagado: a pasta e as conversas continuam no computador. Para trazer de volta, crie um projeto com a mesma pasta.',
  ];
  if (!(await ask({ title: `Remover o projeto ${project.name}?`, text: text.filter(Boolean).join(' '), yes: 'Remover', danger: true }))) return;
  try {
    await api('DELETE', `/workspaces/${project.id}`);
  } catch (e) {
    return toast({ title: 'Não consegui remover o projeto', message: (e as Error).message, tone: 'error' });
  }
  if (getNav().project === project.id) goHome('projects');
  else closeDialog();
}

export function ProjectSettings({ project, onClose }: { project: Project; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const [problem, setProblem] = useState('');
  const save = async () => {
    try {
      await api('PATCH', `/workspaces/${project.id}`, { name });
      onClose();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <Modal
      title="Ajustes do projeto"
      onClose={onClose}
      footer={
        <>
          <button className="btn danger" onClick={() => void removeProject(project)}>
            Remover projeto
          </button>
          <span className="spacer" />
          <button className="btn ghost" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn primary" disabled={!name.trim()} onClick={() => void save()}>
            Salvar
          </button>
        </>
      }
    >
      <label className="field">
        <span>Nome</span>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="note">
        <Icon name="folder" size={15} /> <span className="selectable">{project.dir}</span>
      </p>
      {project.missing && <p className="form-error">Essa pasta não está mais no lugar. Se ela foi movida, remova o projeto e crie de novo apontando para o lugar novo.</p>}
      {problem && <p className="form-error">{problem}</p>}
    </Modal>
  );
}
