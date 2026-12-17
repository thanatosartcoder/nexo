# Librería de Prompts y Reglas Reutilizables (Fase 16) — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir una librería persistente en `~/.hub-ia/global.sqlite` con **Reglas** (`rules`) y **Prompts** (`prompts`) separados y componibles (N:M), con herencia `repo > profile > global`, variables `{{...}}`, integración nativa en Flujos (`.hub/flujos/*.yaml`) y `Orchestrator.startRun`, gestión en **Context Hub** (`Memoria · Prompts · Reglas`) e invocación rápida con `/` en tareas y flujos.

**Architecture:** Dos tablas independientes (`rules` y `prompts`) en `global.sqlite` (migración v3) más `tasks.rule_slugs` en `hub.sqlite` (migración v14). Un motor puro de variables en `@hub/shared` (`prompts.ts`) y un servicio `PromptLibrary` en `@hub/core` gestionan CRUD, resolución por scope y ensamblaje deduplicado de reglas en `systemAppend` (tope 12 000 caracteres). En UI, `ContextScreen` añade pestañas lazy `PromptsTab` y `RulesTab`, y un `PromptPicker` reutilizable con trigger `/` conecta prompts y reglas con tareas, `TaskDrawer`, flujos y `⌘K`.

**Tech Stack:** TypeScript, Node `node:sqlite`, Zod + `yaml` (`@hub/workflows`), Zustand + React 19 + Tailwind (`@hub/desktop`), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-17-prompts-and-rules-library-design.md`

## Global Constraints

- **Nombre visible:** `Nexo` (mantener `~/.hub-ia`, `.hub/`, `hub/<taskId>` sin cambiar).
- **Idioma:** texto de UI, mensajes de aviso/error y docs en **español**; identificadores de código, comentarios y mensajes de commit en **inglés**.
- **Rendimiento (`docs/PERFORMANCE.md`):**
  - Todos los popovers/menús sobre `<Canvas>` WebGL usan `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]` (nunca `animate-[pop_...]` ni `backdrop-blur-*` redundante).
  - `PromptsTab` y `RulesTab` cargados con `React.lazy` dentro de `ContextScreen`.
  - Selectores Zustand estables y escrituras SQLite en lote dentro de `BEGIN`/`COMMIT`.
  - Presupuesto final obligatorio: `dist/assets/index-*.js <= 450 kB`, `dist/assets/index-*.css <= 90 kB`, `pnpm test` y `pnpm typecheck` 100 % en verde.
- **Límite de reglas inyectadas:** 12 000 caracteres máximo en `systemAppend` (truncando al final de la última regla completa que quepa + aviso).
- **Sin archivos extra en los repos:** toda la librería vive en `~/.hub-ia/global.sqlite`.

---

## Mapa de archivos

| Acción | Ruta | Responsabilidad |
|---|---|---|
| Create | `packages/shared/src/prompts.ts` | Slugifier, extractor y renderizador puro de `{{variables}}` sin `eval`. |
| Modify | `packages/shared/src/types.ts` | Tipos `LibraryScope`, `ReusableRule`, `ReusablePrompt`, `Task.ruleSlugs`, `Snapshot.rules`/`prompts`. |
| Modify | `packages/shared/src/events.ts` | Comandos `library.*`/`rule.*`/`prompt.*`, evento `library.updated`, `ruleSlugs` en `task.create`/`task.update`. |
| Modify | `packages/shared/src/index.ts` | Re-exportar `./prompts`. |
| Modify | `packages/db/src/global.ts` | Migración v3: tablas `rules` y `prompts` con `UNIQUE(scope, scope_id, slug)`. |
| Modify | `packages/db/src/schema.ts` | Migración v14: `ALTER TABLE tasks ADD COLUMN rule_slugs TEXT`. |
| Modify | `packages/workflows/src/schema.ts` | `FlowSchema.rules`, `StepSchema.prompt`, `StepSchema.rules`, validación `custom` con `instructions` o `prompt`. |
| Modify | `packages/workflows/src/parse.ts` | Traducción `FIELD_ES` (`rules`/`prompt`) y serialización en `flowToYaml`. |
| Create | `packages/core/src/prompt-library.ts` | Servicio `PromptLibrary`: CRUD, herencia `repo > profile > global`, `seedDefaults`, composición deduplicada con tope 12k. |
| Modify | `packages/core/src/repo.ts` | Lectura/escritura de `rule_slugs` en `tasks`. |
| Modify | `packages/core/src/workflow-engine.ts` | `StepContext` con `promptSlug`/`ruleSlugs` y resolución de `step.prompt` en runtime. |
| Modify | `packages/core/src/orchestrator.ts` | Comandos de librería, inyección de `## Reglas activas` en `startRun`, resolución de `step.prompt`. |
| Modify | `packages/core/src/workspace.ts` | Instancia compartida de `PromptLibrary`, `snapshot()`, `handle()` y broadcast `library.updated`. |
| Create | `packages/core/src/prompt-library.test.ts` | Tests unitarios de plantillas + CRUD + herencia + integración `Orchestrator`/`WorkflowEngine`. |
| Modify | `packages/db/src/db.test.ts` | Tests de migración v3 (`global.sqlite`) y v14 (`hub.sqlite`). |
| Modify | `packages/workflows/src/workflows.test.ts` | Tests YAML de `flow.rules`, `step.prompt`, `step.rules` y pasos `custom`. |
| Modify | `apps/desktop/src/state/store.ts` | Estado `rules`, `prompts`, `contextTab`, eventos `library.updated` y `snapshot`. |
| Create | `apps/desktop/src/components/RulesTab.tsx` | Gestor 2 columnas de Reglas (lazy) con toggle Auto-aplicar, roles, conteo de prompts y MarkdownView. |
| Create | `apps/desktop/src/components/PromptsTab.tsx` | Gestor 2 columnas de Prompts (lazy) con chips de reglas vinculadas, detector de `{{variables}}` y plantillas. |
| Create | `apps/desktop/src/components/PromptPicker.tsx` | Botón `/ Prompt` + popover trigger `/` + mini formulario de variables custom. |
| Create | `apps/desktop/src/components/RuleChipsPicker.tsx` | Selector multi-chip reutilizable de reglas para tareas, flujos y pasos. |
| Modify | `apps/desktop/src/screens/ContextScreen.tsx` | Pestañas `Memoria · Prompts · Reglas` con `React.lazy`. |
| Modify | `apps/desktop/src/screens/TasksScreen.tsx` | `PromptPicker` y `RuleChipsPicker` en el modal de nueva tarea. |
| Modify | `apps/desktop/src/components/TopBar.tsx` | `PromptPicker` y `ruleSlugs` en creación rápida de tarea. |
| Modify | `apps/desktop/src/components/TaskDrawer.tsx` | `PromptPicker` en descripción/posta y chips de reglas adjuntas + conteo de auto-reglas. |
| Modify | `apps/desktop/src/components/FlowSettings.tsx` | `RuleChipsPicker` para `flow.rules`. |
| Modify | `apps/desktop/src/components/StepFields.tsx` | Selector `step.prompt` (referencia o expandir) y `RuleChipsPicker` para `step.rules`. |
| Modify | `apps/desktop/src/components/CommandPalette.tsx` | Búsqueda de prompts y reglas en `⌘K`. |

