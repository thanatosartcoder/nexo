# Fase 18 · Interfaz en inglés (i18n) — diseño

**Estado:** Borrador · **Fecha:** 2026-12-18

## 1. Objetivo

Nexo hoy solo habla español: ~1 500–2 000 textos en 54 pantallas y componentes del escritorio, ~200 cadenas del core que
llegan a la interfaz, 13 formateos de fecha con `'es'` fijo y 9 textos de la bandeja en Rust. El repositorio ya es
*English-first* (README, CONTRIBUTING); la app debe poder usarse en inglés.

Al terminar la fase, Nexo funciona en **español e inglés**, elige el idioma del sistema al primer arranque, se cambia en
Ajustes sin reiniciar y no deja textos sin traducir. La estructura admite más idiomas después.

## 2. Decisiones de producto

| # | Decisión |
|---|----------|
| 1 | El texto **propio de Nexo para los agentes** (bloque de archivos clave, cabecera de reglas, traspasos de flujo y «Pasar la posta», clasificador del router, prompts de revisión de PR y «Organizar con IA», cabeceras que Nexo escribe en `CONTEXT.md`) va **siempre en inglés**, sea cual sea el idioma de la interfaz. Lo que escribe la persona (tareas, prompts, reglas) se envía intacto. |
| 2 | Idioma inicial = **el del sistema**: si empieza por `es`, español; cualquier otro, inglés. Se cambia en **Ajustes** y se recuerda. La bandeja sigue el mismo idioma. |
| 3 | Entrega **por tandas**, cada una un PR fusionable a `main`; lo no traducido cae al **español**. «English» lleva la etiqueta **beta** hasta la última tanda. |
| 4 | Enfoque técnico: **función `t()` propia y tipada** (sin i18next ni Lingui). |
| 5 | Los **errores inesperados** del sistema (excepciones de git, del SO o de un CLI) se muestran **tal cual**, sin traducción. |

## 3. Escritorio: base de idioma

### 3.1 Módulo `apps/desktop/src/i18n/`

- `es.ts` — diccionario fuente, objeto anidado por zonas (`common`, `nav`, `map`, `plan`, `tasks`, `flows`, `context`,
  `quotas`, `settings`, `core`, …) `as const`. De él se deriva `Messages` y `MessageKey` (unión de rutas con puntos,
  p. ej. `'plan.empty'`).
- `en.ts` — `Partial<Messages>` durante las tandas 1–5; **`Messages`** (completo, obligatorio) desde la tanda 6.
- `t(key, params?)` — idioma activo → respaldo `es` → la propia clave (solo si falta en ambos, y `check:i18n` lo impide).
  - Interpolación `{nombre}`.
  - Plurales con sintaxis mínima `{n, plural, one {# archivo} other {# archivos}}` resueltos con `Intl.PluralRules`
    (sin parser ICU completo: solo `plural` con `zero`/`one`/`other` y `#`).
- `useT()` — hook que devuelve `t` ligado al idioma activo; vuelve a pintar solo al cambiar de idioma (store mínimo de
  idioma, selector estable).
- `fmt.date()`, `fmt.time()`, `fmt.number()`, `fmt.relative()` — envoltorios de `Intl` con el idioma activo; sustituyen
  los 13 `toLocale*('es')` y el «hace N min».
- Pseudo-idioma `xx` (solo desarrollo): devuelve «⟦Ţéxţö⟧» para detectar textos que no pasan por `t()`.

### 3.2 Carga e idioma activo

- Arranque: `localStorage['nexo.locale']`; si no existe, `navigator.language` (`es*` → `es`, otro → `en`).
- `en.ts` se carga con `import()` dinámico (bloque propio) solo si el idioma es `en`; la primera pintura espera a esa carga
  para no mostrar español un instante.
- `<html lang>` se actualiza.
- El escritorio comunica el idioma al core (`settings.setLocale`, §4.4) y a Rust (`set_locale`, §3.4).

### 3.3 Ajustes

Fila «Idioma / Language»: «Español» · «English (beta)» (sin «beta» desde la tanda 6). Cambio inmediato, sin reiniciar.

### 3.4 Bandeja y menú (Rust)

- Los textos de `apps/desktop/src-tauri/src/` pasan a dos tablas `es`/`en`.
- Valor inicial con el crate `sys-locale` (idioma del sistema, misma regla que §3.2).
- Comando Tauri `set_locale(locale)` que reescribe las etiquetas de la bandeja y el menú.

