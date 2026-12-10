# Roadmap

## Backlog

- [ ] **R-015** Floating chats overlay: inline replies and placement refinement
      priority: medium · status: planned · added: 2026-11-23
      O overlay de chats flutuantes entrega nesta versão as bolinhas com anel de status, ping, arco de running, prévia de mensagem, balão de aguardando resposta, tooltip, peles nativas e as seis posições. O clique abre o Paseo no chat. Falta responder dentro do overlay usando a mesma interface de chat, incluindo respostas rápidas de pergunta e permissão quando o SDK as expuser. Também ficam para depois o reposicionamento por arraste, a escolha de monitor em multi-display, o agrupamento de chats de vários hosts, a animação de reordenação e o equivalente fora do desktop.
  - Responder em um chat sem sair do overlay, reaproveitando a interface de chat do Paseo.
  - Respostas rápidas para perguntas e pedidos de permissão no balão de aguardando resposta.
  - Arrastar a tira para reposicionar, com persistência da posição.
  - Escolher o monitor em configurações multi-display.
  - Agrupar chats de vários hosts em uma única tira.

- [ ] **R-014** Reap idle and orphaned opencode runtime processes
      priority: high · status: planned · added: 2026-11-20
      Paseo leaves spawned opencode runtimes behind. A sample found 15 `opencode serve --hostname 127.0.0.1 --port 0` processes under the daemon node runner, using 5,115 MB working set and 7,878 MB private bytes with 170 s of accumulated CPU, plus 18 `browse` MCP pairs. They sit idle after their turn ends and are not tied to the lifetime of the owning session, so they accumulate and can be orphaned when a parent exits. Bind each spawned runtime to its session or agent, terminate the whole process tree when that owner ends or is archived, and sweep periodically for runtimes whose owner no longer exists. See [docs/daemon-startup-performance.md](docs/daemon-startup-performance.md).

  #### Diagnóstico (2026-11-25, daemon 0.17.0-beta.1 nesta máquina)

  Por que os órfãos não são mortos no restart:

  - `reapStale()` roda uma única vez no bootstrap, em background (`reconcileManagedProcessLedger` em `bootstrap.ts`), e nunca mais durante a vida do daemon. Não existe varredura periódica.
  - No Windows, `SystemManagedProcessTable.inspect()` cria um `powershell.exe` novo por PID para `Get-CimInstance`. Sob a pressão de memória causada pelos próprios órfãos, o CIM falha com `0x80041006 ResourceBusy / Memória insuficiente`, `0x80004005` na inicialização do CLR e `0x800705af` (erro interno). O `daemon.log` mostra `terminated: 0` em todas as reconciliações: o reaper só remove registros de PIDs já mortos (`dead`) e nunca encerra um processo vivo.
  - Quando `inspect()` retorna `error`, `reapStale()` mantém o registro deliberadamente ("leaving record for next reconcile"). Isso fecha um ciclo vicioso: mais órfãos, mais pressão de memória, mais falhas de CIM, menos reaps.
  - O kill do reaper usa `createPidTarget()` (`process.kill(pid)`), que encerra apenas o PID, não a árvore. O wrapper `cmd.exe` e seus filhos `node.exe` sobrevivem. O caminho normal do `OpenCodeServerManager` usa `terminateWithTreeKill`, mas o reaper não usa.
  - Arquivos `.tmp` de escritas atômicas interrompidas se acumulam em `runtime/managed-processes/` para sempre. `readEntries()` lê somente `.json`.

  Por que os processos sem uso não são mortos:

  - `createIdleRuntimeCleanup()` recebe só `agentManager.getRuntimeCleanupCandidates()`, ou seja, sessões de agente com `sessionId`. Os servidores `opencode serve` são compartilhados por `refCount` no `OpenCodeServerManager` e não são candidatos, então o cleanup ocioso nunca os enxerga (`if (!runtime.sessionId) continue`).
  - O servidor auxiliar só mora em `retiredServers` e é morto por `cleanupRetiredServers()` quando `refCount === 0`, ou na rotação e no shutdown do daemon. Não há timer de ociosidade. Uma lease nunca liberada, por agente arquivado, sessão fechada sem release ou rotação com `refCount > 0`, mantém o processo vivo indefinidamente.
  - Mesmo para sessões candidatas, `canStopRuntime()` do OpenCode veta a coleta se `client.session.active()` retornar qualquer execução no servidor inteiro, inclusive de outra sessão, ou se houver itens na `inbox`, sessões filhas ou shells em execução. Versões antigas sem inventário de shells ficam residentes.
  - Os pares `browse` MCP (supergateway) aparecem como filhos de `browse-bridge.cmd`, fora do ledger de processos gerenciados. Nem o reaper nem o cleanup ocioso podem alcançá-los.

  #### Itens de investigação e correção

  - Instrumentar o reaper para distinguir `dead`, `mismatched`, `error` e `terminated` por dono, com contagem de órfãos vivos que sobraram após cada varredura, e confirmar que `terminated` deixa de ser zero.
  - Substituir a inspeção Windows de um PowerShell por PID por uma consulta CIM em lote, com fallback que não dependa de WMI quando o CIM falhar, para quebra do ciclo vicioso.
  - Tornar a varredura de órfãos periódica, não só de bootstrap, e usar tree kill no reaper, incluindo o wrapper `cmd.exe` e os filhos MCP.
  - Dar ao cleanup ocioso visibilidade dos servidores auxiliares compartilhados, com prazo de ociosidade baseado no `refCount` efetivo, sem encerrar servidor com sessão ativa.
  - Remover registros `.tmp` órfãos e tornar a gravação do ledger resiliente a interrupção.
  - Incluir os processos `browse` MCP no ledger ou encerrá-los pela árvore do processo dono.
  - Every spawned runtime records its owner, and a tree kill runs when the owner ends, crashes, or is archived.
  - A periodic sweep removes runtimes whose owner is gone, including the `cmd.exe` wrapper on Windows and `browse` MCP children.
  - Reaping never touches a runtime that belongs to an active chat or a running turn.
  - The daemon reports the live runtime count and their total memory, and caps how many idle runtimes may remain.
  - No orphaned child processes remain after a runtime is reaped.

