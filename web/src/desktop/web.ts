// The team as a web: whoever leads in the middle, the others around, and the threads of who talks to whom.
export type Link = [string, string];
export interface Spot {
  x: number; // the middle of the face
  y: number;
}
export interface Web {
  spots: Map<string, Spot>;
  middle: Spot | null; // where the one in the middle is, if there is one
  face: { w: number; h: number };
  room: number; // for what is written below a face; 0: nothing fits
  height: number;
}

const EDGE = 8;
const TALLEST = 280;
// As large as the team lets them be. With `text`, what each one does goes below; after that only the faces fit, in as
// many circles as it takes.
const SIZES = [
  { w: 44, h: 24, text: 62 },
  { w: 42, h: 23, text: 56 },
  { w: 40, h: 22, text: 50 },
  { w: 27, h: 21, text: 0 },
  { w: 23, h: 18, text: 0 },
  { w: 19, h: 16, text: 0 },
  { w: 16, h: 14, text: 0 },
  { w: 13, h: 12, text: 0 },
  { w: 10, h: 10, text: 0 },
];
export const LINES = 22; // the height of two lines of text

// Neighbors around the circle are the ones who talk to each other: swaps places while that shortens the threads.
function neighbors(ids: string[], links: Link[]): string[] {
  const at = new Map(ids.map((id, i) => [id, i]));
  const ties = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const [a, b] of links) if (at.has(a) && at.has(b)) (ties.get(a)!.push(b), ties.get(b)!.push(a));
  const pull = (id: string) =>
    ties.get(id)!.reduce((sum, other) => {
      const d = Math.abs(at.get(id)! - at.get(other)!);
      return sum + Math.min(d, ids.length - d) ** 2;
    }, 0);
  const swap = (a: string, b: string) => {
    const [i, j] = [at.get(a)!, at.get(b)!];
    at.set(a, j);
    at.set(b, i);
  };
  for (let round = 0, better = true; better && round < 12; round++) {
    better = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const before = pull(ids[i]) + pull(ids[j]);
        swap(ids[i], ids[j]);
        if (pull(ids[i]) + pull(ids[j]) < before) better = true;
        else swap(ids[i], ids[j]);
      }
    }
  }
  return [...ids].sort((a, b) => at.get(a)! - at.get(b)!);
}

// Points at the same distance from each other along an oval, each with how far around it is (0 to 1, from the top).
function around(count: number, rx: number, ry: number, turn: number): (Spot & { at: number })[] {
  const steps = 360;
  const walked = [0];
  const point = (i: number) => {
    const angle = (i / steps) * Math.PI * 2 - Math.PI / 2;
    return { x: Math.cos(angle) * rx, y: Math.sin(angle) * ry };
  };
  for (let i = 1; i <= steps; i++) {
    const [p, q] = [point(i - 1), point(i)];
    walked.push(walked[i - 1] + Math.hypot(q.x - p.x, q.y - p.y));
  }
  return Array.from({ length: count }, (_, k) => {
    const step = walked.findIndex((d) => d >= (((k + turn) / count) % 1) * walked[steps]);
    return { ...point(step), at: step / steps };
  });
}

// Moves apart the ones that touch, the shorter way, without leaving the field nor moving the one in the middle.
function apart(spots: Spot[], fixed: Spot | null, cell: { w: number; h: number }, rx: number, ry: number): boolean {
  for (let round = 0; round < (spots.length > 30 ? 25 : 120); round++) {
    let touching = false;
    for (let i = 0; i < spots.length; i++) {
      for (let j = i + 1; j < spots.length; j++) {
        const [a, b] = [spots[i], spots[j]];
        const over = { x: cell.w - Math.abs(a.x - b.x), y: cell.h - Math.abs(a.y - b.y) };
        if (over.x < 0.3 || over.y < 0.3) continue;
        touching = true;
        const axis = over.x / cell.w < over.y / cell.h ? 'x' : 'y';
        const limit = axis === 'x' ? rx : ry;
        const push = (over[axis] + 0.4) * (a[axis] < b[axis] ? -1 : 1);
        const [ka, kb] = a === fixed ? [0, 1] : b === fixed ? [1, 0] : [0.5, 0.5];
        a[axis] = Math.max(-limit, Math.min(limit, a[axis] + push * ka));
        b[axis] = Math.max(-limit, Math.min(limit, b[axis] - push * kb));
      }
    }
    if (!touching) return true;
  }
  return false;
}

