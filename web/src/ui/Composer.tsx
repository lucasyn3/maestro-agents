import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { conn } from '../api';
import { connectedNames } from '../canvas/context';
import { clock } from '../media';
import { recall as saved, remember } from '../nav';
import { useVoice } from '../store';
import type { Snapshot } from '../types';
import { attach, clear, drop, owns, sizeLabel, useAttachments, type Attachment } from './attachments';
import { Icon } from './Icon';
import { Lightbox } from './Lightbox';
import { canRecord, useRecorder } from './useRecorder';
import { VoiceSetup } from './VoiceSetup';

// What was being written survives closing the window.
const DRAFT = 'maestro.rascunho.';
const fillers = new Map<string, (text: string) => void>();
// Puts a text in a box that is on the screen, to be changed and sent again.
export const refill = (id: string, text: string) => fillers.get(id)?.(text);
// The same for a box that may not be open yet, after what is already written in it.
export function suggest(id: string, text: string) {
  const draft = saved(DRAFT + id)?.trim();
  const all = draft ? `${draft}\n\n${text}` : text;
  if (fillers.has(id)) refill(id, all);
  else remember(DRAFT + id, all);
}
const history = new Map<string, string[]>();
const MAX_HEIGHT = 240;

const WORDS: Record<Attachment['words'], string> = { none: '', waiting: 'sem transcrição', working: 'transcrevendo…', done: 'transcrito', failed: 'sem transcrição', silent: 'sem fala para transcrever' };

function Chip({ a, onOpen, onDrop }: { a: Attachment; onOpen: () => void; onDrop: () => void }) {
  const remove = (
    <button className="thumb-remove" title="Tirar" onClick={onDrop}>
      <Icon name="close" size={11} />
    </button>
  );
  if (a.kind === 'image')
    return (
      <div className={`thumb ${a.status}`} title={a.error ?? (a.status === 'uploading' ? 'Carregando…' : 'Clique para ampliar')}>
        <img src={a.url} alt={a.name} onClick={onOpen} />
        {a.status === 'uploading' && <span className="spinner" />}
        {a.status === 'error' && <span className="thumb-error">!</span>}
        {remove}
      </div>
    );
  const state = a.status === 'uploading' ? 'carregando…' : WORDS[a.words];
  return (
    <div className={`file-chip ${a.status}`} title={a.error ?? a.name}>
      {a.status === 'uploading' || a.words === 'working' ? <span className="spinner" /> : <Icon name={a.kind === 'audio' ? 'mic' : a.kind === 'video' ? 'video' : 'file'} size={18} />}
      <span>
        <b>{a.spoken ? 'Áudio gravado' : a.name}</b>
        <small>{a.status === 'error' ? a.error : [sizeLabel(a.size), state].filter(Boolean).join(' · ')}</small>
      </span>
      {remove}
    </div>
  );
}

const byTouch = () => matchMedia('(pointer: coarse)').matches;

interface Props {
  id: string; // the agent, or the name of the box when it is not about one
  wsId?: string;
  snapshot?: Snapshot;
  variant?: 'overlay' | 'inline';
  placeholder?: string;
  onSend?: (text: string, files: string[]) => void; // instead of sending to the agent
  onStop?: () => void; // given while the agent is working
  onClose?: () => void;
}

