import type { IconName } from '../ui/Icon';
import type { SceneName } from './Scene';

// What "Como usar" teaches, in the order someone new needs it. Whoever changes the name of a button changes it here.
export interface Lesson {
  id: SceneName;
  icon: IconName;
  title: string;
  lead: string;
  steps: { title: string; text: string; phone?: string }[]; // `phone`: the text there, when the way is another
  tip?: string;
  phoneTip?: string;
  tries?: string[]; // requests to put in the message box
  open?: { label: string; dialog: 'phone' | 'search' | 'apps' };
  computerOnly?: boolean;
}

export const LESSONS: Lesson[] = [
  {
    id: 'comeco',
    icon: 'home',
    title: 'Como funciona',
    lead: 'Você conversa com o Maestro como conversaria com uma pessoa da sua equipe.',
    steps: [
      { title: 'Você pede', text: 'Escreva o que precisa, com as suas palavras. Não existe comando para decorar.' },
      { title: 'Ele faz', text: 'O Maestro trabalha sozinho e, se o serviço for grande, chama ajudantes. Se tiver dúvida, pergunta.' },
      { title: 'Você avalia', text: 'O que ficou pronto aparece em Categorias. Você aprova, pede um ajuste ou recusa.' },
    ],
    tip: 'Ele é orientado a não enviar, publicar nem pagar nada sem a sua aprovação. Mesmo assim, leia os pedidos de permissão antes de dizer sim.',
  },
  {
    id: 'pedir',
    icon: 'chat',
    title: 'Faça um bom pedido',
    lead: 'Quanto mais claro o pedido, melhor o resultado. Três coisas ajudam muito.',
    steps: [
      { title: 'Diga o que você quer no final', text: 'Uma mensagem pronta, uma lista, uma planilha, um texto para publicar.' },
      { title: 'Conte para quem é', text: '“É para uma cliente antiga”, “é para postar no Instagram”.' },
      { title: 'Diga o que não pode faltar', text: 'Prazo, valor, tamanho, o jeito de falar.' },
      { title: 'É difícil? Peça para pensar mais', text: 'Em cima da caixa de mensagem, troque o Raciocínio de Baixo até Máximo. Quanto mais alto, mais ele confere, mais demora e mais gasta do seu plano. Funciona no Claude Code.' },
    ],
    tip: 'Não gostou? Não precisa começar de novo. Responda “mais curto” ou “menos formal” e ele refaz.',
    tries: [
      'Escreva uma mensagem curta e simpática avisando um cliente que o pedido dele vai atrasar 2 dias. Me mostre antes para eu aprovar.',
      'Monte uma lista de tarefas para esta semana, com datas. Antes, me pergunte o que eu preciso fazer.',
      'Me dê 5 ideias de post para divulgar o meu trabalho, com a legenda pronta. Antes, pergunte o que eu faço.',
    ],
  },
  {
    id: 'arquivos',
    icon: 'clip',
    title: 'Mande áudio, foto e arquivos',
    lead: 'Às vezes é mais fácil falar ou mostrar do que escrever.',
    steps: [
      { title: 'Áudio', text: 'Clique no microfone, fale e clique em ✓ para terminar. Na primeira vez, aperte Ativar para ele aprender a ouvir. Isso baixa um arquivo e pode demorar um pouco.', phone: 'Toque no microfone e grave, ou escolha um áudio. Se aparecer Ativar, toque para ele aprender a ouvir.' },
      { title: 'Foto, documento, planilha', text: 'Clique no clipe, ou arraste o arquivo para cima da conversa. Print dá para colar com Ctrl+V.', phone: 'Toque no clipe e escolha o arquivo ou a foto.' },
      { title: 'Explique o que fazer com ele', text: 'Escreva junto: “leia esta planilha e me diga quem ainda não pagou”.' },
    ],
    tip: 'O áudio vira texto no seu próprio computador. A gravação não vai para a internet.',
  },
  {
    id: 'perguntas',
    icon: 'bell',
    title: 'Quando ele pergunta',
    lead: 'Antes de mexer em algo, ele pode pedir a sua permissão. Enquanto você não responde, ele espera.',
    steps: [
      { title: 'Leia o cartão', text: 'Ele diz o que quer fazer: criar um arquivo, abrir uma página, rodar um comando.' },
      { title: 'Responda pelos botões', text: '“Sim” vale só para aquela vez. “Sim, e não perguntar mais” libera também as próximas.' },
      { title: 'Na dúvida, diga não', text: 'Nada se perde. Escreva “me explique o que isso faz” e decida depois.' },
    ],
    tip: 'Na primeira vez, pode aparecer “Confia nesta pasta?”. É a pasta do seu trabalho: se foi você que criou, responda que sim.',
  },
  {
    id: 'avaliar',
    icon: 'layers',
    title: 'Avalie o que ficou pronto',
    lead: 'Mensagens, textos, tarefas e arquivos ficam separados em Categorias. Elas acendem sozinhas.',
    steps: [
      { title: 'Abra a categoria', text: 'O número ao lado do nome mostra quantas coisas esperam por você.' },
      { title: 'Decida', text: 'Aprovar, Pedir ajuste (diga o que mudar) ou Recusar. Em Tarefas e Agenda, é só marcar como feito.' },
      { title: 'Ficou na dúvida? Converse', text: 'Clique em Conversar no item. Abre ao lado uma conversa só sobre aquilo, sem misturar com a principal. Arraste a linha entre as partes para mudar o tamanho de cada uma.', phone: 'Toque em Conversar no item. Abre uma conversa só sobre aquilo, sem misturar com a principal.' },
      { title: 'Muita coisa? Separe por assunto', text: 'Clique em Organizar por assunto e o Maestro junta tudo em blocos, com nomes tirados do seu projeto: num jogo, as armaduras e os mapas; numa confeitaria, os bolos e os orçamentos. Você pode mudar os nomes. Cada bloco guarda o que espera você, as versões anteriores e a conversa daquele assunto.' },
      { title: 'Avise o Maestro', text: 'Depois de decidir, clique em Enviar decisão. É assim que ele fica sabendo e continua.' },
    ],
    tip: 'Depois de aprovar um texto, use Copiar para usar e cole no WhatsApp, no e-mail ou onde quiser.',
  },
  {
    id: 'acompanhar',
    icon: 'activity',
    title: 'Acompanhe e pare quando quiser',
    lead: 'Dá para deixar trabalhando e ir fazer outra coisa.',
    steps: [
      { title: 'Veja o andamento', text: 'Acompanhar, no topo do projeto, mostra quem está trabalhando e o que já foi feito.', phone: 'Na página do projeto, toque em Acompanhar para ver quem está trabalhando e o que já foi feito.' },
      { title: 'Pare na hora', text: 'Ele entendeu errado? Clique em Parar na conversa e explique de novo.' },
      { title: 'Apareceu “Atualização nova”?', text: 'Clique no aviso, embaixo na barra lateral, e em Atualizar agora. O Maestro fecha, se atualiza e abre sozinho.', phone: 'A atualização é feita no computador: clique no aviso embaixo na barra lateral.' },
      { title: 'Feche sem medo', text: 'Fechar o Maestro para o trabalho, mas guarda as conversas. Ao voltar, use Continuar de onde parou.', phone: 'Pode fechar esta página: o trabalho continua no computador. Só não feche o Maestro lá.' },
    ],
    tip: 'O Maestro toca um som quando uma tarefa demorada termina e quando alguém precisa de você. Em Ajustes você escolhe quais sons quer, e no menu ⋯ de um agente tira o som só dele.',
    phoneTip: 'Quer aviso com a tela bloqueada? Em Ajustes, veja como receber pelo app do Claude.',
  },
  {
    id: 'achar',
    icon: 'search',
    title: 'Ache e recomece conversas',
    lead: 'Tudo o que foi dito fica guardado.',
    steps: [
      { title: 'Busque', text: 'Aperte Ctrl+K e digite uma palavra. Procura em todos os projetos.', phone: 'Toque na lupa, no início, e digite uma palavra. Procura em todos os projetos.' },
      { title: 'Acabou um projeto?', text: 'No menu ⋯ ao lado do nome dele, escolha Remover projeto. Ele sai do Maestro, mas a pasta e as conversas continuam no computador.', phone: 'Na página do projeto, toque na engrenagem e em Remover projeto. A pasta e as conversas continuam no computador.' },
      { title: 'Mudou de assunto?', text: 'No menu ⋯ da conversa, escolha Nova conversa, do zero. A antiga fica em Conversas anteriores.' },
      { title: 'A conversa ficou longa?', text: 'No mesmo menu, use Limpar sem perder o contexto. Ele escreve um resumo, você confere, e a conversa recomeça mais leve.' },
    ],
    tip: 'Use um projeto para cada trabalho ou cliente. Assim os assuntos não se misturam.',
    open: { label: 'Abrir a busca', dialog: 'search' },
  },
  {
    id: 'celular',
    icon: 'phone',
    title: 'Use pelo celular',
    lead: 'Peça, responda e aprove longe da mesa. O trabalho continua acontecendo no computador.',
    steps: [
      { title: 'Ligue o acesso', text: 'Clique em Celular, embaixo na barra lateral, e ligue a chave.' },
      { title: 'Aponte a câmera', text: 'Com o celular no mesmo Wi-Fi do computador, leia o código e abra o endereço.' },
      { title: 'Deixe o computador ligado', text: 'Com o Maestro aberto. Se ele desligar, o celular fica sem contato.' },
    ],
    tip: 'Só entra quem usar um código daqui, e você pode desconectar um celular quando quiser. Use em redes de confiança, como a de casa.',
    open: { label: 'Conectar o celular', dialog: 'phone' },
    computerOnly: true,
  },
  {
    id: 'equipe',
    icon: 'users',
    title: 'Ajudantes e rotinas',
    lead: 'Para trabalhos maiores e para o que se repete.',
    steps: [
      { title: 'Peça uma equipe', text: 'Diga ao Maestro: “chame alguém para revisar”. Ele cria o ajudante e cuida dele por você. As mensagens entre eles ficam recolhidas numa linha “Equipe”: clique para ler.' },
      { title: 'Abra os agentes', text: 'Na barra lateral, clique em Agentes, embaixo do Maestro, para ver todos. Os números ao lado mostram quem trabalha e quem espera por você.', phone: 'Na página do projeto, a lista Agentes mostra todos, com quem precisa de você primeiro.' },
      { title: 'Use um papel pronto', text: 'No menu ⋯ do projeto, abra Papéis. Há modelos para dados, programação, contabilidade, direito, vendas, ensino e outros: escolha um e clique em Criar agente.', phone: 'Na página do projeto, abra Papéis. Há modelos para dados, programação, contabilidade, direito, vendas, ensino e outros.' },
      { title: 'Veja quem fala com quem', text: 'Com mais de um agente, o mapa Equipe ao vivo mostra o cargo de cada um, a IA que ele usa e os fios de quem conversa com quem. Passe o mouse em um para acender os fios dele. No botão da paleta você troca a forma e o fundo.' },
      { title: 'Marque hora', text: 'No menu ⋯ ao lado do nome do projeto, abra Rotinas. Serve para “todo dia às 8h, me faça um resumo”.', phone: 'Na página do projeto, abra Rotinas. Serve para “todo dia às 8h, me faça um resumo”.' },
    ],
    tip: 'Cada ajudante também gasta do seu plano. Para coisas simples, o Maestro sozinho resolve. As rotinas só rodam com o Maestro aberto.',
    tries: ['Faça a primeira versão e depois chame um ajudante para revisar com olhar crítico, antes de me mostrar. O trabalho é: '],
  },
  {
    id: 'aplicativos',
    icon: 'apps',
    title: 'Conecte os seus aplicativos',
    lead: 'Canva, Google Drive, ElevenLabs, Bling, Tripo e outros: os agentes trabalham neles por você.',
    steps: [
      { title: 'Conecte', text: 'Clique em Aplicativos, na barra lateral, e em Conectar. A página do Claude abre no navegador e você entra na sua conta por lá. Não está na lista? Em Adicionar outro, cole o endereço MCP dele.' },
      { title: 'Escolha quem usa', text: 'Em cada aplicativo, abra Quem pode usar e desligue quem não precisa. O designer fica com o Canva, o financeiro com as planilhas.' },
      { title: 'Peça normalmente', text: '“Ache no meu Drive a planilha de preços” ou “faça um post no Canva com esta foto”.' },
    ],
    tip: 'ElevenLabs e Tripo gastam créditos, e Bling mexe na sua loja. Por isso, os três já vêm pedindo a sua confirmação antes de cada uso.',
    open: { label: 'Abrir os aplicativos', dialog: 'apps' },
    computerOnly: true,
  },
  {
    id: 'socorro',
    icon: 'warning',
    title: 'Se algo der errado',
    lead: 'Quase sempre é uma destas coisas.',
    steps: [
      { title: '“Não conseguiu abrir”', text: 'O Maestro usa programas como Claude Code, Codex, Gemini e Grok, com a sua conta. Em Novo agente, o que faltar no computador aparece como “não instalado”, com o caminho para baixar.' },
      { title: '“O limite de uso acabou”', text: 'É o limite do seu plano, não um defeito. Ele volta a responder quando o limite renovar, e a conversa fica guardada.' },
      { title: 'Está parado', text: 'Veja se há uma pergunta esperando resposta. Se não houver, use Reiniciar no menu ⋯ da conversa.' },
    ],
    tip: 'Pode perguntar ao próprio Maestro: “o que aconteceu?”. Ele explica com palavras simples.',
  },
];
