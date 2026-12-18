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
