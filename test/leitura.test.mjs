// Reading what the agents show and write: screens captured from Claude Code 2.1.357 and 2.1.358 and from Codex
// 0.167, and lines of their transcripts. When a new version changes something, this is where it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanTranscript } from '../server/activity.mjs';
import { asked, changeBetween } from '../server/agents/asked.mjs';
import { claude } from '../server/agents/claude.mjs';
import { codex } from '../server/agents/codex.mjs';
import { gist, parseCommand } from '../server/agents/command.mjs';
import { draftText, isBusy, engineOn, readMenu, readRuler, remoteOn, stillTyped } from '../server/screen.mjs';
import { TurnReader, unwrapIncoming } from '../server/transcript.mjs';

const COLS = 110;
const RULE = '─'.repeat(COLS);
const DOTS = '╌'.repeat(COLS);
const labels = (menu) => menu.options.map((o) => o.label);

test('pedido de permissão do Claude', () => {
  const menu = readMenu(
    `● Writing 'x' to b.txt using Node
  ⎿  $ node -e "require('fs').writeFileSync('b.txt','x')"

${RULE}
 Bash command
 Write 'x' to b.txt using Node

${DOTS}
 node -e "require('fs').writeFileSync('b.txt','x')"
${DOTS}

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don’t ask again for: node *
   3. Yes, and switch to auto mode · auto mode handles these prompts for you
   4. No

 tab to amend · ctrl+x r to report unwanted prompt · esc to cancel`,
    COLS,
  );
  assert.equal(menu.title, 'Bash command');
  assert.equal(menu.question, 'Do you want to proceed?');
  assert.deepEqual(menu.words, ["Write 'x' to b.txt using Node"]);
  assert.equal(menu.code, `node -e "require('fs').writeFileSync('b.txt','x')"`);
  assert.equal(menu.options.length, 4);
  assert.equal(menu.pointer, 0);
  assert.equal(menu.multi, false);
});

test('confiança na pasta: opções sem número, a segunda pode estar marcada', () => {
  const screen = (first, second) => `${RULE}
 Trust this folder?

 C:\\projetos\\loja

 Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions

 ${first} No, exit
 ${second} Yes, I trust this folder

 enter to confirm · esc to cancel`;
  const a = readMenu(screen('❯', ' '), COLS);
  const b = readMenu(screen(' ', '❯'), COLS);
  assert.equal(a.question, 'Trust this folder?');
  assert.equal(a.words[0], 'C:\\projetos\\loja');
  assert.deepEqual(labels(a), ['No, exit', 'Yes, I trust this folder']);
  assert.deepEqual([a.pointer, b.pointer], [0, 1]);
  assert.equal(a.id, b.id, 'mover a seta não muda a pergunta');
});

// Multiple choice: the pointer is where the user is, `Next` sits after the options, further in.
const several = (pointer, marks) => {
  const items = ['Preço', 'Foto', 'Logo', 'Type something else'];
  const rows = items.flatMap((t, i) => [`  ${pointer === i ? '❯' : ' '} ${i + 1}. [${marks.includes(i) ? '✔' : ' '}] ${t}`, ...(i < 3 ? [`           Sobre ${t.toLowerCase()}.`] : [])]);
  return `${RULE}
  Ask  Formato ✔   Conteúdo   Submit

  O que você quer incluir no story?
${rows.join('\n')}
  ${pointer === 4 ? '❯' : ' '}    Next

  ↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel`;
};

test('pergunta de várias respostas', () => {
  const menu = readMenu(several(0, []), COLS);
  assert.equal(menu.question, 'O que você quer incluir no story?');
  assert.equal(menu.multi, true);
  assert.deepEqual(menu.step, { at: 2, of: 2 });
  assert.deepEqual(labels(menu), ['Preço', 'Foto', 'Logo', 'Type something else', 'Next']);
  assert.deepEqual(menu.options.map((o) => [o.checked, o.input, o.submit]), [[false, undefined, undefined], [false, undefined, undefined], [false, undefined, undefined], [false, true, undefined], [undefined, undefined, true]]);
  assert.equal(menu.options[0].hint, 'Sobre preço.');

  const marked = readMenu(several(2, [0, 2]), COLS);
  assert.deepEqual(marked.options.slice(0, 3).map((o) => o.checked), [true, false, true]);
  assert.equal(marked.pointer, 2);
  assert.equal(readMenu(several(4, [0]), COLS).pointer, 4, 'a seta no Next');
  assert.equal(marked.id, menu.id, 'marcar não muda a pergunta');
});

