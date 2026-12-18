# Diseño · Fase 16: Librería de Prompts y Reglas Reutilizables

**Fecha:** 2026-12-17  
**Estado:** Borrador para revisión  
**Paquetes afectados:** `@hub/shared`, `@hub/db`, `@hub/workflows`, `@hub/core`, `@hub/desktop`

---

## 1. Objetivo y alcance

Dar a **Nexo** una librería centralizada en SQLite (`~/.hub-ia/global.sqlite`) con **dos entidades independientes y componibles**:

1. **Reglas reutilizables (`rules`):** instrucciones persistentes de estilo, verificación o seguridad (p. ej. *Estilo PHP/Laravel*, *Ejecutar tests antes de cerrar*, *No modificar migraciones sin confirmación*) que pueden:
   - Aplicarse **automáticamente** (`autoApply: true`) a todas las ejecuciones de un scope (`global`, `profile` o `repo`) y opcionalmente filtrarse por rol (`implementer`, `reviewer`, `tester`, etc.).
   - Vincularse **explícitamente** a uno o varios **Prompts** (`prompt.ruleSlugs`), a un **Flujo completo** (`flow.rules`), a un **Paso de flujo** (`step.rules`) o a una **Tarea** (`task.ruleSlugs`).
2. **Prompts reutilizables (`prompts`):** plantillas Markdown con soporte para variables automáticas (`{{tarea}}`, `{{rama}}`, `{{repo}}`, etc.) y variables personalizadas (`{{modulo_objetivo|auth}}`), que vinculan cero o más **Reglas** (`ruleSlugs`) y pueden invocarse desde:
   - Creación/edición de tareas y seguimientos (`TopBar`, `TasksScreen`, `TaskDrawer`) mediante botón `/ Prompt` o escribiendo `/` al inicio de una línea.
   - Pasos de flujos (`.hub/flujos/*.yaml`) por referencia (`prompt: <slug>`) o inserción directa desde el editor visual.
   - Paleta de comandos `⌘K`.

La gestión completa vive dentro de **Context Hub** (`ContextScreen.tsx`), que pasa a tener tres vistas superiores: **Memoria · Prompts · Reglas**, manteniendo el `IconRail` compacto.

### Fuera de alcance (YAGNI)
- Sincronización remota en la nube o marketplace público de prompts.
- Versionado histórico de revisiones por cada edición de prompt/regla.
- Archivos `.hub/prompts/*.md` en los repositorios (todo vive en `~/.hub-ia/global.sqlite`; para compartir un prompt basta el botón *Copiar Markdown*).

---

## 2. Arquitectura y modelo de datos

### 2.1 Base de datos global (`~/.hub-ia/global.sqlite`, migración v3)

