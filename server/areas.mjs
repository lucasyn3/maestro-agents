// The categories of a project ("Propostas para avaliar", "Tarefas"…): ready-made places where agents leave what
// the person has to see, instead of losing it in the middle of a conversation. All of them exist from the start,
// switched off; the first thing put in one switches it on. Kept in <dir>/.maestro/areas.json.
// Items can be put together by subject ("Armaduras", "Loja"): what waits, the earlier rounds and one conversation
// for all of it.
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { newId, readState, writeFileAtomic } from './config.mjs';

// The list is shared with the interface.
// kind: review (the person decides: approve, ask for a change, refuse) · todo (gets done) · library (is kept)
export const CATALOG = JSON.parse(fs.readFileSync(new URL('./areas-catalog.json', import.meta.url), 'utf8'));

export const STATES = {
  review: { pending: 'esperando avaliação', approved: 'aprovado', change: 'ajuste pedido', refused: 'recusado' },
  todo: { pending: 'aberto', done: 'feito' },
  library: { pending: 'guardado' },
};

const MAX_ITEMS = 1000;
const MAX_SUBJECTS = 300;
const MAX_TEXT = 60_000;
const flat = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export class AreaError extends Error {}
const fail = (message) => {
  throw new AreaError(message);
};

export function findArea(name) {
  const key = flat(name);
  if (!key) return null;
  return CATALOG.find((a) => a.id === key || flat(a.name) === key) ?? CATALOG.find((a) => flat(a.name).startsWith(key)) ?? null;
}

class Areas {
  constructor(ws) {
    this.ws = ws;
    this.file = path.join(ws.dataDir, 'areas.json');
    const data = readState(this.file, {});
    this.active = new Set((data.on ?? []).filter((id) => findArea(id)));
    this.items = (data.items ?? []).filter((i) => i?.id && findArea(i.area));
    this.subjects = (data.subjects ?? []).filter((s) => s?.id && s.name); // { id, name, was: the ones that became part of it }
  }

  save() {
    writeFileAtomic(this.file, JSON.stringify({ version: 1, on: [...this.active], subjects: this.subjects, items: this.items }, null, 2));
    all.emit('change', this.ws);
  }

  // Everything the interface shows.
  view() {
    return { on: CATALOG.filter((a) => this.active.has(a.id)).map((a) => a.id), subjects: this.subjects, items: this.items };
  }

  subject(ref) {
    return this.subjects.find((s) => s.id === ref || s.was?.includes(ref)) ?? null;
  }

  subjectNamed(name) {
    return this.subjects.find((s) => flat(s.name) === flat(name)) ?? null;
  }

  // The id of a subject by its name, made when there is none. Nothing for an empty name.
  subjectId(name) {
    const clean = subjectName(name);
    if (!clean) return null;
    let found = this.subjectNamed(clean);
    if (!found) {
      if (this.subjects.length >= MAX_SUBJECTS) fail('Este projeto já tem assuntos demais. Use um dos que existem.');
      this.subjects.push((found = { id: newId('as-'), name: clean }));
    }
    return found.id;
  }

  // Which conversation a message about something belongs to: the subject of the item, or the item itself when it has
  // none. An item that is gone leaves what was said in the subject it had.
  threadOf(topic) {
    const item = topic.item && this.items.find((i) => i.id === topic.item);
    if (item) return item.subject ?? item.id;
    return this.subject(topic.subject)?.id ?? topic.item ?? null;
  }

  // Puts items in subjects: { "Armaduras": ["it-1", "it-2"] }; an empty name takes them out.
  sort(groups) {
    const moves = Object.entries(groups).flatMap(([name, ids]) => [].concat(ids).map((ref) => [this.item(ref), name]));
    for (const [item, name] of moves) item.subject = this.subjectId(name);
    this.save();
    return moves.length;
  }

  // A name that another subject already has makes them one, with both conversations.
  renameSubject(ref, name) {
    const subject = this.subject(ref) ?? fail('Esse assunto não existe mais.');
    const clean = subjectName(name) || fail('O assunto precisa de um nome.');
    const other = this.subjectNamed(clean);
    if (other && other !== subject) {
      for (const i of this.items) if (i.subject === subject.id) i.subject = other.id;
      other.was = [...(other.was ?? []), subject.id, ...(subject.was ?? [])];
      this.subjects = this.subjects.filter((s) => s !== subject);
    } else subject.name = clean;
    this.save();
  }

