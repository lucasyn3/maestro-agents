// What was said to an agent, and what it answered, must survive anything: Maestro closing in the middle of an
// answer, the computer turning off, the CLI cleaning up its old files. Runs a stand-in for Claude Code.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FAKE_CLAUDE, boot, tempDir, until } from './bancada.mjs';

const tmp = tempDir('conversas');
const running = new Set();
let count = 0;

// A Maestro with a project of its own. `m.again()` is the same Maestro after losing power.
async function maestro(env = {}) {
  const root = path.join(tmp.dir, String(++count));
  const home = path.join(root, 'casa');
  const claude = path.join(root, 'claude');
  const dir = path.join(root, 'loja');
  fs.mkdirSync(dir, { recursive: true });
  const start = async () => {
    const m = await boot(home, { CLAUDE_CONFIG_DIR: claude, ...env });
    running.add(m);
    Object.assign(m, { home, claude, dir });
    m.again = async (meanwhile) => {
      await m.kill();
      running.delete(m);
      await meanwhile?.();
      return start();
    };
    m.state = (id) => m.statuses[id];
    m.ready = (id) => until(() => m.state(id)?.state === 'ready', 'agente ficar livre');
    m.say = async (id, text) => {
      const before = m.chat.length;
      m.send({ t: 'term:prompt', id, text });
      const answer = await until(() => m.chat.slice(before).find((e) => e.kind === 'output' && e.from === id), `resposta a "${text}"`);
      await m.ready(id);
      return answer.text;
    };
    m.agent = async (extra = {}) => {
      const id = await m.addNode({ type: 'terminal', kind: 'claude', name: 'Atendente', command: FAKE_CLAUDE, x: 0, y: 0, ...extra });
      await m.ready(id);
      return id;
    };
    return m;
  };
  const m = await start();
  m.project = await m.ui('POST', '/workspaces', { name: 'Loja', dir });
  await m.openProject(m.project.id);
  return m;
}

after(async () => {
  for (const m of running) await m.close();
  tmp.remove();
});

const texts = (m) => m.chat.filter((e) => e.kind !== 'system').map((e) => e.text);

test('a conversa sobrevive a uma queda no meio da resposta', { timeout: 120_000 }, async () => {
  let m = await maestro();
  const id = await m.agent();
  assert.equal(await m.say(id, 'Oi'), 'Recebi: Oi');
  m.send({ t: 'term:prompt', id, text: 'isso demora' });
  await until(() => m.state(id).state === 'working', 'começar a trabalhar');
  const { project } = m;

  m = await m.again();
  // Before anything is opened, the project already tells where it stopped.
  const [seen] = await until(() => m.projects[0]?.agents, 'situação dos projetos');
  assert.equal(seen.status.state, 'off');
  assert.equal(seen.status.talk.interrupted.prompt, 'isso demora');
  assert.equal(seen.status.talk.lastAnswer, 'Recebi: Oi');

  await m.openProject(project.id);
  assert.deepEqual(texts(m), ['Oi', 'Recebi: Oi', 'isso demora']);
  await m.ready(id);
  const before = m.chat.length;
  m.send({ t: 'agent:continue', id });
  await until(() => m.chat.slice(before).some((e) => e.kind === 'output'), 'continuar');
  assert.equal(m.state(id).talk.interrupted, null);
  assert.equal(await m.say(id, 'quantas mensagens?'), 'Lembro de 4 mensagens.', 'é a mesma conversa');
  assert.equal(texts(m).filter((t) => t === 'Recebi: Oi').length, 1, 'nada repetido');
});

