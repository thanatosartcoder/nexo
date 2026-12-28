# Plan: Fase 22, Lumi atenta, errores a un agente y modo automático

> **Para agentes:** usa subagent-driven-development. Los pasos llevan casillas.

**Objetivo:**
- Lumi dice lo importante de cada pantalla.
- Los errores se pueden mandar a un agente.
- El modo automático es configurable y se para siempre en «En revisión».

**Spec:** `docs/superpowers/specs/2026-12-27-lumi-aware-design.md`. Es la autoridad, y los valores exactos están ahí.

**Mapa del código:** `.superpowers/sdd/2026-12-27-lumi-aware/code-map.md`. Tiene las rutas y líneas aproximadas de las tareas, PRs, ajustes, burbujas y tests.

## Restricciones globales
- CSS global ≤ 90 000 B (hoy 89 788 B). No se añaden clases nuevas de Tailwind: Tailwind escanea todos los strings, comentarios incluidos. Se usan clases existentes o estilos en línea.
- JS de arranque (index + `Lumi-*.js`) ≤ 168 500 B (hoy 138 990 B). La sección nueva de Ajustes va en carga perezosa.
- `grep -c ZodError` en el chunk index debe dar 0.
- `node apps/desktop/scripts/check-i18n.mjs` debe dar 0.
- Selectores de Zustand estables. Sin timers en reposo. Solo se animan `transform` y `opacity`.
- La automatización nunca hace push, merge ni comenta en GitHub. Siempre termina en `review`.
- Código, comentarios y commits en inglés. Los textos de los prompts para agentes van en `core/src/agent-text.ts`.
- No tocar `~/.hub-ia`, el `.hub/` de repos reales ni las ramas `hub/*`. Los tests usan bases de datos en memoria y repos temporales.
- Trailer de commit: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Gate:
  - `pnpm turbo run typecheck test`, que incluye core, shared y desktop;
  - `pnpm --filter @hub/desktop build`;
  - medir el tamaño.

### Tarea 1: `automation.fix` y ajustes (shared + core)
**Archivos:**
- `packages/shared/src/{types,events,messages}.ts`
- `packages/core/src/{routing,orchestrator,agent-text,repo}.ts`
- `packages/db/src/schema.ts`
- tests en `packages/core/src/`

**Interfaces que produce:** `FixRef`, `automation.fix`, `automation.result`, `HubSettings.automation`, `HubSettings.lumiChatter`, el aviso `tests.failed` con `taskId`/`runId`, la tabla `automation_jobs` y un método interno `Orchestrator.runFix(fix, {auto})` que reutiliza la Tarea 2.

- [ ] Tipos en shared según spec §4–§5:
  - `FixRef`;
  - el comando `automation.fix {fix, auto?}`;
  - el evento `automation.result`;
  - `HubSettings.automation` y `HubSettings.lumiChatter`.
- [ ] Valores por defecto y merge profundo de `automation` y `automation.kinds` en `Routing.updateSettings`.
- [ ] Tabla `automation_jobs(error_key PK, task_id, auto, created_at)` con helpers en repo.
  - `errorKey(fix, ctx)` es una función pura testeada.
  - La de-duplicación comprueba que el estado de la tarea sea distinto de `done`.
- [ ] El aviso `tests.failed` incluye `taskId` y `runId`.
- [ ] La resolución de conflictos de tarea acepta `{autoMerge?: boolean}` (por defecto `true`). Con `false`, cuando termina bien queda en `review` sin hacer merge.
- [ ] `runFix` cubre:
  - `ci`, que reutiliza `handlePrFixCi`;
  - `taskFailed`, con el prompt `AGENT.retryFailedTask` que incluye el error y la cola de salida, recortada a 8000 caracteres;
  - `testsFailed`, con `AGENT.fixTests` y `test_runs.tail`;
  - `conflict` de tarea, con `autoMerge: false`;
  - `conflict` de PR: `ensurePrTask`, merge inverso de la base y `AGENT.resolvePrConflicts`, sin push.

  Emite `automation.result`.
- [ ] Tests con gh falso y repos temporales:
  - los cinco casos;
  - `duplicate`;
  - `autoMerge: false`;
  - el aviso con `taskId`;
  - el merge profundo de ajustes.
- [ ] Gate y commit `feat(core): automation.fix sends an error to an agent`.

### Tarea 2: `AutomationService`, el modo automático (core)
**Archivos:**
- `packages/core/src/automation.ts` (nuevo) y su test
- conexión en `orchestrator.ts`

**Consume:** `runFix`, los ajustes y `automation_jobs` de la Tarea 1.

- [ ] Sondeo de PRs abiertos siempre activo, solo cuando `automation.enabled` y estén activados `ci` o `conflicts`. Cada `cfg.prPollMs`. Se para al desactivarlo.
- [ ] Disparadores:
  - check recién fallido;
  - PR que pasa a `CONFLICTING`, con línea base en el primer sondeo;
  - ejecución fallida que no sea cancelada;
  - `tests.failed`;
  - merge de tarea con conflicto.