test('o assunto da pergunta não se mistura com o que vem antes dela', () => {
  const menu = readMenu(`${RULE}
  Ask · Estilo

  A loja tem duas marcas.

  Qual delas uso no story?
  ❯ 1. Moda
    2. Casa

  ↑/↓ to navigate · enter to select · esc to cancel`, COLS);
  assert.deepEqual([menu.title, menu.question, menu.words], ['Estilo', 'Qual delas uso no story?', ['A loja tem duas marcas.']]);
});

test('aprovação de comando do Codex, com opção quebrada em duas linhas', () => {
  const menu = readMenu(
    `• Running Set-Content -LiteralPath 'oi.txt' -Value 'ola' -NoNewline

  Would you like to run the following command?

  Environment: local

  Reason: Posso gravar oi.txt no diretório atual?

  $ Set-Content -LiteralPath 'oi.txt' -Value 'ola' -NoNewline

› 1. Yes, proceed (y)
  2. Yes, and don't ask again for commands that start with \`Set-Content -LiteralPath oi.txt -Value ola
     -NoNewline\` (p)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel`,
    COLS,
  );
  assert.equal(menu.question, 'Would you like to run the following command?');
  assert.deepEqual(menu.words, ['Environment: local', 'Reason: Posso gravar oi.txt no diretório atual?']);
  assert.equal(menu.code, "Set-Content -LiteralPath 'oi.txt' -Value 'ola' -NoNewline");
  assert.deepEqual(labels(menu), ['Yes, proceed', "Yes, and don't ask again for commands that start with `Set-Content -LiteralPath oi.txt -Value ola -NoNewline`", 'No, and tell Codex what to do differently']);
});

// Right after the terminal changes size, and until the TUI draws again, long lines are cut at the edge.
test('uma opção cortada na borda da tela não esconde as que vêm depois', () => {
  const menu = readMenu(
    `${'─'.repeat(60)}
 Edit file
 story.html

 Do you want to make this edit to story.html?
 ❯ 1. Yes
   2. Yes, and switch to accept edits (auto-approve file ed
its and common file commands) for this session
      (shift+tab)
   3. No

 tab to amend · esc to cancel`,
    59,
  );
  assert.deepEqual(labels(menu), ['Yes', 'Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session', 'No']);
  assert.equal(menu.pointer, 0);
});

test('terminal estreito: as dicas de teclas quebram em duas linhas', () => {
  const menu = readMenu(
    `${'─'.repeat(58)}
 Bash command

   git push origin main
   Push the branch

 This command requires approval

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for: git push
   3. No

 Esc to cancel · Tab to amend · ctrl+e to explain · esc to
 cancel`,
    58,
  );
  assert.deepEqual(labels(menu), ['Yes', "Yes, and don't ask again for: git push", 'No']);
  assert.equal(menu.question, 'Do you want to proceed?');
  assert.equal(menu.code, 'git push origin main\nPush the branch'); // before there was a box
  assert.deepEqual(menu.words, ['This command requires approval']);

  const broken = readMenu(
    `${'─'.repeat(40)}
 Edit file
 story.html

 Do you want to make this edit to
 story.html?
 ❯ 1. Yes
   2. No

 tab to amend · esc to
 cancel`,
    40,
  );
  assert.deepEqual(labels(broken), ['Yes', 'No']);
  assert.equal(broken.question, 'Do you want to make this edit to story.html?');

  // Two lines of the conversation that only look like it when put together are not a menu.
  assert.equal(readMenu('● Para sair, aperte esc to\n\n❯ cancel\n', 80), null);
});

