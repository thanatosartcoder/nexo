# Antigravity CLI (`agy`): hallazgos verificados

Verificado el 2026-12-14 con **agy 1.5.17** (el servidor ACP se presenta como 1.5.30).

## Por qué Antigravity y no Gemini CLI
Según el usuario (2026-12-14), desde el 18 de junio de 2026 Gemini CLI ya no funciona con planes individuales (Google AI Pro/Ultra) y lo reemplaza Antigravity CLI (`agy`). Confirmado en esta máquina: `agy` está instalado y con sesión iniciada, y `gemini` no existe.

## Modelos (`agy models`)
Los IDs **incluyen el nivel de esfuerzo**:
- `gemini-4-neon-{low,medium,high,xhigh}`
- `gemini-4-carbon-{low,medium,high}` (sin xhigh)
- `gemini-4-hydrogen-{low,medium,high,xhigh}`
- `gemini-pro-orchestrator{,-neon,-argon}`: orquestadores, no se usan como modelo de un paso.
- `claude-opus-5-5-{low,medium,high}` y `claude-sonnet-5-5-{low,medium,high}`: **Claude a través de la suscripción de Google**, con su propia cuota.

**Argon no existe como modelo suelto**, solo como "Orchestrator (Argon)". La fila de nivel 3 de SPEC §7.2 queda pendiente de decidir.

El adaptador expone los modelos base (`gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen`) y les añade el esfuerzo de la ejecución (`medium` por defecto). Si ese nivel no existe para el modelo, usa el más cercano.

## Modo de integración: ACP (`agy acp`), no `-p`
`-p` funciona (con `--output-format stream-json` y `--mode accept-edits`), pero **no admite MCP por ejecución**:
- `--settings '{"mcpServers": …}'` → `unknown setting "mcpServers"`.
- `agy mcp add` escribe en la configuración **global** del usuario (`mcp_config.json`).

Con el Agent Client Protocol (JSON-RPC 2.0 por stdio, una línea JSON por mensaje) sí se puede:

| Mensaje | Uso |
|---|---|
| `initialize {protocolVersion: 1, clientCapabilities}` | Devuelve las capacidades; `_meta.antigravity.turnUsage: true` |
| `session/new {cwd, mcpServers: [{name, command, args, env: [{name, value}]}]}` | **MCP por sesión** → aquí va el Context Hub con `HUB_TASK_ID`/`HUB_MODEL` |
| `session/set_model {sessionId, modelId: "gemini-4-hydrogen-low"}` | Modelo con esfuerzo incluido |
| `session/prompt {sessionId, prompt: [{type: "text", text}]}` | Responde `{stopReason, usage}` al terminar el turno |
| `session/cancel {sessionId}` (notificación) | Cancelar |
| ← `session/update` | `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `usage_update`, `config_option_update`, `session_info_update`, `available_commands_update` |
| ← `session/request_permission {toolCall, options: [{optionId, kind: allow_once \| reject_once}]}` | **Lo responde el orquestador**: `{outcome: {outcome: "selected", optionId}}` |

Detalles observados:
- Las herramientas MCP llegan como `tool_call` con `name: "call_mcp_tool"` y `rawInput: {ServerName, ToolName, Arguments}`, y piden permiso.
- `tool_call.kind` vale `read | edit | execute | …`; `locations[].path` trae rutas absolutas.
- `usage_update._meta.antigravity.turnUsage` es acumulado dentro del turno. El resultado de `session/prompt` trae el `usage` final: `inputTokens` (sin caché), `outputTokens`, `cachedReadTokens`, `cachedWriteTokens`, `thoughtTokens`, `totalTokens`.
- No reporta costo. El costo equivalente sale de `model_prices` (SPEC §8.2).
- `systemPrompt.append` aparece como capacidad, pero sin forma documentada. Las instrucciones del rol van al inicio del prompt.

## Política de permisos (la decide Hub IA)
- `call_mcp_tool` hacia `context-hub` → permitir.
- `read`/`edit` con todas las rutas dentro del worktree → permitir.
- `execute` (shell): `rawInput.CommandLine` trae el comando (verificado en vivo el 2026-12-14). Se decide con la lista de comandos seguros (ADR-0008): `node --test …` se permitió y corrió; `ls -la && pwd` se negó por encadenar, y el agente siguió tras el aviso de continuación.
- Cualquier ruta fuera del worktree → denegar.

### ⚠ Rechazar un permiso termina el turno
Verificado: al responder `reject_once`, `agy` marca la herramienta como `failed` y le dice al modelo "Proceed without performing this action", pero **`session/prompt` termina con `end_turn`** sin que el agente siga. Claude Code, en cambio, devuelve el error y continúa.

Por eso, si el turno termina después de una denegación sin que el agente haya escrito nada más, el adaptador envía en la misma sesión un mensaje de continuación que explica la política (máximo 2 veces). El uso de todos los turnos se suma en un solo evento `usage`. Verificado en ejecución real: tras la continuación, Gemini completó la tarea.

El mensaje de rechazo dice "unsandboxed", así que `--sandbox` probablemente permite comandos confinados sin preguntar. Se evaluará en la Fase 3.

## Modos de sesión
`session/new` devuelve `modes`: `default`, `accept-edits`, `auto` y `plan`. Hub IA se queda en `default` y responde cada permiso con su propia política. El modo `plan` podría servir para el rol *planner* (Fase 2).

## Cuota: `agy -p "/usage" --output-format json`
`command.data.groups[]` trae los grupos "Gemini Models" y "Claude and GPT models", cada uno con dos `buckets` (`window: "5h" | "weekly"`, `remaining_fraction`, `reset_time`). Es **cuota por grupo**: se guarda como `provider = gemini`, `model = '*'`, con uso = 1 − `remaining_fraction`. El grupo de terceros (Claude vía Google) se registrará en la Fase 2, cuando el router lo use.

## Fixtures
- `fixtures/acp-edit.jsonl`: sintético con las formas reales (mensajes por partes, MCP, edición, permiso y usage).
- `fixtures/acp-stall.jsonl`: turno cortado por una denegación y continuación.
- `fixtures/agy-usage.json`: salida real de `/usage` (solo cuotas y horas de reinicio).