- [ ] Comprobaciones, en este orden:
  1. tipo activo;
  2. alcance `mine` (autor igual a `viewerLogin`);
  3. de-duplicación;
  4. protección contra bucles: no relanzar una tarea que ya tenga un job automático del mismo tipo (`reason: 'loop'`);
  5. límite diario, con `automation_day {date local, count}`;
  6. cuota `routing.hasQuota(provider, {auto: true})`.
- [ ] Avisos:
  - `automation.launched {fix, taskId}`;
  - `automation.capReached {cap}`, una vez al día;
  - `automation.skipped {fix, reason}`.
- [ ] Tests:
  - cada disparador;
  - cada comprobación, incluido el cambio de día (con reloj inyectable);
  - que no hay sondeo con el modo desactivado;
  - línea base de conflictos;
  - bucle.
- [ ] Gate y commit `feat(core): auto mode sends failures to an agent`.

### Tarea 3: Burbujas de error con «Mandar a un agente» (escritorio)
**Archivos:**
- `apps/desktop/src/state/{lumiBubbles,lumiEvents,store}.ts`
- `components/lumi/LumiFloating.tsx` (solo el botón; mantenerlo ligero, porque es eager)
- i18n es/en
- tests

**Consume:** los eventos de las Tareas 1 y 2.

- [ ] `LumiBubble.action?: {kind: 'fix', fix: FixRef}` y un kind nuevo `'screen'`. Las burbujas `'screen'` se pueden desalojar.
- [ ] Burbujas de error con acción:
  - CI recién fallido, la burbuja que ya existe más la acción;
  - tarea fallida (`run.finished` con `ok: false`, no cancelada);
  - `tests.failed` con `taskId`;
  - PR que pasa a `CONFLICTING`;
  - conflicto de merge en una tarea.
- [ ] Botón secundario «Mandar a un agente»:
  - envía `automation.fix`;
  - al llegar `automation.result`, la burbuja se cambia por «Agente en camino» (con objetivo la tarea) o por el motivo: duplicado, límite, cuota o error.
- [ ] Burbuja para `automation.launched`: «Falló CI en #N, ya mandé un agente a mirarlo», con objetivo la tarea. Burbuja para `automation.capReached`.
- [ ] Tests:
  - `bubbleFor` para cada evento nuevo;
  - render de la burbuja con botón;
  - que el clic envía el comando, inyectando el `send`.
- [ ] Gate y commit `feat(desktop): Lumi offers to send errors to an agent`.

### Tarea 4: Lumi dice lo importante de cada pantalla (escritorio)
**Archivos:**
- `apps/desktop/src/state/screenSummary.ts` (nuevo, puro) y su test
- conexión en el store o en un hook pequeño
- i18n

**Consume:** el kind `'screen'` y la acción de la Tarea 3, y `lumiChatter` de la Tarea 1.

- [ ] `screenSummary(section, snapshot)` según la tabla de la spec §2, con niveles `error`, `info` y `detail`.
- [ ] Se dispara al entrar en una sección y cuando cambia la `key`. No repite una `key` en la sesión. Filtra por `lumiChatter`:
  - `quiet`: solo error;
  - `normal`: error e info;
  - `chatty`: todo.

  No habla si la mascota está desactivada ni si ya hay una burbuja de error del mismo objeto en la cola.
- [ ] Sin timers en reposo: se calcula por eventos o cambios de estado, con selectores estables.
- [ ] Tests:
  - tabla de verdad por sección;
  - filtro por `lumiChatter`;
  - no repetir;
  - mascota desactivada.
- [ ] Gate y commit `feat(desktop): Lumi says what matters on each screen`.

### Tarea 5: Sección «Lumi y automatización» en Ajustes (escritorio)
**Archivos:**
- `apps/desktop/src/screens/settings/{sections.ts, LumiSection.tsx}` (perezoso, como las demás secciones)
- i18n
- tests

- [ ] La 8.ª sección, `id: 'lumi'`, con:
  - cuánto habla Lumi;
  - interruptor del modo automático, con la frase explicativa de la spec §6;
  - interruptores por tipo;
  - límite diario de 1 a 20;
  - alcance: solo mis PRs o todos.
- [ ] Guarda con `settings.update`, enviando el objeto `automation` completo.
- [ ] Tests:
  - render;
  - que envía el objeto completo;
  - que `sections.test` incluye `lumi`.
- [ ] Gate y commit `feat(desktop): Lumi and automation settings`.

### Tarea 6: Cierre de fase
- [ ] Prueba manual con el usuario.
- [ ] Documentación:
  - README y README.es (Lumi atenta, mandar a un agente, modo automático);
  - STATUS y ESTADO (Fase 22);
  - §11 de la spec.
- [ ] PR contra main. Preguntar antes de hacer push.
