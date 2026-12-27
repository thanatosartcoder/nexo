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

## Local models through OpenCode (Phase 19, Task 1 spike, OpenCode 1.18.33 + Ollama 0.40.19)

- **Injection (plan A works):** `LocalAdapter.run` launches `opencode acp` with `OPENCODE_CONFIG_CONTENT` set by `opencodeConfig(...)` (opencode/adapter.ts). OpenCode accepted the injected provider with no install error:
  `{"permission":{"*":"ask"},"provider":{"nexo-local":{"npm":"@ai-sdk/openai-compatible","name":"Local","options":{"baseURL":"http://localhost:11434/v1"},"models":{"gemma4:e4b":{"name":"gemma4:e4b","tool_call":true}}}}}`
  Every known local model id is injected (live `/models` list, cached list as fallback), each as `{ name, tool_call: true }`. `session/set_model` receives `nexo-local/<id>`. The user's own opencode config is not touched.
- **gemma4:e4b works:** `opencode run -m nexo-local/gemma4:e4b "Append the line 'world' to a.txt, then run: cat a.txt"` ran `echo "world" >> a.txt && cat a.txt` successfully.
- **qwen3:14b does not fit this hardware:** at Ollama's default 4096 context it produced nothing. At 32768 context it timed out after 300 s on prompt prefill (`ProviderHeaderTimeoutError`). This is a model/hardware limit (agent prompts with tool definitions are large), not an injection problem; Task 7 surfaces it.
- **`-np 1` / title request:** OpenCode sends a session-title request before the real prompt, and Ollama serves one request at a time by default, so the title request can delay the first real answer. Slow local models are therefore slower to start than the model alone suggests.
- **Errors:** connection failures (`ECONNREFUSED`, `connection refused`, `fetch failed`, `ProviderHeaderTimeout`) are mapped to `local.unreachable`; the orchestrator then proposes a switch to the next model.
- **API key exposure (known limitation):** when a local api key is set, `opencodeConfig(...)` puts it in `OPENCODE_CONFIG_CONTENT` (`provider.nexo-local.options.apiKey`). That variable is part of the `opencode acp` process environment, and OpenCode passes its environment on to the shell commands the agent runs (`bash` tool). Any command the agent executes in the worktree can therefore read the key (for example `env` or `echo $OPENCODE_CONFIG_CONTENT`), and a command that prints it puts it in the run log. The permission policy still asks before each command, but it does not hide the variable. Keep the local key low-value (a key for a local server only, never a cloud provider key). Hub IA itself only ever sends a mask of the key to the UI.