// ---- 2.1.358: a box with a line beside it, long lines cut at the edge, and only what fits on the screen ------

const NARROW = 66;
const box = (...lines) => ['╌'.repeat(NARROW), ...lines, '╌'.repeat(NARROW)].join('\n');
const long = 'C:/projetos/clientes/loja-de-vestidos/campanhas/verao-2026/artes-para-os-stories/versao-final';

test('comando quebrado pelo terminal volta a ser o que era', () => {
  const menu = readMenu(
    `${'─'.repeat(NARROW)}
 Bash command
 Create nested folder and touch a.txt and b.txt in site directory

${box(
  ' │ cd "C:/projetos/clientes/loja-de-vestidos/campanhas/verao-2026',
  ' │ /artes-para-os-stories/versao-final" && mkdir -p',
  ' │  pasta/com/varios/niveis/de/profundidade && touch pasta/a.txt',
  ' │ touch pasta/b.txt',
)}

 │ This command changes folder, so what it may create, change or
 │ delete can't be checked before it runs

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for mkdir -p
      pasta/com/varios/niveis/de/profundidade, touch pasta/a.txt,
      and touch pasta/b.txt commands in
      C:\\projetos\\clientes\\loja-de-vestidos\\campanhas\\verao-2026\\
      artes-para-os-stories\\versao-final
   3. Yes, and switch to auto mode · auto mode handles these
      prompts for you
   4. No

 tab to amend · esc to cancel`,
    NARROW,
  );
  assert.equal(menu.code, `cd "${long}" && mkdir -p pasta/com/varios/niveis/de/profundidade && touch pasta/a.txt\ntouch pasta/b.txt`);
  assert.deepEqual(menu.words, ['Create nested folder and touch a.txt and b.txt in site directory']);
  assert.deepEqual(menu.notes, ["This command changes folder, so what it may create, change or delete can't be checked before it runs"]);
  assert.equal(menu.options[1].label, `Yes, and don't ask again for mkdir -p pasta/com/varios/niveis/de/profundidade, touch pasta/a.txt, and touch pasta/b.txt commands in ${long.replaceAll('/', '\\')}`);
  assert.deepEqual(menu.options.length, 4);
  assert.equal(menu.cut, false);
});

test('uma pasta que cabe justa na linha não gruda na palavra seguinte', () => {
  const folder = `C:\\${'a'.repeat(90)}`;
  const menu = readMenu(` Do you want to proceed?\n ❯ 1. Yes\n   2. Yes, and always allow access to\n      ${folder}\n      from this project\n   3. No\n\n esc to cancel`, 100);
  assert.equal(menu.options[1].label, `Yes, and always allow access to ${folder} from this project`);
});

test('pedido feito por um ajudante do agente', () => {
  const menu = readMenu(
    `${'─'.repeat(NARROW)}
 Fetch · from the web-fetch agent              ctrl+x r to report
 Claude wants to fetch content from example.com

${box(' url: https://example.com/', " │ prompt: Return the exact text content of the page's <title>", ' │ element, verbatim, and nothing else.')}

 Do you want to allow Claude to fetch this content?
 ❯ 1. Yes
   2. Yes, and don't ask again for example.com
   3. No, and tell Claude what to do differently

 enter to confirm · esc to cancel`,
    NARROW,
  );
  assert.equal(menu.title, 'Fetch');
  assert.equal(menu.helper, 'web-fetch');
  assert.equal(menu.code, "url: https://example.com/\nprompt: Return the exact text content of the page's <title> element, verbatim, and nothing else.");
});