---

### Task 1: Shared types, IPC protocol, template variable engine & DB migrations

**Files:**
- Create: `packages/shared/src/prompts.ts`
- Modify: `packages/shared/src/types.ts`
- Modify: `packages/shared/src/events.ts`
- Modify: `packages/shared/src/index.ts`
- Modify: `packages/db/src/global.ts:42-54`
- Modify: `packages/db/src/schema.ts:151-157`
- Test: `packages/db/src/db.test.ts`
- Test: `packages/core/src/prompt-library.test.ts`

**Interfaces:**
- Consumes: `@hub/db` `openGlobalDb` / `openDb`, existing `Task` / `Snapshot` / `HubCommand` / `HubEvent`.
- Produces:
  - `@hub/shared`: `LibraryScope`, `ReusableRule`, `ReusablePrompt`, `PromptVariableSpec`, `BUILTIN_PROMPT_VARIABLES`, `LIBRARY_SLUG_RE`, `slugifyLibraryName(input: string): string`, `isValidLibrarySlug(slug: string): boolean`, `extractPromptVariables(body: string): PromptVariableSpec[]`, `renderPromptTemplate(body: string, values: Record<string, string | undefined>): string`.
  - `@hub/shared` protocol: `HubEvent` union member `{ t: 'library.updated'; rules: ReusableRule[]; prompts: ReusablePrompt[] }`; `HubCommand` members `library.list`, `rule.save`, `rule.delete`, `rule.toggleAutoApply`, `prompt.save`, `prompt.delete`, `prompt.markUsed`, `library.seedDefaults`; optional `ruleSlugs?: string[]` on `Task`, `task.create`, and `task.update`.
  - `@hub/db`: `rules` & `prompts` tables in `global.sqlite` (v3); `tasks.rule_slugs` column in `hub.sqlite` (v14).

- [ ] **Step 1: Write failing tests for DB migrations (v3 global + v14 repo) and shared template engine**

