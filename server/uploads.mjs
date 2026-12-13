// Images pasted or dropped into a prompt box. Each one is saved under the workspace's .maestro/uploads
// folder (inside the project, so agents can open it without extra permissions; ignored by git) and handed
// to the agent by its path when the prompt is sent.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export const MAX_UPLOAD = 25 * 1024 * 1024;
const FILE_NAME = /^[\w.-]+\.(png|jpg|gif|webp)$/i;

function uploadsDir(ws) {
  return path.join(ws.dataDir, 'uploads');
}

export function saveUpload(ws, body, contentType) {
  const ext = IMAGE_TYPES[String(contentType ?? '').split(';')[0].trim().toLowerCase()];
  if (!ext) throw new Error('Formato de imagem não suportado (use PNG, JPG, GIF ou WebP)');
  if (!Buffer.isBuffer(body) || !body.length) throw new Error('A imagem chegou vazia');
  const dir = uploadsDir(ws);
  fs.mkdirSync(dir, { recursive: true });
  const ignore = path.join(dir, '.gitignore');
  if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const file = `print-${stamp}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, file), body);
  return { file, path: path.join(dir, file), size: body.length };
}

// Absolute path of an uploaded image, or null when the name is not one of ours or the file is gone.
export function uploadPath(ws, file) {
  if (!FILE_NAME.test(String(file ?? ''))) return null;
  const full = path.join(uploadsDir(ws), file);
  return fs.existsSync(full) ? full : null;
}