test('perguntas são respondidas por botão', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  const ask = async (text) => {
    m.send({ t: 'term:prompt', id, text });
    return until(() => m.state(id).menu, 'pergunta aparecer');
  };
  let menu = await ask('uma pergunta sobre a loja');
  assert.equal(m.state(id).state, 'attention');
  assert.equal(menu.question, 'Do you want to proceed?');
  assert.equal(menu.code, 'criar uma pergunta sobre a loja');
  assert.deepEqual(menu.words, ['Cria um arquivo']);
  assert.deepEqual(menu.options.map((o) => o.label), ['Yes', "Yes, and don't ask again for: criar *", 'No']);

  m.send({ t: 'agent:answer', id, menuId: 'outra', option: 0 });
  await until(() => m.errors.length, 'recusar resposta a uma pergunta que não está mais lá');
  m.send({ t: 'agent:answer', id, menuId: menu.id, option: 1 });
  await until(() => m.chat.some((e) => e.text === 'Autorizado: uma pergunta sobre a loja'), 'autorizar');

  // The screen shows only the end of a long command; whoever approves it has to see all of it.
  m.send({ t: 'term:prompt', id, text: 'uma pergunta longa' });
  menu = await until(() => (m.state(id).menu?.code.startsWith('echo linha 1\n') ? m.state(id).menu : null), 'o comando inteiro');
  assert.equal(menu.code.split('\n').length, 60);
  assert.equal(menu.cut, false);
  m.send({ t: 'agent:answer', id, menuId: menu.id, option: 0 });
  await until(() => m.chat.some((e) => e.text === 'Autorizado: uma pergunta longa'), 'autorizar o comando longo');

  // A new message while a question is open means "do this instead".
  await ask('outra pergunta');
  assert.equal(await m.say(id, 'Deixa para lá'), 'Recebi: Deixa para lá');
});

test('parar, começar outra conversa e voltar para a anterior', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Primeira');
  m.send({ t: 'term:prompt', id, text: 'isso demora' });
  await until(() => m.state(id).state === 'working', 'trabalhar');
  m.send({ t: 'agent:stop', id });
  await m.ready(id);
  const first = m.state(id).talk.key;

  m.send({ t: 'agent:new', id });
  await until(() => m.state(id).talk.key !== first && m.state(id).state === 'ready', 'conversa nova');
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 1 mensagens.');
  const page = (talk) => m.ui('GET', `/workspaces/${m.project.id}/agents/${id}/messages?talk=${talk}`).then((list) => list.filter((e) => e.kind !== 'system').map((e) => e.text));
  assert.deepEqual(await page(first), ['Primeira', 'Recebi: Primeira', 'isso demora']);
  assert.deepEqual(await page(m.state(id).talk.key), ['quantas?', 'Lembro de 1 mensagens.']);

  const [old] = await m.ui('GET', `/workspaces/${m.project.id}/agents/${id}/conversations`);
  assert.equal(old.lastPrompt, 'isso demora');
  assert.equal(old.mine, true);
  m.send({ t: 'agent:resume', id, talk: old.id });
  await until(() => m.state(id).talk.key === first && m.state(id).state === 'ready', 'voltar');
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 3 mensagens.');
});

test('mensagens com várias linhas chegam inteiras', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  const text = 'Faça assim:\n1. isto\n2. aquilo\n\nE me avise.';
  assert.equal(await m.say(id, text), `Recebi: ${text}`);
  assert.equal(m.chat.filter((e) => e.kind === 'prompt').length, 1, 'uma mensagem só');
});

test('conversas de antes são reconhecidas pela pasta do papel', { timeout: 180_000 }, async () => {
  // Agents with a role used to start in its folder, as they still do with a CLI that cannot be handed one.
  const env = { MENTIRA_RECUSA: '--append-system-prompt-file' };
  let m = await maestro(env);
  const role = (name) => m.ui('POST', '/roles', { wsId: m.project.id, role: { name, prompt: 'Ajude.', scope: 'workspace' } });
  const [reviewer, tester] = [await role('Revisor'), await role('Testador')];
  const alone = await m.agent({ name: 'Revisor', roleId: reviewer.id });
  const twins = [await m.agent({ name: 'Teste 1', roleId: tester.id }), await m.agent({ name: 'Teste 2', roleId: tester.id })];
  await m.say(alone, 'Revise a loja');
  await m.say(twins[0], 'Teste a loja');
  const { project, dir } = m;

  // As it was before Maestro kept track of conversations.
  delete env.MENTIRA_RECUSA;
  m = await m.again(() => fs.rmSync(path.join(dir, '.maestro', 'local'), { recursive: true }));
  await m.openProject(project.id);
  await m.ready(alone);
  assert.ok(texts(m).includes('Recebi: Revise a loja'), 'as mensagens voltam para o chat');
  assert.equal(await m.say(alone, 'quantas?'), 'Lembro de 2 mensagens.');
  assert.match(await m.say(alone, 'onde?'), /papel\.md$/, 'agora na pasta do trabalho');

  // Two agents share this folder: whose conversation it was is for the user to say.
  await m.ready(twins[1]);
  const { suggestion } = m.state(twins[1]).talk;
  assert.equal(suggestion.lastPrompt, 'Teste a loja');
  m.send({ t: 'agent:resume', id: twins[1], talk: suggestion.id });
  await until(() => m.state(twins[1]).talk.lastPrompt === 'Teste a loja' && m.state(twins[1]).state === 'ready', 'aceitar a sugestão');
  assert.equal(await m.say(twins[1], 'quantas?'), 'Lembro de 2 mensagens.');
});

