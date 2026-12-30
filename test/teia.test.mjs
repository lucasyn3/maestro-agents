// Where each agent stands in the web of the team (web/src/desktop/web.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transformWithEsbuild } from 'vite';

const file = new URL('../web/src/desktop/web.ts', import.meta.url);
const { code } = await transformWithEsbuild(fs.readFileSync(file, 'utf8'), 'web.ts', { sourcemap: false });
const { LINES, thread, weave } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

const W = 260;
const team = (n) => Array.from({ length: n }, (_, i) => ({ id: `a${i}`, lead: i === 0 }));
const spokes = (agents) => agents.slice(1).map((a) => ['a0', a.id]);

test('de 1 a 60 agentes: ninguém em cima de ninguém nem para fora', () => {
  for (let n = 1; n <= 60; n++) {
    const agents = team(n);
    const { spots, face, room, height } = weave(agents, spokes(agents), W);
    assert.equal(spots.size, n);
    assert.ok(height <= 300, `${n} agentes: altura ${height}`);
    const all = [...spots.values()];
    const cell = { w: Math.max(face.w, room), h: face.h + (room ? LINES : 0) };
    for (const [i, a] of all.entries()) {
      assert.ok(a.x - cell.w / 2 >= -0.5 && a.x + cell.w / 2 <= W + 0.5, `${n} agentes: para fora de lado`);
      assert.ok(a.y - face.h / 2 >= 0 && a.y - face.h / 2 + cell.h <= height, `${n} agentes: para fora em cima ou embaixo`);
      for (const b of all.slice(i + 1)) assert.ok(Math.abs(a.x - b.x) >= cell.w - 0.5 || Math.abs(a.y - b.y) >= cell.h - 0.5, `${n} agentes: dois no mesmo lugar`);
    }
    if (n <= 16) assert.ok(room, `${n} agentes: cabe o cargo`);
  }
});

test('quem comanda fica no meio, e quem conversa fica perto', () => {
  const agents = team(11);
  const pairs = [['a1', 'a6'], ['a2', 'a8']];
  const { spots, middle } = weave(agents, [...spokes(agents), ...pairs], W);
  assert.deepEqual(spots.get('a0'), middle);
  const far = (a, b) => Math.hypot(spots.get(a).x - spots.get(b).x, spots.get(a).y - spots.get(b).y);
  for (const [a, b] of pairs) assert.ok(far(a, b) < 95, `${a} e ${b} longe: ${far(a, b)}`);
  // The same thread both ways, so an answer comes back along the way the question went.
  const numbers = (d) => d.match(/-?[\d.]+/g).map(Number);
  const [go, back] = [thread(spots.get('a1'), spots.get('a6'), middle), thread(spots.get('a6'), spots.get('a1'), middle)].map(numbers);
  assert.deepEqual(go.slice(2, 4), back.slice(2, 4));
});

test('muita gente não trava a tela', () => {
  const agents = team(120);
  const start = performance.now();
  assert.equal(weave(agents, spokes(agents), W).spots.size, 120);
  assert.ok(performance.now() - start < 1500);
});
