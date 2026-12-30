# ADR-0008 · Comandos seguros para los agentes

**Estado:** aceptada (2026-12-14). Cierra lo que ADR-0005 dejó para la Fase 3.

**Contexto.** El paso Tester necesita ejecutar los tests y el Reviewer quiere ver `git diff`. Hasta ahora toda la terminal estaba negada, y en la prueba en vivo Gemini Carbon intentó `ls -la && find …` y fue rechazado.

**Decisión.** Una lista de prefijos permitidos, editable en Ajustes · Comandos permitidos. Por defecto incluye:
- tests, typecheck y lint de los stacks comunes (`pnpm test`, `npx tsc`, `pytest`, `cargo test`, `go test`…);
- git de solo lectura (`status`, `diff`, `log`, `show`);
- `ls`, `pwd`, `cat`, `head`, `tail` y `wc`.

Siempre se niega:
- encadenar, canalizar, redirigir o sustituir (`; && || | < > $( ) ${ } \``, saltos de línea);
- banderas que escriben o borran (`-exec`, `-delete`, `--force`, `--hard`, `-f/--follow`, `--watch`, `--write`, `--fix`, `-u`…);
- rutas fuera del worktree, también entre comillas, con escapes o pegadas a una opción (`--project=/x`);
- argumentos que la terminal cambiaría antes de ejecutar (`~`, `$HOME`, `{a,b}`, `.*/`), porque su ruta real no se puede comprobar;
- un `Cwd` fuera del worktree.

Los prefijos se comparan palabra por palabra: `pnpm test` no habilita `pnpm testx`.

**Cómo se aplica en cada CLI.**
- **Antigravity (`agy acp`):** cada `session/request_permission` de tipo `execute` trae `rawInput.CommandLine`. Hub IA decide con `commandVerdict` y, si niega, el motivo aparece en la terminal y el agente recibe el aviso de continuación (ADR-0006).
- **Claude Code:** `--allowedTools "Bash(<prefijo>)" "Bash(<prefijo> *)"` (sintaxis verificada en `claude --help` 2.1.346). Con `--permission-prompts none`, lo demás se niega. Los lectores de archivos (`cat`, `ls`…) no se pasan: Claude tiene sus propias herramientas Read/Glob/Grep, confinadas al directorio de trabajo.

**Consecuencias.**
- Un comando de test puede ejecutar código del repo. Es el mismo código que el agente acaba de escribir, y corre en el worktree aislado; aun así, por eso la lista no incluye instaladores de paquetes (`npm install`) ni red (`curl`).
- Quien quiera más (por ejemplo `pnpm build`) lo añade en Ajustes.
- `agy --sandbox` sigue sin evaluarse: no está documentado qué confina.