test('um comando que já diz a conversa abre nela, é acompanhado e não volta para trás', { timeout: 180_000 }, async () => {
  let m = await maestro();
  // Begun somewhere else, in another folder.
  const talk = '11111111-2222-3333-4444-555555555555';
  const folder = path.join(m.claude, 'projects', 'outra-pasta');
  const at = new Date(Date.now() - 3_600_000).toISOString();
  fs.mkdirSync(folder, { recursive: true });
  const line = (type, message) => `${JSON.stringify({ type, sessionId: talk, timestamp: at, message })}\n`;
  fs.writeFileSync(path.join(folder, `${talk}.jsonl`), line('user', { role: 'user', content: 'Começo de tudo' }) + line('assistant', { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Começamos.' }] }));

  const id = await m.agent({ command: `${FAKE_CLAUDE} --resume ${talk}` });
  assert.equal(m.state(id).managed, true, 'o Maestro acompanha');
  assert.deepEqual(texts(m), ['Começo de tudo', 'Começamos.'], 'o que já foi dito aparece');
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 2 mensagens.');
  assert.equal(m.chat.filter((e) => e.text === 'quantas?').length, 1);

  // Another one with the same command does not write in the same conversation.
  const twin = await m.agent({ name: 'Cópia', command: `${FAKE_CLAUDE} --resume ${talk}` });
  assert.equal(await m.say(twin, 'quantas?'), 'Lembro de 1 mensagens.');

  // A new conversation stays, whatever the command says.
  const { key } = m.state(id).talk;
  m.send({ t: 'agent:new', id });
  await until(() => m.state(id).talk.key !== key && m.state(id).state === 'ready', 'conversa nova');
  assert.equal(await m.say(id, 'quantas mesmo?'), 'Lembro de 1 mensagens.');
  const { project } = m;
  m = await m.again();
  await m.openProject(project.id);
  await m.ready(id);
  assert.equal(await m.say(id, 'e quantas agora?'), 'Lembro de 2 mensagens.');
});

test('uma conversa apagada pela limpeza da CLI volta', { timeout: 120_000 }, async () => {
  let m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Guarde isto');
  const { project, claude } = m;
  m = await m.again(() => fs.rmSync(path.join(claude, 'projects'), { recursive: true }));
  await m.openProject(project.id);
  await m.ready(id);
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 2 mensagens.');
});

test('uma CLI que recusa as opções do Maestro abre mesmo assim', { timeout: 120_000 }, async () => {
  let m = await maestro({ MENTIRA_RECUSA: '--settings' });
  let id = await m.agent();
  assert.equal(m.state(id).managed, true, 'sem os avisos, mas com a conversa');
  assert.equal(await m.say(id, 'Oi'), 'Recebi: Oi');

  m = await maestro({ MENTIRA_RECUSA: '--settings,--session-id' });
  id = await m.agent();
  assert.equal(m.state(id).managed, false);
  m.send({ t: 'term:prompt', id, text: 'Oi' });
  await until(() => m.chat.some((e) => e.kind === 'output' && e.text.includes('Recebi: Oi')), 'resposta lida da tela');
});

test('se a conversa não pode ser retomada, o agente para em vez de abrir em branco', { timeout: 120_000 }, async () => {
  let m = await maestro({ MENTIRA_RECUSA: '--resume' });
  const id = await m.agent();
  await m.say(id, 'Oi');
  const { project } = m;
  m = await m.again();
  await m.openProject(project.id);
  m.send({ t: 'term:attach', id });
  await until(() => m.outputs.get(id)?.includes('unknown option') && m.state(id)?.state === 'off', 'parar com o erro à vista');
  assert.equal(m.state(id).talk.lastPrompt, 'Oi');
});

test('a primeira mensagem não se perde se o Maestro fechar antes de ela chegar', { timeout: 120_000 }, async () => {
  let m = await maestro({ MENTIRA_LENTA: '4000' });
  const id = await m.addNode({ type: 'terminal', kind: 'claude', name: 'Atendente', command: FAKE_CLAUDE, x: 0, y: 0 });
  m.send({ t: 'term:prompt', id, text: 'Primeiro pedido' });
  const state = path.join(m.dir, '.maestro', 'local', 'conversas.json');
  await until(() => fs.existsSync(state) && fs.readFileSync(state, 'utf8').includes('Primeiro pedido'), 'guardar o pedido');
  const { project } = m;
  m = await m.again();
  await m.openProject(project.id);
  await m.ready(id);
  assert.equal(m.state(id).talk.interrupted.prompt, 'Primeiro pedido');
  const said = m.chat.find((e) => e.text === 'Primeiro pedido');
  assert.equal(said.talks[id], m.state(id).talk.key, 'continua à vista na conversa');
  m.send({ t: 'agent:continue', id });
  await until(() => m.chat.some((e) => e.kind === 'output' && e.text === 'Recebi: Primeiro pedido'), 'mandar o próprio pedido');
});

test('um agente novo não herda a conversa de um que foi removido', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const role = await m.ui('POST', '/roles', { wsId: m.project.id, role: { name: 'Revisor', prompt: 'Ajude.', scope: 'workspace' } });
  const old = await m.agent({ name: 'Antigo', roleId: role.id });
  await m.say(old, 'Segredo do antigo');
  m.send({ t: 'node:remove', id: old });
  await until(() => !m.snapshot.nodes.some((n) => n.id === old), 'remover');
  const id = await m.agent({ name: 'Novo', roleId: role.id });
  assert.equal(m.state(id).talk.lastPrompt, null);
  assert.equal(m.state(id).talk.suggestion.lastPrompt, 'Segredo do antigo', 'só sugere');
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 1 mensagens.');
});

test('uma cópia da pasta é outro projeto, com agentes e conversas próprios', { timeout: 180_000 }, async () => {
  let m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Oi do original');
  const first = m.project;
  const dir = path.join(path.dirname(m.dir), 'copia');
  m = await m.again(() => fs.cpSync(m.dir, dir, { recursive: true }));
  const copy = await m.ui('POST', '/workspaces', { name: 'Cópia', dir });
  await m.openProject(copy.id);
  const [node] = m.snapshot.nodes;
  assert.notEqual(node.id, id);
  await m.ready(node.id);
  assert.equal(await m.say(node.id, 'quantas?'), 'Lembro de 1 mensagens.', 'conversa nova');
  await m.openProject(first.id);
  await m.ready(id);
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 2 mensagens.', 'o original segue na sua');

  m = await m.again();
  await m.openProject(copy.id);
  await m.ready(node.id);
  assert.equal(await m.say(node.id, 'quantas?'), 'Lembro de 2 mensagens.', 'e a cópia na dela');
});

test('um arquivo danificado é guardado, não apagado', { timeout: 120_000 }, async () => {
  let m = await maestro();
  await m.addNode({ type: 'note', content: 'Regras', x: 0, y: 0 });
  const file = path.join(m.dir, '.maestro', 'canvas.json');
  await until(() => fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('Regras'), 'salvar');
  const half = fs.readFileSync(file, 'utf8').slice(0, 40);
  const { dir } = m;
  m = await m.again(() => fs.writeFileSync(file, half));
  await until(() => m.notices.some((n) => n.message.includes('danificado')), 'avisar');
  const kept = fs.readdirSync(path.join(dir, '.maestro')).find((f) => f.includes('danificado'));
  assert.equal(fs.readFileSync(path.join(dir, '.maestro', kept), 'utf8'), half);
});

test('um pedido cancelado antes de chegar não é entregue depois', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  const shell = await m.addNode({ type: 'terminal', kind: 'shell', name: 'Pedinte', command: '', x: 900, y: 0 });
  m.send({ t: 'edge:add', a: shell, b: id });
  m.send({ t: 'term:attach', id: shell });
  await until(() => />\s*$|[$#]\s*$/.test((m.outputs.get(shell) ?? '').replace(/\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07/g, '')), 'shell abrir');
  m.send({ t: 'term:prompt', id, text: 'uma pergunta' });
  const menu = await until(() => m.state(id).menu, 'pergunta aparecer');
  m.send({ t: 'term:input', id: shell, d: 'maestro ask "Atendente" "Pedido cancelado"\r' });
  await until(() => m.chat.some((e) => e.kind === 'ask'), 'pedido esperar');
  assert.deepEqual(m.calls.map((c) => [c.from, c.to, c.text]), [[shell, id, 'Pedido cancelado']], 'o mapa mostra quem chama quem');
  m.send({ t: 'term:input', id: shell, d: '\x03' });
  await new Promise((r) => setTimeout(r, 1500));
  m.send({ t: 'agent:answer', id, menuId: menu.id, option: 0 });
  await until(() => m.chat.some((e) => e.kind === 'system' && e.text.includes('desistiu')), 'desistir');
  await until(() => !m.calls.length, 'o mapa esquecer a chamada');
  await m.ready(id);
  assert.equal(await m.say(id, 'Oi'), 'Recebi: Oi');
  assert.ok(!m.chat.some((e) => e.text === 'Recebi: Pedido cancelado'));
});

test('limpar sem perder o contexto', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  await assert.rejects(async () => {
    m.send({ t: 'agent:handoff', id });
    throw new Error(await until(() => m.errors.shift(), 'recusar'));
  }, /ainda não tem uma conversa/);
  await m.say(id, 'Use só verde-oliva');
  const old = m.state(id).talk;
  assert.deepEqual(old.context, { tokens: 2000, window: null });

  m.send({ t: 'agent:handoff', id, goal: '' });
  await until(() => m.state(id).talk.handoff?.state === 'writing', 'escrever');
  await until(() => m.state(id).talk.handoff?.state === 'ready', 'ficar pronto');
  assert.equal(m.state(id).talk.key, old.key, 'nada muda antes de o usuário conferir');
  await m.ready(id);

  m.send({ t: 'agent:renew', id, text: '## Objetivo\n\nVender vestidos e saias' });
  await until(() => m.chat.some((e) => e.kind === 'output' && e.text === 'Entendi. Lembro de 1 mensagens.'), 'recomeçar limpa');
  await m.ready(id);
  const { talk } = m.state(id);
  assert.notEqual(talk.key, old.key);
  assert.equal(talk.handoff, null);
  assert.equal(talk.past, 1, 'a anterior fica guardada');
  const brief = m.chat.findLast((e) => e.meta?.handoff === 'brief').text;
  assert.match(brief, /Vender vestidos e saias/, 'com a correção do usuário');
  assert.match(brief, /Usuário: Use só verde-oliva/, 'as últimas mensagens vão na íntegra');
  assert.equal(brief.match(/Vender vestidos/g).length, 1, 'sem o resumo repetido');
  assert.ok(fs.existsSync(/inteira está em (.+?\.jsonl)/.exec(brief)[1]), 'e o caminho da conversa inteira');
});

test('os arquivos alterados aparecem, menos os que deram errado', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Mude um arquivo');
  assert.deepEqual(m.chat.filter((e) => e.kind === 'file').map((e) => [e.from, e.text]), [[id, 'artes/certo.html']]);
});

test('a mesma pasta não vira dois projetos', { timeout: 120_000 }, async () => {
  let m = await maestro();
  const { project, dir, home } = m;
  await assert.rejects(m.ui('POST', '/workspaces', { name: 'Outra', dir: `${dir}${path.sep}` }), /já é o projeto "Loja"/);
  // Older versions let it happen; the two entries now open the same canvas.
  m = await m.again(() => {
    const file = path.join(home, 'config.json');
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    config.workspaces.push({ id: 'ws-gemeo', name: 'Gêmeo', dir });
    fs.writeFileSync(file, JSON.stringify(config));
  });
  await until(() => m.projects.length, 'projetos');
  assert.deepEqual(m.projects.map((p) => [p.name, p.aliases.map((a) => a.name)]), [['Loja', ['Gêmeo']]]);
  m.send({ t: 'ws:open', wsId: 'ws-gemeo' });
  await until(() => m.snapshot?.id === project.id, 'abrir pelo outro nome');
  await m.ui('DELETE', `/workspaces/${project.id}`);
  await until(() => !m.projects.length, 'remover os dois nomes');
});

test('uma pergunta que fica sendo redesenhada é uma pergunta só', { timeout: 60_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Oi');
  m.send({ t: 'term:prompt', id, text: 'pergunta piscando' });
  const { id: menuId } = await until(() => m.state(id).menu, 'a pergunta');
  let gone = 0;
  for (let i = 0; i < 160; i++) {
    if (m.state(id).menu?.id !== menuId) gone++;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(gone, 0, 'a pergunta não some e volta');
  // Answered, it goes at once.
  m.send({ t: 'agent:answer', id, menuId, option: 0 });
  await until(() => !m.state(id).menu, 'a pergunta sair');
  await until(() => m.chat.some((e) => /Autorizado: pergunta piscando/.test(e.text ?? '')), 'a resposta');
  assert.deepEqual(m.errors, []);
});

test('a troca de modelo pelo terminal aparece no chat na hora, sem esperar a resposta', { timeout: 60_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  m.send({ t: 'term:attach', id });
  await m.say(id, 'Oi');
  await until(() => m.state(id).thinking?.model === 'claude-opus-5-6', 'mostrar o que ele usa');
  const type = async (...keys) => {
    for (const d of keys) {
      m.send({ t: 'term:input', id, d });
      await new Promise((r) => setTimeout(r, 200));
    }
  };
  await type('/model', '\r', '\x1b[B', '\r');
  await until(() => m.state(id).thinking.model === 'Fable 5.2', 'mostrar o modelo novo');
  assert.equal(m.state(id).thinking.level, 'medium');
  await type('/effort', '\r', '\x1b[C', '\r');
  await until(() => m.state(id).thinking.level === 'high', 'mostrar o raciocínio novo');
  assert.equal(m.state(id).thinking.model, 'Fable 5.2');
  await m.ready(id);
  await m.say(id, 'com o novo');
  assert.deepEqual(m.state(id).thinking, { level: 'high', model: 'claude-fable-5-2', pending: false });
  assert.deepEqual(m.errors, []);
});

test('o raciocínio e o modelo aparecem, mudam só para o agente e voltam com ele', { timeout: 120_000 }, async () => {
  let m = await maestro();
  const id = await m.agent();
  m.send({ t: 'term:attach', id });
  await m.say(id, 'Oi');
  await until(() => m.state(id).thinking?.level === 'medium', 'mostrar o que ele usa');
  assert.equal(m.state(id).thinking.model, 'claude-opus-5-6');
  m.send({ t: 'agent:think', wsId: m.project.id, id, level: 'xhigh' });
  await until(() => /Raciocínio: xhigh, só nesta conversa/.test(m.outputs.get(id) ?? ''), 'mudar no programa');
  await until(() => m.state(id).state === 'ready', 'voltar ao normal');
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 2 mensagens.');
  assert.deepEqual(m.state(id).thinking, { level: 'xhigh', model: 'claude-opus-5-6', pending: false });
  // The same for the model, picked from its own list.
  m.send({ t: 'agent:models', wsId: m.project.id, id });
  const menu = await until(() => m.state(id).menu, 'a lista de modelos');
  assert.match(menu.question, /^Select model/);
  assert.deepEqual(menu.options.map((o) => o.label), ['Default (recommended)', 'Fable 5.2', 'Haiku 5.5', 'More models']);
  m.send({ t: 'agent:answer', id, menuId: menu.id, option: 1 });
  await until(() => /Modelo: claude-fable-5-2, só nesta conversa/.test(m.outputs.get(id)), 'trocar o modelo');
  await until(() => m.state(id).thinking.model === 'Fable 5.2', 'mostrar o escolhido');
  await m.ready(id);
  await m.say(id, 'com o novo');
  assert.equal(m.state(id).thinking.model, 'claude-fable-5-2');
  // In the middle of a task as well, and it is still so when Maestro opens again.
  m.send({ t: 'term:prompt', id, text: 'isso demora' });
  await until(() => m.state(id).state === 'working', 'trabalhar');
  m.send({ t: 'agent:think', wsId: m.project.id, id, level: 'low' });
  await until(() => /Raciocínio: low, só nesta conversa/.test(m.outputs.get(id) ?? ''), 'mudar trabalhando');
  assert.doesNotMatch(m.outputs.get(id), /SALVO PARA TUDO/);
  const { project } = m;
  m = await m.again();
  await m.openProject(project.id);
  await m.ready(id);
  assert.equal(await m.say(id, 'e agora?'), 'Recebi: e agora?');
  assert.deepEqual(m.state(id).thinking, { level: 'low', model: 'claude-fable-5-2', pending: false });
  assert.deepEqual(m.errors, []);
});

test('remover um projeto não apaga nada, e a mesma pasta traz tudo de volta', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  await m.say(id, 'Oi');
  fs.writeFileSync(path.join(m.dir, 'meu.txt'), 'importante');
  await m.ui('DELETE', `/workspaces/${m.project.id}`);
  await until(() => !m.projects.length, 'sair da lista');
  assert.equal(fs.readFileSync(path.join(m.dir, 'meu.txt'), 'utf8'), 'importante');
  const back = await m.ui('POST', '/workspaces', { name: 'Loja', dir: m.dir });
  await m.openProject(back.id);
  assert.deepEqual(m.snapshot.nodes.map((n) => n.id), [id]);
  await m.ready(id);
  assert.equal(await m.say(id, 'quantas?'), 'Lembro de 2 mensagens.', 'segue a mesma conversa');
});

test('o que acaba de ser criado já está nas listas quando o aviso chega', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const agent = await m.addNode({ type: 'terminal', kind: 'claude', name: 'Atendente', command: FAKE_CLAUDE });
  assert.ok(m.snapshot.nodes.some((n) => n.id === agent), 'no canvas');
  assert.ok(m.projects[0].agents.some((a) => a.id === agent), 'na lista de agentes');
  const note = await m.addNode({ type: 'note', content: '# Preços' });
  assert.ok(m.snapshot.nodes.some((n) => n.id === note));
  await m.ready(agent);
});