test('arquivo novo e mudança: linhas cortadas na borda voltam a ser uma', () => {
  const created = readMenu(
    `${'─'.repeat(NARROW)}
 Create file
 nota.txt

${box('  1 primeira linha', '  2', '  3 terceira linha, bem mais comprida do que as outras para passa', '    r da borda', '  4 - item')}

 Do you want to create nota.txt?
 ❯ 1. Yes
   2. No

 tab to amend · esc to cancel`,
    NARROW,
  );
  assert.equal(created.change, true);
  assert.deepEqual(created.words, ['nota.txt']);
  assert.deepEqual(created.code.split('\n'), [' primeira linha', ' ', ' terceira linha, bem mais comprida do que as outras para passar da borda', ' - item']);

  // Taller than the screen: the title is gone and the last lines say how much is missing.
  const edited = readMenu(
    ` longo.js

${box(
  " 3  const valor2 = 'um texto razoavelmente comprido para a linha n",
  "    úmero 2 do arquivo';",
  " 4 -const valor3 = 'um texto razoavelmente comprido para a linha n",
  "   -úmero 3 do arquivo';",
  ' 4 +const juntos = "um texto novo, também comprido, no lugar dos d',
  '   +ois anteriores";',
  ' 5 +',
  '   \\ No newline at end of file',
)}

 Do you want to make this edit to longo.js?
 ❯ 1. Yes
   2. No
 ↑ 2 more lines
 tab to amend · esc to cancel`,
    NARROW,
  );
  assert.equal(edited.title, '');
  assert.equal(edited.cut, true);
  assert.deepEqual(labels(edited), ['Yes', 'No']);
  assert.deepEqual(edited.code.split('\n'), [" const valor2 = 'um texto razoavelmente comprido para a linha número 2 do arquivo';", "-const valor3 = 'um texto razoavelmente comprido para a linha número 3 do arquivo';", '+const juntos = "um texto novo, também comprido, no lugar dos dois anteriores";', '+']);
});

// ---- the whole of it, from the transcript ---------------------------------------------------------------------

// Only the end of a tall question is on the screen.
const tail = (question, lines, ...options) => readMenu([...lines, '╌'.repeat(COLS), '', ` ${question}`, ...options.map((o, i) => ` ${i ? ' ' : '❯'} ${i + 1}. ${o}`), ' ↑ 30 more lines', ' tab to amend · esc to cancel'].join('\n'), COLS);
const numbers = (n) => Array.from({ length: n }, (_, i) => `linha ${i + 1}`).join('\n');

test('um comando maior que a tela aparece inteiro', () => {
  const command = `cat > lista.txt <<"FIM"\n${numbers(40)}\nFIM`;
  const menu = tail('Do you want to proceed?', [' │ linha 39', ' │ linha 40', ' │ FIM'], 'Yes', 'No');
  assert.equal(menu.cut, true);
  assert.equal(menu.code, 'linha 39\nlinha 40\nFIM');
  const calls = [
    { name: 'Read', input: { file_path: 'a.txt' } },
    { name: 'Bash', input: { command: 'npm test' } },
    { name: 'Bash', input: { command, description: 'Cria a lista' } },
  ];
  assert.deepEqual(asked(menu, calls, '.'), { title: 'Shell command', words: ['Cria a lista'], code: command, cut: false });
  assert.equal(asked(menu, calls.slice(0, 2), '.'), null, 'só vale o que bate com a tela');
  assert.equal(asked({ ...menu, helper: 'outro' }, calls, '.'), null);
});

test('uma mudança maior que a tela aparece inteira, com o que está em volta', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-leitura-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'site', 'lista.txt');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, `${numbers(60)}\n`.replaceAll('\n', '\r\n'));

  const edit = tail('Do you want to make this edit to lista.txt?', [' 31 +LINHA 31', ' 32 +LINHA 32', ' 33  linha 33'], 'Yes', 'No');
  const input = { file_path: file, old_string: 'linha 30\nlinha 31\nlinha 32', new_string: 'linha 30\nLINHA 31\nLINHA 32' };
  const found = asked(edit, [{ name: 'Edit', input: { ...input, new_string: 'outra' } }, { name: 'Edit', input }], dir);
  assert.deepEqual(found.words, [path.join('site', 'lista.txt')]);
  assert.deepEqual(found.code.split('\n'), [' linha 28', ' linha 29', ' linha 30', '-linha 31', '-linha 32', '+LINHA 31', '+LINHA 32', ' linha 33', ' linha 34', ' linha 35']);

  // The terminal may lose an emoji, or break a line where it cannot be told.
  const create = tail('Do you want to create nova.txt?', ['  60 linha 60 com', '     desconto'], 'Yes', 'No');
  const whole = asked(create, [{ name: 'Write', input: { file_path: path.join(dir, 'nova.txt'), content: `${numbers(60)} 🛍️ com desconto` } }], dir);
  assert.equal(whole.code.split('\n').length, 60);
  assert.equal(asked(create, [{ name: 'Write', input: { file_path: path.join(dir, 'nova.txt'), content: numbers(60) } }], dir), null);
});