En [packages/db/src/global.ts](file:///Users/thanatosartdev/Documents/Personal/hub-ia/packages/db/src/global.ts) se añade la migración **v3** con dos tablas independientes:

```sql
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'profile', 'repo')),
  scope_id TEXT NOT NULL DEFAULT '',
  auto_apply INTEGER NOT NULL DEFAULT 0,
  roles_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  UNIQUE (scope, scope_id, slug)
);
CREATE INDEX rules_scope_idx ON rules(scope, scope_id);

CREATE TABLE prompts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'profile', 'repo')),
  scope_id TEXT NOT NULL DEFAULT '',
  rule_slugs_json TEXT NOT NULL DEFAULT '[]',
  tags_json TEXT NOT NULL DEFAULT '[]',
  usage_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  UNIQUE (scope, scope_id, slug)
);
CREATE INDEX prompts_scope_idx ON prompts(scope, scope_id);
```

- `scope_id` usa `''` (cadena vacía) cuando `scope = 'global'` para que la restricción `UNIQUE (scope, scope_id, slug)` sea estricta en SQLite (donde dos `NULL` no colisionan).
- Formato normalizado de `slug`: minúsculas `a-z`, dígitos `0-9` y guiones `-` (`/^[a-z0-9][a-z0-9-]{0,47}$/`), generado automáticamente desde `title` si el usuario no escribe uno.

### 2.2 Base de datos por repositorio (`.hub/hub.sqlite`, migración v14)

En [packages/db/src/schema.ts](file:///Users/thanatosartdev/Documents/Personal/hub-ia/packages/db/src/schema.ts) se añade la migración **v14**:

```sql
ALTER TABLE tasks ADD COLUMN rule_slugs TEXT;
```

Guarda opcionalmente un arreglo JSON de slugs de reglas adjuntas a la tarea (p. ej. heredadas automáticamente cuando el usuario creó o editó la tarea con un prompt que vinculaba reglas, o añadidas manualmente en el formulario/drawer).

### 2.3 Tipos compartidos (`@hub/shared`)

En `packages/shared/src/types.ts`:

```ts
export type LibraryScope = 'global' | 'profile' | 'repo';

export interface ReusableRule {
  id: string;
  slug: string;
  title: string;
  description?: string;
  body: string;
  scope: LibraryScope;
  /** Empty string for global, profileId for profile, resolved repo path for repo. */
  scopeId: string;
  autoApply: boolean;
  /** Optional role filter (e.g. ['implementer', 'reviewer']). Empty = applies to all roles. */
  roles: string[];
  tags: string[];
  updatedAt: string;
}

export interface ReusablePrompt {
  id: string;
  slug: string;
  title: string;
  description?: string;
  body: string;
  scope: LibraryScope;
  scopeId: string;
  /** Slugs of ReusableRule linked to this prompt (N:M). */
  ruleSlugs: string[];
  tags: string[];
  usageCount: number;
  updatedAt: string;
}
```

Además:
- `Task` recibe `ruleSlugs?: string[]`.
- `Snapshot` recibe `rules?: ReusableRule[]` y `prompts?: ReusablePrompt[]` (filtrados a los aplicables al contexto del workspace actual más sus metadatos de scope, de forma que la UI pueda mostrar tanto los aplicables al repo actual como todos los del workspace en Context Hub).

### 2.4 Herencia y resolución por `slug`

Al resolver un `slug` para un repositorio activo `repoPath` (perteneciente a cero o más perfiles `profileIds`):
1. Busca primero en `scope = 'repo'` con `scope_id = repoPath`.
2. Si no existe, busca en `scope = 'profile'` con `scope_id IN profileIds` (orden determinista por `updated_at DESC, id ASC`).
3. Si no existe, busca en `scope = 'global'`.

Así, una regla o prompt definido para un proyecto concreto sobrescribe limpiamente a uno global con el mismo `slug` sin modificar el global.

---

## 3. Motor de variables de plantilla (`packages/shared/src/prompts.ts`)

Módulo 100 % puro, determinista, sin `eval` ni expresiones regulares con backtracking catastrófico:

- **Sintaxis soportada:** `{{nombre}}` o `{{nombre|valor por defecto}}`, donde `nombre` cumple `[a-zA-Z_][a-zA-Z0-9_-]{0,39}`.
- **Variables automáticas reservadas:**
  | Variable | Valor inyectado por Nexo |
  |---|---|
  | `{{tarea}}` | Título de la tarea activa |
  | `{{descripcion}}` | Descripción de la tarea activa |
  | `{{rama}}` | `task.baseBranch` o rama actual del repositorio |
  | `{{repo}}` | Nombre del repositorio activo |
  | `{{modulo}}` | Módulo asignado a la tarea (o cadena vacía) |
  | `{{archivos}}` | Lista de archivos cambiados en el worktree (uno por línea, si existen) |
- **Funciones exportadas:**
  - `slugifyLibraryName(input: string): string` — normaliza títulos a slugs válidos.
  - `extractPromptVariables(body: string): PromptVariableSpec[]` — devuelve `{ name, defaultValue?, builtin: boolean }[]` deduplicado en orden de aparición.
  - `renderPromptTemplate(body: string, values: Record<string, string | undefined>): string` — sustituye cada placeholder por `values[name]` (si está definido y no vacío) → `defaultValue` (si existe) → mantiene el placeholder literal `{{nombre}}` si falta (nunca borra información en silencio).

---

## 4. Integración con Flujos (`.hub/flujos/*.yaml`) y `Orchestrator`

### 4.1 Extensión del esquema YAML (`@hub/workflows`)

En [packages/workflows/src/schema.ts](file:///Users/thanatosartdev/Documents/Personal/hub-ia/packages/workflows/src/schema.ts):
- `FlowSchema` añade `rules: z.array(slugSchema).max(20).optional()`.
- `StepSchema` añade:
  - `prompt: slugSchema.optional()` — slug de un `ReusablePrompt` de la librería.
  - `rules: z.array(slugSchema).max(20).optional()` — slugs de reglas adicionales para este paso.
- En `StepSchema.superRefine`: un paso con `role === 'custom'` pasa validación si tiene `instructions?.trim()` **o** `prompt?.trim()`.
- En [packages/workflows/src/parse.ts](file:///Users/thanatosartdev/Documents/Personal/hub-ia/packages/workflows/src/parse.ts): añadir `rules: 'reglas'` y `prompt: 'prompt'` en `FIELD_ES`, y serializarlos limpiamente en `flowToYaml`.

### 4.2 Servicio `PromptLibrary` (`packages/core/src/prompt-library.ts`)

Encapsula todas las operaciones sobre `globalDb` (con soporte para DB en memoria en tests):
- `listRules()`, `listPrompts()` — devuelve las listas completas ordenadas por scope (`repo`, `profile`, `global`) y `title`.
- `saveRule(input)` / `deleteRule(id)` / `toggleRuleAutoApply(id, autoApply)` — valida `slug`, `scope`, `title`, `body`; al borrar una regla, dentro de la misma transacción SQLite solo retira ese `slug` de `prompts.rule_slugs_json` cuando no queda ninguna otra regla con el mismo `slug` en otro scope (así, borrar un override de repo conserva los enlaces hacia la regla global).
- `savePrompt(input)` / `deletePrompt(id)` / `incrementPromptUsage(id)` — valida campos y registra uso.
- `seedDefaults()` — inserta (con `INSERT OR IGNORE` por `(scope, scope_id, slug)`) un paquete curado de **4 reglas** y **4 prompts** en español listos para usar, idempotente (nunca sobrescribe ediciones del usuario).
- `resolvePrompt(slug, ctx: { repoPath: string; profileIds: string[] })` — resuelve por prioridad `repo > profile > global`.
- `resolveEffectiveRules(ctx: { repoPath: string; profileIds: string[]; role?: string; explicitSlugs?: string[] })` — devuelve `{ rules: ReusableRule[]; missingSlugs: string[]; truncated: boolean; formattedBlock: string }`.

### 4.3 Composición en `Orchestrator.startRun` y `WorkflowEngine`

1. **En `WorkflowEngine`:**
   - `StepContext` añade `promptSlug?: string` y `ruleSlugs?: string[]` (combinando `flow.rules` + `step.rules`).
   - Al preparar el prompt de un paso que tiene `step.prompt`, pide al host resolver el `ReusablePrompt`:
     - Renderiza `prompt.body` con las variables automáticas de la tarea (`tarea`, `descripcion`, `rama`, `repo`, `modulo`, `archivos`).
     - Si el paso además tiene `step.instructions`, las anexa debajo como indicaciones específicas del paso.
     - Añade `prompt.ruleSlugs` a `stepCtx.ruleSlugs`.
     - Si el `slug` de `step.prompt` no existe: emite un `notice` de advertencia (`No se encontró el prompt "<slug>" en tu librería`); si el paso es `custom` y no tiene `instructions` de respaldo, falla el paso con ese mensaje claro en lugar de enviar un prompt vacío.
2. **En `Orchestrator.startRun`:**
   - Recolecta todos los slugs explícitos: `[...(task.ruleSlugs ?? []), ...(step?.ruleSlugs ?? [])]`.
   - Llama a `promptLibrary.resolveEffectiveRules({ repoPath, profileIds, role: step?.role ?? opts.role, explicitSlugs })`:
     - Incluye reglas `autoApply = true` aplicables al repo/perfil/global cuyo `roles` esté vacío o contenga `role`.
     - Incluye las reglas explícitas deduplicadas por `slug` (ganando `repo > profile > global`).
     - Si algún slug explícito no existe, emite un `notice` warning una sola vez por ejecución.
     - Formatea el bloque `## Reglas activas` con tope estricto de **12 000 caracteres** (si supera el límite, trunca limpiamente al final de la última regla completa que quepa y añade aviso `truncated`).
   - Anexa ese bloque a `systemAppend` justo después de `AGENT_GUIDE` (y de `step.system` si aplica).

---

## 5. Protocolo IPC (WebSocket) y estado (`@hub/desktop`)

### 5.1 Comandos (`HubCommand`) y eventos (`HubEvent`)

En [packages/shared/src/events.ts](file:///Users/thanatosartdev/Documents/Personal/hub-ia/packages/shared/src/events.ts):

**Comandos:**
- `{ c: 'library.list' }`
- `{ c: 'rule.save'; rule: Omit<ReusableRule, 'id' | 'updatedAt'> & { id?: string } }`
- `{ c: 'rule.delete'; id: string }`
- `{ c: 'rule.toggleAutoApply'; id: string; autoApply: boolean }`
- `{ c: 'prompt.save'; prompt: Omit<ReusablePrompt, 'id' | 'usageCount' | 'updatedAt'> & { id?: string } }`
- `{ c: 'prompt.delete'; id: string }`
- `{ c: 'prompt.markUsed'; id: string }`
- `{ c: 'library.seedDefaults' }`
- Extender `task.create` y `task.update` para aceptar `ruleSlugs?: string[]`.

**Eventos:**
- `{ t: 'library.updated'; rules: ReusableRule[]; prompts: ReusablePrompt[] }`

En `Workspace.handle(...)`: los comandos `library.*`, `rule.*` y `prompt.*` se atienden a nivel de `Workspace` sobre `globalDb` y hacen broadcast de `library.updated` (con la lista actualizada) igual que `workspace.saveProfile`.

### 5.2 Store de Zustand (`apps/desktop/src/state/store.ts`)

- Estado: `rules: ReusableRule[]`, `prompts: ReusablePrompt[]`, `contextTab: 'memory' | 'prompts' | 'rules'`.
- Actualizados en `snapshot` y en `library.updated` sin recrear referencias innecesarias.
- `setContextTab(tab)` permite que la paleta `⌘K` u otros componentes abran directamente la pestaña de **Prompts** o **Reglas** dentro de Context Hub.

---

## 6. Interfaz de usuario y rendimiento (`PERFORMANCE.md`)

### 6.1 Context Hub (`ContextScreen.tsx` + `PromptsTab.tsx` + `RulesTab.tsx`)

- En la parte superior de [ContextScreen.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/screens/ContextScreen.tsx), una barra segmentada limpia alterna entre:
  - **Memoria** (vista actual de 3 columnas intacta)
  - **Prompts** (lazy `PromptsTab.tsx`, con contador)
  - **Reglas** (lazy `RulesTab.tsx`, con contador de total y activas en el repo actual)
- **`RulesTab.tsx` (layout 2 columnas consistente con el resto de Nexo):**
  - Columna izquierda: buscador, filtro de scope (`Todos` / `Global` / `Perfil` / `Este repo`), filtro `Solo auto-aplicadas`, lista de reglas con badge de scope, pill de roles, contador de *«N prompts»* que la usan, y switch rápido de **Auto-aplicar**.
  - Columna derecha: formulario/editor con Título, Slug (auto-generado editable), Scope + selector de perfil si `scope === 'profile'`, Descripción, Roles opcionales (chips multi-selección), Tags, toggle Auto-aplicar, y editor Markdown con pestañas **Editar / Vista previa** (`<MarkdownView />`).
- **`PromptsTab.tsx` (layout 2 columnas):**
  - Columna izquierda: buscador (por título, slug, tag o contenido), filtro de scope, lista con `/slug`, badges de reglas vinculadas y contador de usos; botón **«Cargar plantillas iniciales»** (visible cuando está vacía o en el pie de lista).
  - Columna derecha: editor con Título, `/slug`, Scope, Descripción, selector visual de **Reglas vinculadas** (chips toggle sobre las reglas existentes + enlace rápido «+ Nueva regla»), badges automáticos detectados para `{{variables}}` en vivo (distinguiendo automáticas vs. personalizadas), editor Markdown **Editar / Vista previa**, y acciones **Guardar**, **Copiar Markdown** y **Eliminar**.

### 6.2 Selector rápido `PromptPicker.tsx`

Componente reutilizable liviano con dos modos de activación:
1. Botón compacto **`/ Prompt`** junto al campo de texto.
2. Trigger automático al escribir `/` al inicio del campo (o tras salto de línea), filtrando en tiempo real por título o `slug`, navegable con flechas `↑/↓`, `Enter` y `Esc`.

- Si el prompt seleccionado contiene variables personalizadas (`!v.builtin`), abre un pequeño popover/modal inline con un input por variable (pre-rellenado con `defaultValue` si existe) y vista previa del texto resultante antes de insertar.
- Al confirmar:
  - Inserta el texto renderizado en el campo destino.
  - Emite `onRulesAttached(prompt.ruleSlugs)` para que el formulario de tarea o `TaskDrawer` adjunte las reglas del prompt automáticamente como chips removibles.
  - Dispara `prompt.markUsed` para subir el contador de uso (los más usados suben primero en el picker).

**Puntos de integración:**
1. Modal **Nueva tarea** en [TasksScreen.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/screens/TasksScreen.tsx) (+ chips de reglas adjuntas editables).
2. Popover de creación rápida en [TopBar.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/components/TopBar.tsx).
3. [TaskDrawer.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/components/TaskDrawer.tsx): descripción de tarea, input de «Pasar la posta» y chips de reglas adjuntas en la tarea (con badge indicando cuántas reglas `autoApply` se aplican además).
4. Editor de Flujos: [FlowSettings.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/components/FlowSettings.tsx) (multi-chip `flow.rules`) y [StepFields.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/components/StepFields.tsx) (selector `step.prompt` por slug + opción «Expandir a instrucciones» + multi-chip `step.rules`).
5. [CommandPalette.tsx](file:///Users/thanatosartdev/Documents/Personal/hub-ia/apps/desktop/src/components/CommandPalette.tsx): búsqueda de prompts y reglas en `⌘K`.

### 6.3 Reglas de rendimiento ([PERFORMANCE.md](file:///Users/thanatosartdev/Documents/Personal/hub-ia/docs/PERFORMANCE.md))

- Todos los popovers de `PromptPicker` usan `bg-panel-solid` y `animate-[menu-in_.11s_ease-out]` (nunca `animate-[pop_...]` ni `backdrop-blur-*` redundante sobre el `<Canvas>` WebGL).
- `PromptsTab` y `RulesTab` cargados vía `React.lazy` dentro de `ContextScreen` (ya lazy), manteniendo `dist/assets/index-*.js <= 450 kB` e `index-*.css <= 90 kB`.
- Selectores estables en Zustand (`s.rules`, `s.prompts`) y cálculos de filtrado memoizados con `useMemo`.
- Todas las escrituras en lote (`seedDefaults`, limpieza de `rule_slugs_json` al borrar regla) envueltas en transacciones SQLite explícitas (`BEGIN` / `COMMIT`).

---

## 7. Estrategia de pruebas y criterios de cierre

1. **Tests unitarios de plantillas (`packages/core/src/prompt-library.test.ts`, probando `@hub/shared`):**
   - `slugifyLibraryName` (acentos, espacios, símbolos, longitud máxima).
   - `extractPromptVariables` (automáticas vs. custom, defaults, deduplicación).
   - `renderPromptTemplate` (reemplazo con valores, fallback a default, preservación de variables faltantes, sin inyección ni bucles).
2. **Tests `@hub/db` (`db.test.ts`):**
   - Migración v3 de `global.sqlite` (`rules` y `prompts`, unicidad `(scope, scope_id, slug)`).
   - Migración v14 de `hub.sqlite` (`tasks.rule_slugs`).
3. **Tests `@hub/workflows` (`workflows.test.ts`):**
   - Parseo y serialización YAML de `flow.rules`, `step.prompt` y `step.rules`.
   - Paso `custom` válido solo con `prompt` (sin `instructions`) e inválido si faltan ambos.
4. **Tests `@hub/core` (`prompt-library.test.ts`):**
   - CRUD completo de reglas y prompts, idempotencia de `seedDefaults`, limpieza de referencias en `prompts.rule_slugs_json` al borrar una regla.
   - Herencia `repo > profile > global` para un mismo `slug`.
   - Composición real en `Orchestrator.startRun`: verifica que `systemAppend` recibe reglas `autoApply` filtradas por rol + reglas del flujo + reglas del paso + reglas vinculadas al prompt + reglas de la tarea, deduplicadas por slug y respetando el tope de 12 000 caracteres.
   - Degradación controlada cuando un YAML referencia un prompt/regla ausente (emite `notice` warning y no bloquea pasos con `instructions`; falla con error claro en `custom` sin respaldo).
5. **Verificación final obligatoria:**
   - `pnpm --filter @hub/desktop build` (`index-*.js <= 450 kB`, `index-*.css <= 90 kB`, 0 warnings propios).
   - `pnpm test` y `pnpm typecheck` 100 % en verde.
