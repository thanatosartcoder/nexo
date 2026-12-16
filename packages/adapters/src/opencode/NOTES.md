# OpenCode (`opencode acp`), verificado el 2026-12-14 con opencode 1.18.33

- **Protocolo:** el mismo ACP que Antigravity (`initialize` → `session/new` con `mcpServers` → `session/set_model` → `session/prompt`). El loop está compartido en `acp/agent.ts`.
- **Modelos:**
  - Ids `proveedor/modelo` (por ejemplo `minimax-coding-plan/MiniMax-M3`, `opencode/deepseek-v4.1-flash-free`).
  - `opencode models` los lista: solo los proveedores con sesión (`opencode providers login`), más Zen y Go.
  - `session/set_model` acepta el id tal cual.
- **Permisos:**
  - **Por defecto OpenCode no pide permiso para nada:** ejecuta `bash` y escribe archivos directamente (fixture grabado en vivo). Por eso Hub IA le pasa `OPENCODE_CONFIG_CONTENT={"permission":{"*":"ask"}}`. Así todo pasa por `session/request_permission` y se aplica la misma política que con Antigravity. La config del usuario no se toca.
  - **Comandos:** `kind: "execute"`, con el comando en `rawInput.command` (y `cwd` en el `tool_call` previo).
  - **Ediciones:** `kind: "edit"`, con `locations[].path`. Tras aprobarlas, OpenCode envía `fs/write_text_file` aunque el cliente declare `writeTextFile: false`. El archivo lo escribe OpenCode igualmente y basta con responder `null`.
  - **MCP:** `kind: "other"`, con título `<servidor>_<herramienta>` (por ejemplo `context-hub_write_handoff`). Solo se permite `context-hub_*`. Las demás herramientas `other` (skills, todo, subagentes) se niegan, igual que `fetch` (webfetch).
- **Uso:**
  - `session/prompt` devuelve `usage` con `inputTokens`, `outputTokens`, `thoughtTokens` y `cachedReadTokens`.
  - `session/update` `usage_update` trae `cost: {amount, currency}`, el costo real de la sesión. Se reporta como `costUsd`.
- **Cuota:** no hay ventanas de cuota; se paga por uso (o es gratis en Zen).