  // The counts for the lists that show every project.
  counts() {
    return CATALOG.filter((a) => this.active.has(a.id)).map((a) => {
      const mine = this.items.filter((i) => i.area === a.id);
      return { id: a.id, total: mine.length, pending: a.kind === 'library' ? 0 : mine.filter((i) => i.state === 'pending').length, fresh: mine.filter((i) => i.fresh).length };
    });
  }

  toggle(id, on) {
    const area = findArea(id) ?? fail('Essa categoria não existe.');
    if (on) this.active.add(area.id);
    else this.active.delete(area.id);
    this.save();
    return area;
  }

  item(ref) {
    const key = flat(ref);
    const hit = this.items.find((i) => i.id === ref) ?? this.items.find((i) => flat(i.title) === key);
    return hit ?? fail(`Não achei o item "${ref}". Rode \`maestro area list\`.`);
  }

  // Only what is inside the project can be shown: the interface serves these files, to the phone too.
  files(list) {
    return [].concat(list ?? []).filter(Boolean).map((f) => {
      const full = path.resolve(this.ws.dir, String(f));
      const rel = relativeInside(this.ws.dir, full);
      if (rel === null) fail(`O arquivo precisa estar dentro da pasta do projeto (${this.ws.dir}): ${f}`);
      return rel;
    });
  }

  clean(input) {
    const out = {};
    if (input.title !== undefined) out.title = String(input.title).replace(/\s+/g, ' ').trim().slice(0, 200);
    if (input.text !== undefined) out.text = String(input.text ?? '').trim().slice(0, MAX_TEXT);
    if (input.files !== undefined) out.files = this.files(input.files);
    if (input.subject != null) out.subject = String(input.subject);
    if (input.due !== undefined) {
      out.due = String(input.due ?? '').trim() || null;
      if (out.due && !/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(out.due)) fail('Use a data assim: AAAA-MM-DD ou "AAAA-MM-DD HH:MM".');
    }
    return out;
  }

  // Several at once, or none if one of them is wrong.
  add(areaName, inputs, from = null) {
    const made = inputs.map((input) => {
      const area = findArea(input.area ?? areaName) ?? fail(`Categoria "${input.area ?? areaName ?? ''}" não existe. Existem: ${CATALOG.map((a) => a.id).join(', ')}.`);
      const data = this.clean(input);
      if (!data.title) fail('Todo item precisa de um título.');
      const now = Date.now();
      return { id: newId('it-'), area: area.id, text: '', files: [], due: null, subject: null, ...data, state: 'pending', note: '', told: true, fresh: Boolean(from), from: from?.id ?? null, fromName: from?.name ?? null, at: now, updatedAt: now };
    });
    if (this.items.length + made.length > MAX_ITEMS) fail(`Este projeto já tem ${this.items.length} itens. Apague os antigos antes de criar outros.`);
    for (const i of made) {
      i.subject = this.subjectId(i.subject ?? '');
      this.active.add(i.area);
    }
    this.items.push(...made);
    this.save();
    return made;
  }

  // A new version from an agent goes back to waiting for the person, unless it says otherwise.
  update(ref, input, from = null) {
    const item = this.item(ref);
    const data = this.clean(input);
    if (data.title === '') fail('Todo item precisa de um título.');
    const area = input.area !== undefined ? (findArea(input.area) ?? fail(`Categoria "${input.area}" não existe.`)) : findArea(item.area);
    if (input.state !== undefined && !STATES[area.kind][input.state]) fail(`Situação inválida. Use: ${Object.keys(STATES[area.kind]).join(', ')}.`);
    if (data.subject !== undefined) data.subject = this.subjectId(data.subject);
    Object.assign(item, data, { area: area.id, updatedAt: Date.now() });
    if (input.state !== undefined) item.state = input.state;
    else if (from && area.kind === 'review' && item.state === 'change') item.state = 'pending';
    if (!STATES[area.kind][item.state]) item.state = 'pending';
    // An earlier round that the agent puts away is no news.
    const away = Object.keys(input).every((k) => k === 'state' || input[k] == null) && item.state !== 'pending';
    if (from) Object.assign(item, { fresh: !away, told: true });
    this.active.add(area.id);
    this.save();
    return item;
  }

  // The person's word on an item. It is told to the agents later, all decisions together.
  decide(ref, state, note = '') {
    const item = this.item(ref);
    const { kind } = findArea(item.area);
    if (!STATES[kind][state]) fail('Situação inválida.');
    Object.assign(item, { state, note: String(note ?? '').trim().slice(0, 4000), fresh: false, told: kind !== 'review' || state === 'pending', decidedAt: Date.now() });
    this.save();
    return item;
  }

