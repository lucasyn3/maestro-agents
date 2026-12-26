// The folders of this computer, for choosing where a project is without typing a path.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { IS_WIN } from './config.mjs';

const HIDDEN = /^([.$]|node_modules$|System Volume Information$)/i;

// A network drive that is not there can take many seconds to say so.
const exists = (dir) => Promise.race([fs.access(dir).then(() => true, () => false), new Promise((r) => setTimeout(r, 500, false).unref())]);

async function places() {
  const home = os.homedir();
  const all = [
    ['Área de Trabalho', path.join(home, 'Desktop')],
    ['Documentos', path.join(home, 'Documents')],
    ['Pasta pessoal', home],
    ...(IS_WIN ? [...'CDEFGH'].map((l) => [`Disco ${l}:`, `${l}:\\`]) : [['Disco', '/']]),
  ];
  const there = await Promise.all(all.map(([, dir]) => exists(dir)));
  return all.filter((_, i) => there[i]).map(([name, dir]) => ({ name, dir }));
}

export async function listFolders(dir) {
  const here = path.resolve(dir || path.join(os.homedir(), 'Desktop'));
  let entries;
  try {
    entries = await fs.readdir(here, { withFileTypes: true });
  } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `Não achei a pasta ${here}` : `Não consigo abrir a pasta ${here}`);
  }
  const folders = entries
    .filter((d) => d.isDirectory() && !HIDDEN.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
  const up = path.dirname(here);
  return { dir: here, parent: up === here ? null : up, folders, places: await places() };
}
