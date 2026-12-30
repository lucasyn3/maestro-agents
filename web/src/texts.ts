import type { Question } from './types';

// The agents ask in English and in the words of a programmer. Known questions are shown in plain Portuguese,
// always with the original at hand; anything unknown is shown as it came.
type Rule = [RegExp, string | ((all: string, ...found: string[]) => string)];

const LEVELS: Record<string, string> = { low: 'baixo', medium: 'médio', high: 'alto', xhigh: 'muito alto', max: 'máximo' };
const AS_LEVEL = /^(low|medium|high|xhigh|max)(?: effort)?$/i;
// "Opus 5.6", or how much it thinks: both are switched the same way.
const target = (to: string) => (AS_LEVEL.test(to) ? `o raciocínio ${LEVELS[AS_LEVEL.exec(to)![1].toLowerCase()]}` : `o ${to}`);

const QUESTIONS: Rule[] = [
  [/^do you want to proceed\?$/i, 'Posso continuar?'],
  [/^would you like to proceed\?$/i, 'Posso seguir com este plano?'],
  [/^(claude has written up a plan|ready to code\?)/i, 'O plano está pronto. Posso começar?'],
  [/^do you want to make this edit to (.+?)\?$/i, 'Posso alterar $1?'],
  [/^do you want to (?:create|write) (.+?)\?$/i, 'Posso criar $1?'],
  [/^do you want to overwrite (.+?)\?$/i, 'Posso substituir $1?'],
  [/^do you want to allow (?:claude|codex) to fetch this content\?$/i, 'Posso abrir esta página?'],
  [/^do you want to allow this connection\?$/i, 'Posso acessar este endereço?'],
  [/^would you like to run the following command\?$/i, 'Posso rodar este comando?'],
  [/^would you like to make the following edits\?$/i, 'Posso fazer estas mudanças?'],
  [/^would you like to grant these permissions\?$/i, 'Posso ter estas permissões?'],
  [/^(trust this folder\?|do you trust .*(folder|directory).*)$/i, 'Confia nesta pasta?'],
  [/^submit answers\?$/i, 'Enviar estas respostas?'],
  [/^switch model\?$/i, 'Trocar de modelo?'],
  [/^(?:change|switch) effort(?: level)?\?$/i, 'Mudar o raciocínio?'],
  [/^(?:(?:switch|change) [\w ]+\? .*)?this conversation is cached for the current\b.+?\bswitching to (.+?) means\b.*$/i, (_, to) => `Trocar para ${target(to)}?`],
  [/^select model\b.*$/i, 'Qual modelo ele deve usar?'],
  [/^what do you want to do\?$/i, 'O que você quer fazer?'],
  [/^exit plan mode\?$/i, 'Posso sair do modo de planejamento?'],
  [/^enter plan mode\?$/i, 'Posso planejar antes de fazer?'],
  [/^allow external claude\.md file imports\?$/i, 'Este projeto pode usar instruções de fora da pasta dele?'],
  [/^do you want to use this api key\?$/i, 'Usar esta chave de API?'],
  [/^new mcp server found in this project:?\s*(.*)$/i, 'Este projeto traz uma ferramenta nova. Pode usar? $1'],
];

// What a permission is for comes in its title, and "Do you want to proceed?" says nothing without it.
const TITLES: Rule[] = [
  [/^(bash|powershell|shell) command$/i, 'Posso rodar este comando?'],
  [/^(edit|update) file$/i, 'Posso alterar este arquivo?'],
  [/^(create|write|new) file$/i, 'Posso criar este arquivo?'],
  [/^overwrite file$/i, 'Posso substituir este arquivo?'],
  [/^read file(s)?$/i, 'Posso ler este arquivo?'],
  [/^edit notebook$/i, 'Posso alterar este notebook?'],
  [/^fetch$/i, 'Posso abrir esta página?'],
  [/^web ?search$/i, 'Posso pesquisar isto na internet?'],
  [/^tool use$/i, 'Posso usar esta ferramenta?'],
  [/^use skill.*$/i, 'Posso usar esta skill?'],
];

