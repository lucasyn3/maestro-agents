import { useState } from 'react';
import { api, type Bootstrap } from '../api';
import { startProject, folderName } from '../home/Welcome';
import { goHome } from '../nav';
import type { Project } from '../types';
import { Segmented } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { FolderPicker } from './FolderPicker';
import { ask } from '../ui/Confirm';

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

export function ProjectSettings({ project, onClose }: { project: Project; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const [problem, setProblem] = useState('');
  const attempt = async (run: () => Promise<unknown>, then: () => void) => {
    try {
      await run();
      then();
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  const save = () => attempt(() => api('PATCH', `/workspaces/${project.id}`, { name }), onClose);
  const remove = async () => {
    if (!(await ask({ title: 'Tirar o projeto da lista?', text: `Os agentes de ${project.name} são fechados. A pasta e as conversas continuam no disco.`, yes: 'Tirar da lista', danger: true }))) return;
    void attempt(() => api('DELETE', `/workspaces/${project.id}`), () => goHome('projects'));
  };
  return (
    <Modal
      title="Ajustes do projeto"
      onClose={onClose}
      footer={
        <>
          <button className="btn danger" onClick={remove}>
            Tirar da lista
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
      {project.missing && <p className="form-error">Essa pasta não está mais no lugar. Se ela foi movida, tire o projeto da lista e crie de novo apontando para o lugar novo.</p>}
      {problem && <p className="form-error">{problem}</p>}
    </Modal>
  );
}