### 3.5 Rendimiento

- `es.ts` va en el bloque de entrada (estimado 40–60 kB completo); se mide en cada tanda. `en.ts` va aparte.
- Sin CSS nuevo. Presupuestos: index JS ≤ 450 kB, CSS ≤ 90 kB.

## 4. Core: mensajes y contenido

### 4.1 Protocolo `Msg` (`@hub/shared`)

```ts
type Msg = { code: MsgCode; params?: Record<string, string | number>; message: string };
```

- `MsgCode` — unión cerrada (`'quota.switched'`, `'pr.created'`, `'flow.stepFailed'`, `'error.raw'`, …).
- `message` — siempre en **inglés**, respaldo para escritorios que no conozcan el código.
- Eventos con texto libre (`notice`, `error`, `pr.actionResult`, `pr.detailError` y los que encuentre la extracción)
  ganan un campo `msg: Msg`; el `message: string` actual se mantiene durante las tandas para compatibilidad y se retira
  en la tanda 6.
- Escritorio: si existe `core.<code>` en el diccionario → `t('core.<code>', params)`; si no → `msg.message`.
- `error.raw`: excepciones no previstas; `params.detail` lleva el texto original y se muestra sin traducir.

### 4.2 Contenido estructurado

- **Doctor** (`packages/core/src/doctor.ts`): cada comprobación lleva `code` + `params` en lugar de `title`/consejo en
  español; el escritorio pone los textos.
- **Logros, niveles y cosméticos** (`@hub/gamification`): el escritorio usa el `id` para buscar nombre y descripción en el
  diccionario; los textos en español del paquete quedan como respaldo hasta la tanda 5.
- **Informe semanal** (`packages/core/src/report.ts`): el core devuelve datos y claves (rol como `planner`, no
  `'Investigador'`; proyecto sin nombre como índice, no `'Proyecto N'`); el escritorio pone las etiquetas.

### 4.3 Contenido que el core escribe en archivos de la persona

- Plantillas de flujo (`packages/workflows/src/templates.ts`) se crean en el idioma activo **en el momento de crearlas**;
  después son archivos de la persona y no se traducen.

### 4.4 Idioma en el core

- Comando `settings.setLocale { locale: 'es' | 'en' }`, guardado en la configuración global; lo usa solo §4.3 (y
  cualquier artefacto que se exporte en el idioma de la persona). La interfaz nunca depende del texto del core.

### 4.5 Texto para los agentes

- Todo el texto propio de Nexo para los agentes se concentra en `packages/core/src/agent-text.ts`, en inglés.
- Riesgo asumido: cambia lo que reciben los agentes; las métricas de grafo (`run_metrics`) y la Arena anteriores a la
  tanda 1 no son del todo comparables con las posteriores.

## 5. Tandas

| Tanda | Contenido |
|-------|-----------|
| 1 · Base | §3.1–3.4, §4.1, §4.4, §4.5, `check:i18n`, pseudo-idioma; primera migración: TopBar, IconRail, primitives/fields, Toasts, SwitchNotice, CoreGate. |
| 2 · Mapa | MapScreen, ciudad (City, Minimap, LanguageBar…), BuildingCard, plano (BuildingPlan, Constellation), CommandPalette. |
| 3 · Tareas | TasksScreen, TaskList, TaskCard, TaskDrawer, DiffView, PrCreateModal, ArenaView, WorktreesScreen, Terminal. |
| 4 · Flujos | WorkflowsScreen, CanvasScreen, StepFields, FlowSettings, plantillas (§4.3). |
| 5 · Resto | ContextScreen (PromptsTab, RulesTab, memoria, CodeGraphCard), QuotasScreen/QuotasPanel, router, SettingsScreen, AchievementsScreen, DoctorModal (§4.2), WeeklyReport (§4.2), PrsScreen/PrCiPipeline, TrayView, QuickCaptureView. |
| 6 · Cierre | `en.ts` obligatorio y completo, `check:i18n` estricto, se retira `message: string` de los eventos (§4.1), sin «beta», capturas en inglés en el README (las actuales pasan a `README.es.md`). |

Cada tanda: un PR a `main`, typecheck + tests + build dentro de presupuesto, revisión con el pseudo-idioma.

