// Finds anything said, noted or delivered, in every project: for when the person knows it is somewhere but not
// where.
import { activity } from './activity.mjs';
import { areasOf } from './areas.mjs';
import { workspaces } from './workspace.mjs';

const MAX = 40;
const MIN = 2;
const flat = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// The piece of the text around the first word found.
function snippet(text, words) {
  const one = String(text).replace(/[*_`#>|]/g, '').replace(/\s+/g, ' ').trim();
  const low = flat(one);
  const at = Math.max(0, Math.min(...words.map((w) => low.indexOf(w)).filter((i) => i >= 0), one.length));
  const from = at === one.length ? 0 : Math.max(0, at - 50);
  return `${from ? '…' : ''}${one.slice(from, from + 180)}${one.length > from + 180 ? '…' : ''}`;
}

export function search(query) {
  const words = flat(query).split(/\s+/).filter(Boolean);
  if (words.join('').length < MIN) return [];
  const hit = (...texts) => {
    const all = flat(texts.join(' \n '));
    return words.every((w) => all.includes(w));
  };
  const items = [];
  const notes = [];
  const said = [];
  for (const p of workspaces.list()) {
    if (p.missing) continue;
    try {
      const ws = workspaces.get(p.id);
      const of = { wsId: ws.id, project: ws.name };
      for (const i of areasOf(ws).items) if (hit(i.title, i.text, i.note)) items.push({ ...of, type: 'item', id: i.id, area: i.area, title: i.title, text: snippet(i.text, words), at: i.updatedAt });
      for (const n of ws.nodes) if (n.type === 'note' && hit(n.name, ws.noteContent.get(n.id))) notes.push({ ...of, type: 'note', id: n.id, title: n.name, text: snippet(ws.noteContent.get(n.id) ?? '', words), at: 0 });
      for (const e of activity.of(ws).entries) {
        if (!['prompt', 'ask', 'reply', 'output', 'routine'].includes(e.kind) || e.meta?.handoff || !hit(e.text, ...(e.meta?.files ?? []).flatMap((f) => [f.name, f.words ?? '']))) continue;
        const mine = e.kind === 'prompt' || e.kind === 'routine';
        said.push({ ...of, type: 'message', id: e.id, agent: mine ? e.to : e.from, title: mine ? `Você, para ${e.toName ?? '?'}` : (e.fromName ?? '?'), text: snippet(e.text, words), at: e.at });
      }
    } catch {
      // A project that cannot be read has nothing to show.
    }
  }
  const latest = (a, b) => b.at - a.at;
  return [...items.sort(latest).slice(0, 12), ...notes.slice(0, 6), ...said.sort(latest)].slice(0, MAX);
}

// A message with what was said around it, in the same conversation.
export function around(ws, id, agent) {
  const mine = activity.of(ws).entries.filter((e) => (e.from === agent || e.to === agent) && e.kind !== 'step' && e.kind !== 'file' && e.kind !== 'keys');
  const at = mine.findIndex((e) => e.id === id);
  return at < 0 ? [] : mine.slice(Math.max(0, at - 4), at + 6);
}
