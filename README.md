# Maestro Agents

Um canvas infinito para orquestrar agentes de IA. Cada agente (Claude Code, Codex, OpenCode ou um shell comum) roda num terminal de verdade sobre o canvas; você liga os terminais com cordas e eles passam a conversar entre si pelo CLI `maestro`, sem API nem middleware: um agente digita no terminal do outro.

Inspirado no [Maestri](https://www.themaestri.app/pt-br). O estudo do original está em [docs/ENGENHARIA-REVERSA.md](docs/ENGENHARIA-REVERSA.md).

## O que tem

- **Três visões do workspace** (troque no topo ou com `Alt+1` / `Alt+2` / `Alt+3`):
  - **Canvas**: o canvas infinito, com arrastar, zoom, minimapa e grade de 20 px.
  - **Visão geral**: todos os terminais lado a lado em tamanho real (sem zoom), com grade de 1 a 3 colunas ou automática; qualquer terminal pode ocupar a tela inteira.
  - **Chat**: uma conversa por agente (ou todas juntas) com o que você mandou, o que os agentes trocaram pelo `maestro` e o que cada um respondeu, como texto de verdade. A aba *Texto do terminal* mostra a tela do agente como texto ao vivo, o terminal real pode ficar aberto ao lado e há botões para as teclas de menu (↑ ↓ Enter Esc Tab ⇧Tab Ctrl+C).
- **Terminais**: PTY real (ConPTY no Windows) com xterm.js. Presets para Claude Code, Codex, OpenCode e Shell.
- **Copiar e colar**: `Ctrl+C` copia quando há seleção (sem seleção, interrompe como sempre), `Ctrl+Shift+C` sempre copia, `Ctrl+V` / `Ctrl+Shift+V` / `Shift+Insert` colam, e o botão direito abre um menu (copiar, copiar exatamente, colar, selecionar tudo, copiar todo o histórico). O texto copiado sai limpo: sem espaços no fim, sem bordas de caixa e com as linhas que o Claude Code ou o Codex quebraram para caber na tela juntadas de volta. Colar uma imagem (print) manda o `Ctrl+V` para o agente ler da área de transferência. A seleção funciona com qualquer zoom do canvas.
- **Prints no prompt**: na caixa de prompt (a do chat ou a que abre pelo botão de prompt do terminal) dá para colar um print com `Ctrl+V`, arrastar uma imagem ou escolher pelo botão de imagem. As imagens aparecem em miniatura antes de enviar e vão junto com o texto: o Claude Code e o Codex recebem cada uma como imagem anexada (`[Image #1]`), um shell recebe o caminho do arquivo. Elas ficam salvas em `.maestro/uploads/` dentro do projeto (ignorada pelo git) e aparecem na conversa do chat; clique para ampliar.
- **Cordas**: conexões entre terminais, notas e portais, em estilo corda (com caimento) ou circuito. A corda acende enquanto uma mensagem passa por ela.
- **Conversa entre agentes**: `maestro ask`, `--batch`, `--raw`, `check`, com *ask back* para tarefas longas.
- **Notas**: Markdown, salvas como arquivos `.md`, legíveis e editáveis pelos agentes conectados; podem ser travadas e encadeadas.
- **Papéis**: instruções reutilizáveis (viram o `CLAUDE.md`/`AGENTS.md` do agente), por workspace ou globais.
- **Modo Maestro**: um terminal-líder pode recrutar, conectar, trocar papel e dispensar outros agentes sozinho.
- **Rotinas**: comandos ou prompts agendados (intervalo, diário, semanal, uma vez) ou lembretes.
- **Portais**: navegador embutido (iframe) no canvas.
- **Desenho à mão livre**, **compositor de prompt** com `@menções`, **partituras** (salvar e reabrir um arranjo de nós e conexões).
- Tudo local: nada sai da sua máquina além do que os próprios agentes enviam aos provedores deles.

## Requisitos

- Node.js 20 ou mais novo (testado com o 24).
- Os agentes que você quer usar já instalados e logados (`claude`, `codex`, ...).
- Windows 10/11, macOS ou Linux.

## Rodando

```bash
npm install
npm run build
npm start          # abre http://127.0.0.1:4317 no navegador
```

Na primeira tela, informe a pasta do projeto em que os agentes vão trabalhar. Desenvolvimento com recarga automática: `npm run dev` (servidor + Vite em http://localhost:5173).

### Programa de desktop (Windows)

```bash
npm run atalho
```

Gera o **`Maestro Agents.exe`** na pasta do projeto e o atalho **Maestro Agents** na Área de Trabalho. É um programa com janela própria (WebView2, que já vem no Windows 10/11), sem navegador:

- abre o servidor escondido por baixo (`scripts/launch.mjs`), que roda `npm install` se faltar `node_modules` e recompila a interface se o código for mais novo que o build;
- fechar a janela salva os canvases e encerra o servidor e os terminais (pergunta antes se houver terminais abertos); se o programa cair, o Windows encerra o servidor junto;
- se já houver um servidor rodando (por exemplo, um `npm start`), a janela só se conecta a ele e não o encerra ao fechar;
- o log do servidor fica em `%LOCALAPPDATA%\MaestroAgents\server.log`.

Precisa estar na pasta do projeto (usa `desktop\lib\`). Se mudar a pasta de lugar, rode `npm run atalho` de novo. Sem o programa, dá para usar o **`Maestro Agents.cmd`**: ele sobe o servidor num console e abre o navegador.

> **Na primeira execução** o servidor instala duas skills em `~/.claude/skills/` (`maestro-agents` e `maestro-agents-manager`) para que o Claude Code saiba usar o CLI. Para não instalar, rode com `MAESTRO_INSTALL_SKILLS=0`; para instalar em outro lugar, use `MAESTRO_SKILLS_DIR`.

## Um fluxo típico

1. Crie um terminal **Claude Code** e outro **Codex** pelo botão *Terminal*.
2. Clique em *Conectar* (ou selecione um nó e aperte `Ctrl+L`), depois clique nos dois terminais.
3. Dê ao Codex o papel *Revisor de Código* no seletor do cabeçalho.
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
| Lista de workspaces, presets, configurações | `~/.maestro-agents/config.json` |
| Papéis globais | `~/.maestro-agents/roles/<id>/maestro-role.json` |
| Atalhos do CLI | `~/.maestro-agents/bin/maestro(.cmd)` |
| Canvas do projeto | `<projeto>/.maestro/canvas.json` |
| Notas | `<projeto>/.maestro/notes/<id>.md` |
| Papéis do workspace e pastas de papel dos agentes | `<projeto>/.maestro/roles/<id>/` |

Variáveis: `MAESTRO_PORT` (padrão 4317), `MAESTRO_HOME`, `MAESTRO_SKILLS_DIR`, `MAESTRO_INSTALL_SKILLS=0`.

## Segurança

O servidor escuta só em `127.0.0.1` e consegue iniciar processos, então ele recusa qualquer `Host` que não seja local (contra DNS rebinding) e qualquer `Origin` de outro site. A interface usa um token gerado a cada execução e o CLI usa um token por terminal.

## Arquitetura

```
navegador (React + React Flow + xterm.js)
        │  WebSocket: snapshots do canvas, fluxo dos terminais
        ▼
servidor Node (server/)
  ├─ terminals.mjs    node-pty + espelho @xterm/headless por terminal
  ├─ workspace.mjs    canvas.json + notas .md, snapshot por WebSocket
  ├─ orchestrator.mjs ask/check/ask back, notas, recrutar, papéis, rotinas
  ├─ activity.mjs     histórico de conversas da visão de Chat (em memória)
  ├─ uploads.mjs      imagens coladas nos prompts (.maestro/uploads do projeto)
  └─ index.mjs        HTTP, WebSocket, guardas de origem
        ▲
        │  HTTP local + token do terminal
CLI `maestro` (cli/maestro.mjs), chamado pelos agentes dentro dos terminais
```

## Testes

```bash
npm test
```

Sobe o servidor isolado, liga dois shells e exercita o CLI de dentro deles (`list`, `ask`, notas, Modo Maestro, `recruit`).

## Limitações conhecidas (próximos passos)

- Portais são iframes: muitos sites bloqueiam ser embutidos, e o agente só consegue `create/info/navigate/close` (sem `snapshot/click/fill`).
- Ainda não há andares (git worktrees), Ombro, protocolo remoto, conexões entre workspaces, fichários nem árvore de arquivos.
- A conversa do agente não é retomada quando o servidor reinicia: os terminais e o histórico do chat começam do zero.
- O chat registra o que passa pelo Maestro (compositor, chat, `maestro ask`, rotinas). O que você digita direto no terminal aparece na aba *Texto do terminal*, mas não vira mensagem. A resposta de cada agente é o texto que ele escreveu até ficar ocioso, limpo das bordas e rodapés da interface dele; se ficar estranho, a aba *Texto do terminal* tem a tela exata.
- No Claude Code, cada `maestro ask` passa pela permissão de Bash dele, a menos que você permita o comando `maestro`.
