// A workspace is a canvas rooted in a project folder. Everything stays local: the layout is plain JSON
// (<dir>/.maestro/canvas.json) and every note is a Markdown file (<dir>/.maestro/notes/<id>.md).
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import { config, newId, readJson, readState, sameDir, snap, writeFileAtomic } from './config.mjs';
import { conversations, renameInLog } from './conversations.mjs';

const NODE_DEFAULTS = {
  terminal: { w: 720, h: 440 },
  note: { w: 320, h: 280 },
  portal: { w: 900, h: 600 },
  drawing: { w: 100, h: 100 },
};

export function deriveNoteName(content) {
  const line = String(content ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^[#>*\-\s]+/, '').replace(/[*_`]/g, '').trim())
    .find(Boolean);
  return (line ?? 'Nota').slice(0, 48);
}

export class Workspace extends EventEmitter {
  constructor(meta) {
    super();
    this.meta = meta;
    this.dataDir = path.join(meta.dir, '.maestro');
    this.file = path.join(this.dataDir, 'canvas.json');
    this.notesDir = path.join(this.dataDir, 'notes');
    this.rev = 0;
    this.saveTimer = null;
    this.active = false; // opened by someone since Maestro started; the others are only read for the overview
    this.load();
  }

  get id() {
    return this.meta.id;
  }
  get name() {
    return this.meta.name;
  }
  get dir() {
    return this.meta.dir;
  }

  load() {
    const data = readState(this.file, {});
    this.nodes = data.nodes ?? [];
    this.edges = data.edges ?? [];
    this.routines = data.routines ?? [];
    this.viewport = data.viewport ?? null;
    this.noteContent = new Map();
    for (const n of this.nodes) {
      if (n.type !== 'note') continue;
      let content = '';
      try {
        content = fs.readFileSync(path.join(this.notesDir, `${n.id}.md`), 'utf8');
      } catch {}
      this.noteContent.set(n.id, content);
    }
  }

  // A copy of a project (a git clone or worktree) comes with the same agent ids, and Maestro tells the agents
  // of all projects apart by them. The new ids depend only on the folder, so they come out the same again if
  // git brings the old canvas.json back.
  separate(taken) {
    const ids = new Map();
    for (const n of this.nodes) {
      if (n.type === 'terminal' && taken.has(n.id)) ids.set(n.id, `term-${crypto.createHash('sha256').update(`${path.resolve(this.dir).toLowerCase()}|${n.id}`).digest('hex').slice(0, 12)}`);
    }
    if (!ids.size) return;
    const of = (id) => ids.get(id) ?? id;
    for (const n of this.nodes) {
      n.id = of(n.id);
      if (n.recruitedBy) n.recruitedBy = of(n.recruitedBy);
    }
    for (const e of this.edges) Object.assign(e, { a: of(e.a), b: of(e.b) });
    for (const r of this.routines) if (r.target?.terminalId) r.target.terminalId = of(r.target.terminalId);
    renameInLog(this, ids);
    conversations(this).rename(ids);
    this.save();
  }

  snapshot() {
    return {
      id: this.id,
      name: this.name,
      dir: this.dir,
      rev: this.rev,
      nodes: this.nodes.map((n) => (n.type === 'note' ? { ...n, content: this.noteContent.get(n.id) ?? '' } : n)),
      edges: this.edges,
      routines: this.routines,
      viewport: this.viewport,
    };
  }

  // Bumps the revision, schedules a save and tells the server to push a fresh snapshot.
  changed({ broadcast = true } = {}) {
    this.rev++;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 250);
    if (broadcast) this.emit('change');
  }

  // Runs from a timer: a full disk must not take the server (and every agent) down with it.
  save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const data = { version: 1, nodes: this.nodes, edges: this.edges, routines: this.routines, viewport: this.viewport };
    try {
      writeFileAtomic(this.file, JSON.stringify(data, null, 2));
      this.unsaved = false;
    } catch (e) {
      if (!this.unsaved) this.emit('problem', `Não consegui salvar o projeto "${this.name}" (${e.code === 'ENOSPC' ? 'disco cheio' : e.message}). Vou tentar de novo.`);
      this.unsaved = true;
      this.saveTimer = setTimeout(() => this.save(), 10_000);
    }
  }

  node(id) {
    return this.nodes.find((n) => n.id === id) ?? null;
  }

  uniqueName(base, type, excludeId = null) {
    const taken = new Set(this.nodes.filter((n) => n.type === type && n.id !== excludeId).map((n) => n.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    for (let i = 2; ; i++) {
      const candidate = `${base} (${i})`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  addNode(input) {
    const type = input.type;
    if (!NODE_DEFAULTS[type]) throw new Error(`Tipo de nó desconhecido: ${type}`);
    // Freehand drawings keep the exact spot where they were drawn; everything else sits on the grid.
    const place = type === 'drawing' ? (v) => Math.round(v) : snap;
    const node = {
      ...input,
      id: input.id || newId(`${type.slice(0, 4)}-`),
      x: place(input.x ?? 0),
      y: place(input.y ?? 0),
      w: input.w ?? NODE_DEFAULTS[type].w,
      h: input.h ?? NODE_DEFAULTS[type].h,
    };
    delete node.content;
    if (type === 'note') {
      const content = input.content ?? '';
      node.pinnedName = Boolean(input.pinnedName);
      node.name = this.uniqueName(node.pinnedName ? input.name : deriveNoteName(content), 'note');
      this.noteContent.set(node.id, content);
      this.writeNote(node.id, content);
    } else {
      node.name = this.uniqueName(input.name || (type === 'portal' ? 'Portal' : type === 'drawing' ? 'Desenho' : 'Terminal'), type);
    }
    this.nodes.push(node);
    this.changed();
    return node;
  }

  // A free spot for something created away from the canvas. They fill a square that grows (2×2, then 3×3…),
  // so the whole team fits on the screen at a size that can still be read.
  freePlace(type) {
    const { w, h } = NODE_DEFAULTS[type];
    for (let size = 0; ; size++) {
      for (let i = 0; i <= size * 2; i++) {
        const x = (i < size ? size : i - size) * (w + 40);
        const y = (i < size ? i : size) * (h + 80);
        if (!this.nodes.some((n) => x < n.x + n.w + 20 && x + w + 20 > n.x && y < n.y + n.h + 20 && y + h + 20 > n.y)) return { x, y, w, h };
      }
    }
  }

  updateNode(id, patch) {
    const node = this.node(id);
    if (!node) throw new Error('Nó não encontrado');
    const { id: _id, type: _type, content, ...rest } = patch;
    Object.assign(node, rest);
    for (const k of ['x', 'y']) if (k in rest) node[k] = node.type === 'drawing' ? Math.round(node[k]) : snap(node[k]);
    if ('name' in rest && rest.name) {
      node.name = this.uniqueName(String(rest.name).trim(), node.type, node.id);
      if (node.type === 'note') node.pinnedName = true;
    }
    if (content !== undefined && node.type === 'note') this.setNoteContent(id, content, { silent: true });
    this.changed();
    return node;
  }

  removeNode(id) {
    const node = this.node(id);
    if (!node) return null;
    this.nodes = this.nodes.filter((n) => n.id !== id);
    this.edges = this.edges.filter((e) => e.a !== id && e.b !== id);
    for (const r of this.routines) if (r.target?.terminalId === id) r.enabled = false;
    if (node.type === 'note') {
      this.noteContent.delete(id);
      fs.rmSync(path.join(this.notesDir, `${id}.md`), { force: true });
    }
    this.changed();
    return node;
  }

  writeNote(id, content) {
    writeFileAtomic(path.join(this.notesDir, `${id}.md`), content);
  }

  // Returns the note's name after the write; an unpinned note is renamed from its first line.
  setNoteContent(id, content, { silent = false } = {}) {
    const node = this.node(id);
    if (!node || node.type !== 'note') throw new Error('Nota não encontrada');
    this.noteContent.set(id, content);
    this.writeNote(id, content);
    if (!node.pinnedName) node.name = this.uniqueName(deriveNoteName(content), 'note', id);
    if (!silent) this.changed();
    return node.name;
  }

  edgeBetween(a, b) {
    return this.edges.find((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)) ?? null;
  }

  addEdge(a, b, style = 'rope') {
    if (a === b) throw new Error('Não dá para conectar um nó a ele mesmo');
    const na = this.node(a);
    const nb = this.node(b);
    if (!na || !nb) throw new Error('Nó não encontrado');
    const types = [na.type, nb.type].sort().join('+');
    if (na.type === 'drawing' || nb.type === 'drawing') throw new Error('Desenhos não têm conexões');
    if (types === 'note+portal' || types === 'portal+portal') throw new Error('Um portal só pode ser conectado a um terminal');
    const existing = this.edgeBetween(a, b);
    if (existing) return existing;
    const edge = { id: newId('edge-'), a, b, style };
    this.edges.push(edge);
    this.changed();
    return edge;
  }

  updateEdge(id, patch) {
    const edge = this.edges.find((e) => e.id === id);
    if (!edge) throw new Error('Conexão não encontrada');
    if (patch.style === 'rope' || patch.style === 'circuit') edge.style = patch.style;
    this.changed();
    return edge;
  }

  removeEdge(id) {
    this.edges = this.edges.filter((e) => e.id !== id);
    this.changed();
  }

  neighbors(id) {
    const out = [];
    for (const e of this.edges) {
      const other = e.a === id ? e.b : e.b === id ? e.a : null;
      const node = other && this.node(other);
      if (node) out.push(node);
    }
    return out;
  }

  // Pastes a saved arrangement ("partitura"): nodes get fresh ids and are shifted by the offset.
  importArrangement(arrangement, offset = { x: 0, y: 0 }) {
    const idMap = new Map();
    for (const n of arrangement.nodes ?? []) {
      const { id, recruitedBy, ...rest } = n;
      const created = this.addNode({ ...rest, x: (n.x ?? 0) + offset.x, y: (n.y ?? 0) + offset.y });
      idMap.set(id, created.id);
    }
    for (const e of arrangement.edges ?? []) {
      const a = idMap.get(e.a);
      const b = idMap.get(e.b);
      if (a && b) this.addEdge(a, b, e.style);
    }
    return [...idMap.values()];
  }
}

class WorkspaceRegistry extends EventEmitter {
  constructor() {
    super();
    this.loaded = new Map();
  }

  // Two entries for one folder are the same project (they would overwrite each other's canvas): the first
  // one stands for both and the others are listed as its aliases.
  list() {
    const out = [];
    for (const m of config.workspaces) {
      const twin = out.find((w) => sameDir(w.dir, m.dir));
      if (twin) twin.aliases.push({ id: m.id, name: m.name });
      else out.push({ ...m, missing: !fs.existsSync(m.dir), aliases: [] });
    }
    return out;
  }

  get(id) {
    if (this.loaded.has(id)) return this.loaded.get(id);
    const asked = config.workspaces.find((w) => w.id === id);
    if (!asked) return null;
    const meta = config.workspaces.find((w) => sameDir(w.dir, asked.dir));
    if (meta.id !== id) return this.get(meta.id);
    if (!fs.existsSync(meta.dir)) throw new Error(`A pasta do projeto não existe mais: ${meta.dir}`);
    const ws = new Workspace(meta);
    ws.separate(this.idsElsewhere(meta));
    ws.on('change', () => this.emit('change', ws));
    ws.on('problem', (message) => this.emit('problem', ws, message));
    this.loaded.set(id, ws);
    return ws;
  }

  // Agents of the projects that came before this one, and of those already open.
  idsElsewhere(meta) {
    const taken = new Set();
    const at = config.workspaces.indexOf(meta);
    config.workspaces.forEach((w, i) => {
      if (sameDir(w.dir, meta.dir)) return;
      const nodes = this.loaded.get(w.id)?.nodes ?? (i < at ? readJson(path.join(w.dir, '.maestro', 'canvas.json'), {}).nodes : null);
      for (const n of nodes ?? []) taken.add(n.id);
    });
    return taken;
  }

  loadedList() {
    return [...this.loaded.values()];
  }

  create({ name, dir, createDir }) {
    const resolved = path.resolve(String(dir ?? '').trim());
    if (!dir || !path.isAbsolute(String(dir).trim())) throw new Error('Informe um caminho absoluto para a pasta do projeto');
    if (!fs.existsSync(resolved)) {
      if (!createDir) throw new Error(`A pasta não existe: ${resolved}`);
      fs.mkdirSync(resolved, { recursive: true });
    }
    if (!fs.statSync(resolved).isDirectory()) throw new Error(`Não é uma pasta: ${resolved}`);
    const twin = config.workspaces.find((w) => sameDir(w.dir, resolved));
    if (twin) throw new Error(`Essa pasta já é o projeto "${twin.name}".`);
    const cleanName = String(name || path.basename(resolved)).trim();
    if (config.workspaces.some((w) => w.name.toLowerCase() === cleanName.toLowerCase())) {
      throw new Error(`Já existe um projeto chamado "${cleanName}"`);
    }
    const meta = { id: newId('ws-'), name: cleanName, dir: resolved, createdAt: new Date().toISOString() };
    config.workspaces.push(meta);
    config.save();
    return meta;
  }

  rename(id, name) {
    const meta = config.workspaces.find((w) => w.id === id);
    if (!meta) throw new Error('Projeto não encontrado');
    const clean = String(name ?? '').trim();
    if (!clean) throw new Error('Dê um nome ao projeto');
    if (config.workspaces.some((w) => w.id !== id && w.name.toLowerCase() === clean.toLowerCase())) {
      throw new Error(`Já existe um projeto chamado "${clean}"`);
    }
    meta.name = clean;
    config.save();
    this.loaded.get(id)?.changed();
    return meta;
  }

  // Only forgets the project; its folder, with everything in .maestro, stays on disk.
  remove(id) {
    const ws = this.loaded.get(id);
    ws?.save();
    clearTimeout(ws?.saveTimer);
    this.loaded.delete(id);
    // With every other entry of the same folder, or one of them would take its place in the list.
    const dir = config.workspaces.find((w) => w.id === id)?.dir;
    config.workspaces = config.workspaces.filter((w) => w.id !== id && !(dir && sameDir(w.dir, dir)));
    config.save();
  }

  saveAll() {
    for (const ws of this.loaded.values()) ws.save();
  }
}

export const workspaces = new WorkspaceRegistry();
