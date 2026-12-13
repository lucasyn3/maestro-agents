import { useRef, useState, useSyncExternalStore, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { conn, uploadImage } from '../api';
import { connectedNames } from '../canvas/context';
import type { Snapshot } from '../types';
import { Icon } from './Icon';
import { Lightbox } from './Lightbox';

const drafts = new Map<string, string>();
const history = new Map<string, string[]>();

// ---- pasted images ------------------------------------------------------------------------------------------
// Each image is uploaded as soon as it is pasted, so sending is instant. They are kept per terminal, like the
// drafts, so switching agents in the chat does not lose them.

const ACCEPTED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_BYTES = 25 * 1024 * 1024;

interface Attachment {
  key: string;
  url: string;
  status: 'uploading' | 'ready' | 'error';
  file?: string;
  error?: string;
}

const NONE: Attachment[] = [];
const attachments = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

function setAttachments(id: string, list: Attachment[]) {
  if (list.length) attachments.set(id, list);
  else attachments.delete(id);
  listeners.forEach((l) => l());
}
function patch(id: string, key: string, change: Partial<Attachment>) {
  setAttachments(
    id,
    (attachments.get(id) ?? NONE).map((a) => (a.key === key ? { ...a, ...change } : a)),
  );
}
function addImages(id: string, wsId: string, files: File[]) {
  const added: Attachment[] = [];
  for (const f of files) {
    const a: Attachment = { key: Math.random().toString(36).slice(2), url: URL.createObjectURL(f), status: 'uploading' };
    if (!ACCEPTED.includes(f.type)) Object.assign(a, { status: 'error', error: 'Formato não suportado (use PNG, JPG, GIF ou WebP)' });
    else if (f.size > MAX_BYTES) Object.assign(a, { status: 'error', error: 'Maior que 25 MB' });
    else
      uploadImage(wsId, f).then(
        (u) => patch(id, a.key, { status: 'ready', file: u.file }),
        (e) => patch(id, a.key, { status: 'error', error: e.message }),
      );
    added.push(a);
  }
  setAttachments(id, [...(attachments.get(id) ?? NONE), ...added]);
}
function dropImage(id: string, key: string) {
  const list = attachments.get(id) ?? NONE;
  list.filter((a) => a.key === key).forEach((a) => URL.revokeObjectURL(a.url));
  setAttachments(
    id,
    list.filter((a) => a.key !== key),
  );
}

const imagesOf = (e: { files: FileList }) => Array.from(e.files).filter((f) => f.type.startsWith('image/'));

// Writes a prompt for one terminal and sends it as a single paste + Enter. `overlay` floats over a terminal
// (canvas, overview); `inline` sits under the chat. @ suggests the names wired to the terminal; ↑ in an
// empty box brings back the previous prompts. A screenshot pasted (Ctrl+V), dropped or picked with the
// button goes along with the text: Claude Code and Codex receive it as an attached image.
export function Composer({ id, snapshot, variant = 'overlay', onClose }: { id: string; snapshot: Snapshot; variant?: 'overlay' | 'inline'; onClose?: () => void }) {
  const [text, setText] = useState(() => drafts.get(id) ?? '');
  const [query, setQuery] = useState<string | null>(null);
  const [back, setBack] = useState(-1);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const images = useSyncExternalStore(subscribe, () => attachments.get(id) ?? NONE);
  const names = connectedNames(snapshot, id);
  const suggestions = query === null ? [] : names.filter((n) => n.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const ready = images.filter((a) => a.status === 'ready');
  const uploading = images.some((a) => a.status === 'uploading');
  const canSend = Boolean(text.trim() || ready.length) && !uploading;

  const flash = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((n) => (n === message ? '' : n)), 3500);
  };
  const attach = (files: File[], skipped = 0) => {
    if (files.length) addImages(id, snapshot.id, files);
    if (skipped) flash('Só imagens podem ir junto com o prompt.');
    area.current?.focus();
  };

  const update = (value: string) => {
    setText(value);
    drafts.set(id, value);
    const caret = area.current?.selectionStart ?? value.length;
    const match = value.slice(0, caret).match(/@([^\s@]*)$/);
    setQuery(match ? match[1] : null);
  };
  const mention = (name: string) => {
    const caret = area.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([^\s@]*)$/, `@${name} `);
    update(before + text.slice(caret));
    setQuery(null);
    area.current?.focus();
  };
  const submit = () => {
    if (uploading) return flash('Espere as imagens terminarem de carregar.');
    if (!canSend) return;
    conn.send({ t: 'term:prompt', id, text, images: ready.map((a) => a.file) });
    if (text.trim()) history.set(id, [...(history.get(id) ?? []), text].slice(-30));
    images.forEach((a) => URL.revokeObjectURL(a.url));
    setAttachments(id, NONE);
    setBack(-1);
    update('');
  };
  const recall = (step: number) => {
    const list = history.get(id) ?? [];
    const next = back === -1 ? (step < 0 ? list.length - 1 : -1) : back + step;
    if (next < 0 || next >= list.length) {
      setBack(-1);
      update('');
      return;
    }
    setBack(next);
    update(list[next]);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (suggestions.length && query !== null) mention(suggestions[0]);
      else submit();
    }
    if ((e.key === 'ArrowUp' && (!text || back !== -1)) || (e.key === 'ArrowDown' && back !== -1)) {
      e.preventDefault();
      recall(e.key === 'ArrowUp' ? -1 : 1);
    }
    if (e.key === 'Escape') onClose?.();
  };
  // A screenshot arrives as an image file with no text. When the clipboard also has text (cells copied from
  // a spreadsheet come with a picture of themselves), the text wins.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = imagesOf(e.clipboardData);
    if (!files.length || e.clipboardData.getData('text/plain')) return;
    e.preventDefault();
    attach(files);
  };
  const onDragOver = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDragging(true);
  };
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = imagesOf(e.dataTransfer);
    attach(files, e.dataTransfer.files.length - files.length);
  };

  return (
    <div
      className={`composer ${variant} ${dragging ? 'dragging' : ''} nodrag nowheel`}
      onDragOver={onDragOver}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragging(false)}
      onDrop={onDrop}
    >
      {suggestions.length > 0 && (
        <div className="mentions">
          {suggestions.map((n) => (
            <button key={n} onMouseDown={(e) => (e.preventDefault(), mention(n))}>
              @{n}
            </button>
          ))}
        </div>
      )}
      {images.length > 0 && (
        <div className="composer-images">
          {images.map((a) => (
            <div key={a.key} className={`thumb ${a.status}`} title={a.error ?? (a.status === 'uploading' ? 'Carregando…' : 'Clique para ampliar')}>
              <img src={a.url} alt="" onClick={() => setPreview(a.url)} />
              {a.status === 'uploading' && <span className="thumb-spinner" />}
              {a.status === 'error' && <span className="thumb-error">!</span>}
              <button className="thumb-remove" title="Tirar esta imagem" onClick={() => dropImage(id, a.key)}>
                <Icon name="close" size={11} />
              </button>
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        autoFocus={variant === 'overlay'}
        rows={variant === 'inline' ? 2 : 3}
        value={text}
        placeholder="Escreva o prompt… (Enter envia · Shift+Enter quebra linha · @ menciona · ↑ anteriores · Ctrl+V cola print)"
        onChange={(e) => update(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      {dragging && <div className="composer-drop">Solte a imagem para mandar junto com o prompt</div>}
      <div className="composer-actions">
        <button className="btn ghost small icon-only" title="Anexar imagem (ou cole um print com Ctrl+V, ou arraste para cá)" onClick={() => picker.current?.click()}>
          <Icon name="image" size={15} />
        </button>
        <input
          ref={picker}
          type="file"
          accept={ACCEPTED.join(',')}
          multiple
          hidden
          onChange={(e) => {
            attach(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <span className={`composer-notice ${images.some((a) => a.status === 'error') ? 'bad' : ''}`}>
          {notice || images.find((a) => a.status === 'error')?.error || (uploading ? 'Carregando imagem…' : ready.length ? `${ready.length} ${ready.length === 1 ? 'imagem vai' : 'imagens vão'} junto` : '')}
        </span>
        {onClose && (
          <button className="btn ghost small" onClick={onClose}>
            Fechar
          </button>
        )}
        <button className="btn primary small" onClick={submit} disabled={!canSend}>
          Enviar
        </button>
      </div>
      {preview && <Lightbox src={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