Add to `packages/db/src/db.test.ts`:
```ts
import { openGlobalDb } from './global';

it('migrates global.sqlite v3 with rules and prompts unique per (scope, scope_id, slug)', () => {
  const db = openGlobalDb(':memory:');
  try {
    db.prepare(
      `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('r1', 'estilo-php', 'Estilo PHP', 'Usa strict_types.', 'global', '', 1, '[]', '[]', '2026-12-17T00:00:00Z');
    // Same slug allowed in a different scope (repo override)
    db.prepare(
      `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('r2', 'estilo-php', 'Estilo PHP Repo', 'PSR-12.', 'repo', '/tmp/app', 1, '[]', '[]', '2026-12-17T00:00:00Z');
    // Duplicate (scope, scope_id, slug) rejected
    expect(() =>
      db
        .prepare(
          `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('r3', 'estilo-php', 'Dup', 'Dup', 'global', '', 0, '[]', '[]', '2026-12-17T00:00:00Z'),
    ).toThrow();
    db.prepare(
      `INSERT INTO prompts (id, slug, title, body, scope, scope_id, rule_slugs_json, tags_json, usage_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('p1', 'revisar-pr', 'Revisar PR', 'Revisa {{rama}}', 'global', '', '["estilo-php"]', '[]', 0, '2026-12-17T00:00:00Z');
    const row = db.prepare('SELECT slug, rule_slugs_json FROM prompts WHERE id = ?').get('p1') as { slug: string; rule_slugs_json: string };
    expect(row.slug).toBe('revisar-pr');
    expect(row.rule_slugs_json).toBe('["estilo-php"]');
  } finally {
    db.close();
  }
});

it('migrates hub.sqlite v14 adding tasks.rule_slugs column', () => {
  const db = openDb(':memory:');
  try {
    const cols = db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[];
    expect(cols.some((c) => c.name === 'rule_slugs')).toBe(true);
  } finally {
    db.close();
  }
});
```

Create `packages/core/src/prompt-library.test.ts` starting with the template engine tests:
```ts
import { describe, expect, it } from 'vitest';
import { extractPromptVariables, isValidLibrarySlug, renderPromptTemplate, slugifyLibraryName } from '@hub/shared';

describe('prompt template helpers (@hub/shared)', () => {
  it('slugifies Spanish titles into clean lowercase slugs', () => {
    expect(slugifyLibraryName('Revisión de PR (Backend / PHP)')).toBe('revision-de-pr-backend-php');
    expect(slugifyLibraryName('   !!!   ')).toBe('item');
    expect(isValidLibrarySlug('estilo-php-12')).toBe(true);
    expect(isValidLibrarySlug('Estilo PHP')).toBe(false);
    expect(isValidLibrarySlug('-bad')).toBe(false);
  });

  it('extracts deduplicated builtin and custom variables with defaults', () => {
    const vars = extractPromptVariables(
      'Analiza {{tarea}} en {{rama}} (entorno {{entorno|staging}}) y revisa {{modulo}} + {{entorno|prod}} + {{ticket}}.',
    );
    expect(vars).toEqual([
      { name: 'tarea', builtin: true },
      { name: 'rama', builtin: true },
      { name: 'entorno', defaultValue: 'staging', builtin: false },
      { name: 'modulo', builtin: true },
      { name: 'ticket', builtin: false },
    ]);
  });

  it('renders provided values, falls back to defaults, and preserves missing placeholders safely', () => {
    const out = renderPromptTemplate(
      'Tarea: {{tarea}}\nEntorno: {{entorno|staging}}\nTicket: {{ticket}}\nRama: {{rama}}',
      { tarea: 'APP-101', rama: 'feature/APP-101', entorno: '' },
    );
    expect(out).toBe('Tarea: APP-101\nEntorno: staging\nTicket: {{ticket}}\nRama: feature/APP-101');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @hub/db test && pnpm --filter @hub/core test -- src/prompt-library.test.ts`
Expected: FAIL (missing tables `rules`/`prompts`, missing column `rule_slugs`, missing exports from `@hub/shared`).

- [ ] **Step 3: Implement `packages/shared/src/prompts.ts` and update `@hub/shared` types, events, and index**

Create `packages/shared/src/prompts.ts`:
```ts
export const LIBRARY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export const BUILTIN_PROMPT_VARIABLES = ['tarea', 'descripcion', 'rama', 'repo', 'modulo', 'archivos'] as const;
export type BuiltinPromptVariable = (typeof BUILTIN_PROMPT_VARIABLES)[number];

const BUILTIN_SET = new Set<string>(BUILTIN_PROMPT_VARIABLES);
const VAR_RE = /\{\{([a-zA-Z_][a-zA-Z0-9_-]{0,39})(?:\|([^}\r\n]{0,120}))?\}\}/g;

export interface PromptVariableSpec {
  name: string;
  defaultValue?: string;
  builtin: boolean;
}

/** Normalizes any human title into a valid lowercase kebab-case slug. */
export function slugifyLibraryName(input: string, fallback = 'item'): string {
  const cleaned = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || fallback;
}

export function isValidLibrarySlug(slug: string): boolean {
  return LIBRARY_SLUG_RE.test(slug);
}

/** Extracts deduplicated {{var}} and {{var|default}} specs in order of first appearance. */
export function extractPromptVariables(body: string): PromptVariableSpec[] {
  const seen = new Set<string>();
  const out: PromptVariableSpec[] = [];
  VAR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAR_RE.exec(body)) !== null) {
    const name = match[1]!;
    if (seen.has(name)) continue;
    seen.add(name);
    const defaultValue = match[2] !== undefined ? match[2].trim() : undefined;
    out.push({
      name,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      builtin: BUILTIN_SET.has(name),
    });
  }
  return out;
}

/** Pure, eval-free template renderer: non-empty value -> defaultValue -> literal placeholder. */
export function renderPromptTemplate(body: string, values: Record<string, string | undefined>): string {
  VAR_RE.lastIndex = 0;
  return body.replace(VAR_RE, (full, name: string, rawDefault?: string) => {
    const val = values[name];
    if (typeof val === 'string' && val.trim() !== '') return val;
    if (rawDefault !== undefined && rawDefault.trim() !== '') return rawDefault.trim();
    return full;
  });
}
```

Export `./prompts` in `packages/shared/src/index.ts`:
```ts
export * from './prompts';
```

Add types in `packages/shared/src/types.ts`:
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
Add `ruleSlugs?: string[];` to `Task` interface, and `rules?: ReusableRule[]; prompts?: ReusablePrompt[];` to `Snapshot` interface.

Add to `packages/shared/src/events.ts`:
- Import `ReusablePrompt, ReusableRule` from `./types`.
- Event union: `| { t: 'library.updated'; rules: ReusableRule[]; prompts: ReusablePrompt[] }`
- Extend `task.create` with `ruleSlugs?: string[]` and `task.update` with `ruleSlugs?: string[] | null`.
- Command union:
```ts
  /** Reusable prompts & rules library (Plan 5, Fase 16). */
  | { c: 'library.list' }
  | { c: 'library.seedDefaults' }
  | { c: 'rule.save'; rule: Omit<ReusableRule, 'id' | 'updatedAt'> & { id?: string } }
  | { c: 'rule.delete'; id: string }
  | { c: 'rule.toggleAutoApply'; id: string; autoApply: boolean }
  | { c: 'prompt.save'; prompt: Omit<ReusablePrompt, 'id' | 'usageCount' | 'updatedAt'> & { id?: string } }
  | { c: 'prompt.delete'; id: string }
  | { c: 'prompt.markUsed'; id: string }
```

- [ ] **Step 4: Add DB migration v3 in `packages/db/src/global.ts` and v14 in `packages/db/src/schema.ts`**

Append to `GLOBAL_MIGRATIONS` in `packages/db/src/global.ts`:
```sql
  /* 3 — Plan 5 Fase 16: reusable rules and prompts library with scope inheritance */ `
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
  `,
```

Append to `MIGRATIONS` in `packages/db/src/schema.ts`:
```sql
  // 14 · Plan 5 Fase 16: reusable rule slugs explicitly attached to a task.
  `
  ALTER TABLE tasks ADD COLUMN rule_slugs TEXT;
  `,
```

- [ ] **Step 5: Run tests and typecheck to verify Task 1 passes**

Run: `pnpm --filter @hub/db test && pnpm --filter @hub/core test -- src/prompt-library.test.ts && pnpm --filter @hub/shared typecheck && pnpm --filter @hub/db typecheck`
Expected: PASS.

- [ ] **Step 6: Commit Task 1**

```bash
git add packages/shared/src/prompts.ts packages/shared/src/types.ts packages/shared/src/events.ts packages/shared/src/index.ts packages/db/src/global.ts packages/db/src/schema.ts packages/db/src/db.test.ts packages/core/src/prompt-library.test.ts
git commit -m "feat(shared,db): add reusable prompts/rules protocol, template engine and migrations"
```

---

### Task 2: Workflow YAML schema extension (`@hub/workflows`)

**Files:**
- Modify: `packages/workflows/src/schema.ts:33-66, 148-190`
- Modify: `packages/workflows/src/parse.ts:15-29, 134-150`
- Test: `packages/workflows/src/workflows.test.ts`

**Interfaces:**
- Consumes: `LIBRARY_SLUG_RE` from `@hub/shared` (or inline regex `/^[a-z0-9][a-z0-9-]{0,47}$/` if `@hub/workflows` does not depend on `@hub/shared` — verify `packages/workflows/package.json` first and import cleanly).
- Produces:
  - `Flow.rules?: string[]` (optional flow-wide rule slugs, max 20)
  - `FlowStep.prompt?: string` (optional prompt slug reference)
  - `FlowStep.rules?: string[]` (optional per-step rule slugs, max 20)
  - `custom` step accepted when `instructions` OR `prompt` is present.
  - `flowToYaml(flow)` preserves `rules` at flow and step levels and `prompt` at step level.

- [ ] **Step 1: Write failing tests in `packages/workflows/src/workflows.test.ts`**

```ts
describe('reusable prompts and rules in flow YAML (Fase 16)', () => {
  it('parses and round-trips flow.rules, step.prompt and step.rules', () => {
    const yaml = `
name: Flujo con librería
version: 1
rules:
  - estilo-php
  - correr-tests
steps:
  - role: custom
    name: Arquitectura
    model: gemini-4-carbon
    prompt: task-architect
    rules:
      - solo-lectura
  - role: implementer
    model: claude-sonnet-5-5
    instructions: Aplica los cambios
`;
    const parsed = parseFlowYaml(yaml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.flow.rules).toEqual(['estilo-php', 'correr-tests']);
    expect(parsed.flow.steps[0]).toMatchObject({
      role: 'custom',
      prompt: 'task-architect',
      rules: ['solo-lectura'],
    });

    const dumped = flowToYaml(parsed.flow);
    expect(dumped).toContain('rules:');
    expect(dumped).toContain('prompt: task-architect');
    const reparsed = parseFlowYaml(dumped);
    expect(reparsed.ok).toBe(true);
  });

  it('rejects a custom step when both instructions and prompt are missing, and rejects invalid slugs', () => {
    const missingBoth = parseFlowYaml(`
name: Inválido
version: 1
steps:
  - role: custom
    model: gemini-4-neon
`);
    expect(missingBoth.ok).toBe(false);

    const badSlug = parseFlowYaml(`
name: Slug malo
version: 1
rules:
  - "No Es Slug"
steps:
  - role: implementer
    model: gemini-4-neon
`);
    expect(badSlug.ok).toBe(false);
    if (!badSlug.ok) {
      expect(badSlug.issues[0]?.path).toContain('reglas');
    }
  });
});
```

- [ ] **Step 2: Run workflow tests to verify failure**

Run: `pnpm --filter @hub/workflows test`
Expected: FAIL (`unrecognized_keys: rules, prompt`).

- [ ] **Step 3: Extend `StepSchema`, `FlowSchema`, `FIELD_ES`, and `flowToYaml`**

In `packages/workflows/src/schema.ts`:
```ts
const librarySlug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, 'usa minúsculas, números y guiones (ej. estilo-php)');
```
- Add to `StepSchema`:
```ts
    /** Optional reusable prompt slug from the user's library (Fase 16). */
    prompt: librarySlug.optional(),
    /** Optional reusable rule slugs attached specifically to this step (Fase 16). */
    rules: z.array(librarySlug).max(20, 'máximo 20 reglas por paso').optional(),
```
- Update `StepSchema.superRefine` custom check:
```ts
    if (s.role === 'custom' && !s.instructions?.trim() && !s.prompt?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'un paso personalizado necesita instrucciones o un prompt' });
    }
```
- Add to `FlowSchema`:
```ts
    /** Optional reusable rule slugs shared across every step of this flow (Fase 16). */
    rules: z.array(librarySlug).max(20, 'máximo 20 reglas por flujo').optional(),
```
- In `packages/workflows/src/parse.ts`:
  - Add `rules: 'reglas'` and `prompt: 'prompt'` to `FIELD_ES`.
  - In `flowToYaml(flow)`: include `...(f.rules?.length ? { rules: f.rules } : {})` in `out`.

- [ ] **Step 4: Run workflow tests and typecheck**

Run: `pnpm --filter @hub/workflows test && pnpm --filter @hub/workflows typecheck`
Expected: PASS.

- [ ] **Step 5: Commit Task 2**

```bash
git add packages/workflows/src/schema.ts packages/workflows/src/parse.ts packages/workflows/src/workflows.test.ts
git commit -m "feat(workflows): support reusable prompt and rules references in flow YAML"
```

---

### Task 3: `PromptLibrary` service + `Orchestrator`, `WorkflowEngine` & `Workspace` integration (`@hub/core`)

**Files:**
- Create: `packages/core/src/prompt-library.ts`
- Modify: `packages/core/src/repo.ts:87-145`
- Modify: `packages/core/src/workflow-engine.ts:26-60, 365-445, 500-560`
- Modify: `packages/core/src/orchestrator.ts` (config, snapshot, commands, `createTask`, `updateTask`, `startRun`)
- Modify: `packages/core/src/workspace.ts:135-165, 330-445`
- Test: `packages/core/src/prompt-library.test.ts`

**Interfaces:**
- Consumes: `@hub/shared` (`ReusableRule`, `ReusablePrompt`, `LibraryScope`, `slugifyLibraryName`, `isValidLibrarySlug`, `renderPromptTemplate`), `@hub/db` (`GlobalDb`, `newId`, `now`), `@hub/workflows` (`Flow.rules`, `FlowStep.prompt`, `FlowStep.rules`).
- Produces:
  - `PromptLibrary` class:
    - `listRules(): ReusableRule[]`
    - `listPrompts(): ReusablePrompt[]`
    - `saveRule(input): ReusableRule`
    - `deleteRule(id: string): void`
    - `toggleRuleAutoApply(id: string, autoApply: boolean): ReusableRule`
    - `savePrompt(input): ReusablePrompt`
    - `deletePrompt(id: string): void`
    - `markPromptUsed(id: string): void`
    - `seedDefaults(): { rulesAdded: number; promptsAdded: number }`
    - `resolvePrompt(slug: string, ctx: { repoPath: string; profileIds: string[] }): ReusablePrompt | undefined`
    - `resolveEffectiveRules(ctx: { repoPath: string; profileIds: string[]; role?: string; explicitSlugs?: string[]; maxChars?: number }): { rules: ReusableRule[]; missingSlugs: string[]; truncated: boolean; formattedBlock: string }`
  - `Orchestrator` injects `## Reglas activas` into `systemAppend` on every `startRun`, persists `task.ruleSlugs`, resolves `step.prompt` & `flow.rules`/`step.rules` in `WorkflowEngine`.
  - `Workspace` serves `library.*`, `rule.*`, `prompt.*` globally, attaches `rules`/`prompts` to `snapshot()`, and broadcasts `library.updated`.

- [x] **Step 1: Write failing tests in `packages/core/src/prompt-library.test.ts`**

Add integration & service tests to `packages/core/src/prompt-library.test.ts`:
```ts
import { resolve } from 'node:path';
import { openGlobalDb } from '@hub/db';
import { PromptLibrary } from './prompt-library';
import { makeFakeAdapter, makeRepo, makeTestOrchestrator } from './test-helpers';

describe('PromptLibrary service', () => {
  it('enforces repo > profile > global precedence and preserves links when deleting a repo override', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      lib.saveRule({
        slug: 'estilo',
        title: 'Estilo global',
        body: 'Regla global',
        scope: 'global',
        scopeId: '',
        autoApply: true,
        roles: [],
        tags: ['general'],
      });
      lib.saveRule({
        slug: 'estilo',
        title: 'Estilo perfil',
        body: 'Regla perfil',
        scope: 'profile',
        scopeId: 'prof-1',
        autoApply: true,
        roles: [],
        tags: [],
      });
      const repoRule = lib.saveRule({
        slug: 'estilo',
        title: 'Estilo repo',
        body: 'Regla repo',
        scope: 'repo',
        scopeId: '/tmp/my-repo',
        autoApply: true,
        roles: [],
        tags: [],
      });
      const p = lib.savePrompt({
        slug: 'implementar',
        title: 'Implementar',
        body: 'Implementa {{tarea}}',
        scope: 'global',
        scopeId: '',
        ruleSlugs: ['estilo'],
        tags: [],
      });

      const resolvedRepo = lib.resolveEffectiveRules({
        repoPath: '/tmp/my-repo',
        profileIds: ['prof-1'],
        role: 'implementer',
        explicitSlugs: p.ruleSlugs,
      });
      expect(resolvedRepo.rules).toHaveLength(1);
      expect(resolvedRepo.rules[0]!.body).toBe('Regla repo');

      // Deleting ONLY the repo override must NOT strip 'estilo' from prompts because global/profile still exist
      lib.deleteRule(repoRule.id);
      expect(lib.listPrompts()[0]!.ruleSlugs).toEqual(['estilo']);
      const afterRepoDelete = lib.resolveEffectiveRules({
        repoPath: '/tmp/my-repo',
        profileIds: ['prof-1'],
      });
      expect(afterRepoDelete.rules[0]!.body).toBe('Regla perfil');
    } finally {
      gdb.close();
    }
  });

  it('strips rule slug from prompts only when no rule with that slug remains in any scope', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      const r = lib.saveRule({
        slug: 'solo-una',
        title: 'Regla única',
        body: 'Contenido',
        scope: 'global',
        scopeId: '',
        autoApply: false,
        roles: [],
        tags: [],
      });
      lib.savePrompt({
        slug: 'p1',
        title: 'Prompt 1',
        body: 'Hola',
        scope: 'global',
        scopeId: '',
        ruleSlugs: ['solo-una'],
        tags: [],
      });
      lib.deleteRule(r.id);
      expect(lib.listPrompts()[0]!.ruleSlugs).toEqual([]);
    } finally {
      gdb.close();
    }
  });

  it('filters autoApply rules by role, deduplicates explicit slugs, reports missing slugs, and enforces 12k char cap', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      lib.saveRule({
        slug: 'solo-tester',
        title: 'Solo Tester',
        body: 'Corre pruebas',
        scope: 'global',
        scopeId: '',
        autoApply: true,
        roles: ['tester'],
        tags: [],
      });
      lib.saveRule({
        slug: 'grande-1',
        title: 'Grande 1',
        body: 'A'.repeat(7000),
        scope: 'global',
        scopeId: '',
        autoApply: false,
        roles: [],
        tags: [],
      });
      lib.saveRule({
        slug: 'grande-2',
        title: 'Grande 2',
        body: 'B'.repeat(7000),
        scope: 'global',
        scopeId: '',
        autoApply: false,
        roles: [],
        tags: [],
      });

      const res = lib.resolveEffectiveRules({
        repoPath: '/tmp/r',
        profileIds: [],
        role: 'implementer',
        explicitSlugs: ['grande-1', 'grande-1', 'grande-2', 'inexistente'],
      });
      expect(res.rules.map((r) => r.slug)).toEqual(['grande-1']);
      expect(res.missingSlugs).toEqual(['inexistente']);
      expect(res.truncated).toBe(true);
      expect(res.formattedBlock.length).toBeLessThanOrEqual(12_000);
    } finally {
      gdb.close();
    }
  });

  it('seeds starter rules and prompts idempotently', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      const first = lib.seedDefaults();
      expect(first.rulesAdded).toBeGreaterThanOrEqual(4);
      expect(first.promptsAdded).toBeGreaterThanOrEqual(4);
      const second = lib.seedDefaults();
      expect(second.rulesAdded).toBe(0);
      expect(second.promptsAdded).toBe(0);
    } finally {
      gdb.close();
    }
  });
});

describe('Orchestrator + WorkflowEngine prompt/rule injection', () => {
  it('injects autoApply, task-attached, flow, step, and prompt-linked rules into systemAppend and renders step.prompt variables', async () => {
    const repoPath = makeRepo();
    const captured: { prompt: string; systemAppend?: string }[] = [];
    const adapter = makeFakeAdapter('gemini', (req) => {
      captured.push({ prompt: req.prompt, systemAppend: req.systemAppend });
    });
    const gdb = openGlobalDb(':memory:');
    const { orch, cleanup } = await makeTestOrchestrator({ repoPath, globalDb: gdb, adapters: [adapter] });
    try {
      await orch.handle({
        c: 'rule.save',
        rule: {
          slug: 'regla-auto',
          title: 'Auto global',
          body: 'Siempre valida entradas.',
          scope: 'global',
          scopeId: '',
          autoApply: true,
          roles: [],
          tags: [],
        },
      });
      await orch.handle({
        c: 'rule.save',
        rule: {
          slug: 'regla-prompt',
          title: 'Del prompt',
          body: 'Responde con checklist.',
          scope: 'global',
          scopeId: '',
          autoApply: false,
          roles: [],
          tags: [],
        },
      });
      await orch.handle({
        c: 'rule.save',
        rule: {
          slug: 'regla-flujo',
          title: 'Del flujo',
          body: 'No modifiques migraciones existentes.',
          scope: 'global',
          scopeId: '',
          autoApply: false,
          roles: [],
          tags: [],
        },
      });
      await orch.handle({
        c: 'prompt.save',
        prompt: {
          slug: 'analizar-tarea',
          title: 'Analizar tarea',
          body: 'Analiza {{tarea}} en el repo {{repo}} (rama {{rama}}).',
          scope: 'global',
          scopeId: '',
          ruleSlugs: ['regla-prompt'],
          tags: [],
        },
      });

      const yaml = `
name: Análisis guiado
version: 1
rules:
  - regla-flujo
steps:
  - role: custom
    name: Analista
    model: gemini-4-neon
    prompt: analizar-tarea
    instructions: Enfócate en riesgos.
`;
      await orch.handle({ c: 'flow.save', yaml });
      await orch.handle({ c: 'task.create', title: 'APP-204', description: 'Detalle', ruleSlugs: [] });
      const taskId = orch.snapshot().tasks[0]!.id;
      await orch.handle({ c: 'flow.apply', taskId, slug: 'analisis-guiado' });
      await orch.idle();

      expect(captured).toHaveLength(1);
      expect(captured[0]!.prompt).toContain('Analiza APP-204');
      expect(captured[0]!.prompt).toContain('Enfócate en riesgos.');
      expect(captured[0]!.systemAppend).toContain('## Reglas activas');
      expect(captured[0]!.systemAppend).toContain('Siempre valida entradas.');
      expect(captured[0]!.systemAppend).toContain('Responde con checklist.');
      expect(captured[0]!.systemAppend).toContain('No modifiques migraciones existentes.');
    } finally {
      cleanup();
      gdb.close();
    }
  });
});
```
*(Note: inspect `packages/core/src/test-helpers.ts` before writing the exact helper call in Step 1 so imports match existing helper signatures.)*

- [x] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @hub/core test -- src/prompt-library.test.ts`
Expected: FAIL (`Cannot find module './prompt-library'`).

- [x] **Step 3: Implement `packages/core/src/prompt-library.ts`**

Create `packages/core/src/prompt-library.ts`:
- `MAX_RULES_BLOCK_CHARS = 12_000`.
- `class PromptLibrary`:
  - `constructor(private readonly db: GlobalDb)`
  - Validates `title`, `body`, `scope`, normalizes `scopeId` (`scope === 'global' ? '' : scope === 'repo' ? resolve(scopeId) : scopeId.trim()`), normalizes `slug` with `slugifyLibraryName(input.slug || input.title)` and checks `isValidLibrarySlug`.
  - Checks for duplicate `(scope, scope_id, slug)` (excluding `id` on update) and throws a clear Spanish error: `Ya existe una regla/un prompt con el slug «...» en ese alcance.`
  - `deleteRule(id)`: inside `BEGIN ... COMMIT`:
    1. Reads `slug` of row `id`.
    2. Deletes `WHERE id = ?`.
    3. Checks `SELECT COUNT(*) AS n FROM rules WHERE slug = ?`.
    4. Only if `n === 0`, scans `prompts` whose `rule_slugs_json` contains that slug and updates them without that slug.
  - `seedDefaults()`: inside `BEGIN ... COMMIT`, inserts 4 practical rules (`verificar-antes-de-cerrar`, `cambios-minimos`, `seguridad-y-validacion`, `estilo-y-tests`) and 4 practical prompts (`arquitecto-de-tarea`, `revisar-pr`, `corregir-bug`, `escribir-tests`) with `INSERT OR IGNORE`, returning counts added.
  - `resolvePrompt(slug, { repoPath, profileIds })`: queries matching rows for `slug` and picks highest priority (`repo` matching `resolve(repoPath)` > `profile` matching `profileIds` > `global`).
  - `resolveEffectiveRules({ repoPath, profileIds, role, explicitSlugs, maxChars = MAX_RULES_BLOCK_CHARS })`:
    1. Builds candidate map by `slug` honoring `repo > profile > global` for all applicable scopes (`global`, `profileIds`, `resolve(repoPath)`).
    2. Selects every applicable rule where `autoApply === true` AND (`roles.length === 0 || (role && roles.includes(role))`).
    3. Adds every `slug` in `explicitSlugs` (deduplicated): if found in the candidate map, adds it (regardless of `autoApply` or `roles` — explicit attachment always wins); if not found, pushes to `missingSlugs`.
    4. Formats `## Reglas activas\n\n` + each rule as `### ${rule.title} (${rule.slug})\n${rule.body.trim()}\n\n`. Stops adding rules before exceeding `maxChars`, setting `truncated = true`.

- [x] **Step 4: Wire `CoreRepo`, `WorkflowEngine`, `Orchestrator`, and `Workspace`**

1. **`packages/core/src/repo.ts`**:
   - Accept optional `ruleSlugs?: string[]` in `insertTask` and `updateTask` (`ruleSlugs?: string[] | null`), stored as JSON in `rule_slugs`.
   - Parse `rule_slugs` back into `task.ruleSlugs` in `task(...)` (omit when empty).
2. **`packages/core/src/workflow-engine.ts`**:
   - Add `promptSlug?: string; ruleSlugs?: string[]` to `StepContext`.
   - Add optional `resolveStepPrompt?(taskId: string, step: FlowStep): Promise<{ text?: string; ruleSlugs: string[]; missingSlug?: string }>` to `EngineHost`.
   - In `contextFor(row, flow, i, branch?)`: attach `promptSlug: step.prompt` and `ruleSlugs: [...new Set([...(flow.rules ?? []), ...(step.rules ?? [])])]`.
   - In `startStep` / `startParallelStep` / `startArenaStep`: if `step.prompt` is set, call `this.h.resolveStepPrompt?.(row.task_id, step)`:
     - If `missingSlug` is returned: emit `{ t: 'notice', tone: 'warn', message: ... }`; if `step.role === 'custom'` and `!step.instructions?.trim()`, throw an error so the step fails with a clear message instead of running empty.
     - Otherwise append `resolved.ruleSlugs` into `ctx.ruleSlugs`, and prepend/merge `resolved.text` (plus `step.instructions` when also present) into the step prompt sent to `startRun`.
3. **`packages/core/src/orchestrator.ts`**:
   - Add `promptLibrary?: PromptLibrary` and `profileIdsForRepo?: () => string[]` to `OrchestratorConfig`.
   - If `promptLibrary` is omitted, create one lazily over `cfg.globalDb ?? cfg.db` when `rules` table exists (so single-repo tests passing `globalDb` work identically to `Workspace`).
   - Include `rules: this.promptLibrary?.listRules() ?? []` and `prompts: this.promptLibrary?.listPrompts() ?? []` in `snapshot()`.
   - Handle `library.list`, `library.seedDefaults`, `rule.save`, `rule.delete`, `rule.toggleAutoApply`, `prompt.save`, `prompt.delete`, `prompt.markUsed` (emitting `library.updated`).
   - Wire `ruleSlugs` through `task.create` (`createTask`) and `task.update` (`updateTask`).
   - Implement `resolveStepPrompt(taskId, step)` using `this.promptLibrary.resolvePrompt(...)` + `renderPromptTemplate(prompt.body, { tarea, descripcion, rama, repo, modulo, archivos })` (fetching worktree changed files safely if worktree exists).
   - In `startRun(...)`: resolve effective rules via `this.promptLibrary?.resolveEffectiveRules({ repoPath: this.cfg.repoPath, profileIds, role: step?.role ?? opts.role, explicitSlugs })`; emit `notice` warning for `missingSlugs` or `truncated`; append `formattedBlock` to `systemAppend`.
4. **`packages/core/src/workspace.ts`**:
   - Create `private readonly promptLibrary: PromptLibrary` in constructor using `cfg.globalDb`.
   - Pass `promptLibrary: this.promptLibrary` and `profileIdsForRepo: () => this.profileIdsFor(resolved)` to each `Orchestrator` in `openEntry`.
   - Include `rules: this.promptLibrary.listRules()` and `prompts: this.promptLibrary.listPrompts()` in `snapshot()`.
   - Handle `library.list`, `library.seedDefaults`, `rule.save`, `rule.delete`, `rule.toggleAutoApply`, `prompt.save`, `prompt.delete`, `prompt.markUsed` directly in `Workspace.handle(...)` and broadcast `{ t: 'library.updated', rules, prompts }`.

- [x] **Step 5: Run all core tests and typecheck**

Run: `pnpm --filter @hub/core test && pnpm --filter @hub/core typecheck`
Expected: PASS (all existing 132+ tests plus all new `prompt-library.test.ts` tests).

- [x] **Step 6: Commit Task 3**

```bash
git add packages/core/src/prompt-library.ts packages/core/src/prompt-library.test.ts packages/core/src/repo.ts packages/core/src/workflow-engine.ts packages/core/src/orchestrator.ts packages/core/src/workspace.ts
git commit -m "feat(core): add PromptLibrary service and wire prompt/rule resolution into Orchestrator and flows"
```

---

### Task 4: Desktop store, Context Hub tabs (`PromptsTab` & `RulesTab`) & Command Palette (`@hub/desktop`)

**Files:**
- Modify: `apps/desktop/src/state/store.ts`
- Create: `apps/desktop/src/components/RulesTab.tsx`
- Create: `apps/desktop/src/components/PromptsTab.tsx`
- Modify: `apps/desktop/src/screens/ContextScreen.tsx`
- Modify: `apps/desktop/src/components/CommandPalette.tsx`

**Interfaces:**
- Consumes: `ReusableRule`, `ReusablePrompt`, `LibraryScope`, `extractPromptVariables`, `slugifyLibraryName` from `@hub/shared`; `ROLES`, `ROLE_LABEL` from `@hub/workflows`; `MarkdownView` from `./MarkdownView`; Zustand `useHub`.
- Produces:
  - Store fields: `rules: ReusableRule[]`, `prompts: ReusablePrompt[]`, `contextTab: 'memory' | 'prompts' | 'rules'`, `setContextTab(tab)`, `selectedLibraryItemId?: string`, `openLibraryItem(tab: 'prompts' | 'rules', id?: string)`.
  - Lazy UI views `RulesTab` & `PromptsTab` mounted inside `ContextScreen`.
  - `CommandPalette` searches and opens/copies prompts and rules.

- [x] **Step 1: Extend Zustand store (`apps/desktop/src/state/store.ts`)**

Add to `HubState`:
```ts
  /** Reusable prompts & rules library (Plan 5, Fase 16). */
  rules: ReusableRule[];
  prompts: ReusablePrompt[];
  contextTab: 'memory' | 'prompts' | 'rules';
  selectedLibraryId?: string;
  setContextTab: (tab: 'memory' | 'prompts' | 'rules', selectedId?: string) => void;
```
Initialize `rules: []`, `prompts: []`, `contextTab: 'memory'`.
In `applyEvent`:
- `case 'snapshot'`: set `rules: e.snapshot.rules ?? []`, `prompts: e.snapshot.prompts ?? []`.
- `case 'library.updated'`: set `rules: e.rules`, `prompts: e.prompts`.
In `setContextTab(tab, selectedId)`: sets `contextTab: tab`, `selectedLibraryId: selectedId`.

- [x] **Step 2: Create `apps/desktop/src/components/RulesTab.tsx`**

Implement a clean 2-column layout matching `ContextScreen`:
- Left column (`w-[340px]`):
  - Search input (title, slug, tag, body).
  - Scope filter chips (`Todos`, `Global`, `Perfil`, `Este repo`) + `Auto-aplicadas` filter toggle.
  - List of rules showing: title, `/slug`, scope badge (`Global` / perfil / repo), role pills (if restricted), `Usada por N prompts` counter, and an inline toggle button to flip `autoApply` (`send({ c: 'rule.toggleAutoApply', id, autoApply })`).
  - Footer button `+ Nueva regla` + `Cargar plantillas` (when list is empty).
- Right column (editor/viewer):
  - Form for creating/editing: Título, Slug (auto-derived until manually edited), Alcance (`global` | `profile` | `repo`, with profile dropdown when `profile`), Descripción, Roles opcionales (chips toggle over `ROLES` excluding `approval`), Etiquetas (comma-separated), Switch `Auto-aplicar en este alcance`, and Markdown body with `Editar` / `Vista previa` tabs using `<MarkdownView />`.
  - Footer actions: `Guardar regla`, `Copiar Markdown`, `Eliminar` (with confirmation if used by `N > 0` prompts).

- [x] **Step 3: Create `apps/desktop/src/components/PromptsTab.tsx`**

Implement a clean 2-column layout matching `RulesTab`:
- Left column (`w-[340px]`):
  - Search input (title, slug, tag, body) + Scope filter chips.
  - List of prompts showing: title, `/slug`, scope badge, linked rule count (`N reglas`), usage count.
  - Footer buttons: `+ Nuevo prompt` and `Cargar plantillas iniciales` (`send({ c: 'library.seedDefaults' })`).
- Right column:
  - Form for creating/editing: Título, Slug (`/slug`), Alcance (`global` | `profile` | `repo`), Descripción, Etiquetas.
  - **Reglas vinculadas (`ruleSlugs`):** interactive chips listing all available rules (deduplicated by `slug`) so clicking toggles linkage on/off, plus a quick `+ Nueva regla` link that switches `contextTab` to `'rules'`.
  - **Variables detectadas:** live chips from `extractPromptVariables(body)` distinguishing automáticas (`{{tarea}}`, `{{rama}}`, etc.) from personalizadas (`{{custom}}` with default badge if present).
  - Markdown body editor with `Editar` / `Vista previa` tabs using `<MarkdownView />`.
  - Footer actions: `Guardar prompt`, `Copiar Markdown`, `Eliminar`.

- [x] **Step 4: Add segmented tabs to `apps/desktop/src/screens/ContextScreen.tsx` and wire `CommandPalette.tsx`**

- In `ContextScreen.tsx`:
  - Lazy-load `PromptsTab` and `RulesTab` with `React.lazy(...)`.
  - Render a compact top segmented header (`Memoria` · `Prompts (N)` · `Reglas (M)`) backed by `useHub((s) => s.contextTab)` and `setContextTab`.
  - When `contextTab === 'memory'`, render the existing 3-column layout unchanged; when `'prompts'` or `'rules'`, render the lazy tab inside `<Suspense>`.
- In `CommandPalette.tsx`:
  - Add search groups for **Prompts** (click → copies Markdown or opens in Context Hub → Prompts) and **Reglas** (click → switches to `context` section + `rules` tab with that rule selected).

- [x] **Step 5: Verify desktop build and typecheck**

Run: `pnpm --filter @hub/desktop typecheck && pnpm --filter @hub/desktop build`
Expected: PASS; `PromptsTab-*.js` and `RulesTab-*.js` emitted as separate lazy chunks; `index-*.js <= 450 kB`.

- [x] **Step 6: Commit Task 4**

```bash
git add apps/desktop/src/state/store.ts apps/desktop/src/components/RulesTab.tsx apps/desktop/src/components/PromptsTab.tsx apps/desktop/src/screens/ContextScreen.tsx apps/desktop/src/components/CommandPalette.tsx
git commit -m "feat(desktop): add Prompts and Rules tabs in Context Hub and Command Palette search"
```

---

### Task 5: `PromptPicker` (`/` trigger + variables form), `RuleChipsPicker`, Task/Drawer/Flow integrations & `PERFORMANCE.md` gate

**Files:**
- Create: `apps/desktop/src/components/PromptPicker.tsx`
- Create: `apps/desktop/src/components/RuleChipsPicker.tsx`
- Modify: `apps/desktop/src/screens/TasksScreen.tsx`
- Modify: `apps/desktop/src/components/TopBar.tsx`
- Modify: `apps/desktop/src/components/TaskDrawer.tsx`
- Modify: `apps/desktop/src/components/FlowSettings.tsx`
- Modify: `apps/desktop/src/components/StepFields.tsx`

**Interfaces:**
- Consumes: `useHub` (`prompts`, `rules`, `repos`, `profiles`, `send`), `extractPromptVariables`, `renderPromptTemplate` from `@hub/shared`.
- Produces:
  - `PromptPicker` (`triggerButton` + `detectSlashTrigger(value)` helper + keyboard-navigable popover with `bg-panel-solid` & `animate-[menu-in_.11s_ease-out]` + inline variable fill modal when custom variables exist).
  - `RuleChipsPicker` (`selectedSlugs`, `onChange`, optional `autoCount` badge).
  - Seamless insertion into New Task modal, TopBar quick task, TaskDrawer description/handoff, `FlowSettings` (`flow.rules`), and `StepFields` (`step.prompt` + `step.rules`).

- [ ] **Step 1: Create `apps/desktop/src/components/RuleChipsPicker.tsx`**

Lightweight, memoized multi-chip selector:
- Computes available rules deduplicated by `slug` honoring `repo > profile > global` for the active repo.
- Displays currently attached slugs as removable chips (highlighting missing slugs in amber if a YAML references an unknown slug).
- Compact `+ Regla` button opens a popover (`bg-panel-solid animate-[menu-in_.11s_ease-out]`) to toggle rules on/off with search filter and scope badge.
- Optional `autoApplyCount` hint (e.g., `+2 reglas automáticas activas`).

- [ ] **Step 2: Create `apps/desktop/src/components/PromptPicker.tsx`**

Reusable prompt picker:
- Exports `PromptPickerButton` (compact `/ Prompt` button opening a searchable popover styled with `bg-panel-solid animate-[menu-in_.11s_ease-out]`, sorted by `usageCount DESC, title ASC`, scoped to applicable `repo > profile > global` prompts).
- Exports `SlashPromptMenu` (anchored popover shown whenever a textarea/input's active line starts with `/query`, navigable via `ArrowUp`, `ArrowDown`, `Enter`, `Escape`).
- When a prompt is picked:
  - Computes builtin values from optional `context` prop (`tarea`, `descripcion`, `rama`, `repo`, `modulo`).
  - Inspects `extractPromptVariables(prompt.body).filter((v) => !v.builtin)`.
  - If there are custom variables, opens a compact variable-fill panel (1 input per variable prefilled with `defaultValue`, live rendered preview, `Insertar` / `Cancelar`).
  - Calls `onSelect({ text: rendered, ruleSlugs: prompt.ruleSlugs, prompt })` and sends `{ c: 'prompt.markUsed', id: prompt.id }`.

- [ ] **Step 3: Wire `PromptPicker` and `RuleChipsPicker` into `TasksScreen.tsx`, `TopBar.tsx`, and `TaskDrawer.tsx`**

- **`TasksScreen.tsx` (modal Nueva tarea):**
  - Add `ruleSlugs` local state (cleared on close/submit).
  - Add `PromptPickerButton` and `SlashPromptMenu` to the description textarea; when a prompt is selected, append/insert rendered text and merge `prompt.ruleSlugs` into `ruleSlugs`.
  - Render `RuleChipsPicker` under description; pass `ruleSlugs` in `send({ c: 'task.create', ..., ruleSlugs })`.
- **`TopBar.tsx` (creación rápida):**
  - Add `ruleSlugs` state + `PromptPickerButton` & `SlashPromptMenu` in the expanded description textarea + compact attached-rules chips; pass `ruleSlugs` in `task.create`.
- **`TaskDrawer.tsx`:**
  - Add `PromptPickerButton` in description editing mode and in the «Pasar la posta» optional instruction field.
  - Render `RuleChipsPicker` on the task (with live count of `autoApply` rules that will also apply), updating via `send({ c: 'task.update', taskId: task.id, ruleSlugs: next })`.

- [ ] **Step 4: Wire `RuleChipsPicker` and `step.prompt` into `FlowSettings.tsx` and `StepFields.tsx`**

- **`FlowSettings.tsx`:**
  - Add a **Reglas del flujo** field using `RuleChipsPicker` bound to `draft.flow.rules` (`setFlow({ rules: next.length ? next : undefined })`).
- **`StepFields.tsx`:**
  - Add a **Prompt reutilizable (opcional)** selector bound to `step.prompt` (selecting by `slug`), with a compact button **«Expandir a instrucciones»** that copies the prompt's body into `step.instructions` and clears `step.prompt` if the user wants a standalone YAML.
  - Add a **Reglas del paso (opcional)** `RuleChipsPicker` bound to `step.rules`.
  - Keep `PromptPickerButton` next to the `Instrucciones` textarea for quick snippet insertion.

- [ ] **Step 5: Run mandatory `PERFORMANCE.md` & `AGENTS.md` verification gate**

Run:
```bash
pnpm --filter @hub/desktop build
pnpm test && pnpm typecheck
```
Verify:
- `dist/assets/index-*.js <= 450 kB`
- `dist/assets/index-*.css <= 90 kB`
- Zero new Vite warnings, zero `animate-[pop_...]` or redundant `backdrop-blur-*` on popovers over WebGL.
- 100 % tests and typecheck green across all packages.

- [ ] **Step 6: Commit Task 5**

```bash
git add apps/desktop/src/components/PromptPicker.tsx apps/desktop/src/components/RuleChipsPicker.tsx apps/desktop/src/screens/TasksScreen.tsx apps/desktop/src/components/TopBar.tsx apps/desktop/src/components/TaskDrawer.tsx apps/desktop/src/components/FlowSettings.tsx apps/desktop/src/components/StepFields.tsx
git commit -m "feat(desktop): add PromptPicker, RuleChipsPicker and task/flow integrations"
```
