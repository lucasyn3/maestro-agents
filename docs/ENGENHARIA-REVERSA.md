# Engenharia reversa do Maestri (themaestri.app)

Objetivo: entender o que o Maestri faz e como os agentes conversam entre si, para construir o **Maestro Agents**, uma implementação própria com a mesma ideia.

Ferramenta: REA (Reverse Engineering Agents) v6.4.0, via MCP. Cada achado abaixo cita o *Evidence ID* que o REA gravou.

## Alvos analisados

| Alvo | Como | Evidence |
|---|---|---|
| `themaestri.app/pt-br` (home) | `inspect_web_page` (DOM, acessibilidade, scripts) num Chrome headless via CDP | `ev_1efa672d8f1bd58b471871dae24557aa0fe2f7c2592d48daf2ae9063cb2a39d5` |
| Captura da home | `capture_web_screenshot` | `ev_92410e87221579309c91632f8da50b833804cd63302171f9d887b7440960d201` |
| `/pt-br/windows` | `inspect_web_page` | `ev_430a85422a3fbdec530cd3eb6417eb075752dc5bf927473a61383bfb5424392e` |
| `/pt-br/docs/intro` | `inspect_web_page` | `ev_5a8871935ab4e55fa99e67100ac0df2077825bb9b86901dc33c22a97cdf7c64d` |
| `/pt-br/docs/connections` | `inspect_web_page` | `ev_a041ef6e21c4c8e2cb513b8f8ac9884deb47b7b172f4afacad3ffe9b8f5158de` |
| `/pt-br/docs/maestro` | `inspect_web_page` | `ev_dab4a5da7d087470db44ea1eb5a298c2179cda40151fed131333db8a6e23c49c` |
| `/pt-br/docs/terminals` | `inspect_web_page` | `ev_d73ee3ca96847083e27d5f5a747792e8a9229203f0502c4403632e2f242e06bb` |
| `/pt-br/docs/wire` | `inspect_web_page` | `ev_84612facdf25f2b1e2d8b659da9d79189812b0dd2be20cef47db68ddcb9f6f29` |
| Skills do Maestri já instaladas nesta máquina (`~/.claude/skills/maestri*/SKILL.md`) | leitura direta (artefato distribuído pelo próprio app) | arquivos locais |

O REA `capture_browser_scenario` falhou duas vezes neste Windows (`cleanup_incomplete / Provider is closing`); por isso as páginas foram abertas num Chrome headless próprio e inspecionadas com as ferramentas passivas do REA. O app nativo (Swift no Mac, binário Windows) **não** foi baixado nem descompilado: todo o modelo abaixo vem do site, da documentação e das skills.

## O que foi observado

**Produto** (`ev_1efa…`, `ev_430a…`, `ev_5a88…`)
- "O primeiro canvas infinito feito para orquestrar agentes. Cada um ganha um papel, todos conversam entre si."
- Não é um agente: é a camada de canvas em volta de Claude Code, Codex, OpenCode ou um shell, que o usuário já tem instalados.
- Mac: Swift, AppKit, canvas acelerado por Metal. Windows: "Um núcleo. Duas plataformas. O mesmo motor", com WSL, SSH e contêineres.
- Local-first: "Configuração é JSON puro, notas são arquivos Markdown", zero telemetria, sem conta.

**Blocos do canvas** (`ev_5a88…`, `ev_1efa…`)
- Workspace (pasta de projeto + layout salvo), canvas 2D infinito, terminal (janela de agente), conexão ("cabo animado com física"), nota (Markdown que agentes leem e escrevem), árvore de arquivos, portais (navegador/emulador embutido), desenhos à mão, fichários (pilhas de notas), andares (git worktree), partituras (arranjos salvos), rotinas, Ombro (resumos on-device).

**Como os agentes conversam** (`ev_a041…` + skills locais)
- "Quando dois terminais são conectados, o Maestri instala um Maestri Agent Skill em cada um", "independente de agente": Claude Code fala com Codex, etc.
- A skill descreve um CLI `maestri` no PATH (ou `$MAESTRI_CLI`): `list`, `ask "Agente" "prompt"`, `ask --batch`, `ask --raw "2\n"` (teclas cruas, `\e`, `\xNN`), `check` (lê a tela do agente), `note create/read/write/edit`.
- `ask` "retorna assim que o outro agente termina" e "devolve só a última tela"; para tarefas longas usa-se *ask back*: o destinatário responde com `maestri ask "Seu Nome" "<resultado>"`, o que resolve o `ask` em espera.
- Um depoimento no site descreve: "cada terminal é um nó… eles conversam através do PTY. Sem cola de API, sem middleware. Um agente digitando no terminal do outro."
- Só nós ligados se alcançam; notas encadeadas são navegáveis; um portal só se liga a um agente.
- Dois estilos de cabo: "Corda" (física) e "Circuito" (ortogonal, no máximo duas curvas de 90°).

