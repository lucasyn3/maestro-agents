---
name: maestro-agents-manager
description: Montar e gerenciar uma equipe de agentes no canvas do Maestro Agents (Modo Maestro) — recrutar novos agentes com papéis, conectá-los a notas e entre si, dispensá-los, gerenciar papéis, agendar rotinas e notificar o usuário. Use quando o usuário pedir para montar um time, delegar trabalho em paralelo, criar agentes extras ou invocar o Modo Maestro. Num terminal do Maestro Agents (variável MAESTRO_TOKEN definida) use esta skill e o comando `maestro`; as skills "maestri" são de outro programa e não funcionam ali.
---

# Maestro Agents: Modo Maestro

Estes comandos exigem que o seu terminal esteja em **Modo Maestro** (o usuário ativa pela coroa no cabeçalho do terminal). Se um comando responder "Este terminal não é o Maestro", peça ao usuário para ativar. Os comandos de conversa (`ask`, `check`, `note`) estão na skill `maestro-agents`.

## Reaproveite antes de recrutar

Sempre rode `maestro list` primeiro. Se um colega conectado já tem o papel certo, delegue com `maestro ask`. Cada recruta custa um terminal e uma sessão de modelo de verdade; só recrute quando ninguém cobre a função.

## Comandos

- `maestro recruit "Codinome" [--preset "Claude Code"] [--role "Papel"] [--dir "C:\\caminho"] [--command "..."]`: cria um terminal novo abaixo de você, já conectado. Sem `--preset`, o recruta é uma cópia de você (mesmo agente). Dê um codinome curto e inventado (não repita o nome do papel). Espere alguns segundos antes do primeiro `ask`.
- `maestro dismiss "Nome"`: encerra o processo do recruta e remove o terminal do canvas.
- `maestro connect "A" "B"`: liga dois nós da sua equipe (agente↔agente, agente↔nota, nota↔nota, agente↔portal). Depois de ligar dois recrutas, diga a cada um (no prompt ou no papel) que ele pode falar com o outro via `maestro ask`.
- `maestro preset list`: agentes configurados (Claude Code, Codex, Gemini CLI, Grok, GitHub Copilot, Qwen Code, OpenCode, Shell...). Estar na lista não quer dizer que o programa está instalado.
- `maestro role list` / `maestro role show "Papel"`. Há papéis prontos por profissão (analista de dados, desenvolvedor, contador, jurídico, redator...): use o que servir com `--role` antes de criar outro.
- `maestro role create "Nome" "Prompt" [--scope current|global] [--color "#hex"]`: papéis do workspace atual por padrão; use `global` só para papéis genéricos.
- `maestro role edit "Nome" "texto antigo" "texto novo"` / `maestro role write "Nome" "prompt completo"`.
- `maestro role assign "Recruta" "Papel"` (ou `--none`): troca o papel; o processo do agente reinicia e perde o histórico.
- `maestro notify "mensagem"`: notificação para o usuário. Só use quando ele pedir para ser avisado.
- `maestro routine list|show|create|edit|enable|disable|run|delete`: rotinas agendadas que disparam um comando em um terminal (ou um lembrete).
  - `maestro routine create "Nome" --command "..." (--every 30m | --daily 09:00 | --weekly mon,wed@09:00 | --once "2026-06-20 15:00") [--terminal "Nome" | --reminder] [--count N] [--until AAAA-MM-DD] [--pre-run "script"] [--no-skip-if-busy] [--no-notify] [--disabled]`
  - No `--command`, `{{output}}` é trocado pela saída do `--pre-run`.
  - `delete` é destrutivo: só quando o usuário pedir.

## Fluxo recomendado

1. `maestro list` para ver a equipe atual.
2. Decida quais papéis faltam; `maestro role list` e, se preciso, `maestro role create`.
3. `maestro recruit` cada membro que falta, com `--role`.
4. Ligue a nota de briefing a quem precisa (`maestro connect "briefing" "Codinome"`).
5. Delegue com `maestro ask` (ou `--batch` para trabalho paralelo), terminando cada tarefa com a linha de ask back: `Quando terminar, me responda com: maestro ask "<seu nome>" "<resultado>"`.
6. Dispense (`maestro dismiss`) quem terminou, se o usuário quiser o canvas limpo.