  untold() {
    return this.items.filter((i) => !i.told);
  }

  tellAll(items, told = true) {
    for (const i of items) i.told = told;
    this.save();
  }

  // `ids`: only these, when the others are still folded away.
  seen(id, ids = null) {
    const fresh = this.items.filter((i) => i.area === id && i.fresh && (!ids || ids.includes(i.id)));
    for (const i of fresh) i.fresh = false;
    if (fresh.length) this.save();
  }

  remove(ref) {
    const item = this.item(ref);
    this.items = this.items.filter((i) => i !== item);
    this.save();
    return item;
  }

  // Absolute path of a file of an item, or null when it is gone or leads out of the project.
  filePath(id, index) {
    const rel = this.items.find((i) => i.id === id)?.files[index];
    if (!rel) return null;
    try {
      const full = fs.realpathSync(path.resolve(this.ws.dir, rel));
      return relativeInside(fs.realpathSync(this.ws.dir), full) !== null && fs.statSync(full).isFile() ? full : null;
    } catch {
      return null;
    }
  }
}

const subjectName = (name) => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

function relativeInside(dir, full) {
  const rel = path.relative(dir, full);
  return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : rel.replaceAll('\\', '/');
}

// What a message is about, when it was written beside a category: the category and, maybe, a subject and one of the
// items.
export function topicOf(ws, about) {
  const area = CATALOG.find((a) => a.id === about?.area);
  if (!area) return null;
  const store = areasOf(ws);
  const item = store.items.find((i) => i.id === about.item && i.area === area.id);
  const subject = store.subject(item ? item.subject : about.subject);
  return { area: area.id, ...(subject ? { subject: subject.id, name: subject.name } : {}), ...(item ? { item: item.id, title: item.title } : {}) };
}

// What an answer is about when a message arrives in the middle of a turn: the same answer serves both. When they are not
// about the same category, it is marked as shared: it belongs in the main conversation too. Two subjects of one
// category both get it.
export function joinTopics(inTurn, topic, about) {
  if (!inTurn || (!about && !topic)) return about;
  if (about && topic && about.area === topic.area) {
    const { and = [], shared, ...first } = topic;
    const other = first.item !== about.item || first.subject !== about.subject;
    return { ...about, ...(other || and.length ? { and: other ? [first, ...and] : and } : {}), ...(shared ? { shared } : {}) };
  }
  return { ...(about ?? topic), shared: true };
}

export const topicGuide = (about) =>
  `O usuário escreveu isto na conversa ao lado da categoria "${findArea(about.area).name}"${about.item ? `, falando do item "${about.title}" (${about.item}; \`maestro area show ${about.item}\` mostra o conteúdo)` : ''}${about.name ? `, no assunto "${about.name}" (o que você criar sobre isto leva \`--subject "${about.name}"\`)` : ''}, enquanto avalia o que está lá. Responda curto e só sobre isso: a resposta aparece ao lado, separada da conversa principal. ${about.name ? 'Se ele pedir uma nova versão de um item, crie um item novo no mesmo assunto, com arquivos de outro nome, e passe o anterior para \`maestro area update <id> --state change\`: assim ele pode rever a rodada anterior.' : 'Se ele pedir uma mudança em um item, atualize o mesmo com \`maestro area update <id>\`.'} Falar de um item não é aprovar.`;

// The decisions, as the person would tell them, and what only the agent needs in order to act on them.
export const decisionsText = (items) => `Avaliei:\n${items.map((i) => `- ${i.title}: ${STATES[findArea(i.area).kind][i.state]}${i.note ? `. ${i.note}` : ''}`).join('\n')}`;
export const decisionsGuide = (items) =>
  `Itens: ${items.map((i) => `"${i.title}" = ${i.id}`).join('; ')}.\nSiga com o que foi aprovado. Onde houve pedido de ajuste, faça a nova versão e atualize o mesmo item com \`maestro area update <id>\`${items.some((i) => i.subject) ? '; se o item tem assunto, em vez disso crie um item novo com o mesmo `--subject` e arquivos com outro nome, para ele poder rever a rodada anterior' : ''}. O que foi recusado fica como está.`;

const known = new Map();
export const all = new EventEmitter();

export function areasOf(ws) {
  const cached = known.get(ws.id);
  if (cached?.ws === ws) return cached;
  const made = new Areas(ws);
  known.set(ws.id, made);
  return made;
}