test('o agente trabalha na pasta escolhida, com ou sem papel', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const site = path.join(m.dir, 'site');
  fs.mkdirSync(site);
  const id = await m.agent();
  const change = async (patch) => {
    m.send({ t: 'node:update', id, patch });
    await until(() => m.state(id).state !== 'ready', 'reiniciar');
    await m.ready(id);
  };
  assert.equal(await m.say(id, 'onde?'), m.dir);
  await change({ cwd: site });
  assert.equal(await m.say(id, 'onde?'), site);
  // The instructions of a role go along; the work goes on in the chosen folder.
  const role = await m.ui('POST', '/roles', { wsId: m.project.id, role: { name: 'Revisor', prompt: 'Revise.', scope: 'workspace' } });
  await change({ roleId: role.id });
  const file = path.join(m.dir, '.maestro', 'roles', role.id, 'papel.md');
  assert.equal(await m.say(id, 'onde?'), `${site} + ${file}`);
  await change({ cwd: null });
  assert.equal(await m.say(id, 'onde?'), `${m.dir} + ${file}`);
  assert.match(fs.readFileSync(file, 'utf8'), /Revise\./);
});

test('uma resposta que é um erro da conta aparece como falha', { timeout: 120_000 }, async () => {
  let m = await maestro();
  const id = await m.agent();
  await m.say(id, 'estourei o limite?');
  await until(() => m.state(id).talk.failed, 'falha');
  assert.ok(m.chat.at(-1).meta?.error);
  const { project } = m;
  m = await m.again();
  await m.openProject(project.id);
  await m.ready(id);
  assert.equal(m.state(id).talk.failed, true, 'depois de reiniciar também');
  await m.say(id, 'E agora?');
  await until(() => !m.state(id).talk.failed, 'voltar ao normal');
});