// Writes a message for one agent. `overlay` floats over a terminal (canvas, side by side); `inline` sits
// under the conversation. @ suggests the names wired to the agent; ↑ in an empty box brings back the previous
// messages. Any file pasted, dropped, picked or recorded goes along with the text: agents see the images, read
// what is said in sound and video, and get the path of the rest.
export function Composer({ id, snapshot, wsId = snapshot?.id ?? '', variant = 'overlay', placeholder, onSend, onStop, onClose }: Props) {
  const [text, setText] = useState(() => saved(DRAFT + id) ?? '');
  const [query, setQuery] = useState<string | null>(null);
  const [back, setBack] = useState(-1);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const soundPicker = useRef<HTMLInputElement>(null);
  const files = useAttachments(id);
  const voice = useVoice();
  const names = snapshot ? connectedNames(snapshot, id) : [];
  const suggestions = query === null ? [] : names.filter((n) => n.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const ready = files.filter((a) => a.status === 'ready');
  const failed = files.find((a) => a.status === 'error');
  const [waiting, setWaiting] = useState(false); // sent, as soon as the files are ready
  const uploading = files.some((a) => a.status === 'uploading');
  const writing = files.some((a) => a.words === 'working');
  const silent = files.some((a) => a.words === 'waiting') && voice !== null && !voice.ready;
  const mute = silent && files.some((a) => a.spoken) && !text.trim(); // a recorded message is nothing but its words
  const canSend = Boolean(text.trim() || ready.length || uploading) && !mute;
  const recorder = useRecorder((f) => take([f], true));

  // The box grows with the text.
  useLayoutEffect(() => {
    const el = area.current!;
    el.style.height = 'auto';
    el.style.height = `${Math.min(MAX_HEIGHT, el.scrollHeight)}px`;
  }, [text]);

  useEffect(() => owns(id, wsId), [id, wsId]);
  useEffect(() => {
    // On a phone, focusing would cover half of the conversation with the keyboard.
    if (!byTouch()) area.current?.focus();
  }, []);

  const flash = (message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice((n) => (n === message ? '' : n)), 3500);
  };
  const take = (chosen: File[], spoken = false) => {
    if (chosen.length) attach(id, wsId, chosen, spoken);
    area.current?.focus();
  };
  const record = () => {
    if (!canRecord()) return soundPicker.current?.click();
    recorder.start().catch(() => flash('Não consegui usar o microfone. Confira se ele está ligado e liberado.'));
  };

  const update = (value: string) => {
    setText(value);
    remember(DRAFT + id, value);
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
    if (!canSend) return;
    if (uploading || writing) return setWaiting(true);
    const sent = ready.flatMap((a) => [a.file!, ...a.frames]);
    if (onSend) onSend(text, sent);
    else conn.send({ t: 'term:prompt', id, text, files: sent });
    if (text.trim()) history.set(id, [...(history.get(id) ?? []), text].slice(-30));
    clear(id);
    setBack(-1);
    update('');
  };
  useEffect(() => {
    if (!waiting || uploading || writing) return;
    setWaiting(false);
    if (!failed) submit();
  });
  useEffect(() => {
    fillers.set(id, (value) => {
      update(value);
      area.current?.focus();
    });
    return () => void fillers.delete(id);
  });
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
    if (e.nativeEvent.isComposing) return;
    // The Enter of a phone's keyboard breaks the line; there the button sends.
    if (e.key === 'Enter' && !e.shiftKey && !byTouch()) {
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
  // A screenshot arrives as a file with no text. When the clipboard also has text (cells copied from
  // a spreadsheet come with a picture of themselves), the text wins.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files);
    if (!pasted.length || e.clipboardData.getData('text/plain')) return;
    e.preventDefault();
    take(pasted);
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
    // A folder comes as a file that cannot be read.
    const dropped = Array.from(e.dataTransfer.items).map((i) => ({ file: i.getAsFile(), folder: i.webkitGetAsEntry?.()?.isDirectory }));
    take(dropped.flatMap((x) => (x.file && !x.folder ? [x.file] : [])));
    if (dropped.some((x) => x.folder)) flash('Pastas não vão junto. Escolha os arquivos de dentro dela.');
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
      {files.length > 0 && (
        <div className="composer-images">
          {files.map((a) => (
            <Chip key={a.key} a={a} onOpen={() => setPreview(a.url)} onDrop={() => drop(id, a.key)} />
          ))}
        </div>
      )}
      {silent && <VoiceSetup spoken={mute} />}
      <textarea
        ref={area}
        rows={1}
        value={text}
        placeholder={placeholder ?? 'Escreva uma mensagem…'}
        aria-label="Mensagem"
        onChange={(e) => update(e.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
      />
      {dragging && <div className="composer-drop">Solte para mandar junto com a mensagem</div>}
      <div className="composer-actions">
        {recorder.seconds === null ? (
          <>
            <button className="icon-btn" title="Anexar qualquer arquivo: imagem, áudio, vídeo, documento (ou cole, ou arraste para cá)" onClick={() => picker.current?.click()}>
              <Icon name="clip" size={18} />
            </button>
            <button className="icon-btn" title="Gravar um áudio" onClick={record}>
              <Icon name="mic" size={18} />
            </button>
            <span className={`composer-notice ${failed ? 'bad' : ''}`}>
              {notice || failed?.error || (waiting && 'Envio assim que os arquivos ficarem prontos…') || (uploading ? 'Carregando…' : writing ? 'Transcrevendo o áudio…' : <span className="composer-hint">Enter envia · Shift+Enter quebra a linha{names.length > 0 && ' · @ menciona'}</span>)}
            </span>
          </>
        ) : (
          <>
            <button className="icon-btn" title="Descartar a gravação" onClick={() => recorder.stop(false)}>
              <Icon name="trash" size={17} />
            </button>
            <span className="recording" role="status">
              <i /> Gravando {clock(recorder.seconds)}
            </span>
          </>
        )}
        <input
          ref={picker}
          className="file-any"
          type="file"
          multiple
          hidden
          onChange={(e) => {
            take(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />
        <input
          ref={soundPicker}
          type="file"
          accept="audio/*"
          capture
          hidden
          onChange={(e) => {
            take(Array.from(e.target.files ?? []), true);
            e.target.value = '';
          }}
        />
        {onClose && (
          <button className="btn ghost small" onClick={onClose}>
            Fechar
          </button>
        )}
        {recorder.seconds !== null ? (
          <button className="round-btn" title="Terminar a gravação" onClick={() => recorder.stop(true)}>
            <Icon name="check" size={18} />
          </button>
        ) : onStop && !text.trim() && !files.length ? (
          <button className="round-btn stop" title="Parar o que ele está fazendo" onClick={onStop}>
            <Icon name="stop" size={18} />
          </button>
        ) : (
          <button className="round-btn" title="Enviar" onClick={submit} disabled={!canSend}>
            <Icon name="send" size={18} />
          </button>
        )}
      </div>
      {preview && <Lightbox src={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
