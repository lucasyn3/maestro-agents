import { useEffect, useRef, useState } from 'react';
import { conn } from '../api';
import { Markdown } from '../talk/Markdown';
import type { NoteModel, WorkspaceState } from '../types';
import { Row, Switch } from '../ui/controls';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';
import { ask } from '../ui/Confirm';

const SAVE_MS = 500;

// Its first line, when it is a heading, is the name of the note, which the window already shows.
const withoutTitle = (text: string) => text.replace(/^\s*#\s.*(\r?\n|$)/, '');

export function Note({ workspace, note, onClose }: { workspace: WorkspaceState; note: NoteModel; onClose: () => void }) {
  const { snapshot } = workspace;
  const [draft, setDraft] = useState<string | null>(note.content.trim().replace(/^#.*/, '').trim() ? null : note.content); // null: reading
  const unsaved = useRef<{ text: string; timer: number } | null>(null);
  const readers = snapshot.edges.flatMap((e) => (e.a === note.id ? [e.b] : e.b === note.id ? [e.a] : [])).flatMap((id) => snapshot.nodes.find((n) => n.id === id && n.type === 'terminal')?.name ?? []);

  const flush = () => {
    if (!unsaved.current) return;
    window.clearTimeout(unsaved.current.timer);
    conn.send({ t: 'note:content', id: note.id, content: unsaved.current.text });
    unsaved.current = null;
  };
  const write = (text: string) => {
    setDraft(text);
    window.clearTimeout(unsaved.current?.timer);
    unsaved.current = { text, timer: window.setTimeout(flush, SAVE_MS) };
  };
  const last = useRef(flush);
  last.current = flush;
  useEffect(() => () => last.current(), []);

  const remove = async () => {
    if (!(await ask({ title: 'Apagar esta nota?', text: note.name, yes: 'Apagar', danger: true }))) return;
    window.clearTimeout(unsaved.current?.timer);
    unsaved.current = null;
    conn.send({ t: 'node:remove', id: note.id });
    onClose();
  };

  return (
    <Modal
      title={note.name}
      size="wide"
      onClose={onClose}
      footer={
        <>
          <button className="btn danger" onClick={remove}>
            <Icon name="trash" size={15} /> Apagar
          </button>
          <span className="spacer" />
          {draft === null ? (
            <button className="btn primary" onClick={() => setDraft(note.content)}>
              <Icon name="pen" size={15} /> Editar
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() => {
                flush();
                setDraft(null);
              }}
            >
              Pronto
            </button>
          )}
        </>
      }
    >
      {draft === null ? (
        <div className="note-reading">
          <Markdown text={note.pinnedName ? note.content : withoutTitle(note.content)} />
        </div>
      ) : (
        <textarea className="note-writing" autoFocus rows={14} value={draft} aria-label="Texto da nota" placeholder="A primeira linha vira o nome da nota" onChange={(e) => write(e.target.value)} />
      )}
      <div className="rows">
        <Row
          icon={
            <span className="row-icon">
              <Icon name={note.locked ? 'lock' : 'unlock'} size={16} />
            </span>
          }
          title="Só eu escrevo aqui"
          note={readers.length ? `${readers.join(', ')} ${readers.length > 1 ? 'podem' : 'pode'} ler${note.locked ? '' : ' e escrever'}.` : 'Nenhum agente ligado a esta nota ainda.'}
        >
          <Switch on={Boolean(note.locked)} label="Só eu escrevo aqui" onChange={(locked) => conn.send({ t: 'node:update', id: note.id, patch: { locked } })} />
        </Row>
      </div>
    </Modal>
  );
}