test('o plano vem inteiro da transcrição', () => {
  const menu = readMenu(` 6. Validar o HTML.
${'╌'.repeat(COLS)}

${RULE}
 Would you like to proceed?

 ❯ 1. Yes, and use auto mode
   2. Yes, manually approve edits
   3. Tell Claude what to change
      shift+tab to approve with this feedback
 ↑ 53 more lines
 ctrl+g to edit in Notepad · plano.md · esc to cancel`, COLS);
  assert.deepEqual(labels(menu), ['Yes, and use auto mode', 'Yes, manually approve edits', 'Tell Claude what to change']);
  assert.equal(menu.options[2].input, true);
  assert.equal(menu.cut, true);
  assert.deepEqual(asked(menu, [{ name: 'ExitPlanMode', input: { plan: '# Plano\n\n1. Criar a página\n' } }], '.'), { words: [], code: '', plan: '# Plano\n\n1. Criar a página', cut: false });
});

test('comparar dois textos', () => {
  assert.deepEqual(changeBetween('a\nb\nc\n', 'a\nB\nc\nd\n'), [' a', '-b', '+B', ' c', '+d']);
  const far = changeBetween(numbers(40), numbers(40).replace('linha 2\n', 'dois\n').replace('linha 39', 'trinta e nove'));
  assert.deepEqual(far, [' linha 1', '-linha 2', '+dois', ' linha 3', ' linha 4', ' linha 5', '@', ' linha 36', ' linha 37', ' linha 38', '-linha 39', '+trinta e nove', ' linha 40']);
  assert.deepEqual(changeBetween('igual', 'igual\n'), []);
});

test('prévia de uma linha: sem tabela nem código', () => {
  assert.equal(gist('Pronto! Mudei o título.\n\n```html\n<h1>Oi</h1>\n```\n\n| a | b |\n|---|---|\n\nQuer ver?', 200), 'Pronto! Mudei o título. Quer ver?');
  assert.equal(gist('| a | b |\n| 1 | 2 |', 200), '| a | b | | 1 | 2 |'); // nothing else to show
  assert.equal(gist('x'.repeat(50), 10), `${'x'.repeat(9)}…`);
});

const claudeBox = (draft, footer = '  ? for shortcuts · ← for agents') => `● Pronto.\n\n${RULE}\n❯ ${draft}\n${RULE}\n${footer}`;
const codexBox = (draft) => `• pitanga\n\n  Worked for 2s • 15:16\n\n› ${draft}\n\n  GPT-6-Luna medium · ~\\loja\n  ← for agents · ? for shortcuts`;

test('caixa de mensagem: vazia, com texto e com colagem', () => {
  assert.equal(readMenu(claudeBox(''), COLS), null);
  assert.equal(draftText(claudeBox('')), '');
  assert.equal(draftText(claudeBox('Crie um story\n  com o preço')), 'Crie um story\n  com o preço');
  assert.equal(draftText(codexBox('Crie um story')), 'Crie um story');
  assert.equal(draftText('PS C:\\loja>'), null);

  assert.equal(stillTyped(codexBox('Crie um story\n  com o preço'), 'Crie um story\ncom o preço'), true);
  assert.equal(stillTyped(codexBox('[Pasted Content 1250 chars]'), 'x'.repeat(1250)), true);
  assert.equal(stillTyped(claudeBox('[Pasted text #1 +12 lines]'), 'linha\n'.repeat(12)), true);
  assert.equal(stillTyped(claudeBox('outra coisa'), 'Crie um story'), false);
  // Codex shows only a piece of a message taller than its box.
  const long = Array.from({ length: 60 }, (_, i) => `Item ${i + 1}: conferir o preço da peça ${i + 1}`);
  const piece = long.slice(20, 45).join('\n  ');
  assert.equal(stillTyped(codexBox(piece), long.join('\n')), true);
});