**Papéis e Modo Maestro** (`ev_d73e…`, `ev_dab4…`)
- Papel = instruções injetadas no início do agente: "iniciando o agente em um subdiretório do projeto com seu próprio CLAUDE.md/AGENTS.md", mais um sidecar portátil com nome, cor e prompt.
- Modo Maestro é uma opção por terminal que libera a skill de gerente: recrutar (novo terminal conectado, posicionado abaixo do Maestro), conectar notas, trocar papel (reinicia só o processo), dispensar, notificar, criar workspaces e andares, rotinas.
- Por padrão o Maestro recruta cópias de si mesmo (mesmo agente).

**Protocolo Wire** (`ev_8461…`)
- Servidor do host com pareamento por token (o host guarda só o SHA-256), papéis owner/convidado, feed por WebSocket com *snapshot* completo do canvas a cada mudança (agrupado em ≥ 750 ms), eventos só para atribuição, grade de 20 pontos onde os frames encaixam.

## O que foi inferido (não observado diretamente)

- **Detecção de "terminou"**: a documentação diz que `ask` volta quando o agente termina, mas não diz como. Inferimos uma heurística por saída: o agente está ocupado enquanto a TUI continua desenhando (spinner) ou mostra "esc to interrupt"; terminou quando fica quieto. O algoritmo real do Maestri é desconhecido.
- **Entrega do prompt**: inferimos que o prompt é digitado no PTY de destino como colagem (*bracketed paste*) seguida de Enter. Validado na prática com o Claude Code 2.1.305 neste Windows.
- **Identidade do chamador**: o CLI precisa saber qual terminal o chamou; inferimos um token por terminal injetado no ambiente do PTY.

## Desconhecido

- Implementação nativa (motor do canvas, física das cordas, emulador de terminal Swift). Não analisada.
- Como o Maestri detecta a linha de *resume* das sessões, contas múltiplas e anéis de uso.
- Automação de portais (a doc menciona a árvore de acessibilidade real do app; o mecanismo não foi visto).

## Decisões de reconstrução (Maestro Agents)

| Maestri (observado) | Maestro Agents (escolha nossa) |
|---|---|
| App nativo Swift/AppKit/Metal | Servidor Node local + interface web (React + React Flow + xterm.js), roda no Windows, Mac e Linux |
| Terminal nativo | `node-pty` (ConPTY no Windows) + espelho `@xterm/headless` no servidor para `check`, `ask` e replay exato |
| Skill + CLI `maestri` | Skill `maestro-agents` / `maestro-agents-manager` + CLI `maestro` (sem dependências), autenticado por token do terminal |
| Agentes conversam pelo PTY | `ask` digita `[Remetente via maestro] prompt` no PTY de destino, espera ask back **ou** o agente ficar ocioso, devolve a saída desde o envio |
| JSON + Markdown locais | `<projeto>/.maestro/canvas.json` e `<projeto>/.maestro/notes/<id>.md` |
| Papéis em subpasta com CLAUDE.md/AGENTS.md | Igual: `<projeto>/.maestro/roles/<id>/` + `maestro-role.json`; no Claude Code adicionamos `--add-dir <projeto>` |
| Modo Maestro | Flag por terminal; `recruit`, `dismiss`, `connect`, `role ...`, `routine ...` exigem a flag |
| Feed por snapshot (Wire) | O servidor empurra o snapshot completo do workspace por WebSocket a cada mudança |
| Grade de 20 pt | Grade de 20 px com *snap* |

## Checklist final

| Pergunta | Estado |
|---|---|
| O que o app faz e quais são seus blocos? | Respondida (site + docs) |
| Como os agentes se comunicam? | Respondida no nível do CLI (skills + docs); mecanismo de término inferido e validado na nossa implementação |
| Como papéis e Modo Maestro funcionam? | Respondida (docs) |
| Como o canvas é persistido? | Parcial: "JSON + Markdown" observado; formato exato desconhecido |
| Internals do app nativo | Não investigado |
