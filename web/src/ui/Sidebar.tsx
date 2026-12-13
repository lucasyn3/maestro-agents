import { useState } from 'react';
import type { Bootstrap } from '../api';
import type { WorkspaceMeta } from '../types';
import { Icon } from './Icon';
import { Clock, UsagePanel } from './Usage';

export interface NewWorkspace {
  name?: string;
  dir: string;
  createDir: boolean;
}

export function WorkspaceForm({ boot, onSubmit, onCancel }: { boot: Bootstrap; onSubmit: (w: NewWorkspace) => Promise<void>; onCancel?: () => void }) {
  const [name, setName] = useState('');
  const [dir, setDir] = useState(boot.suggestedDir);
  const [createDir, setCreateDir] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await onSubmit({ name: name.trim() || undefined, dir: dir.trim(), createDir });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="ws-form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label>
        Pasta do projeto (caminho absoluto)
        <input value={dir} onChange={(e) => setDir(e.target.value)} placeholder={boot.platform === 'win32' ? 'C:\\Users\\voce\\projetos\\app' : '/home/voce/projetos/app'} spellCheck={false} autoFocus />
      </label>
      <label>
        Nome (opcional)
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="nome da pasta" />
      </label>
      <label className="check">
        <input type="checkbox" checked={createDir} onChange={(e) => setCreateDir(e.target.checked)} /> Criar a pasta se não existir
      </label>
      {error && <div className="form-error">{error}</div>}
      <div className="row">
        {onCancel && (
          <button type="button" className="btn ghost" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="submit" className="btn primary" disabled={busy || !dir.trim()}>
          Criar workspace
        </button>
      </div>
    </form>
  );
}

interface Props {
  boot: Bootstrap;
  workspaces: WorkspaceMeta[];
  current: string | null;
  online: boolean;
  onSelect: (id: string) => void;
  onCreate: (w: NewWorkspace) => Promise<void>;
  onRemove: (id: string) => void;
  onCollapse: () => void;
}

export function Sidebar({ boot, workspaces, current, online, onSelect, onCreate, onRemove, onCollapse }: Props) {
  const [creating, setCreating] = useState(false);
  return (
    <aside className="sidebar">
      <div className="brand">
        <img src="/favicon.svg" alt="" />
        <span>Maestro Agents</span>
        <button className="icon-btn" title="Recolher" onClick={onCollapse}>
          <Icon name="chevron" />
        </button>
      </div>
      <div className="section-title">
        Workspaces
        <button className="icon-btn" title="Novo workspace" onClick={() => setCreating((c) => !c)}>
          <Icon name="plus" size={14} />
        </button>
      </div>
      {creating && (
        <WorkspaceForm
          boot={boot}
          onSubmit={async (w) => {
            await onCreate(w);
            setCreating(false);
          }}
          onCancel={() => setCreating(false)}
        />
      )}
      <ul className="ws-list">
        {workspaces.map((w) => (
          <li key={w.id} className={`${w.id === current ? 'active' : ''} ${w.missing ? 'missing' : ''}`} onClick={() => !w.missing && onSelect(w.id)} title={w.missing ? 'Pasta não encontrada' : w.dir}>
            <span className="ws-icon">{w.name.slice(0, 1).toUpperCase()}</span>
            <div className="ws-text">
              <div className="ws-name">{w.name}</div>
              <div className="ws-dir">{w.missing ? 'pasta não encontrada' : w.dir}</div>
            </div>
            <button
              className="icon-btn ws-remove"
              title="Tirar da lista (não apaga arquivos)"
              onClick={(e) => {
                e.stopPropagation();
                if (window.confirm(`Tirar "${w.name}" da lista? Os terminais dele serão encerrados; a pasta e os dados em .maestro continuam no disco.`)) onRemove(w.id);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </li>
        ))}
      </ul>
      <div className="sidebar-status">
        <Clock />
        <UsagePanel />
      </div>
      <div className="sidebar-footer">
        <span className={`conn-dot ${online ? 'on' : ''}`} /> {online ? 'Conectado ao servidor local' : 'Reconectando…'}
      </div>
    </aside>
  );
}
