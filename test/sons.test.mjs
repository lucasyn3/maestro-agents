// When Maestro makes a sound (web/src/ring.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { transformWithEsbuild } from 'vite';

const file = new URL('../web/src/ring.ts', import.meta.url);
const { code } = await transformWithEsbuild(fs.readFileSync(file, 'utf8'), 'ring.ts', { sourcemap: false });
const { Ring } = await import(`data:text/javascript,${encodeURIComponent(code)}`);

const S = 1000;
const T0 = 1_000_000_000;

// A team whose agents are moved by hand; each step looks at everyone, as the interface does.
const wanted = (when = 'long', more = {}) => ({ when, off: [], muted: [], ...more });

function team(want = 'long', ...ids) {
  const choice = typeof want === 'string' ? wanted(want) : want;
  const ring = new Ring();
  const agents = new Map((ids.length ? ids : ['a']).map((id) => [id, { id, project: 'p', kind: 'claude', need: 'ready', status: { since: T0, helping: false, problem: null, talk: { lastAnswerAt: 0, failed: false } } }]));
  const look = (at) => ring.look([...agents.values()], choice, T0 + at * S);
  const step = (at, id, need, { answer = false, failed = false, ...status } = {}) => {
    const a = agents.get(id);
    const since = need === a.need ? a.status.since : T0 + at * S;
    a.need = need;
    a.status = { ...a.status, since, helping: false, ...status, talk: a.status.talk && { lastAnswerAt: answer ? T0 + at * S : a.status.talk.lastAnswerAt, failed } };
    return look(at);
  };
  look(0);
  return { step, look, agents };
}

test('tarefa demorada toca ao terminar, uma vez só', () => {
  const { step, look } = team();
  assert.equal(step(1, 'a', 'working'), null);
  assert.equal(step(90, 'a', 'unread', { answer: true }), 'done');
  assert.equal(look(91), null);
  assert.equal(step(92, 'a', 'ready'), null, 'ler a resposta não toca');
});

test('resposta rápida só toca para quem pediu toda resposta', () => {
  for (const [when, sound] of [['long', null], ['all', 'done']]) {
    const { step } = team(when);
    step(1, 'a', 'working');
    assert.equal(step(6, 'a', 'unread', { answer: true }), sound, when);
  }
});

test('com a conversa aberta, a resposta já chega lida e toca do mesmo jeito', () => {
  const { step } = team();
  step(1, 'a', 'working');
  assert.equal(step(90, 'a', 'ready', { answer: true }), 'done');
});

test('o que a pessoa acabou de pedir não chama por ela', () => {
  const { step, look, agents } = team();
  agents.get('a').own = true; // "Switch model?", right after /model
  assert.equal(step(1, 'a', 'attention'), null);
  assert.equal(look(2), null);
  agents.get('a').own = false;
  assert.equal(look(3), 'attention', 'uma pergunta de verdade logo depois');
});

test('pergunta toca sempre, e o tempo esperando a pessoa não conta como trabalho', () => {
  const { step, look } = team();
  step(1, 'a', 'working');
  assert.equal(step(10, 'a', 'attention'), 'attention');
  assert.equal(look(20), null);
  step(600, 'a', 'working');
  assert.equal(step(610, 'a', 'unread', { answer: true }), null, 'trabalhou 19 s');
  step(700, 'a', 'working');
  step(740, 'a', 'attention');
  step(800, 'a', 'working');
  assert.equal(step(840, 'a', 'unread', { answer: true }), 'done', 'trabalhou 80 s');
});

test('a resposta que chega um pouco depois ainda toca; a tarefa que a pessoa parou, não', () => {
  const late = team();
  late.step(1, 'a', 'working');
  assert.equal(late.step(90, 'a', 'ready'), null);
  assert.equal(late.step(92, 'a', 'unread', { answer: true }), 'done');

  const stopped = team();
  stopped.step(1, 'a', 'working');
  assert.equal(stopped.step(90, 'a', 'ready'), null);
  assert.equal(stopped.look(120), null);
  stopped.step(130, 'a', 'working');
  assert.equal(stopped.step(135, 'a', 'unread', { answer: true }), null, 'o tempo da parada não passa para a próxima');
});

test('problema toca mesmo em tarefa rápida', () => {
  const limit = team();
  limit.step(1, 'a', 'working');
  assert.equal(limit.step(3, 'a', 'failed', { answer: true, failed: true }), 'failed');
  const broken = team();
  broken.step(1, 'a', 'working');
  assert.equal(broken.step(3, 'a', 'off', { problem: 'Não consegui abrir' }), 'failed');
});

test('quem ajuda outro agente fica quieto enquanto alguém ainda trabalha', () => {
  const { step } = team('long', 'maestro', 'a', 'b');
  step(1, 'maestro', 'working');
  step(2, 'a', 'working', { helping: true });
  assert.equal(step(100, 'a', 'unread', { answer: true }), null);
  assert.equal(step(110, 'maestro', 'unread', { answer: true }), 'done');

  // The one who asked did not wait: the last of them tells the person.
  step(200, 'a', 'working', { helping: true });
  step(200, 'b', 'working', { helping: true });
  assert.equal(step(300, 'a', 'unread', { answer: true }), null);
  assert.equal(step(301, 'b', 'unread', { answer: true }), 'done');
});

test('abrir o Maestro no meio do trabalho não toca, e terminal comum nunca toca', () => {
  const ring = new Ring();
  const status = { since: T0, helping: false, problem: null, talk: null };
  const all = (need, since = T0) => [
    { id: 'q', project: 'p', kind: 'claude', need: 'attention', status },
    { id: 's', project: 'p', kind: 'shell', need, status: { ...status, since } },
    { id: 'g', project: 'p', kind: 'gemini', need, status: { ...status, since } },
  ];
  assert.equal(ring.look(all('working'), wanted(), T0), null);
  const [q, s, g] = all('ready', T0 + 90 * S);
  assert.equal(ring.look([q, s, all('working')[2]], wanted(), T0 + 90 * S), null, 'terminal comum');
  assert.equal(ring.look([q, s, g], wanted(), T0 + 91 * S), 'done', 'agente sem conversa guardada');
});

test('cada som e cada agente podem ser desligados, sem calar os outros', () => {
  const noDone = team(wanted('long', { off: ['done'] }));
  noDone.step(1, 'a', 'working');
  assert.equal(noDone.step(90, 'a', 'unread', { answer: true }), null);
  assert.equal(noDone.step(95, 'a', 'attention'), 'attention');

  const quiet = team(wanted('long', { muted: ['a'] }), 'a', 'b');
  quiet.step(1, 'a', 'working');
  quiet.step(1, 'b', 'working');
  assert.equal(quiet.step(5, 'a', 'attention'), null);
  assert.equal(quiet.step(90, 'b', 'unread', { answer: true }), 'done');

  // A question that is off and an answer that is on, in the same look.
  const both = team(wanted('long', { off: ['attention'] }), 'a', 'b');
  both.step(1, 'a', 'working');
  Object.assign(both.agents.get('b'), { need: 'attention' });
  assert.equal(both.step(90, 'a', 'unread', { answer: true }), 'done');
});
