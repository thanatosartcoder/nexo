# ADR-0015 · Disparador `pull_request`

## Contexto
La spec (§9.3) incluye `pull_request` entre los disparadores de un flujo. Hub IA es local-first: no tiene un servidor que reciba webhooks de GitHub.

## Decisión
- **Detección:** cada 2 minutos, si algún flujo válido tiene disparador `pull_request`, el núcleo ejecuta `gh pr list --state open --json …` en el repo. Es el CLI oficial con la sesión del usuario: Hub IA no lee su token.
- **Opciones del disparador:**
  - `base`: solo PR hacia esa rama.
  - `drafts: true`: incluye los borradores.
  - Si varios flujos aceptan el mismo PR, gana el primero por nombre.
- **Primera lectura:** solo anota los PR ya abiertos. Activar el disparador no lanza una ráfaga de ejecuciones ni gasta cuota con PR viejos.
- **Cada PR nuevo:**
  - Se trae con `git fetch origin pull/<n>/head:refs/hub/pr/<n>`. Si eso falla, se usa la rama local del mismo nombre.
  - Se crea la tarea «PR #n: título». Su worktree arranca en el código del PR y su descripción incluye el enlace y el commit desde el que comparar (`git diff <merge-base>`, que está en la lista de comandos seguros).
  - Se aplica el flujo.
  - Cada PR dispara una sola vez (tabla `pull_requests`, migración 8). Los commits nuevos en un PR ya visto no vuelven a dispararlo.
- **Nada se publica en GitHub.** Los resultados quedan en Hub IA. Comentar en el PR sería publicar en nombre del usuario, y eso no se hace sin pedírselo.
- **Si `gh` falla** (no instalado, sin sesión, sin remoto en GitHub), se avisa una vez.

## Consecuencias
- Funciona sin abrir puertos ni configurar webhooks. Un PR tarda hasta 2 minutos en detectarse.
- Fusionar desde Hub IA una tarea de PR fusiona el código del PR en tu rama local. Para revisar basta con ver el resultado y el diff.