## 6. Control de textos

- `pnpm check:i18n` (incluido en `pnpm test`):
  - literales con letras en JSX y en `title`/`placeholder`/`aria-label`/`label` de `apps/desktop/src` que no pasan por
    `t()` (lista blanca corta para nombres propios y símbolos);
  - cada `MsgCode` tiene `core.<code>` en `es.ts`;
  - tandas 1–5: avisa y lista los archivos no migrados; tanda 6: falla.
- Tests del core: todo `code` emitido pertenece a `MsgCode`; `agent-text.ts` no contiene `¿ ¡ á é í ó ú ñ`.

## 7. Criterios de aceptación

1. Con el sistema en inglés, Nexo abre en inglés sin destello de español; el cambio en Ajustes se aplica al momento, también
   en la bandeja.
2. Tras la tanda 6, `check:i18n` da 0 y el pseudo-idioma no deja ningún texto sin corchetes en ninguna pantalla.
3. Fechas, números, plurales y tiempos relativos correctos en ambos idiomas.
4. El texto propio de Nexo para los agentes está en inglés (test); lo que escribe la persona llega intacto.
5. Los errores inesperados se muestran tal cual.
6. Presupuestos: index JS ≤ 450 kB, CSS ≤ 90 kB; `en.ts` en bloque propio.

## 8. Fuera de alcance

Idiomas distintos de español e inglés; traducir lo que escribe la persona; documentación interna (planes, specs,
decisiones).

## 9. Notas de implementación

Tandas 1 a 6: hechas (fase 18 cerrada). Lo que cambió respecto al diseño original y lo que se decidió durante la ejecución.

### Enmiendas decididas al planificar

1. **§4.4:** el idioma del core es el campo `HubSettings.locale?: 'es' | 'en'` y viaja por el comando existente
   `settings.update`. No se crea `settings.setLocale`: los ajustes ya son globales (`routing.updateSettings`), se
   persisten y se difunden con `settings.updated`.
2. **§4.5:** hay un `agent-text.ts` por paquete que escribe texto para agentes (`core`, `workflows`, `context-hub`,
   `router`, `city`), porque esos paquetes no pueden depender de `@hub/core`. La regla y el test son los mismos.
3. **§4.1 / §3.1:** el inglés de los mensajes del core tiene una sola fuente, `MSG_EN` en `@hub/shared`. `en.ts` no lleva
   la zona `core`; en inglés el escritorio muestra `msg.message`. `es.ts` sí lleva `core.*`. La regla «cada `MsgCode`
   tiene `core.<code>` en `es.ts`» se comprueba en typecheck (aserción de tipos), no en el script.
4. **Alcance del core en la tanda 1:** se migran a `Msg` los avisos de `arena.ts`, `workspace.ts`,
   `pull-requests.ts`, `triggers.ts`, `prompt-library.ts` y `orchestrator.ts`. Quedan con `message` en español (sin
   `msg`) hasta su tanda: los avisos de `workflow-engine.ts` (tanda 4), `quota.noProvider` y las razones de cambio de
   proveedor (tanda 5), y los `throw new Error('…')` en español (cada uno en la tanda de su zona). La tanda 1 crea
   `HubError` y envuelve todo error no previsto en `error.raw`.

### Control de textos (`check:i18n`)

Línea base: 874 hallazgos con la primera heurística; 923 tras reforzarla (texto JSX alrededor de `{expr}` y atributos
con template literal). Al cierre de la tanda 1 quedan 840. Archivos migrados, ya en `MIGRATED` (el script falla si
reaparece texto sin traducir en ellos): `state/store.ts`, `state/openWorktree.ts`, `components/TopBar.tsx`,
`components/IconRail.tsx`, `components/fields.tsx`, `components/primitives.tsx`, `components/Toasts.tsx`,
`components/SwitchNotice.tsx`, `components/CoreGate.tsx` y `state/core.ts` (10 archivos).

### Decisiones tomadas durante la ejecución

- El evento `notice` ganó un `repo?: string` opcional. Los avisos reenviados desde un repo inactivo lo rellenan y el
  escritorio pinta `[repo] ` antes del texto traducido.
- Los prompts del router y de la ciudad están en inglés, con el parámetro `replyLanguage` (`'es' | 'en'`, por defecto
  `'es'`). Pide al modelo que la salida visible para la persona (razones del clasificador, nombres de módulos) vaya en
  el idioma de la interfaz.