test('escolher uma pasta do computador', { timeout: 60_000 }, async () => {
  const m = await maestro();
  const root = path.dirname(m.dir);
  fs.mkdirSync(path.join(root, '.escondida'));
  const list = (dir) => m.ui('GET', `/folders?dir=${encodeURIComponent(dir)}`);
  const here = await list(root);
  assert.equal(here.dir, root);
  assert.equal(here.parent, path.dirname(root));
  assert.ok(here.folders.includes('loja') && !here.folders.includes('.escondida'));
  await assert.rejects(list(path.join(root, 'nada')), /Não achei a pasta/);
});

test('uma rotina abre o agente que estava fechado', { timeout: 120_000 }, async () => {
  const m = await maestro();
  const id = await m.agent();
  m.send({ t: 'agent:close', id });
  await until(() => m.state(id).state === 'off', 'fechar');
  const at = new Date(Date.now() + 2000);
  const once = new Date(at - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  m.send({ t: 'routine:create', routine: { name: 'Bom dia', command: 'Bom dia', once, terminalId: id } });
  await until(() => m.chat.some((e) => e.kind === 'output' && e.text === 'Recebi: Bom dia'), 'rotina rodar', 45_000);
  const asked = m.chat.find((e) => e.kind === 'routine');
  assert.equal(asked.meta.routine, 'Bom dia');
});
