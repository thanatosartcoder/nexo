# Fase 22: Lumi atenta, errores a un agente y modo automático

**Estado:** el usuario aprobó el diseño el 2026-12-27 («si me gusta»). Decisiones del usuario:
- Lo sencillo se dice con reglas, sin modelo.
- Los errores se pueden mandar a un agente.
- El modo automático es configurable y se para antes de tocar el PR (opción «Arregla y te pide aprobar»).
- Los cuatro tipos de error entran: CI fallido, tarea fallida, tests fallidos y conflictos de merge.

**Rama:** `feat/phase-22-lumi-aware`, que parte de `feat/phase-21-brand-knot` (PR #7).

## 1. Objetivo
Lumi deja de ser decorativa:
1. Dice en una frase lo importante de la pantalla en la que estás.
2. Cuando hay un error, ofrece «Mandar a un agente».
3. Con el modo automático, manda el agente ella sola, siempre dentro de límites y sin tocar nunca el PR ni hacer merge por su cuenta.

## 2. Frases por pantalla (solo escritorio, sin modelo)
- Una función pura `screenSummary(section, snapshot) → Summary | undefined`, con `Summary = { key: string; text: UiText; mood; target?; action?; level: 'error' | 'info' | 'detail' }`.
- Frases por sección. Los textos exactos van por i18n, en es y en, con plurales:

| Sección | Situación | Frase de Lumi | Nivel |
|---|---|---|---|
| `prs` | hay PRs con CI en rojo | «Falló CI en #N» o «N PRs con CI en rojo», con la acción «Mandar a un agente» si es uno solo | error |
| `prs` | hay PRs con conflictos | «#N tiene conflictos con su rama base», con la acción | error |
| `prs` | hay PRs listos para merge (aprobados, checks en verde, `mergeable` igual a `MERGEABLE`) | «#N está listo, puedes mergear» o «N PRs listos para merge» | info |
| `tasks` | hay tareas en `review` | «N tareas esperan tu aprobación» | info |
| `tasks` | la última ejecución de una tarea falló y la tarea volvió a `todo` | «La tarea X falló», con la acción | error |
| `quotas` | un proveedor supera el 80 % semanal | «Claude va al 85 % esta semana» | info |
| `workflows` | hay un flujo en marcha | «El flujo X va por el paso n de m» | detail |
| `workflows` | un flujo espera aprobación | «El flujo X espera tu aprobación» | info |
| `map` | hay impacto activo | «Este cambio toca N módulos» | detail |

- **Cuándo habla:**
  - Al entrar en una sección.
  - Cuando cambia la `key` del resumen mientras estás en ella. La `key` codifica el contenido, por ejemplo `prs:ci:1327`.
  - **Nunca repite** una `key` ya dicha en la sesión. Se guarda un `Set` en memoria; no hace falta persistirlo.
- **Cuánto habla:** lo decide el ajuste `lumiChatter`:
  - `quiet`: solo errores.
  - `normal` (por defecto): errores e info.
  - `chatty`: todo.
- **Cuándo no habla:**
  - Si la mascota está desactivada.
  - Si ya hay una burbuja de error del mismo objeto en la cola.
- **Dónde vive:** la burbuja usa la cola existente (`lumiBubbles.ts`), con un kind nuevo `'screen'`. Es desalojable y el usuario no puede filtrarlo con las preferencias de notificaciones. Se puede silenciar con `quiet`.

## 3. Burbujas de error con acción
- `LumiBubble` gana `action?: { kind: 'fix'; fix: FixRef }`. La burbuja muestra un botón secundario «Mandar a un agente» que envía `automation.fix`.
  - Hacer clic en el resto de la burbuja sigue abriendo el objetivo.
  - El botón no cierra la burbuja hasta que llega el `automation.result`. Entonces la burbuja se cambia por «Agente en camino» o por el error.
- **Errores que generan burbuja con acción** (además del resumen por pantalla):
  - **CI:** ya existe la burbuja de CI recién fallido (`pr.listed`); se le añade la acción.
  - **Tarea fallida:** `run.finished` con `ok:false` en una tarea cuyo estado pasa a `todo`. No cuenta si la ejecución fue cancelada.
  - **Tests fallidos:** el aviso `tests.failed` pasa a llevar `taskId` (§5).
  - **Conflictos:**
    - en un PR, cuando `mergeable` pasa a `CONFLICTING`;
    - en una tarea, cuando falla el merge con `git.mergeConflicts`.

## 4. Comando único `automation.fix`
- En shared: `FixRef = { kind: 'ci'; pr: number; runId?: number } | { kind: 'taskFailed'; taskId: string } | { kind: 'testsFailed'; taskId: string } | { kind: 'conflict'; pr: number } | { kind: 'conflict'; taskId: string }`.
- Comando `automation.fix { fix: FixRef }` (siempre manual: el cliente no puede marcarlo `auto`; solo el modo automático del core lanza con `auto`). El core responde con `automation.result { fix, ok, taskId?, reason?: 'duplicate' | 'error', message?, auto? }`. El tope diario y la cuota son del modo automático y salen en `automation.skipped`.
- **Qué hace cada tipo.** Todos se paran en `review` («En revisión»), que es el punto de aprobación. **Nunca** hacen push, merge ni comentan en GitHub.
  - `ci`: reutiliza `handlePrFixCi`.
  - `taskFailed`: llama a `startRun` sobre la misma tarea con un prompt (`AGENT.retryFailedTask`) que incluye `run.error` y la cola de la salida anterior, recortada a 8000 caracteres.
  - `testsFailed`: llama a `startRun` sobre la misma tarea con un prompt (`AGENT.fixTests`) que incluye la cola de `test_runs.tail` y el comando de test.
  - `conflict` con `taskId`: usa `task.resolveConflicts` con la nueva opción `autoMerge: false`, de modo que al acabar bien queda en `review` sin hacer merge.
  - `conflict` con `pr`:
    1. Llama a `ensurePrTask`.
    2. Hace un merge inverso de la rama base en el worktree.
    3. Lanza el implementador con `AGENT.resolvePrConflicts`.
    4. Termina en `review`. No hay push.
- **De-duplicación** (también para el modo manual):
  - Cada error tiene una clave estable (`errorKey`):
    - `ci:<pr>:<headSha|runId>`
    - `task:<taskId>:<runId>`
    - `tests:<taskId>:<runId>`
    - `conflict:pr:<pr>:<headSha>`
    - `conflict:task:<taskId>`
  - Una tabla nueva `automation_jobs(error_key TEXT PRIMARY KEY, task_id, auto INTEGER, created_at)` en la base del repo.
  - Si ya existe un job para esa clave y su tarea tiene un run en curso o está en `review`, se responde `duplicate` con el `taskId` existente. Excepción: un conflicto de tarea (`conflict:task:<taskId>`) solo bloquea mientras su run está en curso, porque una tarea que se está mergeando siempre está en `review` y un conflicto posterior debe poder enviarse.
  - `auto` es pegajoso: un reenvío manual de la misma clave nunca borra el registro automático.

## 5. Ajustes y modo automático (core)
- `HubSettings` gana:
  - `automation?: { enabled: boolean; kinds: { ci: boolean; taskFailed: boolean; testsFailed: boolean; conflicts: boolean }; dailyCap: number; scope: 'mine' | 'all' }`. Valores por defecto: `enabled: false`, todos los `kinds` a `true`, `dailyCap: 3`, `scope: 'mine'`.
  - `lumiChatter?: 'quiet' | 'normal' | 'chatty'`, con `normal` por defecto.
  - `updateSettings` hace un merge profundo de `automation` y de `automation.kinds`.
- El aviso `tests.failed` pasa a llevar `taskId` y `runId`. Es compatible hacia atrás: el escritorio los usa si vienen.
- La resolución de conflictos de tarea gana `{ autoMerge?: boolean }`. Por defecto es `true`, que es el comportamiento actual.
- **`AutomationService`** (core, archivo nuevo):
  - **Sondeo de PRs siempre activo.** Con `automation.enabled` y `ci` o `conflicts` activos, sondea los PRs abiertos cada `cfg.prPollMs` (120 s). Reutiliza `refreshPrList('open', true)` o el servicio de panel. Si está desactivado, no hay sondeo extra.
  - **Disparadores:**
    - un check recién fallido;
    - un PR que pasa a `CONFLICTING`, con línea base en el primer sondeo para no disparar con lo que ya existía;
    - una ejecución fallida que no fue cancelada;
    - `tests.failed`;
    - un merge de tarea con conflicto.
  - **Antes de lanzar comprueba**, en este orden:
    1. que el tipo esté activo;
    2. el alcance: con `mine`, solo PRs cuyo `author` sea `viewerLogin`; las tareas siempre cuentan;
    3. la de-duplicación;
    4. el límite diario, con la clave de ajuste `automation_day = { date: 'YYYY-MM-DD' local, count }` en el repo;
    5. la cuota, con `routing.hasQuota(provider, { auto: true })`.

    Después llama a la misma ruta que `automation.fix` con `auto: true`.
  - **Avisos al escritorio:**
    - `automation.launched { fix, taskId }`: Lumi dice «Falló CI en #1327, ya mandé un agente a mirarlo».
    - `automation.capReached { cap }`: una vez al día.
    - `automation.skipped { fix, reason }`: sin burbuja, solo para el historial y los tests.
  - **Bucles:** una tarea creada o relanzada por la automatización que vuelve a fallar **no** se relanza sola. La clave del run cambia, pero si el `taskId` ya tiene un job automático de cualquier tipo (p. ej. un arreglo de CI automático cuyo run falla y dispara `taskFailed`) se marca `skipped` con `reason: 'loop'`. Solo aplica a los tipos de tarea; los tipos de PR no tienen esta protección. Así se evitan bucles.

## 6. Ajustes en el escritorio
- Una sección nueva **«Lumi y automatización»** (`id: 'lumi'`), la 8.ª de Ajustes, con:
  - cuánto habla Lumi: Poco, Normal o Mucho;
  - el interruptor del modo automático, con una explicación de una línea: «Lumi manda un agente cuando algo falla. El agente se para en «En revisión»; nunca sube ni mergea solo.»;
  - un interruptor por tipo de error;
  - el límite diario, con un número de 1 a 20;
  - el alcance: Solo mis PRs o Todos.
- Se guarda con `settings.update`, enviando siempre el objeto `automation` completo.

## 7. Restricciones
- **CSS:** la hoja global debe quedarse en 90 000 B o menos (hoy son 89 788 B). No se añaden clases de Tailwind nuevas; Tailwind escanea todos los strings, comentarios incluidos. Solo se usan clases existentes o estilos en línea.
- **JS de arranque:** index más `Lumi-*.js` no pasa de 168 500 B (hoy son 138 990 B). La sección nueva de Ajustes va en un chunk perezoso, como las demás.
- **Rendimiento:** selectores de Zustand estables, sin timers en reposo y animando solo `transform` y `opacity`.
- **Textos:** todo texto visible va por i18n en es y en. `check-i18n` debe dar 0. Los textos de prompts para agentes viven en el core (`agent-text.ts`), en inglés.
- **Datos que no se tocan:** `~/.hub-ia`, `.hub/` de repos reales y ramas `hub/*`. Los tests usan bases en memoria y repos temporales.
- **Nada de efectos en GitHub por automatización:** ni push, ni comentarios, ni merge.

## 8. Pruebas
- **Core:**
  - `automation.fix` para los cinco casos, con un gh falso y repos temporales;
  - de-duplicación;
  - límite diario;
  - cambio de día;
  - alcance `mine`;
  - protección contra bucles;
  - `autoMerge: false`;
  - `tests.failed` con `taskId`;
  - el sondeo solo cuando el modo automático está activo;
  - la línea base de conflictos.
- **Escritorio:**
  - tabla de verdad de `screenSummary`;
  - filtro por `lumiChatter`;
  - que una `key` no se repite;
  - render de la burbuja con acción;
  - que la acción envía `automation.fix`;
  - que la sección de Ajustes envía el objeto completo.

## 11. Notas de implementación
(Se completan al cerrar la fase.)