const long = (rx: number, ry: number) => Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));

export function weave(agents: { id: string; lead?: boolean }[], links: Link[], width: number): Web {
  const degree = new Map(agents.map((a) => [a.id, 0]));
  for (const link of links) for (const id of link) if (degree.has(id)) degree.set(id, degree.get(id)! + 1);
  const [first] = [...agents].sort((a, b) => Number(b.lead ?? false) - Number(a.lead ?? false) || degree.get(b.id)! - degree.get(a.id)!);
  const hub = agents.length > 3 && (first.lead || degree.get(first.id)! >= (agents.length - 1) * 0.6) ? first.id : null;
  const ids = agents.map((a) => a.id).filter((id) => id !== hub);
  const ring = neighbors(hub ? ids : [first.id, ...ids.filter((id) => id !== first.id)], links);
  if (!hub) ring.push(...ring.splice(0, ring.indexOf(first.id))); // whoever leads on top

  for (const size of SIZES) {
    const last = size === SIZES.at(-1);
    const cell = { w: Math.max(size.w + 7, size.text), h: size.h + (size.text ? LINES + 5 : 8) };
    const rx = (width - cell.w) / 2 - EDGE;
    const highest = (TALLEST - cell.h) / 2 - EDGE;
    if (!last && agents.length * cell.w * cell.h > width * TALLEST * 0.72) continue; // no need to try
    for (let circles = 1; circles <= (size.text ? 2 : 6); circles++) {
      if (circles > ring.length) break;
      for (let ry = ring.length === 2 ? 0 : Math.min(Math.max(cell.h * (hub ? 1.15 : 0.5), ring.length > 6 ? rx * 0.6 : 0), highest); ry <= highest; ry += 6) {
        // Each circle takes as many as its length has room for.
        const radii = Array.from({ length: circles }, (_, i) => 1 - i / (circles + (hub ? 0.35 : 0)));
        const lengths = radii.map((r) => long(rx * r, ry * r));
        const total = lengths.reduce((a, b) => a + b, 0);
        const counts = lengths.map((l) => Math.floor((ring.length * l) / total));
        for (let i = 0, left = ring.length - counts.reduce((a, b) => a + b, 0); left > 0; left--, i = (i + 1) % circles) counts[i]++;
        const places = radii.flatMap((r, i) => around(counts[i], rx * r, ry * r, ring.length === 2 ? 1.5 : i % 2 ? 0.5 : 0)).sort((a, b) => a.at - b.at);
        const lead = hub ? { x: 0, y: 0 } : null;
        const all: Spot[] = lead ? [...places, lead] : places;
        if (!apart(all, lead, cell, rx, ry) && !(last && circles === 6 && ry + 6 > highest)) {
          if (ring.length === 2) break;
          continue;
        }
        const [top, bottom] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
        const middle = { x: width / 2, y: EDGE + 5 + size.h / 2 - top };
        const near = ring.length === 2 ? 0.6 : 1; // two of them, not so far from each other
        const spots = new Map(places.map((p, i) => [ring[i], { x: middle.x + p.x * near, y: middle.y + p.y }]));
        if (hub) spots.set(hub, middle);
        return { spots, middle: hub ? middle : null, face: { w: size.w, h: size.h }, room: size.text, height: Math.round(EDGE * 2 + 5 + bottom - top + size.h + (size.text ? LINES + 2 : 0)) };
      }
    }
  }
  throw new Error('unreachable');
}

// Threads bend a little inwards, and go around the one in the middle when they are not about them. The same both ways.
export function thread(a: Spot, b: Spot, middle: Spot | null): string {
  let [cx, cy] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const inMiddle = (p: Spot) => Math.hypot(p.x - middle!.x, p.y - middle!.y) < 1;
  if (middle && !inMiddle(a) && !inMiddle(b)) {
    const [dx, dy] = [cx - middle.x, cy - middle.y];
    const far = Math.hypot(dx, dy) || 0.1;
    const keep = Math.max(far * 0.72, 40);
    [cx, cy] = [middle.x + (dx / far) * keep, middle.y + (dy / far) * keep];
  }
  return `M${a.x} ${a.y}Q${cx} ${cy} ${b.x} ${b.y}`;
}
