import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hintOf, isDecision, isOwn, kindOf, option, question, subject } from '../web/src/texts.ts';
import { readMenu } from '../server/screen.mjs';

const RULE = '─'.repeat(100);
const seen = (lines) => {
  const q = readMenu(lines.join('\n'), 100);
  assert.ok(q, 'é uma pergunta');
  return { q, kind: kindOf(q), text: question(q).text, original: question(q).original, words: subject(q).words, options: q.options.map((o) => option(o.label).text), hints: q.options.map(hintOf) };
};

test('trocar de modelo no meio da conversa, em português', () => {
  const cached = '  This conversation is cached for the current model. Switching to Fable 5.2 means the full history gets re-read.';
  const slower = '  Your next response will be slower and use more tokens';
  const screen = (...top) => [RULE, '  Switch model?', ...top, '', '  ❯ 1. Yes, switch to Fable 5.2', '    2. No, go back', '', '  Enter to confirm · Esc to cancel'];
  const s = seen(screen(slower, '', cached));
  assert.equal(s.kind, 'Trocar de modelo');
  assert.equal(s.text, 'Trocar para o Fable 5.2?');
  assert.match(s.original, /This conversation is cached/, 'o original fica à mão');
  assert.deepEqual(s.words, ['Ele vai reler a conversa inteira: a próxima resposta demora mais e gasta mais do seu plano.']);
  assert.deepEqual(s.options, ['Sim, trocar para o Fable 5.2', 'Não, voltar']);
  assert.ok(isDecision(s.q));
  assert.ok(isOwn(s.q), 'foi a pessoa que pediu a troca');
  // However its lines are spaced.
  assert.equal(seen(screen('', slower, '', cached)).text, 'Trocar de modelo?');
  assert.deepEqual(seen(screen('', slower, '', cached)).words, s.words);
  assert.equal(seen(screen(slower, cached)).text, 'Trocar para o Fable 5.2?');
  assert.equal(seen(screen(slower, '', cached.replace('gets', 'g ets'))).text, 'Trocar para o Fable 5.2?', 'cortada pelo terminal');
  assert.equal(option('Yes, switch to high effort').text, 'Sim, trocar para o raciocínio alto');
});

test('a lista de modelos, em português', () => {
  const s = seen([
    '▔'.repeat(100),
    '  Select model',
    '  Your pick is the default for new sessions. For other models, use --model.',
    '',
    '    1.  Default (recommended)  Opus 5.6 · For complex work and everyday tasks',
    '    2.  Fable 5.2              For your toughest challenges',
    '    3.  Sonnet 5.6             Most efficient for simpler tasks',
    '  ❯ 4.  Haiku 5.5 ✔            Fastest for quick answers',
    '    ▸   More models',
    '',
    '  ◐ Medium effort (default) ←/→ to adjust',
    '',
    '  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel',
  ]);
  assert.equal(s.text, 'Qual modelo ele deve usar?');
  assert.ok(isOwn(s.q));
  assert.ok(!isOwn({ title: 'Bash command', question: 'Do you want to proceed?' }));
  assert.deepEqual(s.options, ['Padrão (recomendado)', 'Fable 5.2', 'Sonnet 5.6', 'Haiku 5.5', 'Mais modelos']);
  assert.equal(s.hints[0], 'Opus 5.6 · Para trabalhos difíceis e para o dia a dia');
  assert.ok(s.hints.every((h) => !/\b(for|most|your)\b/i.test(h)), s.hints.join(' / '));
});

test('o que ninguém traduziu aparece como veio', () => {
  assert.deepEqual(option('Paint it blue'), { text: 'Paint it blue' });
});
