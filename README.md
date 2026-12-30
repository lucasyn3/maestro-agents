# Maestro Agents

Você conversa com um só, o Maestro. Ele faz o trabalho, chama ajudantes quando precisa e deixa cada coisa pronta numa categoria para você avaliar, no computador e no celular. Por baixo, cada agente (Claude Code, Codex, OpenCode ou um shell comum) roda num terminal de verdade, mas não é preciso abrir nenhum: você pede, responde às perguntas por botão e vê quando ele termina. Os agentes ligados entre si também conversam, pelo CLI `maestro`: um digita no terminal do outro.

Inspirado no [Maestri](https://www.themaestri.app/pt-br). O estudo do original está em [docs/ENGENHARIA-REVERSA.md](docs/ENGENHARIA-REVERSA.md).

## O que tem

- **Falar com o Maestro**: a caixa da tela inicial. Você pede do seu jeito e ele responde ali mesmo. Todo projeto novo já vem com o dele.
- **Categorias** (`Alt+2`): Propostas para avaliar, Respostas prontas, Conteúdos, Tarefas, Agenda e prazos, Arquivos prontos, Áudios e músicas, Pesquisas, Clientes, Orçamentos. Já existem em todo projeto e ficam apagadas; acendem quando um agente põe algo nelas. Peça *"veja estas cinco demandas e me mostre as respostas"* e aparecem cinco itens para aprovar, pedir ajuste ou recusar. *Enviar decisões* manda todas de uma vez, e ele refaz o que você pediu. Enquanto avalia, a conversa com o Maestro fica à esquerda e *Conversar*, em um item, abre à direita uma conversa só sobre aquilo; na principal ela vira uma linha recolhida. Com muita coisa junta, *Organizar por assunto* pede ao Maestro para separar em blocos com nomes tirados do próprio projeto (num jogo, as armaduras e os mapas; numa confeitaria, os bolos e os orçamentos): cada um mostra o que espera você, guarda as rodadas anteriores dobradas e tem uma conversa própria, à qual dá para voltar quando quiser. Arraste a linha entre as partes para dar mais espaço a cada uma (dois cliques voltam ao normal).
- **Qualquer arquivo**: imagem, áudio, vídeo, documento, planilha, até 500 MB. Cole, arraste ou use o clipe. Imagens (e alguns quadros dos vídeos) os agentes veem; dos outros arquivos eles recebem o caminho.
- **Áudio**: grave pelo microfone da caixa de mensagem ou mande um arquivo. O que é dito vira texto neste computador. Na primeira vez, o botão *Ativar* baixa a transcrição (199 MB, só no Windows; em outros sistemas ela funciona se houver um `whisper-cli` instalado e o modelo em `~/.maestro-agents/voz/`). Os agentes leem o que foi dito; não ouvem melodia, timbre nem mixagem.
- **Buscar** (`Ctrl+K`): acha mensagens, itens das categorias, notas e agentes em todos os projetos, sem ligar para acentos, e abre a mensagem com o que foi dito em volta dela. Vazia, mostra atalhos.
- **Modo simples e modo avançado** (em Ajustes): quem começa do zero vê só a conversa, as categorias e o acompanhamento. O avançado mostra também os terminais, o canvas, o controle remoto e o consumo; quem já usava o Maestro continua nele.
- **Como usar** (na barra lateral; no celular, o `?` do início): onze lições (as do computador) curtas com demonstração animada e pedidos prontos para experimentar. Quem começa do zero ganha também um passeio guiado de 1 minuto sobre a própria tela, que pode ser repetido dali. Os textos ficam em `web/src/help/lessons.ts`: ao mudar o nome de um botão, mude lá também.
- **Tema escuro e tema claro**: o botão de sol ou lua embaixo da barra lateral troca, e a escolha também está em Ajustes. Vale por aparelho. Os terminais ficam escuros nos dois.
- **Início** (`Alt+0`): o que está pronto para você ver, quem precisa de você, quem está trabalhando, as respostas novas e a situação de todos os projetos, mesmo os que ainda não foram abertos.
- **As conversas não se perdem**: ao entrar num projeto, cada agente do Claude Code e do Codex volta sozinho para a conversa em que estava, sem `resume`. Se o Maestro foi fechado no meio de uma tarefa, a conversa mostra isso e tem um botão para continuar; nada é repetido por conta própria. As antigas ficam em *Conversas anteriores*.
- **Cinco visões do projeto** (no topo ou com `Alt+1` a `Alt+5`), as categorias e mais quatro:
  - **Conversa**: uma por agente, ou a da equipe toda. Pedidos de permissão, perguntas e planos aparecem como cartões, com o comando, a mudança ou o plano e botões para responder. O terminal real pode ficar aberto ao lado.
  - **Lado a lado**: todos os terminais em tamanho real, em 1 a 3 colunas; qualquer um pode ocupar a tela inteira.
  - **Canvas**: o mapa da equipe, com terminais, notas, portais e cordas, zoom e minimapa. Arraste no fundo para selecionar vários blocos: eles se movem juntos, `Delete` remove todos (com confirmação) e `Shift`+clique soma ou tira um. Para andar pelo canvas, use a roda do mouse, o botão direito, `Espaço` apertado ou o botão *Mão*; no celular, o dedo. As animações mostram o que acontece: luz girando em volta de quem trabalha, faísca na corda durante uma chamada, brilho em quem precisa de você e verde em quem terminou. Com a opção de menos movimento do sistema ligada, elas param.
  - **Acompanhar**: o andamento do trabalho nos últimos 30 minutos, 2, 8 ou 24 horas. Uma linha do tempo mostra quando cada agente trabalhou e quem chamou quem; embaixo ficam a lista do que aconteceu e os arquivos alterados. Clicar num agente filtra tudo por ele.
- **Raciocínio**: acima da caixa de mensagem (e no alto de cada terminal, em Lado a lado), quanto o Claude Code pensa antes de responder, de *Baixo* a *Máximo*, e qual modelo usa. A escolha vale só para aquele agente e continua quando ele abre de novo.
- **Equipe ao vivo** (canto inferior esquerdo, e na página do projeto no celular): quem está ligado a quem, em forma de teia: o Maestro no meio, a equipe em volta e fios discretos entre quem conversa. Cada bloco mostra a IA do agente e, embaixo, o cargo dele (com mais de uns 16 agentes, a inicial da IA; o cargo aparece ao passar o mouse). O botão da paleta troca a forma (teia, fileiras com o Maestro em cima, ou como no canvas) e o fundo, que pode ser o mesmo do canvas ou outro. Quando um chama o outro, a linha acende e um ponto anda na direção da chamada. Passar o mouse num agente destaca as ligações dele. Clicar num agente abre a conversa dele.
- **Uso dos planos** (embaixo na barra lateral, no modo avançado): quanto já foi usado das 5 horas e da semana no Claude Code e no Codex, e a semana só do Fable para quem tem esse limite. Os números do Claude se renovam a cada 5 minutos com o painel à vista, sem gastar o plano; isso pede o Claude Code 2.1.358 ou mais novo.
- **Sons**: um toque quando uma tarefa de mais de 1 minuto termina, outro quando um agente precisa de você e outro quando dá problema. Quem trabalha a pedido de outro agente não toca enquanto ele não termina, e vários ao mesmo tempo tocam uma vez só. Em *Ajustes* cada som tem o seu botão de ligar e desligar, e dá para tocar a cada resposta, mudar o volume e ouvir cada um. O menu ⋯ de um agente tira o som só dele.
- **Limpar sem perder o contexto** (menu do agente, ou o aviso que aparece quando a conversa fica longa; fechado o aviso, fica um botão **Limpar** ao lado do Raciocínio): o agente escreve um resumo com objetivo, decisões, preferências, arquivos e o que falta; você lê e corrige; a conversa recomeça limpa com esse resumo e as últimas mensagens na íntegra. A conversa antiga continua em *Conversas anteriores*, e o agente sabe onde ela está se precisar de um detalhe. O tamanho atual aparece acima da caixa de mensagem.
- **Aplicativos** (na barra lateral): Canva, Google Drive, ElevenLabs, Bling, Tripo e o que mais estiver ligado no seu Claude. *Conectar* abre a página do Claude no navegador, e a conta é aberta lá: o Maestro não vê nem guarda senhas. Em cada um dá para escolher quais agentes podem usar e exigir a sua confirmação a cada uso (já vem ligada no ElevenLabs e no Tripo, que gastam créditos, e no Bling, que mexe na loja). *Adicionar outro* aceita qualquer servidor MCP com endereço `https`. As mudanças valem quando o agente reabre. Só para agentes do Claude Code; é um limite de trabalho, não uma tranca. O código está em `server/apps.mjs`.
- **Celular**: as mesmas conversas no navegador do telefone, na mesma rede. Veja [Usar pelo celular](#usar-pelo-celular).
- **Controle remoto do Claude**: liga o Remote Control de um ou de todos os agentes do Claude Code, para acompanhar a conversa pelo app do Claude, inclusive fora de casa. O Maestro lembra e religa quando o agente é reaberto.
- **Terminais**: PTY real (ConPTY no Windows) com xterm.js. Presets para Claude Code, Codex, Gemini CLI, Grok (que incorporou o CLI do Cursor), GitHub Copilot, Qwen Code, OpenCode e Shell. O que não estiver instalado aparece marcado, com o link para baixar.
- **Copiar e colar**: `Ctrl+C` copia quando há seleção (sem seleção, interrompe como sempre), `Ctrl+Shift+C` sempre copia, `Ctrl+V` / `Ctrl+Shift+V` / `Shift+Insert` colam, e o botão direito abre um menu (copiar, copiar exatamente, colar, selecionar tudo, copiar todo o histórico). O texto copiado sai limpo: sem espaços no fim, sem bordas de caixa e com as linhas que o Claude Code ou o Codex quebraram para caber na tela juntadas de volta. Colar uma imagem (print) manda o `Ctrl+V` para o agente ler da área de transferência. A seleção funciona com qualquer zoom do canvas.
- **Prints e arquivos**: o que você manda aparece em miniatura antes de enviar e fica em `.maestro/uploads/` dentro do projeto (ignorada pelo git). O Claude Code e o Codex recebem cada imagem anexada (`[Image #1]`); um shell recebe o caminho do arquivo.
- **Fundo do canvas** (botão *Fundo*): branco, preto e grafite com quadradinhos, planta baixa e sete degradês. Qualquer um pode ficar com quadradinhos, pontinhos ou liso, e as cordas e os textos se ajustam para continuar legíveis, seja qual for o tema do Maestro.
- **Cordas**: conexões entre terminais, notas e portais, em estilo corda (com caimento) ou circuito. A corda acende enquanto uma mensagem passa por ela.
- **Conversa entre agentes**: `maestro ask`, `--batch`, `--raw`, `check`, com *ask back* para tarefas longas.
- **Notas**: Markdown, salvas como arquivos `.md`, legíveis e editáveis pelos agentes conectados; podem ser travadas e encadeadas.
- **Papéis prontos**: 30 modelos por profissão (dados, programação, contabilidade e finanças, direito, marketing e vendas, atendimento, gestão, ensino), em `server/roles-catalog.json`. Mudar um deles salva a sua versão; apagar a sua volta ao original.
- **Papéis**: instruções reutilizáveis (vão como instrução do sistema no Claude Code e pelo `AGENTS.md` no Codex), por workspace ou globais.
- **Modo Maestro**: um terminal-líder pode recrutar, conectar, trocar papel e dispensar outros agentes sozinho.
- **Rotinas**: comandos ou prompts agendados (intervalo, diário, semanal, uma vez) ou lembretes.
- **Portais**: navegador embutido (iframe) no canvas.
- **Desenho à mão livre**, **compositor de prompt** com `@menções`, **partituras** (salvar e reabrir um arranjo de nós e conexões).
- Tudo local: nada sai da sua rede além do que os próprios agentes enviam aos provedores deles.

## Requisitos

- Node.js 20 ou mais novo (testado com o 24).
- Os agentes que você quer usar já instalados e logados (`claude`, `codex`, ...).
- Windows 10/11, macOS ou Linux.

## Rodando

```bash
npm start
```

No Windows, isso gera o programa e o atalho na Área de Trabalho e abre o Maestro na janela dele; daí em diante, use o atalho. Ele não abre no navegador do computador, só no do celular. No macOS e no Linux, onde ainda não há programa, abre no navegador.

Para quem só vai usar, o caminho mais fácil é o [instalador](#instalador-para-outras-pessoas-windows), que não pede Node nem terminal.

Na primeira tela, dê um nome ao seu trabalho e comece a conversar. Ele fica em `Maestro/<nome>`, na sua pasta de usuário; quem já tem uma pasta de projeto pode escolhê-la.

**Para atualizar:** quando há versão nova, aparece **Atualização nova** embaixo na barra lateral. Clique e escolha *Atualizar agora*: o Maestro baixa, fecha, se atualiza e abre sozinho. Ele procura ao abrir e a cada duas horas; em *Ajustes* dá para procurar na hora.

- Vale para a pasta clonada do GitHub, no ramo `main` e sem commits próprios. Se alguém mudou arquivos do Maestro que a versão nova também muda, ele avisa quais e não mexe em nada.
- Quem tem uma versão de antes desse botão atualiza uma última vez à mão: feche o Maestro, rode `git pull` e depois `npm start`.
- `MAESTRO_UPDATES=0` desliga a procura.
- **Novidades**, na barra lateral, mostra o que mudou em cada versão. A lista está em `server/novidades.json`: cada versão nova do `package.json` ganha uma entrada no começo, e é ela que aparece antes de atualizar.

Desenvolvimento com recarga automática: `npm run dev` (servidor + Vite em http://localhost:5173). Para abrir o servidor de verdade num navegador do Windows, só para testes, use `MAESTRO_BROWSER=1`.

### Programa de desktop (Windows)

```bash
npm run atalho
```

Gera o **`Maestro Agents.exe`** na pasta do projeto e o atalho **Maestro Agents** na Área de Trabalho. É um programa com janela própria (WebView2, que já vem no Windows 10/11), sem navegador:

- abre o servidor escondido por baixo (`scripts/launch.mjs`), que instala as dependências que faltam ou mudaram e recompila a interface se o código for mais novo que o build;
- fechar a janela salva tudo e encerra o servidor e os agentes (pergunta antes, na própria tela, se houver algum aberto), então o celular também desconecta; se o programa cair, o Windows encerra o servidor junto;
- se já houver um servidor rodando (por exemplo, um `npm run serve`), a janela só se conecta a ele e não o encerra ao fechar;
- o log do servidor fica em `%LOCALAPPDATA%\MaestroAgents\server.log`.

Precisa estar na pasta do projeto (usa `desktop\lib\`). Se mudar a pasta de lugar, rode `npm run atalho` de novo. O **`Maestro Agents.cmd`** abre o programa; se ele ainda não foi gerado, gera antes.

> **Na primeira execução** o servidor instala duas skills em `~/.claude/skills/` (`maestro-agents` e `maestro-agents-manager`) para que o Claude Code saiba usar o CLI. Para não instalar, rode com `MAESTRO_INSTALL_SKILLS=0`; para instalar em outro lugar, use `MAESTRO_SKILLS_DIR`.

### Instalador para outras pessoas (Windows)

```bash
npm run instalador
```

Gera `dist/Maestro-Agents-Instalador-<versão>.exe`, um arquivo só para mandar a quem vai usar. Ele instala para o usuário atual, sem senha de administrador, com o Node dentro, atalho no menu Iniciar e desinstalador. A versão vem do `package.json`; instalar uma mais nova por cima atualiza.

**Para quem usa o instalador receber o aviso de atualização**, aumente a versão no `package.json`, conte o que mudou em `server/novidades.json`, rode `npm run instalador` e publique o arquivo como release no GitHub: `gh release create v0.6.0 dist/Maestro-Agents-Instalador-0.6.0.exe --notes "- O que mudou"`. O Maestro confere o arquivo com o hash que o GitHub publica antes de usar.

- **Quem instala precisa de** Windows 10 (1809) ou mais novo, de 64 bits, e do Claude Code, Codex ou OpenCode, com a própria conta. Se o programa do agente faltar, a conversa mostra onde baixar.
- **Desinstalar** tira o programa, as skills e a linha de status. Projetos, conversas e notas (`~/.maestro-agents` e `.maestro/` de cada projeto) ficam.
- **O instalador não tem assinatura digital**, então o Windows pode mostrar "O Windows protegeu o computador". Para vender, assine o `.exe` com um certificado de assinatura de código.
- Na primeira vez, baixa o Node e o Inno Setup para `desktop/cache/` e confere os dois. As licenças do que vai junto ficam em `LICENCAS.txt`.

## Usar pelo celular

1. No computador, abra **Celular** (embaixo, na barra lateral) e ligue o acesso.
2. Com o telefone no mesmo Wi-Fi, aponte a câmera para o código. Ele vale uma vez e por cinco minutos; depois disso o aparelho fica pareado.
3. Dá para ver quem precisa de você, conversar, responder às perguntas, abrir o terminal, criar agentes e ligar o controle remoto do Claude.

O computador precisa estar ligado e com o Maestro aberto. Fora de casa, use o controle remoto do Claude ou uma rede privada como o Tailscale. Se a página não abrir no telefone, libere o Node no firewall do Windows. Os aparelhos pareados aparecem na mesma tela e podem ser desconectados.

## Um fluxo típico

1. Crie um agente **Claude Code** e outro **Codex** no projeto.
2. No Canvas, clique em *Conectar* (ou selecione um nó e aperte `Ctrl+L`), depois clique nos dois.
3. Dê ao Codex o papel *Revisor de Código*, ao criar o agente ou nos ajustes dele.
4. No Claude Code: *"Implemente X e depois peça ao Codex para revisar."* O Claude roda `maestro ask "Codex" "..."`, a corda acende, o Codex recebe a mensagem identificada como vinda do Claude e responde.
5. Para montar um time inteiro, ative a **coroa** (Modo Maestro) num terminal e peça: *"Monte um time com um desenvolvedor, um revisor e um testador, conecte todos à nota de especificação."*

## CLI `maestro`

Disponível no PATH de todo terminal do canvas (ou via `$MAESTRO_CLI`). `maestro help` lista tudo.

| Comando | Faz |
|---|---|
| `maestro list` | Quem é você, agentes, notas e portais conectados |
| `maestro ask "Agente" "prompt" [--timeout s]` | Envia o prompt e espera a resposta (padrão 600 s) |
| `maestro ask --batch '{"A":"...","B":"..."}'` | Vários agentes em paralelo |
| `maestro ask "Agente" --raw "2\n"` | Teclas cruas (`\n` `\t` `\e` `\xNN`) |
| `maestro check "Agente"` | Lê a tela atual do agente |
| `maestro note create/read/write/edit/delete` | Notas conectadas |
| `maestro area list/add/show/update/remove` | Categorias: o que o usuário vê, avalia e guarda (`--batch` cria vários itens) |
| `maestro portal create/info/navigate/close` | Portais |
| `maestro recruit/dismiss/connect` | Equipe (Modo Maestro) |
| `maestro role list/show/create/edit/write/assign/delete` | Papéis |
| `maestro routine list/show/create/edit/enable/disable/run/delete` | Rotinas (Modo Maestro) |
| `maestro preset list`, `maestro notify "msg"`, `maestro debug` | Utilidades |

### Como o `ask` funciona

1. O CLI chama o servidor local com o token do próprio terminal (injetado no ambiente do PTY), então o servidor sabe quem está perguntando e só deixa falar com quem está ligado por corda.
2. O servidor digita `[Remetente via maestro] prompt` no PTY do destino (colagem + Enter), com uma linha dizendo como responder.
3. O `ask` termina quando o destino responde com `maestro ask "Remetente" "..."` (*ask back*, a resposta chega completa) ou quando ele fica ocioso, devolvendo o que ele escreveu desde o envio.
4. Se o tempo acabar, não reenvie: use `maestro check`.

## Onde ficam os dados

| O quê | Onde |
|---|---|
| Lista de projetos, presets, configurações | `~/.maestro-agents/config.json` |
| Aparelhos pareados (só o hash do segredo) | `~/.maestro-agents/celular.json` |
| Cópia de segurança das conversas | `~/.maestro-agents/conversas/` |
| Papéis globais | `~/.maestro-agents/roles/<id>/maestro-role.json` |
| Atalhos do CLI | `~/.maestro-agents/bin/maestro(.cmd)` |
| Canvas do projeto | `<projeto>/.maestro/canvas.json` |
| Categorias | `<projeto>/.maestro/areas.json` |
| Arquivos enviados e transcrições | `<projeto>/.maestro/uploads/` |
| Programa e modelo de transcrição | `~/.maestro-agents/voz/` |
| Notas | `<projeto>/.maestro/notes/<id>.md` |
| Papéis do projeto e pastas de papel dos agentes | `<projeto>/.maestro/roles/<id>/` |
| Conversas deste computador e em qual delas cada agente está | `<projeto>/.maestro/local/` (ignorada pelo git) |

O Claude Code apaga as conversas paradas há mais de 30 dias. A cópia de segurança existe por isso: são links para os mesmos arquivos, que não ocupam espaço a mais enquanto o original existir.

Variáveis: `MAESTRO_PORT` (padrão 4317), `MAESTRO_PHONE_PORT` (padrão 4327), `MAESTRO_HOME`, `MAESTRO_SKILLS_DIR`, `MAESTRO_INSTALL_SKILLS=0`, `MAESTRO_UPDATES=0`.

## Segurança

O servidor principal escuta só em `127.0.0.1` e consegue iniciar processos, então ele recusa qualquer `Host` que não seja local (contra DNS rebinding) e qualquer `Origin` de outro site. A interface usa um token gerado a cada execução e o CLI usa um token por terminal.

O acesso pelo celular é uma segunda porta, desligada até você ligar. Ela só aceita endereços de rede privada e aparelhos pareados com o código mostrado no computador. Quem tem um aparelho pareado comanda os agentes, que por sua vez mexem nos arquivos do computador: pareie só os seus. A conexão é HTTP comum, sem criptografia, então use em redes em que você confia. No celular pareado, não abra outros sites servidos por este computador em que você não confie: o navegador manda a eles o mesmo cookie do Maestro.

## Arquitetura

```
navegador, no computador ou no celular (React + React Flow + xterm.js)
        │  WebSocket: snapshots do canvas, fluxo dos terminais
        ▼
servidor Node (server/)
  ├─ terminals.mjs    node-pty + espelho @xterm/headless por terminal
  ├─ agents/          o que é próprio do Claude Code e do Codex: abrir, retomar, perguntar, responder
  ├─ transcript.mjs   lê as conversas que os CLIs gravam em disco
  ├─ screen.mjs       lê perguntas e menus na tela do terminal
  ├─ conversations.mjs em qual conversa cada agente está; vault.mjs guarda a cópia de segurança
  ├─ situation.mjs    a situação de todos os projetos, sem abrir nenhum
  ├─ phone.mjs        a porta do celular e os aparelhos pareados
  ├─ workspace.mjs    canvas.json + notas .md, snapshot por WebSocket
  ├─ orchestrator.mjs ask/check/ask back, notas, recrutar, papéis, rotinas
  ├─ activity.mjs     as mensagens que aparecem nas conversas, gravadas em .maestro/local
  ├─ lead.mjs         o Maestro de cada projeto e as instruções dele
  ├─ areas.mjs        as categorias; a lista delas está em areas-catalog.json
  ├─ uploads.mjs      os arquivos enviados; voice.mjs transcreve o áudio (whisper.cpp)
  ├─ search.mjs       a busca em todos os projetos
  ├─ novidades.json   o que mudou em cada versão, mostrado em Novidades
  ├─ update.mjs       acha e traz a versão nova; scripts/launch.mjs termina depois que o programa fecha
  └─ index.mjs        HTTP, WebSocket, guardas de origem
        ▲
        │  HTTP local + token do terminal
CLI `maestro` (cli/maestro.mjs), chamado pelos agentes dentro dos terminais
```

## Testes

```bash
npm test
```

Sobe servidores isolados, com um Claude de mentira no lugar do de verdade (não gasta uso da conta). Cobre a leitura das telas e conversas, a retomada depois de reiniciar, as perguntas, as categorias, os arquivos, a busca, o pareamento do celular, a atualização e o CLI. Leva uns quatro minutos.

## Limitações conhecidas (próximos passos)

- Portais são iframes: muitos sites bloqueiam ser embutidos, e o agente só consegue `create/info/navigate/close` (sem `snapshot/click/fill`).
- Ainda não há andares (git worktrees), Ombro, protocolo remoto, conexões entre workspaces, fichários nem árvore de arquivos.
- Só o Claude Code e o Codex retomam a conversa. Gemini, Grok, Copilot, Qwen, OpenCode e os shells funcionam pelo terminal e reabrem do zero, com o histórico das mensagens guardado.
- As perguntas dos agentes são lidas da tela do terminal. Se uma versão nova do CLI mudar essa tela, o cartão pode não aparecer; o terminal do agente continua funcionando para responder.
- O celular não recebe avisos com a página fechada. Para isso, use o controle remoto do Claude.
- No Claude Code, cada `maestro ask` passa pela permissão de Bash dele, a menos que você permita o comando `maestro`. `maestro list`, `maestro area` e `maestro help` já vêm permitidos.
- No celular a conexão é HTTP, e o navegador não libera o microfone: o botão de gravar abre o gravador do próprio aparelho.
