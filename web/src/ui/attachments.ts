import { useSyncExternalStore } from 'react';
import { transcribe, uploadFile } from '../api';
import { framesOf, toWav } from '../media';
import { getStore, subscribe as onStore } from '../store';

// What is going along with the next message. Everything is uploaded as soon as it is chosen, so sending is
// instant, and kept per box, like the drafts, so going to another conversation does not lose it.

export type FileKind = 'image' | 'audio' | 'video' | 'file';
const MAX_BYTES = 500 * 1024 * 1024;

export interface Attachment {
  key: string;
  name: string;
  kind: FileKind;
  size: number;
  source: File;
  url: string; // to show it before it is sent
  spoken: boolean; // recorded right here
  status: 'uploading' | 'ready' | 'error';
  words: 'none' | 'waiting' | 'working' | 'done' | 'failed' | 'silent'; // the transcription
  file?: string;
  frames: string[]; // pictures taken from a video
  error?: string;
}

const NONE: Attachment[] = [];
const lists = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

export const useAttachments = (id: string) => useSyncExternalStore(subscribe, () => lists.get(id) ?? NONE);

function set(id: string, list: Attachment[]) {
  if (list.length) lists.set(id, list);
  else lists.delete(id);
  listeners.forEach((l) => l());
}
const patch = (id: string, key: string, change: Partial<Attachment>) =>
  set(
    id,
    (lists.get(id) ?? NONE).map((a) => (a.key === key ? { ...a, ...change } : a)),
  );

function kindOf(f: File): FileKind {
  if (/^image\/(png|jpeg|gif|webp)$/.test(f.type) || /\.(png|jpe?g|gif|webp)$/i.test(f.name)) return 'image';
  if (/\.midi?$/i.test(f.name)) return 'file'; // notes, not sound
  if (f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/i.test(f.name)) return 'audio';
  if (f.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f.name)) return 'video';
  return 'file';
}

export function attach(id: string, wsId: string, files: File[], spoken = false) {
  const added = files.map((source): Attachment => {
    const kind = kindOf(source);
    const big = source.size > MAX_BYTES;
    return {
      key: Math.random().toString(36).slice(2),
      name: source.name || 'imagem',
      kind,
      size: source.size,
      source,
      url: URL.createObjectURL(source),
      spoken,
      status: big ? 'error' : 'uploading',
      words: !big && (kind === 'audio' || kind === 'video') ? 'waiting' : 'none',
      frames: [],
      error: big ? 'Maior que 500 MB' : undefined,
    };
  });
  set(id, [...(lists.get(id) ?? NONE), ...added]);
  for (const a of added) if (a.status !== 'error') void upload(id, wsId, a);
}

async function upload(id: string, wsId: string, a: Attachment) {
  try {
    const { file } = await uploadFile(wsId, a.source, a.source.name, a.source.type);
    const frames: string[] = [];
    if (a.kind === 'video') {
      const pictures = await framesOf(a.source).catch(() => []);
      const stem = a.name.replace(/\.[^.]*$/, '');
      for (const [i, p] of pictures.entries()) frames.push((await uploadFile(wsId, p, `${stem}-quadro-${i + 1}.jpg`, 'image/jpeg')).file);
    }
    patch(id, a.key, { status: 'ready', file, frames });
    void write(id, wsId, a.key);
  } catch (e) {
    patch(id, a.key, { status: 'error', words: 'none', error: e instanceof TypeError ? 'Não consegui enviar. Tire e escolha de novo.' : (e as Error).message });
  }
}

// Turns the sound into text, once that has been switched on.
async function write(id: string, wsId: string, key: string) {
  const a = lists.get(id)?.find((x) => x.key === key);
  if (!a?.file || a.words !== 'waiting' || !getStore().voice?.ready) return;
  patch(id, key, { words: 'working' });
  try {
    const { text } = await transcribe(wsId, a.file, await toWav(a.source), a.spoken ? navigator.language.slice(0, 2).toLowerCase() : 'auto');
    patch(id, key, { words: text ? 'done' : 'silent' });
  } catch (e) {
    patch(id, key, { words: 'failed', error: (e as Error).message });
  }
}

// Goes on with the ones that were waiting for the transcription to become available.
const owners = new Map<string, string>(); // box -> project
export const owns = (id: string, wsId: string) => void owners.set(id, wsId);
onStore(() => {
  if (!getStore().voice?.ready) return;
  for (const [id, list] of [...lists]) for (const a of list) if (a.words === 'waiting' && a.file && owners.has(id)) void write(id, owners.get(id)!, a.key);
});

export function drop(id: string, key: string) {
  const list = lists.get(id) ?? NONE;
  list.filter((a) => a.key === key).forEach((a) => URL.revokeObjectURL(a.url));
  set(
    id,
    list.filter((a) => a.key !== key),
  );
}

export function clear(id: string) {
  (lists.get(id) ?? NONE).forEach((a) => URL.revokeObjectURL(a.url));
  set(id, NONE);
}

export const sizeLabel = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`);
