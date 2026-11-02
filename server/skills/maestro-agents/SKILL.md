---
name: maestro-agents
description: Conversar com outros agentes de IA conectados no canvas do Maestro Agents e ler/escrever notas compartilhadas. Use quando o usuário pedir para perguntar, pedir, delegar ou repassar algo a outro agente pelo nome ("peça ao Revisor...", "pergunte ao Codex...", "veja como está o Testador"), ou para criar/ler/editar uma nota conectada.
---

# Maestro Agents: comunicação entre agentes

Você está rodando dentro do Maestro Agents, um canvas infinito onde terminais com agentes de IA, notas em Markdown e portais ficam conectados por cordas. Agentes ligados por uma corda conversam entre si pelo CLI `maestro`, que já está no PATH (se não estiver, use `"$MAESTRO_CLI"`).

Só existe quem está conectado a você. Rode `maestro list` antes de qualquer coisa para ver seu nome, seus colegas, as notas e os portais.

## Comandos

- `maestro list`: quem é você, agentes conectados (com papel e se estão livres ou ocupados), notas e portais.
- `maestro ask "Nome" "prompt"`: envia o prompt ao agente e espera a resposta.
- `maestro ask --batch '{"A": "prompt", "B": "prompt"}'`: pergunta a vários em paralelo e devolve um JSON `[{name, output}]`.
- `maestro ask "Nome" --raw "2\n"`: envia teclas cruas (menus interativos). Escapes: `\n` Enter, `\t` Tab, `\e` ESC, `\xNN` byte (`\x03` = Ctrl-C).
- `maestro check "Nome"`: lê a tela atual do agente sem mandar nada.
- `maestro note create ["conteúdo"] [--name "Nome"]`: cria uma nota conectada a você. Use `--name` para um nome fixo.
- `maestro note read "Nota" [linha] [quantidade]`: lê com números de linha.
- `maestro note write "Nota" "conteúdo"`: substitui tudo (use `-` como conteúdo para ler do stdin).
- `maestro note edit "Nota" "texto antigo" "texto novo"`: troca um trecho. Prefira `edit` a `write` quando a nota já tem conteúdo.
- `maestro note delete "Nota"`: destrutivo, só quando o usuário pedir explicitamente.
- `maestro portal create URL ["Nome"]`, `maestro portal info "Portal"`, `maestro portal navigate "Portal" URL`: portais (navegador embutido no canvas).
- `maestro help`: todos os comandos.

## Como usar o `ask`

- O `ask` digita sua mensagem no terminal do outro agente, identificada como vinda de você, e devolve quando ele termina (o que ele mostrou na tela) ou quando ele responde a você.
- Ajuste o timeout da sua ferramenta de shell ao tamanho da tarefa (1 min para perguntas rápidas, até 10 min para tarefas). O próprio `maestro ask` aceita `--timeout <segundos>` (padrão 600).
- **Ask back:** ao delegar uma tarefa, termine o prompt com: `Quando terminar, me responda com: maestro ask "<seu nome>" "<resultado>"`. A resposta dele resolve o seu `ask` em espera e chega completa, mesmo que seja longa.
- Se o tempo esgotar, NÃO reenvie o pedido. Use `maestro check "Nome"` para ver o progresso e espere de novo.
- Nunca interrompa um agente ocupado e não edite arquivos que outro agente está alterando.
- Quando você receber uma mensagem que começa com `[Nome via maestro]`, ela veio de outro agente. Faça o que foi pedido e, se ele pediu retorno, responda com `maestro ask "Nome" "..."`.

## Notas conectadas

O nome de uma nota vem da primeira linha do texto, a não ser que tenha sido criada com `--name`. Se você mudar a primeira linha, a nota pode ser renomeada; a resposta do comando informa o nome novo. Notas marcadas como `locked: true` são somente leitura. Notas podem formar cadeias: tudo que está encadeado a uma nota sua também aparece no `maestro list`.
