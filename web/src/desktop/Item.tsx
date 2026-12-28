import { useState } from 'react';
import { plural } from '../agents';
import { itemFileUrl } from '../api';
import { STATE_LABEL, dueLabel, type Area } from '../areas';
import { area as act, useWorkspace } from '../store';
import { Markdown } from '../talk/Markdown';
import { when } from '../time';
import type { AreaItem } from '../types';
import { ask } from '../ui/Confirm';
import { CopyButton } from '../ui/controls';
import { Files } from '../ui/Files';
import { Icon } from '../ui/Icon';
import { Menu } from '../ui/Menu';

// Puts an item in a subject, one of those the project has or a new one.
function SubjectMenu({ wsId, item }: { wsId: string; item: AreaItem }) {
  const subjects = useWorkspace(wsId)?.areas.subjects ?? [];
  const [name, setName] = useState('');
  return (
    <Menu align="right" title="Assunto" label={<Icon name="folder" size={15} />}>
      {(close) => {
        const move = (to: string) => {
          act.move(wsId, item.id, to);
          setName('');
          close();
        };
        return (
          <div className="subject-menu">
            {[...subjects]
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((s) => (
                <button key={s.id} role="menuitemradio" aria-checked={s.id === item.subject} onClick={() => move(s.name)}>
                  <Icon name={s.id === item.subject ? 'check' : 'folder'} size={15} /> {s.name}
                </button>
              ))}
            {item.subject && (
              <button role="menuitem" onClick={() => move('')}>
                <Icon name="close" size={15} /> Tirar do assunto
              </button>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) move(name);
              }}
            >
              <input value={name} maxLength={80} placeholder="Novo assunto…" aria-label="Novo assunto" onChange={(e) => setName(e.target.value)} />
              <button className="btn small" disabled={!name.trim()}>
                Criar
              </button>
            </form>
          </div>
        );
      }}
    </Menu>
  );
}

const LONG = 900;
export const fileKind = (name: string) => (/\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(name) ? 'image' : /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba)$/i.test(name) ? 'audio' : /\.(mp4|mov|webm|m4v)$/i.test(name) ? 'video' : 'file');

interface Props {
  wsId: string;
  item: AreaItem;
  kind: Area['kind'];
  isNew: boolean;
  marked: boolean;
  talking: boolean;
  said: number; // messages of its own conversation; one with a subject has it there
  onTalk: () => void;
  onFold?: () => void; // back to one line
  now: number;
}

export function Item({ wsId, item: i, kind, isNew, marked, talking, said, onTalk, onFold, now }: Props) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null); // what to change, while it is being written
  const long = i.text.length > LONG || i.text.split('\n').length > 16;
  const due = i.due ? dueLabel(i.due) : null;
  const decided = i.state !== 'pending';
  const decide = (state: AreaItem['state'], text = '') => act.decide(wsId, i.id, state, text);
  const remove = async () => {
    if (await ask({ title: 'Apagar este item?', text: i.title, yes: 'Apagar', danger: true })) act.remove(wsId, i.id);
  };
  const files = i.files.map((name, n) => ({ name: name.split('/').at(-1)!, kind: fileKind(name) as 'image' | 'audio' | 'video' | 'file', url: itemFileUrl(wsId, i.id, n), download: itemFileUrl(wsId, i.id, n, true) }));

  // Pictures and video come before what is said about them.
  const visual = files.some((f) => f.kind === 'image' || f.kind === 'video');
  const shownFiles = <Files files={files} large={kind !== 'todo'} />;

  return (
    <article data-id={i.id} className={`item is-${i.state} ${marked ? 'marked' : ''} ${talking ? 'talking' : ''}`}>
      <header>
        {kind === 'todo' && (
          <button className={`item-check ${i.state === 'done' ? 'on' : ''}`} role="checkbox" aria-checked={i.state === 'done'} title={i.state === 'done' ? 'Reabrir' : 'Marcar como feito'} onClick={() => decide(i.state === 'done' ? 'pending' : 'done')}>
            {i.state === 'done' && <Icon name="check" size={13} />}
          </button>
        )}
        <div className="item-title">
          <h3>{i.title}</h3>
          <p>
            {kind === 'review' && decided && <span className={`item-state is-${i.state}`}>{STATE_LABEL[i.state]}</span>}
            {isNew && <span className="item-new">Novo</span>}
            {due && <span className={due.late && !decided ? 'late' : 'due'}>{due.text}</span>}
            <span>{i.fromName ? `${i.fromName}, ${when(i.updatedAt, now)}` : when(i.updatedAt, now)}</span>
          </p>
        </div>
        {kind !== 'review' && (
          <button className={`icon-btn ${said ? 'has-count' : ''}`} title={said ? `Ver a conversa sobre isto (${plural(said, 'mensagem', 'mensagens')})` : 'Conversar sobre isto'} onClick={onTalk}>
            <Icon name="chat" size={15} />
            {said > 0 && <span>{said}</span>}
          </button>
        )}
        {i.text && <CopyButton text={i.text} className="icon-btn" />}
        <SubjectMenu wsId={wsId} item={i} />
        <button className="icon-btn" title="Apagar" onClick={remove}>
          <Icon name="trash" size={15} />
        </button>
        {onFold && (
          <button className="icon-btn fold" title="Recolher" onClick={onFold}>
            <Icon name="chevron" size={15} />
          </button>
        )}
      </header>
      {visual && shownFiles}
      {i.text && (
        <>
          <div className={long && !open ? 'clipped' : ''}>
            <Markdown text={i.text} />
          </div>
          {long && (
            <button className="text-btn" onClick={() => setOpen(!open)}>
              {open ? 'Recolher' : 'Mostrar tudo'}
            </button>
          )}
        </>
      )}
      {!visual && shownFiles}
      {i.note && note === null && <p className="item-note">Você disse: {i.note}</p>}
      {kind === 'review' &&
        (note !== null ? (
          <form
            className="item-change"
            onSubmit={(e) => {
              e.preventDefault();
              if (!note.trim()) return;
              decide('change', note);
              setNote(null);
            }}
          >
            <textarea autoFocus rows={2} value={note} placeholder="O que precisa mudar?" aria-label="O que precisa mudar?" onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn small ghost" onClick={() => setNote(null)}>
              Cancelar
            </button>
            <button className="btn small primary" disabled={!note.trim()}>
              Pedir o ajuste
            </button>
          </form>
        ) : (
          <footer>
            {decided ? (
              <>
                {i.state === 'approved' && i.text && <CopyButton text={i.text} label="Copiar para usar" className="btn small" />}
                <button className="btn small ghost" onClick={() => decide('pending')}>
                  Mudar a decisão
                </button>
              </>
            ) : (
              <>
                <button className="btn small primary" onClick={() => decide('approved')}>
                  <Icon name="check" size={14} /> Aprovar
                </button>
                <button className="btn small" onClick={() => setNote('')}>
                  Pedir ajuste
                </button>
                <button className="btn small ghost" onClick={() => decide('refused')}>
                  Recusar
                </button>
              </>
            )}
            <button className="btn small ghost item-talk" title="Perguntar ou combinar algo sobre este item, sem decidir ainda" onClick={onTalk}>
              <Icon name="chat" size={14} /> {said ? `Conversa (${said})` : 'Conversar'}
            </button>
          </footer>
        ))}
    </article>
  );
}