test('trabalhando e controle remoto', () => {
  assert.equal(isBusy('✻ Reticulating… (2s · ↓ 122 tokens)'), true);
  assert.equal(isBusy('✻ Conferindo os pedidos da semana… (1m 12s · ↓ 2.1k tokens)'), true);
  assert.equal(isBusy('✻ Worked for 12s · done 2:20 PM'), false);
  assert.equal(isBusy('• Working (0s • esc to interrupt)'), true);
  assert.equal(isBusy(claudeBox('')), false);
  assert.equal(remoteOn(claudeBox('', '  ? for shortcuts                       /rc')), true);
  assert.equal(remoteOn(claudeBox('')), false);
  assert.equal(remoteOn(claudeBox('abra src/rc')), false);
});

// ---- transcripts -------------------------------------------------------------------------------------------

function tell(provider, lines) {
  const out = [];
  const reader = new TurnReader(Object.fromEntries(['prompt', 'step', 'answer', 'end', 'interrupted', 'title'].map((k) => [k, (e) => out.push([k, e.text ?? e.title ?? null])])));
  for (const line of lines) for (const e of provider.read(typeof line === 'string' ? line : JSON.stringify(line))) reader.push(e);
  return { out: out.filter(([k]) => k !== 'end'), reader };
}

test('a troca de modelo e de raciocínio feita no terminal', () => {
  const at = '2026-01-01T12:00:00.000Z';
  const seen = (content, as = { type: 'system', subtype: 'local_command', content }) => claude.read(JSON.stringify({ ...as, isMeta: false, timestamp: at })).map(({ at: _, ...e }) => e);
  const out = (text) => `<local-command-stdout>${text}</local-command-stdout>`;
  const engine = (model, level) => [{ type: 'engine', model, level, chosen: true }];
  assert.deepEqual(seen(out('Set model to `Fable 5.2` and saved as your default for new sessions')), engine('Fable 5.2', null));
  assert.deepEqual(seen(out('Set model to `Opus 5.5` and saved as your default for new sessions with `xhigh` effort')), engine('Opus 5.5', 'xhigh'));
  assert.deepEqual(seen(out('Set model to `Opus 5.5 (default)` and saved as your default for new sessions')), engine('Opus 5.5', null));
  assert.deepEqual(seen(out('Set model to \x1b[1mHaiku 5.5\x1b[22m for this session only')), engine('Haiku 5.5', null));
  assert.deepEqual(seen(out('Kept model as `Opus 5.6`')), engine('Opus 5.6', null));
  assert.deepEqual(seen(out('Set effort level to low (this session only): Quick, straightforward implementation')), engine(null, 'low'));
  // Older versions write it as if it came from the person.
  const old = out('Set model to `claude-opus-5-5`');
  assert.deepEqual(seen(old, { type: 'user', message: { role: 'user', content: old } }), engine('claude-opus-5-5', null));
  for (const other of [out('Copied to clipboard'), out(''), 'Set model to `Fable 5.2`']) assert.deepEqual(seen(other), []);
});

