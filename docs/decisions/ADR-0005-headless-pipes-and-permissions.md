# ADR-0005 · CLIs headless por pipes, permisos explícitos y SQLite nativo de Node

**Estado:** aceptada (2026-12-14)

1. **Pipes, no PTY, en ejecuciones headless.** Con `-p --output-format stream-json` el CLI emite JSON por línea. Un PTY mezclaría códigos de control y no aporta nada. Si algún día hay sesiones interactivas, ahí sí se usará PTY.
2. **Permisos explícitos.** Las ejecuciones usan `--permission-mode acceptEdits --permission-prompts none` dentro del worktree de la tarea. Lo verificamos en ejecución real: sin `--allowedTools mcp__context-hub`, las herramientas MCP que escriben (`write_handoff`, `save_decision`) **se niegan en silencio**. Por eso se autorizan explícitamente, y el parser muestra en la terminal los `tool_result` con error. `Bash` sigue denegado; habilitar comandos seguros es trabajo de la Fase 3.
3. **Un worktree por tarea**, no por ejecución: al pasar la posta, el siguiente agente continúa sobre los mismos archivos. `.hub/` se excluye en `.git/info/exclude`, así que no ensucia el repo del usuario.
4. **`node:sqlite` en vez de better-sqlite3.** Node 26 trae SQLite 3.54 con FTS5 y carga de extensiones (sqlite-vec). No hay que compilar módulos nativos.
5. **Cuota real.** Claude Code emite `rate_limit_event` con la utilización de las ventanas de 5 h y 7 d **de la cuenta**. Se guarda con `model = '*'` y `source = 'cli'`, sin estimar.