- Los handoffs se guardan ahora como «Handoff for task X». `similar.ts` acepta tanto el prefijo español antiguo como el
  nuevo en inglés.
- El prompt del generador de flujos (`workflows` `generate.ts`) sigue en español hasta la tanda 4, junto con las
  plantillas de flujo.
- Las notas de flujo guardadas, las razones de cuota y los `throw new Error` en español se difieren a la tanda de su
  zona.

### Rust (Tauri)

La bandeja, el menú, los títulos de ventana y los errores de comandos/estado viven en tablas `es`/`en` en
`apps/desktop/src-tauri/src/i18n.rs`. El valor inicial sale de `sys-locale`; después el escritorio llama a
`set_locale` y reenvía `tray_update`.

### Tamaños de bundle (medidos al cierre)

`index-*.js` 150,96 kB (42,75 kB gzip; presupuesto 450 kB), `index-*.css` 89,19 kB (presupuesto 90 kB, sin cambio) y
bloque `en-*.js` 5,18 kB (2,30 kB gzip), cargado bajo demanda.

### Tanda 6 (cierre)

- `en.ts` es `Omit<Messages, 'core'>` completo: si falta una clave, falla el typecheck. Desaparece `DeepPartial`.
- `check-i18n.mjs` revisa todo `apps/desktop/src` y falla con cualquier hallazgo. Ya no existe la lista `MIGRATED` y
  `--strict` se acepta, pero no cambia nada. El test `scanTree()` (en `check-i18n.test.mjs`, que corre `pnpm test`)
  exige 0 hallazgos.
- Los eventos `notice`, `error`, `pr.actionResult` y `pr.detailError` ya no llevan `message` y `msg` es obligatorio.
  El texto inglés viaja en `msg.message`. Los avisos reenviados de otro repo solo llevan `repo`: el prefijo `[repo] `
  lo pone el escritorio. Los tests del core pasan los eventos por `coded()` (`test-coded-events.ts`). Un `afterEach`
  falla si un evento con texto no trae `msg`, si su código no está en `MsgCode` o si aún lleva `message`.
- Ajustes muestra «English» sin «(beta)».

### Tandas 2–6: decisiones notables

Todas las tandas van en la rama `feat/phase-18-i18n` y salen en un solo PR (decisión de la persona; sustituye «un PR
por tanda» de §5). Fuente: el registro `.superpowers/sdd/2026-12-18-i18n-tandas-2-6/progress.md`.

- **Identidad de `useT` por idioma.** `useT()` devuelve un `t` cuya identidad es fija para cada idioma
  (`translatorFor(locale)`). Antes devolvía siempre el mismo `t` y los `useMemo`/`useCallback` con `[t]` en sus
  dependencias no se recalculaban al cambiar de idioma. Hay test y se revisaron los memos de toda la app.
- **`nestMsg`.** Un `Msg` puede llevar otro dentro: `{ <nombre>Code, '<nombre>.<clave>': valor }`. El escritorio lo
  pinta en el idioma de la interfaz solo si la plantilla de fuera usa `{<nombre>}`. Tiene guarda contra colisiones de
  claves. Se usa para la razón dentro de `quota.noProvider`, `flow.waitingQuota` y `flow.noQuota`.
- **Traducir al pintar (`uiText`).** Los textos del store que vienen de eventos (avisos, toasts, errores de PRs,
  `prLastAction`) se guardan como `UiText` (clave + parámetros o `Msg`) y se traducen al pintar, no al llegar, para que
  sigan el idioma si se cambia después.
- **Filas de la tabla del router.** Las etiquetas de las filas por defecto (1-2, 3, 4-5) se traducen por nivel solo si
  `r.label` coincide con el texto español por defecto. Una etiqueta editada por la persona se muestra tal cual; no hubo
  cambio de esquema en el core.
- **`check:i18n` estricto.** Revisa todo `apps/desktop/src` y falla con cualquier hallazgo; ya no hay lista
  `MIGRATED`. Las excepciones se marcan con `i18n-ignore` y un motivo. `pnpm test` del escritorio lo corre.
- **Sin `message` en los eventos.** `notice`, `error`, `pr.actionResult` y `pr.detailError` llevan solo `msg`
  (obligatorio); el inglés viaja en `msg.message`. Los tests del core pasan los eventos por `coded()`.