const OPTIONS: Rule[] = [
  [/^yes, switch to (.+)$/i, (_, to) => `Sim, trocar para ${target(to)}`],
  [/^no, go back$/i, 'Não, voltar'],
  [/^no, keep it$/i, 'Não, deixar como está'],
  [/^yes, i accept$/i, 'Sim, aceito'],
  [/^yes, enter plan mode$/i, 'Sim, planeje antes'],
  [/^yes, allow external imports$/i, 'Sim, pode usar'],
  [/^no, disable external imports$/i, 'Não usar'],
  [/^yes, use recommended settings$/i, 'Sim, usar o recomendado'],
  [/^keep current settings$/i, 'Deixar como está'],
  [/^default \(recommended\)$/i, 'Padrão (recomendado)'],
  [/^more models$/i, 'Mais modelos'],
  [/^resume from summary(?: \((?:instant, )?recommended\))?$/i, 'Continuar a partir de um resumo (recomendado)'],
  [/^resume full session as-is$/i, 'Continuar com a conversa inteira'],
  [/^stop and wait for limit to reset$/i, 'Parar e esperar o limite renovar'],
  [/^wait for limit to reset$/i, 'Esperar o limite renovar'],
  [/^upgrade your plan$/i, 'Mudar para um plano maior'],
  [/^use this mcp server$/i, 'Usar esta ferramenta'],
  [/^use this and all future mcp servers in this project$/i, 'Usar esta e as próximas deste projeto'],
  [/^continue without using this mcp server$/i, 'Continuar sem ela'],
  [/^exit and stop tasks$/i, 'Fechar e parar as tarefas'],
  [/^not now$/i, 'Agora não'],
  [/^yes$/i, 'Sim'],
  [/^no$/i, 'Não'],
  [/^yes, (proceed|continue)$/i, 'Sim, pode seguir'],
  [/^yes, just this once$/i, 'Sim, só desta vez'],
  [/^yes, i trust this folder$/i, 'Sim, confio'],
  [/^no, (exit|quit)$/i, 'Não, fechar'],
  [/^yes, and don[’']t ask again for this tool.*$/i, 'Sim, e não perguntar mais sobre esta ferramenta'],
  [/^yes, and don[’']t ask again for:?\s+(?:commands that start with\s+)?(.+?)(?: commands)?(?: in .+)?$/i, 'Sim, e não perguntar mais para $1'],
  [/^yes, and don[’']t ask again( .*)?$/i, 'Sim, e não perguntar mais'],
  [/^yes, and (?:switch to|use) auto mode.*$/i, 'Sim, e aprovar tudo sozinho daqui em diante'],
  [/^yes, (?:and )?bypass permissions.*$/i, 'Sim, e não pedir mais nenhuma permissão'],
  [/^yes, clear context.*auto-accept edits.*$/i, 'Sim, limpar a conversa e aceitar as edições sem perguntar'],
  [/^yes, for this session$/i, 'Sim, durante esta conversa'],
  [/^yes, and (?:switch to accept edits|auto-accept edits).*$/i, 'Sim, e aceitar as próximas edições sem perguntar'],
  [/^yes, allow all edits.*$/i, 'Sim, e liberar as edições nesta conversa'],
  [/^yes, (?:and )?manually approve edits.*$/i, 'Sim, e me mostrar cada edição'],
  [/^tell (claude|codex) what to change.*$/i, 'Pedir mudanças no plano'],
  [/^yes, (?:and )?(?:always )?allow (?:reading|access to)(?: from| to)? (.+?)(?: (?:from|during) this .*)?$/i, 'Sim, e liberar $1'],
  [/^yes, and allow .*$/i, 'Sim, e liberar daqui em diante'],
  [/^no, keep planning$/i, 'Não, continue planejando'],
  [/^no, and tell (claude|codex) what to do differently$/i, 'Não, faça de outro jeito'],
  [/^type (something|your).*$/i, 'Escrever outra resposta'],
  [/^chat about this$/i, 'Conversar sobre isso'],
  [/^next$/i, 'Continuar'],
  [/^submit( answers)?$/i, 'Enviar respostas'],
  [/^continue$/i, 'Continuar'],
  [/^cancel$/i, 'Cancelar'],
];

// What the agent or its program says around the thing it is asking about.
const WORDS: Rule[] = [
  [/^this conversation is cached for the current\b.*$/i, ''],
  [/^your next response will be slower and use more tokens\.?$/i, 'Ele vai reler a conversa inteira: a próxima resposta demora mais e gasta mais do seu plano.'],
  [/^resuming the full session uses a lot of your usage limits\.\s*(?:resuming from a summary uses less\.?)?$/i, 'Continuar com a conversa inteira gasta bastante do seu plano. A partir de um resumo gasta menos.'],
  [/^(environment: local|this command requires approval)$/i, ''],
  [/^reason:\s*/i, ''],
  [/^claude wants to fetch content from (.+?)\.?$/i, 'O Claude quer ler uma página de $1.'],
  [/^claude wants to search the web for:?\s*(.+)$/i, 'O Claude quer pesquisar: $1'],
  [/^this command changes folder, so .*$/i, 'O comando muda de pasta, então não dá para conferir antes o que ele vai criar, mudar ou apagar.'],
  [/^.*can[’']t be checked( before it runs)?\b.*$/i, 'O programa não conseguiu conferir este comando antes de rodar. Leia com atenção.'],
];

// Keys to press, under an option, mean nothing next to a button.
const KEYS = /^(shift\+tab|tab|enter|esc|ctrl\+\w) to\b/i;
const HINTS: [RegExp, string][] = [
  [/for complex work and everyday tasks/i, 'Para trabalhos difíceis e para o dia a dia'],
  [/for your toughest challenges/i, 'Para os problemas mais difíceis'],
  [/most efficient for simpler tasks/i, 'Gasta menos. Para tarefas simples'],
  [/fastest for quick answers/i, 'O mais rápido. Para respostas curtas'],
];
export const hintOf = (o: { hint: string; input?: boolean }) => (KEYS.test(o.hint) ? '' : HINTS.reduce((text, [re, to]) => text.replace(re, to), o.hint));

// Titles that say what a question is about, and are not the question.
const ABOUT: Rule[] = [
  [/^switch model\?$/i, 'Trocar de modelo'],
  [/^(change|switch) effort( level)?\?$/i, 'Mudar o raciocínio'],
];

function translate(rules: Rule[], original: string): string {
  const text = original.trim();
  for (const [re, to] of rules) if (re.test(text)) return text.replace(re, to as string).replace(/, and (?=[^,]+$)/, ' e ');
  return text;
}

export interface Told {
  text: string;
  original?: string; // when what is shown is not what the agent wrote
}

const told = (rules: Rule[], original: string): Told => {
  const text = translate(rules, original);
  return text === original.trim() ? { text } : { text, original };
};

const PROCEED = /^do you want to proceed\?$/i;
const PLAN = /^(would you like to proceed\?|claude has written up a plan|ready to code\?)/i;
const TRUST = /^(trust this folder|do you trust )/i;
const PERMISSION = /^(do you want|would you like|allow )/i;
const known = (rules: Rule[], text: string) => rules.some(([re]) => re.test(text.trim()));

export function question(q: Question): Told {
  const original = q.question || q.title || 'Escolha uma opção';
  if (PROCEED.test(original.trim()) && known(TITLES, q.title)) return { text: translate(TITLES, q.title), original };
  return told(QUESTIONS, original);
}
// It only opens because the person has just asked for the change, in the terminal or here: no need to call them.
export const isOwn = (q: Question) => [q.title, q.question].some((t) => /^((select|switch|change) (model|effort)\b|this conversation is cached for the current\b)/i.test(t.trim()));
export const option = (label: string): Told => told(OPTIONS, label);

// What kind of question it is, for the line above it.
export function kindOf(q: Question): string {
  if (TRUST.test(q.question)) return 'Antes de começar';
  if (PLAN.test(q.question)) return 'Plano';
  if (known(TITLES, q.title) || PERMISSION.test(q.question)) return q.helper ? `Permissão para o ajudante ${q.helper}` : 'Permissão';
  if (q.step) return `Pergunta ${q.step.at} de ${q.step.of}`;
  return q.title && q.title !== q.question ? translate(ABOUT, q.title) : 'Pergunta';
}

// What it is about: words to read, and warnings.
export function subject(q: Question): { words: string[]; notes: string[] } {
  if (TRUST.test(q.question)) return { words: q.words.slice(0, 1), notes: ['Os arquivos dela podem rodar comandos sem perguntar. Só confie em pastas que você conhece.'] };
  const said = (all: string[]) => [...new Set(all.map((w) => translate(WORDS, w)).filter(Boolean))];
  const words = said(q.words);
  if (q.title && !known(TITLES, q.title) && PERMISSION.test(q.question)) words.unshift(q.title);
  return { words, notes: said(q.notes) };
}

// "Yes" and "No" answers read as a decision; anything else is a list to pick from.
export const isDecision = (q: Question) => !q.multi && q.options.some((o) => /^yes\b/i.test(o.label)) && q.options.some((o) => /^no\b/i.test(o.label));
export const isYes = (label: string) => /^yes\b/i.test(label);
export const isNo = (label: string) => /^no\b/i.test(label);

// Markdown as plain words, for previews of one line.
export const plain = (md: string) =>
  md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*|~~|`+/g, '')
    .replace(/(^|\s)\*(\S[^*]*)\*/g, '$1$2')
    .replace(/(^|\s)(#{1,6}|>|---+)\s+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

// ---- when something goes wrong ---------------------------------------------------------------------------

export interface Problem {
  title: string;
  help: string;
}

const PROBLEMS: [RegExp, Problem][] = [
  [
    /model is not supported when using codex with a chatgpt account/i,
    { title: 'O modelo escolhido não funciona com a sua conta', help: 'Abra o terminal deste agente, digite /model e escolha outro modelo. Depois mande a mensagem de novo.' },
  ],
  [
    /(usage|session|weekly|5-hour|opus|sonnet) limit (reached|will reset)|you[’']ve (hit|reached) your (usage |session |weekly )?limit|usage limit/i,
    { title: 'O limite de uso acabou por agora', help: 'O agente volta a responder quando o limite renovar. A conversa fica guardada.' },
  ],
  [/overloaded|\b529\b|rate.?limit|too many requests/i, { title: 'O serviço está sobrecarregado', help: 'Espere um pouco e mande a mensagem de novo.' }],
  [
    /invalid api key|please run \/login|not logged in|oauth token|authentication_error|\b401\b.*(unauthorized|auth)/i,
    { title: 'Este agente saiu da conta', help: 'Abra o terminal dele, digite /login e siga os passos.' },
  ],
  [/credit balance is too low/i, { title: 'Os créditos da conta acabaram', help: 'Coloque créditos na conta usada por este agente ou troque de conta.' }],
  [/(connection|network) error|fetch failed|ENOTFOUND|ETIMEDOUT|unable to connect/i, { title: 'Sem conexão com o serviço', help: 'Confira a internet do computador e mande a mensagem de novo.' }],
];

// What to tell about an error. Null when it is not one of the usual ones.
export const friendlyError = (text: string): Problem | null => PROBLEMS.find(([re]) => re.test(text))?.[1] ?? null;
