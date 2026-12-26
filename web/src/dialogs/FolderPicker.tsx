import { useEffect, useState } from 'react';
import { api } from '../api';
import { Icon } from '../ui/Icon';

interface Listing {
  dir: string;
  parent: string | null;
  folders: string[];
  places: { name: string; dir: string }[];
}

// Walks through the folders of the computer. `dir` is the one that is open, which is the one picked.
export function FolderPicker({ dir, onPick }: { dir: string; onPick: (dir: string) => void }) {
  const [list, setList] = useState<Listing | null>(null);
  const [typed, setTyped] = useState(dir);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let current = true;
    api<Listing>('GET', `/folders?dir=${encodeURIComponent(dir)}`).then(
      (l) => {
        if (!current) return;
        setList(l);
        setTyped(l.dir);
        setProblem('');
        if (l.dir !== dir) onPick(l.dir);
      },
      (e) => current && setProblem(e.message),
    );
    return () => {
      current = false;
    };
  }, [dir, onPick]);

  const inside = (name: string) => `${list!.dir.replace(/[\\/]$/, '')}${list!.dir.includes('\\') ? '\\' : '/'}${name}`;
  return (
    <div className="folders">
      <form
        className="folders-path"
        onSubmit={(e) => {
          e.preventDefault();
          onPick(typed.trim());
        }}
      >
        <button type="button" className="icon-btn" title="Pasta acima" disabled={!list?.parent} onClick={() => onPick(list!.parent!)}>
          <Icon name="send" size={16} />
        </button>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Caminho da pasta" spellCheck={false} />
      </form>
      <div className="folders-body">
        <div className="folders-places">
          {list?.places.map((p) => (
            <button key={p.dir} className={p.dir === list.dir ? 'on' : ''} onClick={() => onPick(p.dir)}>
              {p.name}
            </button>
          ))}
        </div>
        <div className="folders-list">
          {problem && <p className="form-error">{problem}</p>}
          {!problem && list?.folders.map((name) => (
            <button key={name} onClick={() => onPick(inside(name))}>
              <Icon name="folder" size={16} /> {name}
            </button>
          ))}
          {!problem && list?.folders.length === 0 && <p className="muted">Nenhuma pasta aqui dentro.</p>}
        </div>
      </div>
    </div>
  );
}
