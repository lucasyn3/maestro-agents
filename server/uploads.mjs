// What the person sends along with a message: images, audio, video, documents, anything. Each file is saved
// under the workspace's .maestro/uploads folder (inside the project, so agents can open it without extra
// permissions; ignored by git). Images are handed to the agent as images; of the others it gets the path, and of
// what is spoken in them, the words (see voice.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export const MAX_UPLOAD = 500 * 1024 * 1024;
const BY_TYPE = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const FILE_NAME = /^\w[\w.-]*$/;
const KINDS = {
  image: /\.(png|jpe?g|gif|webp)$/i, // the ones the agents can see
  audio: /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|wma|aiff?)$/i,
  video: /\.(mp4|mov|webm|mkv|avi|m4v|wmv)$/i,
};
export const KIND_LABEL = { image: 'imagem', audio: 'áudio', video: 'vídeo', file: 'arquivo' };

export const kindOf = (name) => Object.keys(KINDS).find((k) => KINDS[k].test(name)) ?? 'file';

const uploadsDir = (ws) => path.join(ws.dataDir, 'uploads');

function cleanName(name, type) {
  const ext = BY_TYPE[type];
  const clean = String(name ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-*\.+-*/g, '.')
    .replace(/^[-.]+|[-.]+$/g, '');
  const at = clean.lastIndexOf('.');
  const [stem, end] = at > 0 ? [clean.slice(0, at), clean.slice(at, at + 12)] : [clean, ext ? `.${ext}` : ''];
  return `${stem.slice(0, 60) || 'arquivo'}${end}`;
}

export async function saveUpload(ws, stream, { name, type }) {
  const dir = uploadsDir(ws);
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  const kind = String(type ?? '').split(';')[0].trim().toLowerCase();
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = `${stamp}-${crypto.randomBytes(3).toString('hex')}-${cleanName(name || 'print', kind)}`;
  const full = path.join(dir, file);
  let size = 0;
  const count = new Transform({
    transform(chunk, _, next) {
      size += chunk.length;
      next(size > MAX_UPLOAD ? new Error(`Arquivo grande demais (máximo ${MAX_UPLOAD / 1048576} MB)`) : null, chunk);
    },
  });
  const kept = shownName(file);
  const given = String(name ?? '').replace(/[\x00-\x1f]/g, '').split(/[\\/]/).pop().slice(0, 200);
  try {
    await pipeline(stream, count, fs.createWriteStream(full, { flags: 'wx' }));
    if (!size) throw new Error('O arquivo chegou vazio');
  } catch (e) {
    fs.rmSync(full, { force: true });
    throw e;
  }
  if (given && given !== kept) fs.writeFileSync(nameFile(full), given);
  return { file, path: full, size, kind: kindOf(file), name: given || kept };
}

// Absolute path of an uploaded file, or null when the name is not one of ours or the file is gone.
export function uploadPath(ws, file) {
  if (!FILE_NAME.test(String(file ?? ''))) return null;
  const full = path.join(uploadsDir(ws), file);
  return fs.existsSync(full) ? full : null;
}

// The name it had, without the date and the random part in front.
export const shownName = (file) => file.replace(/^\d{8}-\d{6}-[0-9a-f]{6}-/, '');

// The name as the person knows it, when it had to be changed to be saved.
const nameFile = (full) => `${full}.nome.txt`;
function givenName(full) {
  try {
    return fs.readFileSync(nameFile(full), 'utf8');
  } catch {
    return shownName(path.basename(full));
  }
}

const wordsFile = (full) => `${full}.transcricao.txt`;
export const saveWords = (full, text) => fs.writeFileSync(wordsFile(full), text);
function wordsOf(full) {
  try {
    return fs.readFileSync(wordsFile(full), 'utf8').trim();
  } catch {
    return '';
  }
}

export function describeFile(ws, file) {
  const full = uploadPath(ws, file);
  if (!full) return null;
  const words = wordsOf(full);
  return { file, name: givenName(full), kind: kindOf(file), size: fs.statSync(full).size, ...(words ? { words } : {}) };
}

// ---- what the agent reads about them, after the message ------------------------------------------------------

const MARK = '[Arquivos enviados junto]';
const ASIDE = '[Só para o agente]';
const LONG = 6000;

export function withFiles(ws, text, files, aside = '') {
  if (aside) return `${withFiles(ws, text, files)}\n\n${ASIDE}\n${aside}`;
  if (!files.length) return text;
  const lines = files.map((f) => {
    const full = uploadPath(ws, f.file);
    if (!f.words) return `- ${f.name} (${KIND_LABEL[f.kind]}): ${full}`;
    const cut = f.words.length > LONG;
    return `- ${f.name} (${KIND_LABEL[f.kind]}): ${full}\n  O que é dito nele, transcrito automaticamente${cut ? ` (começo; inteiro em ${wordsFile(full)})` : ''}: "${cut ? `${f.words.slice(0, LONG)}…` : f.words}"`;
  });
  return `${text.trim()}\n\n${MARK}\n${lines.join('\n')}`.trim();
}

// The message as the person wrote it.
export function withoutFiles(text) {
  const at = [MARK, ASIDE].map((m) => String(text ?? '').indexOf(m)).filter((i) => i >= 0);
  return at.length ? text.slice(0, Math.min(...at)).trim() : text;
}