- **turbo `dependsOn`.** `typecheck` y `test` dependen de `^typecheck`, para que un cambio de tipos en `@hub/shared`
  invalide la caché de los paquetes que lo usan.
- **Bloque `vendor-zod` e import de `RulesTab`.** En la tanda 5, `RulesTab → state/flowDraft → @hub/workflows` metió
  zod en el bloque de entrada (`index` pasó de 152 a 287 kB). Se corrigió la cadena de imports y se añadió el grupo
  `vendor-zod` en `vite.config.ts`. El import de valor `ROLES` desde `@hub/workflows` en `RulesTab.tsx` es
  estructural: si se quita, unos 48 kB de código de workflows pasan al bloque de entrada. Lleva un comentario que lo
  avisa; si se toca, hay que medir el bundle otra vez.
- **Texto para agentes del escritorio.** `DiffView` construía el prompt de comentarios con `t()`. Ahora el escritorio
  tiene su propio `agent-text.ts` en inglés, con test de idioma, igual que los paquetes del core (enmienda 2).
- **Plantillas de flujo.** Las plantillas integradas se listan y se guardan en el idioma de la interfaz
  (`templates(locale)`), con los mismos slugs.

### Tandas 2–6: restos conocidos (aceptados)

- `report.ts`: `tipsFor`/`tips` conserva el texto español de respaldo. Un escritorio actual usa `tipItems`; el
  respaldo solo lo vería un escritorio antiguo. Se borra en un PR aparte.
- La carpeta `.hub/flujos/` y el slug de respaldo `'flujo'` siguen en español: renombrar la carpeta es una migración de
  datos fuera del alcance de i18n.
- Las reglas y prompts iniciales (`library.seedDefaults`) son datos: se insertan en español y la persona los edita.
  Las variables integradas de los prompts (`{{tarea}}`, `{{rama}}`…) son identificadores y no cambian con el idioma.
- Las líneas de estado de las ejecuciones que escribe Nexo en la salida del agente (`▸`, `✖`, `✔`) van en inglés en los
  dos idiomas: forman parte de la salida de terminal, que se guarda y no se traduce.
- Las notificaciones del sistema operativo y el nombre del logro en su toast se resuelven al llegar; no cambian si
  luego se cambia el idioma.

### Barrido con el pseudo-idioma (tarea 16)

Se recorrieron todas las pantallas con `xx` sobre un core real aislado y sobre el core simulado (ciudad, ficha de
edificio, plano en los dos estilos, tareas con el panel abierto, worktrees, PRs, flujos, canvas, Context Hub con sus
tres pestañas, cuotas con el informe semanal, logros, ajustes completos, paleta de comandos, Doctor y bienvenida,
menús de la barra superior, captura rápida y vista de bandeja). Restos corregidos:

- El nivel de la tarea (`N3`) se escribía a mano: ahora sale del diccionario (`N` en español, `L` en inglés).
- La barra de lenguajes pintaba «Otros», que llega del paquete `city`: se traduce al pintar.
- Los textos propios de React Flow en el canvas (tooltips de zoom y etiquetas de las conexiones) iban en inglés fijo:
  ahora usan `ariaLabelConfig` y `defaultEdgeOptions` con claves del diccionario.
- El adaptador de OpenCode añadía « (gratis)» al nombre de los modelos gratuitos: ahora es « (free)», como el resto
  de datos del core en inglés.
- El core simulado mandaba la razón del cambio de proveedor en español: ahora manda `reasonMsg`
  (`quota.switch.sessionAt`) como el core real.

Se aceptaron como datos: nombres de repo, rama, módulo y archivo, ids y nombres de modelo, títulos de tareas,
prompts, reglas y flujos (los flujos llegan en el idioma del core: con `xx` el core está en español), comandos
(`gh auth login`, `pnpm test`), atajos (`⌘K`, `Enter`), «Slug», «XP», las palabras clave sensibles por defecto
(«pagos, payments…») y los datos de demostración en español del core simulado (`reservas-app`).

### Tamaños de bundle (cierre de la fase)

`index-*.js` 152,42 kB (41,91 kB gzip; presupuesto 450 kB), `index-*.css` 89,22 kB (presupuesto 90 kB) y bloque
`en-*.js` 61,75 kB (22,31 kB gzip), cargado bajo demanda.