test('o quanto o Claude pensa: no alto, no rodapé e na régua', () => {
  const top = ' ▐▛███▛█   Claude Code v2.1.358\n▝▜██████▀  Opus 5.6 with high effort · Claude Max\n ▝▝   ▝▝   C:\\loja';
  assert.deepEqual(engineOn(top), { now: null, opened: { model: 'Opus 5.6', level: 'high' } });
  assert.equal(engineOn(`${top}\n\n                      ● xhigh · /effort\n  ⏵⏵ auto mode on`).now, 'xhigh');
  const at = (x) => [
    '❯ /effort',
    '  Effort',
    '                    Faster                             Smarter',
    `                    ${'─'.repeat(x)}▲${'─'.repeat(41 - x)}      Ultracode  off`,
    '                    low     medium     high     xhigh      max      tab to toggle',
    '  ←/→ to adjust · s to use this session only · enter to save · esc to cancel',
  ].join('\n');
  assert.deepEqual([1, 10, 20, 30, 40].map((x) => readRuler(at(x)).at), ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(readRuler(at(1)).once, true);
  assert.equal(readRuler(top), null);
});

test('um comando que já diz a conversa: o Maestro assume a partir dela', () => {
  const id = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb';
  const seen = (provider, command) => {
    const c = provider.inspect(command);
    return c && [c.starts, c.command.trim()];
  };
  assert.deepEqual(seen(claude, `claude --resume ${id}`), [id, 'claude']);
  assert.deepEqual(seen(claude, ` claude --resume=${id} --strict-mcp-config --model claude-opus-5-6`), [id, 'claude --strict-mcp-config --model claude-opus-5-6']);
  assert.deepEqual(seen(claude, `claude --model opus -r "${id}"`), [id, 'claude --model opus']);
  assert.deepEqual(seen(claude, 'claude --model opus'), [null, 'claude --model opus']);
  // These choose a conversation in a way only the program knows.
  for (const other of ['claude --resume', 'claude --continue', 'claude --resume "loja nova"', `claude --resume ${id} --fork-session`]) assert.equal(claude.inspect(other), null, other);
  assert.equal(codex.inspect(`codex resume ${id} --model x`).starts, id);
  assert.match(codex.inspect(`codex resume ${id} --model x`).command, /--model x$/);
  assert.equal(codex.inspect('codex resume --last'), null);
});

test('a resposta lida da tela vem sem a pergunta repetida', () => {
  const sent = 'Qual é a antiga?\n\n[Só para o agente]\nO usuário escreveu isto na conversa ao lado da categoria "Propostas", falando de um item. Responda curto.';
  const screen = ['❯ Qual é a antiga?', '', '  [Só para o agente]', '  O usuário escreveu isto na conversa ao lado da categoria "Propostas", falando de um', '  item. Responda curto.', '', '● A primeira imagem é a antiga.'].join('\n');
  assert.equal(cleanTranscript(screen, 90, 'claude', sent), '● A primeira imagem é a antiga.');
  assert.equal(cleanTranscript('❯ Oi\n\n  Oi, tudo bem', 90, 'claude', 'Oi'), 'Oi, tudo bem');
});

test('chamadas esperando resposta', () => {
  const line = (type, content) => JSON.stringify({ type, timestamp: '2026-01-01T12:00:00.000Z', message: { role: type, stop_reason: 'tool_use', content } });
  const call = (id, name) => ({ type: 'tool_use', id, name, input: { file_path: 'a.txt' } });
  const { reader } = tell(claude, [line('assistant', [call('1', 'Read'), call('2', 'Edit')]), line('user', [{ type: 'tool_result', tool_use_id: '1', content: 'ok' }])]);
  assert.deepEqual([...reader.calls.values()].map((c) => c.name), ['Edit']);
  reader.push({ type: 'interrupted', at: 0 });
  assert.equal(reader.calls.size, 0);
});

test('transcrição do Claude: mensagem, passos e resposta', () => {
  const at = '2026-01-01T12:00:00.000Z';
  const user = (content) => ({ type: 'user', timestamp: at, message: { role: 'user', content } });
  const assistant = (content, stop_reason = 'tool_use') => ({ type: 'assistant', timestamp: at, message: { role: 'assistant', stop_reason, content } });
  const { out, reader } = tell(claude, [
    '{"type":"queue-operation","operation":"enqueue"}',
    user('Crie um story'),
    user('<command-name>/model</command-name>'),
    assistant([{ type: 'text', text: 'Vou olhar as fotos.' }]),
    assistant([{ type: 'tool_use', name: 'Read', input: { file_path: 'C:\\loja\\fotos\\bolo.png' } }]),
    user([{ type: 'tool_result', content: 'ok' }]),
    assistant([{ type: 'text', text: 'Pronto: story.png' }], 'end_turn'),
    '{"type":"assistant","message":{"role":"assist', // the computer turned off halfway through this line
    { type: 'ai-title', aiTitle: 'Story do bolo' },
  ]);
  assert.deepEqual(out, [['prompt', 'Crie um story'], ['step', 'Vou olhar as fotos.'], ['answer', 'Pronto: story.png'], ['title', 'Story do bolo']]);
  assert.equal(reader.open, false);
  // What gets there pasted comes marked.
  assert.deepEqual(tell(claude, [user([{ type: 'text', text: '[Image #2] \n\n<pasted_content id="e96e">\n Veja\n\nisto\n</pasted_content id="e96e">\n' }, { type: 'image' }])]).out, [['prompt', '[Image #2] \n\nVeja\n\nisto']]);
  const half = tell(claude, [user('Crie outro'), assistant([{ type: 'tool_use', name: 'Write', input: { file_path: '/loja/story.html' } }])]);
  assert.equal(half.reader.open, true);
  assert.equal(half.reader.doing, 'Escrevendo story.html');
});

test('transcrição do Codex: mensagem, resposta e erro da conta', () => {
  const event = (payload) => ({ timestamp: '2026-01-01T12:00:00.000Z', type: 'event_msg', payload });
  const item = (type, more) => event({ type: 'item_completed', item: { type, ...more } });
  const { out } = tell(codex, [
    item('UserMessage', { content: [{ type: 'text', text: '<environment_context>…</environment_context>' }] }),
    item('UserMessage', { content: [{ type: 'text', text: 'Oi' }] }),
    item('AgentMessage', { phase: 'final_answer', content: [{ type: 'Text', text: 'Olá!' }] }),
    event({ type: 'task_complete' }),
    item('UserMessage', { content: [{ type: 'text', text: 'De novo' }] }),
    event({ type: 'task_complete', error: { message: 'model not supported' } }),
  ]);
  assert.deepEqual(out, [['prompt', 'Oi'], ['answer', 'Olá!'], ['prompt', 'De novo'], ['answer', 'model not supported']]);
});

test('mensagem de um agente para outro', () => {
  assert.deepEqual(unwrapIncoming('[Atendente via maestro] Qual o preço?\nDo bolo.\n(Para responder ou devolver o resultado: maestro ask "Atendente" "<mensagem>")'), { fromName: 'Atendente', text: 'Qual o preço?\nDo bolo.' });
  assert.equal(unwrapIncoming('Qual o preço?'), null);
});

test('mensagem de outro agente, colada, não passa por mensagem da pessoa', () => {
  const sent = '[Talha via maestro] Pronto para ler.\n(Para responder ou devolver o resultado: maestro ask "Talha" "<mensagem>")';
  const line = (content) => JSON.stringify({ type: 'user', timestamp: '2026-12-29T10:00:00Z', message: { role: 'user', content } });
  const [e] = claude.read(line(`\n\n<pasted_content id="a1">\n${sent}\n</pasted_content>`));
  assert.deepEqual(unwrapIncoming(e.text), { fromName: 'Talha', text: 'Pronto para ler.' });
  assert.deepEqual(claude.read(line('<agent-message from="a0b3">\nRelatório do ajudante')), []);
});

test('comandos que o Maestro pode completar', () => {
  assert.deepEqual(parseCommand('claude --model opus'), { exe: 'claude', args: ['--model', 'opus'] });
  assert.deepEqual(parseCommand(`& 'C:\\Meus Programas\\claude.exe' -p "oi tudo"`), { exe: 'C:\\Meus Programas\\claude.exe', args: ['-p', 'oi tudo'] });
  for (const odd of ['claude | tee log.txt', 'cd x; claude', 'claude && dir', 'claude "sem fim']) assert.equal(parseCommand(odd), null, odd);
  assert.equal(claude.inspect('claude --resume abc'), null, 'quem escolheu a conversa foi a pessoa');
  assert.equal(codex.inspect('codex exec oi'), null);
});
