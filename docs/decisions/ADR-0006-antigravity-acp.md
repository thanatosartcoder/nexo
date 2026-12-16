# ADR-0006 · Gemini vía Antigravity CLI por ACP

**Estado:** aceptada (2026-12-14)

**Contexto.** El SPEC pide integrar Gemini CLI. Desde el 18 de junio de 2026, Gemini CLI ya no sirve para planes individuales (Google AI Pro/Ultra) y lo reemplaza Antigravity CLI (`agy`). Lo informó el usuario, y en su Mac solo existe `agy` (1.5.17), con sesión iniciada.

**Decisión.** El proveedor `gemini` usa `AntigravityAdapter` sobre `agy acp` (Agent Client Protocol, JSON-RPC por stdio), no `agy -p`:
- Es el único modo que acepta servidores MCP **por sesión**. `-p --settings` rechaza `mcpServers`, y `agy mcp add` tocaría la configuración global del usuario.
- Los permisos llegan como solicitudes y los decide Hub IA: el Context Hub y los archivos del worktree se permiten; la terminal y las rutas externas se niegan.
- Reporta uso por turno con tokens de caché y de razonamiento.

**Consecuencias.**
- Los IDs de modelo de `agy` llevan el esfuerzo (`gemini-4-neon-medium`); el adaptador lo añade.
- "Gemini 4 Argon" no existe como modelo suelto, solo como orquestador. La fila de nivel 3 del router (SPEC §7.2) hay que redefinirla en la Fase 2.
- `agy` termina el turno al rechazar un permiso. El adaptador reanuda con un mensaje de continuación (máximo 2).
- `agy` no reporta costo. El costo equivalente depende de `model_prices`, que todavía no tiene precios de Gemini.
- La cuota real sale de `agy -p /usage`, por grupo de modelos. `agy` también da acceso a Claude Opus/Sonnet con cuota de Google: es una opción para el router en la Fase 2.