- [ ] **R-013** Bound timeline items in memory, prioritize active chats
      priority: high · status: planned · added: 2026-11-19
      Daemon RSS reached 1,012 MiB with 21,737 timeline items across 13 agents, one agent holding 6,628 items. Connection count stayed at 19, so memory growth follows accumulated timelines rather than client count. Cap the number of timeline items kept in memory per agent and in total. Keep full recent history for chats that are running or have an active foreground turn, and trim inactive chats first. The persisted timeline rows already hold the full history, so hydrate older chats from disk when the user opens them instead of keeping everything resident.
  - A hard cap limits in-memory timeline items per agent and across the daemon, independent of how many agents exist.
  - Chats that are running or have an active foreground turn keep their recent items; inactive chats are trimmed first.
  - Opening an older chat still shows its full history, loaded from persistence on demand.
  - Trimming does not drop new items, break streaming, or change what the client sees for an active chat.
  - Peak RSS and timeline item counts are observable, so the effect of the cap can be measured. See [docs/daemon-startup-performance.md](docs/daemon-startup-performance.md).

- [ ] **R-012** Startup initialization metric for the daemon
      priority: high · status: planned · added: 2026-11-19
      Startup is where the daemon spends most CPU. It reaches "listening" in about 0.5 s but only settles after 4 to 9 s of reconciliation, provider probing and speech setup, with repeated failures. There is no metric for that window. Emit one startup record with time to bootstrap complete, time to listening, time to full initialization, CPU user and system time, peak RSS, and a breakdown by phase. Base it on the `elapsed` bootstrap logs and the `ws_runtime_metrics` payload. See [docs/daemon-startup-performance.md](docs/daemon-startup-performance.md) for the measurements.
  - One startup record per daemon launch, visible in `daemon.log` and usable as a regression baseline.
  - The record separates time to listening from time to full initialization, so a fast listen cannot hide slow background work.
  - CPU is split into user and system time, since file inventory shows up mostly as system time.
  - Peak RSS and the observer file count are included, so growth in watched trees is visible.
  - Agent and timeline item counts are included, since daemon memory grows with accumulated timelines.

- [ ] **R-011** Apply workflow mode changes to a live runtime
      priority: high · status: planned · added: 2026-10-30
      Today the workflow prompt is composed at launch, so switching Agent, Ask, Debug, or Multitask only changes behavior after the runtime reloads. Evaluate a per-turn preamble like the /goal preamble, an optional AgentSession.setDaemonAppendSystemPrompt hook for providers that recompose each turn, or a controlled reload. Prefer the preamble: it works for every provider and does not interrupt the current turn.
  - Switching the workflow mode in a live chat changes the instructions the next turn receives, without reloading the runtime or losing the conversation.

## Done

- [x] **R-001** Workflow modes (Ask, Debug, Multitask) as a daemon-level axis
      priority: medium · status: done · done: 2026-10-30
- [x] **R-002** Speech model download on Windows fails with tar exit code 1
      priority: high · status: done · done: 2026-10-29
      Background download of parakeet and kokoro models failed because extraction spawned the system tar. Fixed by decompressing and untarring in-process with tar.x and unbzip2.
- [x] **R-003** Workflow mode control and runtime switch RPC
      priority: high · status: done · done: 2026-10-30
      The composer shows Agent, Ask, Debug, and Multitask with their colors. Switching a live chat calls agent.workflow_mode.set.request, persists workflowModeId, and updates the snapshot.
- [x] **R-004** Tailscale access for every dev launcher
      priority: medium · status: done · done: 2026-10-30
      The daemon, Expo, desktop dev, and website bind 0.0.0.0 and print the tailnet URL. Desktop dev now matches the other launchers.
- [x] **R-005** Cursor IDE chat import
      priority: high · status: done · done: 2026-10-30
      Import Cursor chats from the import sheet, with reader, model map, timeline conversion, and a dedicated import RPC.
- [x] **R-006** Promote an agent tab to a workspace
      priority: medium · status: done · done: 2026-10-30
      A chat tab can become its own workspace without losing its timeline or ownership.
- [x] **R-007** Command Code over ACP with a usage source
      priority: medium · status: done · done: 2026-10-29
      Command Code runs as an ACP provider and reports usage through its own source.
- [x] **R-008** Hub automations and local daemon connection from desktop
      priority: high · status: done · done: 2026-10-29
      The desktop app embeds Hub automations and connects the local daemon with a one-time enrollment token.
- [x] **R-009** Provider usage pressure index
      priority: medium · status: done · done: 2026-10-29
      Usage windows from multiple providers combine into one pressure index.
- [x] **R-010** ACP providers fail fast when unresponsive
      priority: medium · status: done · done: 2026-10-30
      A provider that never answers now fails the turn instead of hanging.
