# Claude Code: flags reales

Verificado con `claude --help` y una ejecución real el 2026-12-14, con **Claude Code 2.1.346**.

## Invocación headless

```bash
claude -p "<prompt>" \
  --model <alias|id>                # 'haiku' | 'sonnet' | 'opus' o el id completo (claude-sonnet-5-5)
  --output-format stream-json       # JSON por línea; requiere --print
  --verbose                         # necesario para que stream-json emita los mensajes intermedios
  --mcp-config <archivo.json>       # acepta archivos o cadenas JSON
  --strict-mcp-config               # solo nuestros MCP (el Context Hub), ignora los del usuario
  --allowedTools mcp__context-hub   # IMPRESCINDIBLE: sin esto, write_handoff/save_decision se niegan (ver abajo)
  --permission-mode acceptEdits     # dentro del worktree; choices: acceptEdits|auto|bypassPermissions|manual|dontAsk|plan
  --permission-prompts none         # nada interactivo: lo que pediría permiso se niega
  --effort low|medium|high          # también existen xhigh y max
  --append-system-prompt <texto>    # instrucciones del rol / arranque de handoff
  --no-session-persistence          # opcional
```

Otros flags útiles:
- `--fallback-model` hace un fallback dentro de Claude; el cambio entre proveedores lo gestiona Hub IA.
- `--max-budget-usd` corta por dólares. Solo aplica a API keys; con la suscripción no lo usamos.
- `--json-schema` sirve para salida estructurada (lo usará el clasificador del router).
- `--session-id` / `--resume` permiten continuar una sesión del mismo proveedor.

**Nunca** usar `--bare` con la suscripción: en ese modo no lee OAuth y exigiría una API key. No reutilizamos tokens (SPEC §2.1).

## Formato del stream (una línea JSON por evento)

| `type` / `subtype` | Contenido relevante | Mapeo a `AdapterEvent` |
|---|---|---|
| `system` / `hook_started`, `hook_response` | Hooks del usuario | se ignoran |
| `system` / `init` | `model`, `session_id`, `tools`, `mcp_servers`, `claude_code_version` | `session` (nuevo, informativo) |
| `assistant` | `message.content[]`: `text`, `tool_use{name,input}`, `thinking`; `message.usage` | `text`, `tool`, `file_changed` (Edit/Write/MultiEdit/NotebookEdit → `input.file_path`) |
| `user` | `tool_result` | se ignora (salvo errores) |
| `rate_limit_event` | `rate_limit_info.status` (`allowed`…), `unifiedWindows.five_hour/seven_day.{utilization 0–1, resetsAt epoch s}` | `quota_hint` ×2. Si `status === 'rejected'`, el resultado se marca como `quotaExhausted` |
| `result` | `subtype` (`success`/`error_*`), `is_error`, `result`, `usage` (input, output, cache_read, cache_creation, `output_tokens_details.thinking_tokens`), `total_cost_usd`, `modelUsage`, `num_turns` | `usage` + `done` |

**Importante:**
- La cuota que reporta el CLI es **de la cuenta** (ventanas unificadas), no por modelo. En `quota_windows` se guarda con `model = '*'`.
- `total_cost_usd` ya es el costo equivalente a precio de API (`costBasis: "list"`). Se usa directamente y `model_prices` queda como respaldo para otros proveedores.
- El `usage` final del `result` es el acumulado. Los `usage` de cada `assistant` son por petición. Para no contar doble, solo se registra el del `result`.

## Permisos (verificado en ejecución real)
Con `--permission-prompts none` y `acceptEdits`, Claude Code **niega** las herramientas MCP que escriben, porque no hay nadie que las apruebe. `get_project_context` sí pasa: se trata como lectura. Por eso se pasa `--allowedTools mcp__context-hub`, que autoriza todas las herramientas del servidor. Lo mismo aplica a `Bash`: por ahora queda denegado. Habilitar comandos seguros (tests, lint) es trabajo de la Fase 3 (opciones del flujo).

Los errores de herramientas llegan como `user` → `tool_result` con `is_error: true`. El parser los muestra en la terminal.

## Sin verificar todavía
- El formato exacto cuando se alcanza el límite. Se asume `rate_limit_event.status === 'rejected'` o `result.is_error` con un texto que mencione el límite. Hay que confirmarlo la primera vez que ocurra y grabar el fixture.

## Fixtures
- `fixtures/claude-simple.jsonl`: ejecución real (Haiku, "ok"), sin datos personales.
- `fixtures/claude-edit.jsonl`: sintético, con `tool_use` Edit/Write y texto en varias partes.
- `fixtures/claude-limit.jsonl`: sintético, con el límite alcanzado (formato asumido, ver arriba).

## Uso adicional (overage), verificado el 2026-12-14
Con la ventana de 5 h al 100 %, `rate_limit_event` trae `status: "rejected"`, `isUsingOverage: true` y `overageStatus: "allowed"`. La ejecución **sigue y termina bien**, pero se cobra como uso adicional. El parser emite `quota_hint` con `overage: true` y no marca `quotaExhausted`. Ver ADR-0007. Fixture: `fixtures/claude-overage.jsonl`.

## Cuota fuera de las ejecuciones (2026-12-14)
`readQuota()` lee `~/.hub/claude-usage.json`, el archivo que escribe la barra de estado de Hub IA (ADR-0011). No lanza el CLI ni hace peticiones. Las ventanas vencidas se descartan.
