# Fase 19 · Tabla de prioridad de modelos e IA local: plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el router use una lista ordenada de modelos por nivel de complejidad (el primero disponible gana), que un
servidor local compatible con OpenAI sea un proveedor más («Local», como agente y para el trabajo interno) y que la
lista de modelos de Gemini salga de `agy models`.

**Architecture:**
- **Tabla v2:** `AssignmentTable` pasa a tener `version: 2` y cadenas `string[]` por fila. `@hub/router` añade
  `table.ts` (normalizar/migrar/validar) y sustituye la puntuación por `pick()` en orden estricto.
- **Core:** `Routing.route()` construye el estado de cada escalón (cuota, proyección, catálogo, servidor local, CLI) y
  devuelve el modelo y los pasos. El proveedor `local` se añade con un cliente HTTP compatible con OpenAI. El modo
  agente reutiliza OpenCode con un proveedor inyectado en `OPENCODE_CONFIG_CONTENT`.
- **Escritorio:** la tabla se edita como chips por fila, y se añade una sección de IA local en Ajustes.

**Tech Stack:** TypeScript 7, Node 22 (`fetch` nativo), Vitest 5, React 19, Zustand 5, Vite 8, Tauri 2.13, zod (ya en
`@hub/workflows`).

**Spec:** `docs/superpowers/specs/2026-12-26-model-priority-and-local-ai-design.md`.

## Global Constraints

- Una sola rama `feat/phase-19-model-priority` y **un solo PR al final**. No se hace push ni PR sin preguntar.
- **Orden estricto:** gana el primer escalón disponible. La asignación manual de una tarea y el `model`/`fallback` de
  los pasos de flujo se respetan siempre.
- **Cadenas:** de 1 a 5 escalones, sin repetidos. Los tramos de nivel no se editan.
- **Ids locales:** prefijo `local/` (`local/qwen2.5-coder:14b`). Proveedor `'local'`, adaptador `'local'`.
- **Ajustes `local`:** globales, de la máquina, no por repo. Se guardan con `globalPatch` en `routing.ts`, como las
  credenciales de integraciones. Si `local.baseUrl` está vacío, no hay proveedor local.
- **Trabajo interno:** usa `internalModel` si existe. Si falla, vuelve a la nube con un aviso único `local.internalFallback`.
- **i18n:** todo texto visible pasa por `t()` en `es.ts` y `en.ts`. Los mensajes del core son `Msg` con `MsgCode`, que
  necesita entrada en `MSG_EN` y `core.<code>` en `es.ts` (lo comprueban el typecheck y `coreParity.test.ts`). El texto
  para agentes va en inglés en `agent-text.ts`. `node apps/desktop/scripts/check-i18n.mjs` debe dar 0.
- **Presupuestos:** index JS ≤ 450 kB (hoy 152,59 kB) y CSS ≤ 90 kB (hoy 89,22 kB).
  - No se añade CSS nuevo ni utilidades Tailwind nuevas. Tailwind escanea las cadenas JS, así que ninguna cadena puede
    llevar palabras sueltas que sean utilidades.
  - Hay que comparar el index JS con el commit anterior y comprobar `grep -c ZodError` del chunk index = 0.
  - Se mantiene el import de valor `ROLES` en `RulesTab.tsx`.
- **Rendimiento y Zustand:** selectores estables, sin `backdrop-blur` nuevo. Se aplica `docs/PERFORMANCE.md` después de
  cada feature.
- **Seguridad:** no tocar `~/.hub-ia`, `.hub/` ni ramas `hub/<taskId>`. Nunca `git stash` a secas. No lanzar
  `pnpm app` (salvo el controlador). Ningún test escribe fuera de directorios temporales.
- **Idiomas:** código, comentarios y commits en inglés; documentación interna en español.
- **Commits:** cada commit termina con el trailer exacto `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Puerta de cada tarea:**
  - `pnpm turbo run typecheck test --filter=<paquetes tocados>...`;
  - `pnpm --filter @hub/desktop build` si toca el escritorio;
  - la puerta completa `pnpm turbo run typecheck test --force` al final de cada tanda.

## Enmiendas a la spec (decididas al escribir el plan, tras leer el código)

1. **Simulador.** El simulador de cuota no está en Ajustes: está en `MapScreen.tsx:1115-1124` y solo en desarrollo. La
   spec §4.4 («ampliar el simulador de Ajustes») se sustituye por el **resumen por fila** de §8.1, que usa la misma
   función. El simulador del mapa no cambia.
2. **Catálogo.** El catálogo de modelos (`orchestrator.ts:174`) solo se llena en `init()`. Para que aparezcan los
   modelos locales y la lista dinámica de Gemini, la Task 5 añade `refreshCatalog()`. Se llama al cambiar `local.*`,
   con «Refrescar modelos» y cuando caduca la caché de `agy models`.
3. **`routeSteps` se persiste.** Va en la nueva columna `tasks.route_steps` (JSON), migración 18 de `packages/db`.
4. **`default_model`.** El ajuste de repo `default_model` (lo usa `defaultModel()`, `orchestrator.ts:1799`) se sincroniza
   con `defaultChain[0]`.
5. **Cuotas.** El panel de Cuotas y la barra superior tienen las tarjetas de Gemini y Claude fijas. «Local · sin límite»
   se añade solo en Cuotas y solo si `local.baseUrl` está configurado. La barra superior no cambia.

## Estructura de archivos

| Archivo | Responsabilidad |
|---|---|
| `packages/shared/src/types.ts` | `Provider` + `'local'`, `PriorityRow`, `AssignmentTable` v2, `LocalSettings`, `RouteStep`, `Task.routeSteps?`, `HubSettings.local?` / `internalModel?` |
| `packages/shared/src/adapter.ts` | `AdapterId` + `'local'` |
| `packages/shared/src/messages.ts` | Códigos `router.skip.*`, `local.*`, `doctor.local.*`, `routing.staleModels` |
| `packages/router/src/table.ts` (nuevo) | `DEFAULT_TABLE` v2, `normalizeTable`, `validateTable`, `chainFor`, `rowKey` |
| `packages/router/src/select.ts` | `pick()` estricto (se elimina la puntuación) |
| `packages/core/src/routing.ts` | `route()` con `pick()`, estados por escalón, `routePreview()`, validación al guardar, `internalModel` |
| `packages/core/src/orchestrator.ts` | catálogo refrescable, `modelRef` con `local/`, `proposeSwitch` al siguiente escalón, `routeSteps`, comandos `local.test` / `models.refresh` |
| `packages/db/src/schema.ts`, `packages/core/src/repo.ts` | Migración 18 `tasks.route_steps` |
| `packages/adapters/src/local/client.ts` (nuevo) | Cliente HTTP compatible con OpenAI (`listModels`, `chatJson`, `ping`) |
| `packages/adapters/src/local/adapter.ts` (nuevo) | `LocalAdapter`: catálogo, salud, `structured`, modo agente vía OpenCode |
| `packages/adapters/src/opencode/adapter.ts` | `opencodeConfig()` reutilizable (permisos + proveedor opcional) |
| `packages/adapters/src/antigravity/models.ts` (nuevo) | `parseAgyModels`, caché y respaldo |
| `packages/core/src/doctor.ts` | `local.server`, `local.opencode`, `routing.staleModels` |
| `apps/desktop/src/state/priorityChain.ts` (nuevo) | Operaciones puras sobre cadenas (mover, quitar, añadir, límites) |
| `apps/desktop/src/screens/SettingsScreen.tsx` | Editor de cadenas y sección IA local |
| `apps/desktop/src/components/*` | `'local'` en iconos, colores, Cuotas y detalle de la tarea |

---

## Tanda 1 · Prueba previa

### Task 1: Prueba de OpenCode con proveedor local inyectado (controlador + persona)

Esta tarea no la hace un subagente: necesita un servidor local real y la máquina de la persona.

- [ ] **Step 1: Comprobar que hay un servidor local.**
  ```bash
  curl -s -m 2 http://localhost:11434/v1/models | head -c 400; echo
  curl -s -m 2 http://localhost:1234/v1/models | head -c 400; echo
  ```
  Si ninguno responde, se pide a la persona que arranque Ollama o LM Studio con un modelo de código (por ejemplo
  `qwen2.5-coder`) y se espera.

- [ ] **Step 2: Lanzar OpenCode en un repo temporal con el proveedor inyectado.**
  ```bash
  D=$(mktemp -d) && cd "$D" && git init -q && printf 'hello\n' > a.txt && git add . && git commit -qm init
  OPENCODE_CONFIG_CONTENT='{"permission":{"*":"allow"},"provider":{"nexo-local":{"npm":"@ai-sdk/openai-compatible","name":"Local","options":{"baseURL":"http://localhost:11434/v1"},"models":{"<MODEL>":{"name":"<MODEL>"}}}}}' \
    opencode run -m nexo-local/<MODEL> "Append the line 'world' to a.txt, then run: cat a.txt"
  cat a.txt
  ```
  `"allow"` solo se usa en este repo temporal. En Nexo los permisos son `"ask"`.

- [ ] **Step 3: Decidir y anotar en el ledger.**
  - **Plan A:** `a.txt` termina con `world` y la salida muestra el `cat`. El modo agente con proveedor inyectado
    funciona y la Task 6 se hace como está escrita.
  - **Plan B:** falla (no instala el paquete, el modelo no llama a herramientas, etc.). La Task 6 aplica su variante B:
    detectar los modelos `ollama/…` y `lmstudio/…` de la configuración de OpenCode de la persona.
  - Se apuntan el modelo, la versión de OpenCode y el resultado. Después se borra `$D`.

---

## Tanda 2 · Datos, migración y router

### Task 2: Tipos v2, migración y validación de la tabla

**Files:**
- Modify: `packages/shared/src/types.ts` (`AssignmentRow`/`AssignmentTable` en 441-454; `Provider` en 3)
- Modify: `packages/shared/src/adapter.ts:5` (`AdapterId`)
- Create: `packages/router/src/table.ts`
- Modify: `packages/router/src/select.ts` (quitar `DEFAULT_TABLE`, `rowFor`, `candidatesFor`), `packages/router/src/index.ts`
- Modify: `apps/desktop/src/state/routingRows.ts` y `routingRows.test.ts` (importan `DEFAULT_TABLE`)
- Test: `packages/router/src/table.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // shared/src/types.ts
  export type Provider = 'claude' | 'gemini' | 'opencode' | 'local';
  export interface PriorityRow { levels: number[]; label: string; chain: string[] }
  export interface AssignmentTable { version: 2; defaultChain: string[]; rows: PriorityRow[] }
  /** Legacy shape, read-only (Fase 19 migrates it). */
  export interface AssignmentTableV1 {
    defaultModel: string;
    defaultClaude: string;
    rows: { levels: number[]; label: string; claude: string; gemini: string }[];
  }
  // router/src/table.ts
  export const MAX_CHAIN = 5;
  export const DEFAULT_TABLE: AssignmentTable;
  export function normalizeTable(raw: unknown): AssignmentTable;
  export function validateTable(t: AssignmentTable): Msg | undefined; // undefined = valid
  export function chainFor(t: AssignmentTable, level: number | undefined): string[];
  export function rowKey(levels: number[]): string; // [1,2] → '1,2'
  ```
- `AssignmentRow` se mantiene como alias `= PriorityRow` para no romper importaciones (`routingRows.ts` usa
  `Pick<AssignmentRow,'levels'|'label'>`).

- [ ] **Step 1: Escribir el test que falla** (`packages/router/src/table.test.ts`).
  ```ts
  import { describe, expect, it } from 'vitest';
  import { DEFAULT_TABLE, MAX_CHAIN, chainFor, normalizeTable, rowKey, validateTable } from './table';

  const V1 = {
    defaultModel: 'gemini-4-neon',
    defaultClaude: 'claude-sonnet-5-5',
    rows: [
      { levels: [1, 2], label: 'Renombrar, tests simples, docs', claude: 'claude-haiku-5-5', gemini: 'gemini-4-hydrogen' },
      { levels: [3], label: 'Features normales', claude: 'claude-sonnet-5-5', gemini: 'gemini-4-neon' },
      { levels: [4, 5], label: 'Arquitectura, bugs difíciles, tareas largas', claude: 'claude-opus-5-5', gemini: 'gemini-4-carbon' },
    ],
  };

  describe('normalizeTable', () => {
    it('migrates v1 rows to [gemini, claude] chains and keeps labels', () => {
      const t = normalizeTable(V1);
      expect(t.version).toBe(2);
      expect(t.defaultChain).toEqual(['gemini-4-neon', 'claude-sonnet-5-5']);
      expect(t.rows[0]).toEqual({ levels: [1, 2], label: 'Renombrar, tests simples, docs', chain: ['gemini-4-hydrogen', 'claude-haiku-5-5'] });
    });
    it('the default table equals the migrated v1 default', () => {
      expect(normalizeTable(V1)).toEqual(DEFAULT_TABLE);
    });
    it('drops empty and duplicate ids and caps chains', () => {
      const t = normalizeTable({ ...V1, rows: [{ levels: [3], label: 'x', claude: 'm', gemini: 'm' }] });
      expect(t.rows[0]!.chain).toEqual(['m']);
      const v2 = normalizeTable({ version: 2, defaultChain: ['a', 'a', '', 'b', 'c', 'd', 'e', 'f'], rows: [] });
      expect(v2.defaultChain).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
    it('falls back to the default table for garbage', () => {
      expect(normalizeTable(null)).toEqual(DEFAULT_TABLE);
      expect(normalizeTable({ version: 2, defaultChain: [], rows: 'x' })).toEqual(DEFAULT_TABLE);
    });
    it('fills an empty v2 chain from the default table', () => {
      const t = normalizeTable({ version: 2, defaultChain: [], rows: DEFAULT_TABLE.rows });
      expect(t.defaultChain).toEqual(DEFAULT_TABLE.defaultChain);
    });
  });

  describe('validateTable', () => {
    it('accepts the default table', () => expect(validateTable(DEFAULT_TABLE)).toBeUndefined());
    it('rejects empty, duplicated or too long chains', () => {
      expect(validateTable({ ...DEFAULT_TABLE, defaultChain: [] })?.code).toBe('routing.table.emptyChain');
      expect(validateTable({ ...DEFAULT_TABLE, defaultChain: ['a', 'a'] })?.code).toBe('routing.table.duplicate');
      expect(validateTable({ ...DEFAULT_TABLE, defaultChain: Array.from({ length: MAX_CHAIN + 1 }, (_, i) => `m${i}`) })?.code).toBe('routing.table.tooLong');
    });
  });

  describe('chainFor / rowKey', () => {
    it('uses the row of the level and the default chain otherwise', () => {
      expect(chainFor(DEFAULT_TABLE, 4)).toEqual(['gemini-4-carbon', 'claude-opus-5-5']);
      expect(chainFor(DEFAULT_TABLE, undefined)).toEqual(DEFAULT_TABLE.defaultChain);
      expect(chainFor(DEFAULT_TABLE, 9)).toEqual(DEFAULT_TABLE.defaultChain);
      expect(rowKey([1, 2])).toBe('1,2');
    });
  });
  ```

- [ ] **Step 2: Ejecutar el test y verlo fallar.**
  `pnpm --filter @hub/router exec vitest run src/table.test.ts` debe fallar con «Cannot find module './table'».

- [ ] **Step 3: Escribir los tipos y `table.ts`.**
  - En `types.ts`, aplicar los tipos del bloque Interfaces.
  - En `messages.ts`, añadir a `MSG_EN`:
    ```ts
    'routing.table.emptyChain': 'Every row needs at least one model.',
    'routing.table.duplicate': 'A row lists the same model twice.',
    'routing.table.tooLong': 'A row can list up to 5 models.',
    ```
  - En `apps/desktop/src/i18n/es.ts`, añadir sus `core.*`:
    - «Cada fila necesita al menos un modelo.»
    - «Una fila repite el mismo modelo.»
    - «Una fila admite hasta 5 modelos.»
  - Crear `packages/router/src/table.ts`:
  ```ts
  import { msg, type AssignmentTable, type Msg, type PriorityRow } from '@hub/shared';

  export const MAX_CHAIN = 5;

  /** SPEC §7.2 defaults, as ordered chains (Fase 19). Labels stay Spanish data; the desktop translates the defaults. */
  export const DEFAULT_TABLE: AssignmentTable = {
    version: 2,
    defaultChain: ['gemini-4-neon', 'claude-sonnet-5-5'],
    rows: [
      { levels: [1, 2], label: 'Renombrar, tests simples, docs', chain: ['gemini-4-hydrogen', 'claude-haiku-5-5'] },
      { levels: [3], label: 'Features normales', chain: ['gemini-4-neon', 'claude-sonnet-5-5'] },
      { levels: [4, 5], label: 'Arquitectura, bugs difíciles, tareas largas', chain: ['gemini-4-carbon', 'claude-opus-5-5'] },
    ],
  };

  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
  const clean = (list: string[]): string[] => [...new Set(list)].slice(0, MAX_CHAIN);

  function row(r: unknown): PriorityRow | undefined {
    if (!isObj(r) || !Array.isArray(r.levels)) return undefined;
    const levels = r.levels.filter((n): n is number => typeof n === 'number');
    const label = typeof r.label === 'string' ? r.label : '';
    const chain = clean('chain' in r ? ids(r.chain) : ids([r.gemini, r.claude]));
    return levels.length && chain.length ? { levels, label, chain } : undefined;
  }

  /** Reads v1 (claude/gemini columns) or v2 (chains); anything unusable becomes the default table. */
  export function normalizeTable(raw: unknown): AssignmentTable {
    if (!isObj(raw) || !Array.isArray(raw.rows)) return DEFAULT_TABLE;
    const rows = raw.rows.map(row).filter((r): r is PriorityRow => !!r);
    const def = clean(raw.version === 2 ? ids(raw.defaultChain) : ids([raw.defaultModel, raw.defaultClaude]));
    return {
      version: 2,
      defaultChain: def.length ? def : DEFAULT_TABLE.defaultChain,
      rows: rows.length ? rows : DEFAULT_TABLE.rows,
    };
  }

  function checkChain(chain: string[]): Msg | undefined {
    if (!chain.length) return msg('routing.table.emptyChain');
    if (chain.length > MAX_CHAIN) return msg('routing.table.tooLong');
    if (new Set(chain).size !== chain.length) return msg('routing.table.duplicate');
    return undefined;
  }

  export function validateTable(t: AssignmentTable): Msg | undefined {
    for (const c of [t.defaultChain, ...t.rows.map((r) => r.chain)]) {
      const bad = checkChain(c);
      if (bad) return bad;
    }
    return undefined;
  }

  export function chainFor(t: AssignmentTable, level: number | undefined): string[] {
    const r = level === undefined ? undefined : t.rows.find((x) => x.levels.includes(level));
    return r?.chain ?? t.defaultChain;
  }

  export const rowKey = (levels: number[]): string => levels.join(',');
  ```
  - En `index.ts` añadir `export * from './table';`.
  - En `select.ts` quitar `DEFAULT_TABLE`, `rowFor` y `candidatesFor`.
  - En `routingRows.ts` y su test, cambiar las importaciones de `DEFAULT_TABLE` a `table.ts`. La comparación de
    etiquetas no cambia.

- [ ] **Step 4: Ejecutar los tests.**
  `pnpm --filter @hub/router exec vitest run src/table.test.ts` debe pasar. `pnpm turbo run typecheck` va a fallar en
  `routing.ts`, en el escritorio y en los sitios con `Record<Provider,…>`. Lo esperable es que solo falle eso, y la
  Task 3 y la Task 10 lo arreglan. Para que la rama compile al terminar esta tarea, añadir las entradas `local`
  provisionales mínimas en los `Record<Provider,…>` que rompan: nombre `'Local'`, color reutilizando un token existente
  (el mismo que OpenCode) e icono genérico existente. En `routing.ts`, sustituir temporalmente
  `candidatesFor(s.table, level)` por `chainFor(normalizeTable(s.table), level)`. La puntuación se quita en la Task 3.

- [ ] **Step 5: Commit.**
  ```bash
  git add -A packages/shared packages/router apps/desktop/src packages/core/src/routing.ts
  git commit -m "feat(router): ordered priority chains with v1 migration" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 3: `pick()` en orden estricto, estados por escalón y validación al guardar

**Files:**
- Modify: `packages/router/src/select.ts` (sustituir `select`/puntuación por `pick`)
- Modify: `packages/router/src/router.test.ts:123-173` (reescribir `describe('select')` como `describe('pick')`)
- Modify: `packages/core/src/routing.ts` (`settings()` 49-65, `updateSettings()` 67-78, `route()` 187-210)
- Modify: `packages/core/src/orchestrator.ts:602-607` (`settings.update` devuelve error con código si la tabla no es válida)
- Modify: `packages/shared/src/messages.ts`, `apps/desktop/src/i18n/es.ts` (códigos `router.skip.*`)
- Test: `packages/router/src/router.test.ts`, `packages/core/src/orchestrator.fase2.test.ts:51-112`

**Interfaces:**
- Consumes: `chainFor`, `normalizeTable`, `validateTable` (Task 2).
- Produces:
  ```ts
  // router/src/select.ts
  export type SkipReason = 'unknownModel' | 'excluded' | 'session' | 'weekly' | 'noRoom' | 'offline' | 'notInstalled';
  export interface StepState {
    model?: ModelRef;       // undefined = not in the catalog
    used5h?: number;
    used7d?: number;
    projection?: Projection;
    offline?: boolean;      // local server down
    notInstalled?: boolean; // provider adapter missing
  }
  export interface RouteStep { model: string; skipped?: Msg } // also exported from @hub/shared (types.ts)
  export interface PickInput {
    chain: string[];
    manual?: string;
    states: Map<string, StepState>;
    exclude?: Provider[];
    switchAtPct: number;
  }
  export function pick(input: PickInput): { chosen?: ModelRef; steps: RouteStep[] };
  // core/src/routing.ts
  route(level: number | undefined, opts?: {
    estimatedTokens?: number;
    manual?: string;
    exclude?: Provider[];
    after?: string;
  }): { chosen?: ModelRef; steps: RouteStep[] };
  routePreview(): { key: string; steps: RouteStep[]; chosen?: string }[]; // key = 'default' | rowKey(levels)
  ```
- `after`: si se da, `route()` solo tiene en cuenta los escalones **posteriores** a ese id en la cadena. Es para el
  cambio a mitad de tarea.

- [ ] **Step 1: Escribir los tests de `pick` que fallan** (sustituyen el `describe('select')` de `router.test.ts`).
  ```ts
  import { pick, type StepState } from './select';
  const ref = (model: string, provider: 'claude' | 'gemini' | 'local' = model.startsWith('claude') ? 'claude' : model.startsWith('local/') ? 'local' : 'gemini') =>
    ({ model, provider, label: model });
  const states = (e: Record<string, StepState>) => new Map(Object.entries(e));

  describe('pick', () => {
    const chain = ['gemini-4-hydrogen', 'claude-haiku-5-5', 'local/qwen'];
    it('takes the first available step', () => {
      const r = pick({ chain, switchAtPct: 95, states: states({ 'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen') }, 'claude-haiku-5-5': { model: ref('claude-haiku-5-5') } }) });
      expect(r.chosen?.model).toBe('gemini-4-hydrogen');
      expect(r.steps).toEqual([{ model: 'gemini-4-hydrogen' }]);
    });
    it('skips with a coded reason and records every skipped step', () => {
      const r = pick({ chain, switchAtPct: 95, states: states({
        'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen'), used5h: 97 },
        'claude-haiku-5-5': { model: ref('claude-haiku-5-5'), used7d: 100 },
        'local/qwen': { model: ref('local/qwen'), offline: false },
      }) });
      expect(r.chosen?.model).toBe('local/qwen');
      expect(r.steps.map((s) => s.skipped?.code)).toEqual(['router.skip.session', 'router.skip.weekly', undefined]);
      expect(r.steps[0]!.skipped?.params).toEqual({ pct: 97 });
    });
    it.each([
      ['unknownModel', {}],
      ['offline', { model: ref('local/qwen'), offline: true }],
      ['notInstalled', { model: ref('gemini-4-hydrogen'), notInstalled: true }],
      ['noRoom', { model: ref('gemini-4-hydrogen'), projection: { taskFits: false } }],
    ] as const)('skips %s', (reason, st) => {
      const r = pick({ chain: ['x'], switchAtPct: 95, states: states({ x: st as StepState }) });
      expect(r.chosen).toBeUndefined();
      expect(r.steps[0]!.skipped?.code).toBe(`router.skip.${reason}`);
    });
    it('honours exclude and manual', () => {
      const st = states({ 'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen') }, 'claude-haiku-5-5': { model: ref('claude-haiku-5-5') } });
      expect(pick({ chain, switchAtPct: 95, states: st, exclude: ['gemini'] }).chosen?.model).toBe('claude-haiku-5-5');
      expect(pick({ chain, switchAtPct: 95, states: st, manual: 'claude-haiku-5-5' }).chosen?.model).toBe('claude-haiku-5-5');
    });
    it('returns no model when every step is unavailable', () => {
      expect(pick({ chain, switchAtPct: 95, states: states({}) }).chosen).toBeUndefined();
    });
  });
  ```
  Si `Projection` exige más campos, el test construye el objeto mínimo con un `as Projection`.

- [ ] **Step 2: Ejecutar y verlo fallar.**
  `pnpm --filter @hub/router exec vitest run src/router.test.ts` debe fallar con «pick is not exported».

- [ ] **Step 3: Escribir `pick` y borrar la puntuación.**
  - Quitar de `select.ts`: `TIERS`, `tierOf`, `qualityFor`, `quotaPenalty`, `DEFAULT_DEFAULT_BONUS`, `COST_WEIGHT`,
    `CandidateState`, `Scored`, `SelectInput` y `select`.
  - Grep de comprobación: `grep -rn "tierOf\|qualityFor\|quotaPenalty\|DEFAULT_DEFAULT_BONUS\|CandidateState" packages apps --include=*.ts --include=*.tsx`.
    El `tierOf` local de `Constellation.tsx` no tiene relación y se queda.
  ```ts
  import { msg, type ModelRef, type Msg, type Provider, type RouteStep } from '@hub/shared';
  import type { Projection } from './projection';

  export type SkipReason = 'unknownModel' | 'excluded' | 'session' | 'weekly' | 'noRoom' | 'offline' | 'notInstalled';
  export interface StepState { model?: ModelRef; used5h?: number; used7d?: number; projection?: Projection; offline?: boolean; notInstalled?: boolean }
  export interface PickInput { chain: string[]; manual?: string; states: Map<string, StepState>; exclude?: Provider[]; switchAtPct: number }

  function skipFor(s: StepState | undefined, input: PickInput): Msg | undefined {
    if (!s?.model) return msg('router.skip.unknownModel');
    if (s.notInstalled) return msg('router.skip.notInstalled');
    if (s.offline) return msg('router.skip.offline');
    if (input.exclude?.includes(s.model.provider)) return msg('router.skip.excluded');
    if ((s.used5h ?? 0) >= input.switchAtPct) return msg('router.skip.session', { pct: Math.round(s.used5h!) });
    if ((s.used7d ?? 0) >= 100) return msg('router.skip.weekly');
    if (s.projection && !s.projection.taskFits) return msg('router.skip.noRoom');
    return undefined;
  }

  /** Fase 19: strict priority — the first available step of the chain wins. */
  export function pick(input: PickInput): { chosen?: ModelRef; steps: RouteStep[] } {
    if (input.manual) {
      const m = input.states.get(input.manual)?.model;
      if (m) return { chosen: m, steps: [{ model: input.manual }] };
    }
    const steps: RouteStep[] = [];
    for (const id of input.chain) {
      const skipped = skipFor(input.states.get(id), input);
      steps.push(skipped ? { model: id, skipped } : { model: id });
      if (!skipped) return { chosen: input.states.get(id)!.model, steps };
    }
    return { steps };
  }
  ```
  - En `@hub/shared/types.ts` añadir `export interface RouteStep { model: string; skipped?: Msg }`.
  - En `MSG_EN`:
    ```ts
    'router.skip.unknownModel': 'model not available',
    'router.skip.excluded': 'provider just ran out',
    'router.skip.session': 'session at {pct}%',
    'router.skip.weekly': 'weekly quota used up',
    'router.skip.noRoom': 'the task would not fit before the reset',
    'router.skip.offline': 'local server not responding',
    'router.skip.notInstalled': 'CLI not installed or not signed in',
    ```
  - En `es.ts`, sus `core.*`:
    - «modelo no disponible»
    - «el proveedor se acaba de agotar»
    - «sesión al {pct} %»
    - «cuota semanal agotada»
    - «la tarea no cabría antes del reinicio»
    - «el servidor local no responde»
    - «CLI sin instalar o sin sesión»
  - Los antiguos `router.discard.*` se quitan si ya nadie los usa (comprobar con grep).

- [ ] **Step 4: Conectar `routing.ts`.**
  - `settings()`: `table: normalizeTable(stored.table ?? DEFAULT_TABLE)`.
  - `updateSettings(patch)`:
    - si `patch.table` existe, se normaliza y se pasa por `validateTable`; si devuelve un `Msg`, se lanza
      `new HubError(bad)` y no se guarda nada;
    - después de guardar, se sincroniza `default_model` con `table.defaultChain[0]` (sustituye la línea que usaba
      `patch.table.defaultModel`).
  - `route(level, opts)`:
  ```ts
  route(level: number | undefined, opts: { estimatedTokens?: number; manual?: string; exclude?: Provider[]; after?: string } = {}) {
    const s = this.settings();
    let chain = chainFor(s.table, level);
    if (opts.after) {
      const i = chain.indexOf(opts.after);
      chain = i >= 0 ? chain.slice(i + 1) : chain;
    }
    const states = new Map<string, StepState>();
    for (const id of new Set([...chain, ...(opts.manual ? [opts.manual] : [])])) states.set(id, this.stepState(id, opts.estimatedTokens));
    return pick({ chain, manual: opts.manual, states, exclude: opts.exclude, switchAtPct: s.switchAtPct });
  }

  private stepState(id: string, estimatedTokens?: number): StepState {
    const model = this.d.catalog().get(id);
    if (!model) return {};
    if (!this.d.adapterFor(model.provider)) return { model, notInstalled: true };
    if (model.provider === 'local') return { model, offline: !this.d.localOnline?.() };
    return {
      model,
      used5h: this.window(model.provider, '5h')?.usedPct,
      used7d: this.window(model.provider, '7d')?.usedPct,
      projection: this.projectionFor(model.provider, estimatedTokens),
    };
  }

  routePreview() {
    const t = this.settings().table;
    const one = (key: string, chain: string[]) => {
      const r = pick({ chain, states: new Map(chain.map((id) => [id, this.stepState(id)])), switchAtPct: this.settings().switchAtPct });
      return { key, steps: r.steps, chosen: r.chosen?.model };
    };
    return [one('default', t.defaultChain), ...t.rows.map((r) => one(rowKey(r.levels), r.chain))];
  }
  ```
  - `RoutingDeps` gana `localOnline?: () => boolean`. La Task 5 lo conecta; hasta entonces es `undefined`, y un modelo
    local cuenta como offline.
  - `price()` se queda para Cuotas.
  - Callers de `route()` en `orchestrator.ts` (482, 971, 1000, 1036, 1067, 1544): pasan a usar `.chosen`. La Task 4
    añade `steps` y `after`.

- [ ] **Step 5: Actualizar los tests del core.**
  `orchestrator.fase2.test.ts:51-112` comprueba la elección por puntuación. Hay que reescribir esas expectativas para el
  orden estricto con la tabla de serie: el nivel 1 elige `gemini-4-hydrogen` y, con Gemini por encima del umbral, pasa a
  `claude-haiku-5-5`. Añadir un test de `settings.update` con una cadena vacía: debe emitir un error con código
  `routing.table.emptyChain` y no cambiar los ajustes.

- [ ] **Step 6: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/router... --filter=@hub/core...` debe pasar.

- [ ] **Step 7: Commit.**
  ```bash
  git commit -am "feat(router): strict priority pick with coded skip reasons" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 4: Persistir `routeSteps` y cambio al siguiente escalón a mitad de tarea

**Files:**
- Modify: `packages/db/src/schema.ts` (migración 18), `packages/core/src/repo.ts:131-132,189`
- Modify: `packages/shared/src/types.ts:78` (`Task.routeSteps?: RouteStep[]`)
- Modify: `packages/core/src/orchestrator.ts`: `createTask` 971, `refineClassification` 1000, `updateTask` 1036,
  `startRun` 1067, `proposeSwitch` 1535-1560
- Test: `packages/core/src/orchestrator.fase2.test.ts:114-200`, y un test nuevo en el mismo archivo

**Interfaces:**
- Consumes: `Routing.route(level, { after })` (Task 3).
- Produces: `Task.routeSteps` persistido. `proposeSwitch` propone `route(level, { after: from.model, exclude: [from.provider] })`.

- [ ] **Step 1: Escribir los tests que fallan.** En `orchestrator.fase2.test.ts`:
  1. Crear una tarea de nivel 1. `task.routeSteps` debe ser `[{ model: 'gemini-4-hydrogen' }]`, y debe persistir al
     recargar desde el repo.
  2. Con una cadena `['gemini-4-hydrogen', 'claude-haiku-5-5', 'gemini-4-neon']` en los ajustes, la cuota de Gemini al
     96 % durante el run debe proponer `claude-haiku-5-5`. Con Claude también agotado, se emite `quota.noProvider` con
     `reason` anidado.
  3. Con Gemini por encima del umbral al crear la tarea, `routeSteps[0].skipped.code` debe ser `router.skip.session`.

  Usar los helpers existentes del archivo (`setup`, `simulateQuota`…) siguiendo los tests 114-200.

- [ ] **Step 2: Ejecutar y verlos fallar.**
  `pnpm --filter @hub/core exec vitest run src/orchestrator.fase2.test.ts`

- [ ] **Step 3: Escribir el código.**
  - Migración 18 en `schema.ts`, añadida al final y sin editar las anteriores:
    ```ts
    // 18 · Fase 19: why the router chose a model (JSON RouteStep[]).
    `ALTER TABLE tasks ADD COLUMN route_steps TEXT`,
    ```
    Seguir el formato exacto de la entrada 17.
  - `repo.ts`: escribir `route_steps = JSON.stringify(task.routeSteps ?? null)` y leer con `parseRouteSteps(raw)`, que
    es defensivo: un JSON malo o algo que no sea un array devuelve `undefined`.
  - En `createTask`, `refineClassification`, `updateTask(model===null)` y `startRun` sin modelo explícito:
    `const r = this.routing.route(level, …)`, `model = r.chosen ?? defaultModel()` y `task.routeSteps = r.steps`. Con
    asignación manual, `routeSteps = [{ model }]`.
  - `proposeSwitch`:
    ```ts
    const r = this.routing.route(row.level, { estimatedTokens: row.estimatedTokens, exclude: [from.provider], after: from.model });
    const to = this.workflows.switchTarget(taskId, from) ?? r.chosen;
    ```
    Si no hay `to`, se emite lo mismo que hoy (`quota.noProvider` con `nestMsg('reason', reasonMsg)`).
  - El evento de tarea actualizada ya lleva la tarea entera, así que `routeSteps` llega al escritorio sin cambios en el
    protocolo.

- [ ] **Step 4: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/core... --filter=@hub/db...` debe pasar. Antes de cerrar la tanda:
  `pnpm turbo run typecheck test --force`.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(core): persist route steps and switch to the next chain step" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

---

## Tanda 3 · Proveedor local y trabajo interno

### Task 5: Cliente local, adaptador `local`, catálogo refrescable y trabajo interno

**Files:**
- Create: `packages/adapters/src/local/client.ts`, `packages/adapters/src/local/adapter.ts`, `packages/adapters/src/local/local.test.ts`
- Modify: `packages/adapters/src/index.ts` (exportar `LocalAdapter`, `LocalClient`)
- Modify: `packages/shared/src/types.ts` (`LocalSettings`, `HubSettings.local?` / `internalModel?`)
- Modify: `packages/core/src/bin.ts:42`
- Modify: `packages/core/src/orchestrator.ts`: catálogo 174 y 351-356, `modelRef` 1787-1791, Routing deps 247-248, `settings.update` 602
- Modify: `packages/core/src/routing.ts`: `structured()` 108 y `CLASSIFIERS` 31
- Modify: `packages/shared/src/events.ts` (comandos `local.test` y `models.refresh`; evento `local.testResult`)
- Test: `packages/adapters/src/local/local.test.ts`, `packages/core/src/local-provider.test.ts` (nuevo)

**Interfaces:**
- Produces:
  ```ts
  // shared/src/types.ts
  export interface LocalSettings { baseUrl?: string; apiKey?: string; models?: { id: string; label: string }[]; modelsAt?: number }
  // HubSettings: local?: LocalSettings; internalModel?: string;
  // adapters/src/local/client.ts
  export class LocalClient {
    constructor(opts: { baseUrl: string; apiKey?: string; fetch?: typeof fetch; timeoutMs?: number });
    listModels(): Promise<{ id: string }[]>;             // GET /models → data[].id
    ping(): Promise<{ ok: boolean; ms: number }>;
    chatJson(req: { model: string; prompt: string; schema: object }): Promise<{ text: string; usage?: { input: number; output: number } }>;
  }
  // adapters/src/local/adapter.ts
  export class LocalAdapter implements ProviderAdapter {
    readonly id = 'local'; readonly provider = 'local';
    constructor(opts: { settings: () => LocalSettings | undefined; fetch?: typeof fetch; opencodeBin?: string; env?: NodeJS.ProcessEnv });
    isInstalled(): Promise<boolean>;                     // baseUrl set and ping ok
    isAuthenticated(): Promise<boolean>;                 // same as isInstalled
    listModels(): Promise<ModelInfo[]>;                  // ids prefixed 'local/', label '<id> · Local'
    online(): boolean;                                   // last health result, refreshed at most every 30 s (async refresh, sync read)
    structured(req: StructuredRequest): Promise<{ output: unknown; usage?: UsageEvent }>;
    run(input: RunInput): AsyncIterable<AdapterEvent>;   // Task 6
    cancel(runId: string): Promise<void>;                // Task 6
  }
  // events.ts
  // commands: { c: 'local.test'; baseUrl: string; apiKey?: string } | { c: 'models.refresh' }
  // event:    { t: 'local.testResult'; ok: boolean; models: string[]; ms?: number; jsonSchema?: boolean; msg?: Msg }
  // core
  refreshCatalog(): Promise<void>  // orchestrator; re-runs listModels on installed adapters, emits models.updated
  ```

- [ ] **Step 1: Escribir los tests del cliente que fallan.**
  `local.test.ts` levanta un servidor HTTP falso compatible con OpenAI con `node:http` en un puerto aleatorio
  (`server.listen(0)`).
  ```ts
  import { createServer } from 'node:http';
  import { afterEach, beforeEach, describe, expect, it } from 'vitest';
  import { LocalClient } from './client';

  let base = ''; let close = () => {}; let schemaSupported = true;
  beforeEach(async () => {
    const srv = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }] }));
        if (req.url === '/v1/chat/completions') {
          const b = JSON.parse(body);
          if (b.response_format?.type === 'json_schema' && !schemaSupported) { res.statusCode = 400; return res.end('{"error":"no schema"}'); }
          return res.end(JSON.stringify({ choices: [{ message: { content: '{"level":2}' } }], usage: { prompt_tokens: 10, completion_tokens: 3 } }));
        }
        res.statusCode = 404; res.end('{}');
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`;
    close = () => srv.close();
    schemaSupported = true;
  });
  afterEach(() => close());

  describe('LocalClient', () => {
    it('lists models', async () => {
      expect(await new LocalClient({ baseUrl: base }).listModels()).toEqual([{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }]);
    });
    it('chatJson uses json_schema and reports usage', async () => {
      const r = await new LocalClient({ baseUrl: base }).chatJson({ model: 'llama3.2', prompt: 'x', schema: { type: 'object' } });
      expect(r).toEqual({ text: '{"level":2}', usage: { input: 10, output: 3 } });
    });
    it('retries once without the schema when the server rejects it', async () => {
      schemaSupported = false;
      const r = await new LocalClient({ baseUrl: base }).chatJson({ model: 'llama3.2', prompt: 'x', schema: { type: 'object' } });
      expect(r.text).toBe('{"level":2}');
    });
    it('times out and reports a dead server', async () => {
      const c = new LocalClient({ baseUrl: 'http://127.0.0.1:9/v1', timeoutMs: 300 });
      expect((await c.ping()).ok).toBe(false);
      await expect(c.listModels()).rejects.toThrow();
    });
    it('sends the api key as a bearer token', async () => { /* server echoes authorization; assert 'Bearer k' */ });
  });
  ```
  En el último test, el servidor falso guarda `req.headers.authorization` en una variable y el test comprueba que vale
  `'Bearer k'`. Hay que escribirlo completo, no dejar el comentario.

- [ ] **Step 2: Ejecutarlos y verlos fallar.**
  `pnpm --filter @hub/adapters exec vitest run src/local/local.test.ts`

- [ ] **Step 3: Escribir `client.ts`.**
  ```ts
  export class LocalClient {
    private readonly base: string;
    private readonly f: typeof fetch;
    private readonly timeoutMs: number;
    private readonly apiKey?: string;
    constructor(opts: { baseUrl: string; apiKey?: string; fetch?: typeof fetch; timeoutMs?: number }) {
      this.base = opts.baseUrl.replace(/\/+$/, '');
      this.f = opts.fetch ?? fetch;
      this.timeoutMs = opts.timeoutMs ?? 2000;
      this.apiKey = opts.apiKey || undefined;
    }
    private async req(path: string, init: RequestInit = {}, timeoutMs = this.timeoutMs): Promise<Response> {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
      return this.f(`${this.base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
    }
    async listModels(): Promise<{ id: string }[]> {
      const res = await this.req('/models');
      if (!res.ok) throw new Error(`local /models ${res.status}`);
      const d = (await res.json()) as { data?: { id?: unknown }[] };
      return (d.data ?? []).filter((m): m is { id: string } => typeof m.id === 'string').map((m) => ({ id: m.id }));
    }
    async ping(): Promise<{ ok: boolean; ms: number }> {
      const t0 = Date.now();
      try { await this.listModels(); return { ok: true, ms: Date.now() - t0 }; } catch { return { ok: false, ms: Date.now() - t0 }; }
    }
    async chatJson(req: { model: string; prompt: string; schema: object }): Promise<{ text: string; usage?: { input: number; output: number } }> {
      const call = (withSchema: boolean) => this.req('/chat/completions', {
        method: 'POST',
        body: JSON.stringify({
          model: req.model,
          messages: [{ role: 'user', content: withSchema ? req.prompt : `${req.prompt}\n\nReply with a single JSON object only.` }],
          ...(withSchema ? { response_format: { type: 'json_schema', json_schema: { name: 'result', schema: req.schema } } } : {}),
        }),
      }, 120_000);
      let res = await call(true);
      if (res.status >= 400 && res.status < 500) res = await call(false);
      if (!res.ok) throw new Error(`local chat ${res.status}`);
      const d = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const text = d.choices?.[0]?.message?.content ?? '';
      const usage = d.usage ? { input: d.usage.prompt_tokens ?? 0, output: d.usage.completion_tokens ?? 0 } : undefined;
      return usage ? { text, usage } : { text };
    }
  }
  ```

- [ ] **Step 4: Escribir los tests del adaptador y después el adaptador** (en el mismo archivo de test, con el mismo
  servidor falso).
  - `listModels()` devuelve `{ id: 'local/qwen2.5-coder:14b', label: 'qwen2.5-coder:14b · Local', provider: 'local' }`.
  - Sin `baseUrl`: `isInstalled()` es `false` y `listModels()` devuelve `[]` sin hacer peticiones.
  - `structured({ model: 'local/llama3.2', … })` llama a `chatJson` con `model: 'llama3.2'` y devuelve
    `{ output: '{"level":2}', usage: { type: 'usage', input: 10, output: 3, reasoning: 0, cached: 0 } }`.
  - `online()`: es `false` antes de la primera comprobación y `true` después de `await adapter.isInstalled()` con el
    servidor arriba. Con el servidor cerrado y `now` avanzado 31 s, se refresca a `false`. Se inyecta
    `now?: () => number` en las opciones para el test.

  ```ts
  export class LocalAdapter implements ProviderAdapter {
    readonly id = 'local' as const;
    readonly provider = 'local' as const;
    private lastOk = false; private lastAt = 0; private pending?: Promise<boolean>;
    constructor(private readonly o: { settings: () => LocalSettings | undefined; fetch?: typeof fetch; opencodeBin?: string; env?: NodeJS.ProcessEnv; now?: () => number }) {}
    private client(): LocalClient | undefined {
      const s = this.o.settings();
      return s?.baseUrl ? new LocalClient({ baseUrl: s.baseUrl, apiKey: s.apiKey, fetch: this.o.fetch }) : undefined;
    }
    private now() { return (this.o.now ?? Date.now)(); }
    private check(): Promise<boolean> {
      const c = this.client();
      if (!c) { this.lastOk = false; this.lastAt = this.now(); return Promise.resolve(false); }
      this.pending ??= c.ping().then((r) => { this.lastOk = r.ok; this.lastAt = this.now(); this.pending = undefined; return r.ok; });
      return this.pending;
    }
    online(): boolean {
      if (this.now() - this.lastAt > 30_000) void this.check();
      return this.lastOk;
    }
    isInstalled() { return this.check(); }
    isAuthenticated() { return this.check(); }
    async listModels(): Promise<ModelInfo[]> {
      const c = this.client();
      if (!c) return [];
      try {
        return (await c.listModels()).map((m) => ({ id: `local/${m.id}`, label: `${m.id} · Local`, provider: 'local' as const }));
      } catch { return []; }
    }
    async structured(req: StructuredRequest) {
      const c = this.client();
      if (!c) throw new HubError(msg('local.notConfigured'));
      const r = await c.chatJson({ model: req.model.replace(/^local\//, ''), prompt: req.prompt, schema: req.schema });
      return { output: r.text, usage: r.usage ? { type: 'usage' as const, input: r.usage.input, output: r.usage.output, reasoning: 0, cached: 0 } : undefined };
    }
    // run/cancel: Task 6. Until then:
    async *run(): AsyncIterable<AdapterEvent> { throw new HubError(msg('local.agentUnavailable')); }
    async cancel(): Promise<void> {}
  }
  ```
  Si la forma de `UsageEvent` o de `AdapterEvent` no coincide, hay que ajustarse a `shared/src/adapter.ts`.

  Códigos nuevos (`MSG_EN` + `es.ts core.*`):
  | Código | Inglés | Español |
  |---|---|---|
  | `local.notConfigured` | Local AI is not set up. | La IA local no está configurada. |
  | `local.agentUnavailable` | Local models cannot run agent tasks yet. | Los modelos locales aún no pueden hacer tareas de agente. |
  | `local.unreachable` | The local server at {url} is not responding. | El servidor local en {url} no responde. |
  | `local.internalFallback` | The local model did not answer; Nexo used {model} instead. | El modelo local no respondió; Nexo usó {model} en su lugar. |

- [ ] **Step 5: Conectar el core** (test nuevo `packages/core/src/local-provider.test.ts`, con el servidor falso y el
  `setup` habitual de los tests del core).
  - `bin.ts:42`: añadir `new LocalAdapter({ settings: () => routing.settings().local })`. Si `routing` aún no existe en
    ese punto, se pasa un getter que el orquestador resuelve en `init()`; documentarlo en un comentario.
  - Catálogo:
    - Extraer el bucle de `init()` (351-356) a `async refreshCatalog()`. Vacía y rellena `this.catalog` y
      `this.installed`, y emite `models.updated` (o el evento de snapshot que ya lleve `models`; comprobar `emitSettings`
      y el snapshot en 892-895). `init()` llama a `refreshCatalog()`.
    - Llamarlo después de `settings.update` cuando cambie `patch.local`, y desde el comando `models.refresh`.
  - `modelRef(id)` (1787): `id.startsWith('local/')` → `provider: 'local'`.
  - Routing deps (247): `localOnline: () => (this.cfg.adapters.find((a) => a.provider === 'local') as LocalAdapter | undefined)?.online() ?? false`.
  - `Routing.structured(prompt, schema, parse, models = CLASSIFIERS)`: si `settings().internalModel` existe, la lista
    efectiva es `[internalModel, ...models]`. Si el modelo interno es local y falla, se pasa al siguiente y se emite una
    sola vez `noticeEvent(msg('local.internalFallback', { model }))`. El flag se reinicia cuando un local vuelve a
    responder.
    - Esto se aplica también a «Organizar con IA» (`orchestrator.ts:1847-1851`, que pasa su propia lista) y a la
      generación de flujos (`workflow-engine.ts:1018`).
  - Comando `local.test`: crea un `LocalClient` con la URL y la clave del comando, ejecuta `listModels` y `ping`, y una
    llamada `chatJson` mínima con esquema que comprueba si el servidor admite `json_schema`. Emite `local.testResult`.
    Si falla, el resultado lleva `msg: msg('local.unreachable', { url })`.
  - Tests del core:
    1. Con `local.baseUrl` hacia el servidor falso, `refreshCatalog()` incluye `local/llama3.2`.
    2. Una cadena `['local/llama3.2']` hace que `route()` elija el modelo local cuando está online, y devuelve
       `router.skip.offline` cuando el servidor está cerrado.
    3. Con `internalModel: 'local/llama3.2'` y el servidor caído, el clasificador usa la nube y emite el aviso una sola
       vez.
    4. `local.test` contra el servidor falso devuelve `ok: true` y `models: ['qwen2.5-coder:14b', 'llama3.2']`.

- [ ] **Step 6: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/adapters... --filter=@hub/core...` debe pasar.

- [ ] **Step 7: Commit.**
  ```bash
  git add -A && git commit -m "feat(adapters): local OpenAI-compatible provider for routing and internal work" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 6: Modo agente local a través de OpenCode

**Files:**
- Modify: `packages/adapters/src/opencode/adapter.ts` (20, 103-107)
- Modify: `packages/adapters/src/local/adapter.ts` (`run`/`cancel`)
- Modify: `packages/adapters/src/opencode/NOTES.md`
- Test: `packages/adapters/src/opencode/opencode.test.ts`, `packages/adapters/src/local/local.test.ts`

**Interfaces:**
- Consumes: el resultado de la Task 1 (plan A o plan B, apuntado en el ledger).
- Produces:
  ```ts
  // opencode/adapter.ts
  export interface InjectedProvider { baseUrl: string; apiKey?: string; models: string[] }
  export function opencodeConfig(local?: InjectedProvider): string; // JSON for OPENCODE_CONFIG_CONTENT
  export const LOCAL_PROVIDER_ID = 'nexo-local';
  ```

**Plan A** (la Task 1 funcionó):

- [ ] **Step 1: Escribir los tests que fallan.**
  ```ts
  import { LOCAL_PROVIDER_ID, opencodeConfig } from './adapter';
  it('keeps the ask-everything policy and injects the local provider', () => {
    expect(JSON.parse(opencodeConfig())).toEqual({ permission: { '*': 'ask' } });
    const c = JSON.parse(opencodeConfig({ baseUrl: 'http://localhost:11434/v1', models: ['qwen2.5-coder:14b'] }));
    expect(c.permission).toEqual({ '*': 'ask' });
    expect(c.provider[LOCAL_PROVIDER_ID]).toEqual({
      npm: '@ai-sdk/openai-compatible', name: 'Local',
      options: { baseURL: 'http://localhost:11434/v1' },
      models: { 'qwen2.5-coder:14b': { name: 'qwen2.5-coder:14b' } },
    });
  });
  it('passes the api key only when set', () => {
    expect(JSON.parse(opencodeConfig({ baseUrl: 'u', apiKey: 'k', models: [] })).provider[LOCAL_PROVIDER_ID].options).toEqual({ baseURL: 'u', apiKey: 'k' });
  });
  ```
  En `local.test.ts`, el modo agente se prueba con el `fake-acp` que ya usan los tests de OpenCode (ver cómo
  `opencode.test.ts` pasa `bin`). `LocalAdapter.run({ model: 'local/qwen2.5-coder:14b', … })` debe:
  - lanzar el binario con `OPENCODE_CONFIG_CONTENT` igual a `opencodeConfig({ baseUrl, models: [<todos los ids locales sin prefijo>] })`;
  - enviar `session/set_model` con `modelId: 'nexo-local/qwen2.5-coder:14b'`.

- [ ] **Step 2: Ejecutarlos y verlos fallar.**

- [ ] **Step 3: Escribir el código.**
  - `opencodeConfig(local?)` construye el objeto del test y lo serializa.
  - `OpenCodeAdapter.acpEnv()` usa `opencodeConfig()`.
  - En lugar de duplicar `OpenCodeAdapter`, se crea `class LocalAgent extends OpenCodeAdapter`:
    - `acpEnv()` → `{ ...env, OPENCODE_CONFIG_CONTENT: opencodeConfig(this.injected()) }`;
    - `modelIdFor(input)` → `` `${LOCAL_PROVIDER_ID}/${input.model.replace(/^local\//, '')}` ``.
  - `LocalAdapter.run(input)` delega en una instancia de `LocalAgent` creada con el `opencodeBin`. Si `opencode` no está
    instalado, lanza `HubError(msg('local.needsOpencode'))`:
    - inglés: «Running agent tasks on a local model needs OpenCode installed.»
    - español: «Para hacer tareas de agente con un modelo local hace falta tener OpenCode instalado.»
  - `cancel(runId)` delega en esa misma instancia.
  - Si durante el run el servidor local deja de responder (error de ACP o de red), el run termina con error
    `local.unreachable` con `{ url }`.
    - El orquestador ya trata un fallo de run de proveedor llamando a `proposeSwitch`; hay que comprobarlo en
      `orchestrator.ts` alrededor del manejo de errores de run.
    - Si no lo hace para errores genéricos, se añade el caso: código `local.unreachable` →
      `proposeSwitch(taskId, model, msg)`.
    - Se añade un test en `local-provider.test.ts`.
  - Documentar en `NOTES.md` la inyección y el resultado de la prueba de la Task 1.

**Plan B** (la Task 1 falló): sustituye los Steps 1–3.

- [ ] **Step B1: Tests.**
  - `parseOpencodeModels` marca como `provider: 'local'` los ids `ollama/…`, `lmstudio/…` y los de un proveedor cuyo
    `baseURL` sea local. Para eso lee `opencode models` y la URL de `local.baseUrl`.
  - `LocalAdapter.run` delega en `OpenCodeAdapter` con el id original.

- [ ] **Step B2: Código.** Escribir lo anterior. En Ajustes (Task 12) se mostrará el texto «Configura el proveedor en
  OpenCode».

- [ ] **Step 4: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/adapters... --filter=@hub/core...`, y después la puerta completa con
  `--force` para cerrar la tanda.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(adapters): run local models as agents through OpenCode" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 7: Equipo, estimaciones y modelos recomendados (core)

**Files:**
- Create: `packages/core/src/machine.ts`, `packages/core/src/machine.test.ts`
- Create: `packages/router/src/local-fit.ts`, `packages/router/src/local-fit.test.ts` (y export en `index.ts`)
- Modify: `packages/adapters/src/local/client.ts` (detalles de Ollama), `packages/adapters/src/local/local.test.ts`
- Modify: `packages/shared/src/events.ts` (`local.testResult` gana `machine` y `models`), `packages/shared/src/types.ts`
- Modify: `packages/core/src/orchestrator.ts` (comando `local.test` de la Task 5)
- Modify: `packages/shared/src/messages.ts`, `apps/desktop/src/i18n/es.ts` (códigos `local.smallContext`, `local.slowFirstToken`, `local.cloudModel`)

**Interfaces:**
- Consumes: `LocalClient` (Task 5) y el comando `local.test` y el evento `local.testResult` (Task 5).
- Produces:
  ```ts
  // shared/src/types.ts
  export interface MachineInfo { totalRamGb: number; freeRamGb: number; chip: string; unifiedMemory: boolean; diskFreeGb?: number }
  export interface LocalModelDetails { id: string; sizeGb?: number; paramsB?: number; loadedContext?: number; tools?: boolean; cloud: boolean }
  export type FitVerdict = 'good' | 'tight' | 'no' | 'unknown';
  export interface LocalModelFit extends LocalModelDetails { fit: FitVerdict; needGb?: number; agent: 'yes' | 'internalOnly' | 'unknown'; notes: Msg[] }
  export interface LocalRecommendation { id: string; label: string; pull: string; sizeGb: number; paramsB: number; fit: FitVerdict; fitsDisk: boolean }
  // router/src/local-fit.ts
  export const AGENT_MIN_CONTEXT = 32768;
  export const SLOW_FIRST_TOKEN_MS = 60_000;
  export const LOCAL_RECOMMENDATIONS: { id: string; label: string; sizeGb: number; paramsB: number }[];
  export function isCloudModel(id: string, sizeBytes?: number): boolean;
  export function contextGb(paramsB: number, ctx: number): number;          // 0.125 * (ctx/1024) * (paramsB/10)
  export function estimateFit(m: { sizeGb?: number; paramsB?: number; ctx?: number }, machine: MachineInfo): { fit: FitVerdict; needGb?: number };
  export function fitModel(d: LocalModelDetails, machine: MachineInfo, firstTokenMs?: number): LocalModelFit;
  export function recommend(machine: MachineInfo): LocalRecommendation[];
  // core/src/machine.ts
  export function readMachine(deps?: { os?: Pick<typeof import('node:os'), 'totalmem' | 'freemem' | 'cpus' | 'platform' | 'arch' | 'homedir'>; statfs?: (p: string) => Promise<{ bavail: number; bsize: number }>; env?: NodeJS.ProcessEnv }): Promise<MachineInfo>;
  // adapters/src/local/client.ts (LocalClient)
  ollamaDetails(): Promise<LocalModelDetails[] | undefined>;  // undefined = not an Ollama server
  firstTokenMs(model: string): Promise<number>;               // time of a 1-token chat call
  ```

- [ ] **Step 1: Escribir los tests que fallan** (`packages/router/src/local-fit.test.ts`).
  ```ts
  import { describe, expect, it } from 'vitest';
  import { AGENT_MIN_CONTEXT, contextGb, estimateFit, fitModel, isCloudModel, recommend } from './local-fit';
  const M24 = { totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84 };
  const M16pc = { totalRamGb: 16, freeRamGb: 8, chip: 'x86', unifiedMemory: false, diskFreeGb: 5 };

  describe('local-fit', () => {
    it('context memory grows with context and size', () => {
      expect(contextGb(14.8, 32768)).toBeCloseTo(5.92, 1);
      expect(contextGb(7, 4096)).toBeCloseTo(0.35, 2);
    });
    it('qwen3:14b at 32k fits a 24 GB Mac tightly', () => {
      const r = estimateFit({ sizeGb: 9.28, paramsB: 14.8, ctx: AGENT_MIN_CONTEXT }, M24); // need ≈ 15.2, budget 18
      expect(r.fit).toBe('tight');
      expect(r.needGb).toBeCloseTo(15.2, 0);
    });
    it('a small model fits well and a big one does not', () => {
      expect(estimateFit({ sizeGb: 1.9, paramsB: 3, ctx: 32768 }, M24).fit).toBe('good');
      expect(estimateFit({ sizeGb: 20, paramsB: 32, ctx: 32768 }, M16pc).fit).toBe('no');
      expect(estimateFit({}, M24).fit).toBe('unknown');
    });
    it('detects Ollama cloud models', () => {
      expect(isCloudModel('gemma4:31b-cloud', 342)).toBe(true);
      expect(isCloudModel('gpt-oss:120b-cloud')).toBe(true);
      expect(isCloudModel('qwen3:14b', 9_276_198_565)).toBe(false);
    });
    it('agent readiness needs tools, 32k context, room and a fast first token', () => {
      const base = { id: 'qwen3:14b', sizeGb: 9.28, paramsB: 14.8, tools: true, cloud: false };
      expect(fitModel({ ...base, loadedContext: 32768 }, M24, 20_000).agent).toBe('yes');
      const small = fitModel({ ...base, loadedContext: 4096 }, M24);
      expect(small.agent).toBe('internalOnly');
      expect(small.notes.map((n) => n.code)).toContain('local.smallContext');
      const slow = fitModel({ ...base, loadedContext: 32768 }, M24, 301_000);
      expect(slow.agent).toBe('internalOnly');
      expect(slow.notes.map((n) => n.code)).toContain('local.slowFirstToken');
      expect(fitModel({ ...base, tools: false, loadedContext: 32768 }, M24).agent).toBe('internalOnly');
      expect(fitModel({ id: 'x' , cloud: false }, M24).agent).toBe('unknown');
      const cloud = fitModel({ id: 'gemma4:31b-cloud', cloud: true }, M24);
      expect(cloud.fit).toBe('unknown');
      expect(cloud.notes.map((n) => n.code)).toEqual(['local.cloudModel']);
    });
    it('recommends models with RAM and disk fit', () => {
      const r = recommend(M16pc);
      expect(r.map((x) => x.id)).toEqual(['qwen2.5-coder:3b', 'qwen2.5-coder:7b', 'qwen2.5-coder:14b', 'qwen2.5-coder:32b']);
      expect(r[0]).toMatchObject({ pull: 'ollama pull qwen2.5-coder:3b', fitsDisk: true });
      expect(r[3]).toMatchObject({ fit: 'no', fitsDisk: false });
    });
  });
  ```

- [ ] **Step 2: Ejecutarlos y verlos fallar.**
  `pnpm --filter @hub/router exec vitest run src/local-fit.test.ts`

- [ ] **Step 3: Escribir `local-fit.ts`.**
  ```ts
  import { msg, type FitVerdict, type LocalModelDetails, type LocalModelFit, type LocalRecommendation, type MachineInfo, type Msg } from '@hub/shared';

  export const AGENT_MIN_CONTEXT = 32768;
  export const SLOW_FIRST_TOKEN_MS = 60_000;
  /** Approximate Q4 sizes; Nexo shows them as estimates and never downloads. */
  export const LOCAL_RECOMMENDATIONS = [
    { id: 'qwen2.5-coder:3b', label: 'Qwen2.5 Coder 3B', sizeGb: 1.9, paramsB: 3 },
    { id: 'qwen2.5-coder:7b', label: 'Qwen2.5 Coder 7B', sizeGb: 4.7, paramsB: 7 },
    { id: 'qwen2.5-coder:14b', label: 'Qwen2.5 Coder 14B', sizeGb: 9, paramsB: 14 },
    { id: 'qwen2.5-coder:32b', label: 'Qwen2.5 Coder 32B', sizeGb: 20, paramsB: 32 },
  ];
  const CLOUD = /[-:]cloud$/;
  export const isCloudModel = (id: string, sizeBytes?: number) => CLOUD.test(id) || (sizeBytes !== undefined && sizeBytes < 1_000_000);
  export const contextGb = (paramsB: number, ctx: number) => 0.125 * (ctx / 1024) * (paramsB / 10);
  const budgetGb = (m: MachineInfo) => m.totalRamGb * (m.unifiedMemory ? 0.75 : 0.6);

  export function estimateFit(x: { sizeGb?: number; paramsB?: number; ctx?: number }, m: MachineInfo): { fit: FitVerdict; needGb?: number } {
    if (x.sizeGb === undefined || x.paramsB === undefined) return { fit: 'unknown' };
    const needGb = x.sizeGb + contextGb(x.paramsB, x.ctx ?? AGENT_MIN_CONTEXT);
    const b = budgetGb(m);
    return { fit: needGb <= b * 0.8 ? 'good' : needGb <= b ? 'tight' : 'no', needGb };
  }

  export function fitModel(d: LocalModelDetails, m: MachineInfo, firstTokenMs?: number): LocalModelFit {
    if (d.cloud) return { ...d, fit: 'unknown', agent: 'unknown', notes: [msg('local.cloudModel')] };
    const { fit, needGb } = estimateFit({ sizeGb: d.sizeGb, paramsB: d.paramsB, ctx: d.loadedContext }, m);
    const notes: Msg[] = [];
    if (d.loadedContext !== undefined && d.loadedContext < AGENT_MIN_CONTEXT) notes.push(msg('local.smallContext', { context: d.loadedContext }));
    if (firstTokenMs !== undefined && firstTokenMs >= SLOW_FIRST_TOKEN_MS) notes.push(msg('local.slowFirstToken', { seconds: Math.round(firstTokenMs / 1000) }));
    let agent: LocalModelFit['agent'];
    if (d.tools === false || fit === 'no' || notes.length) agent = 'internalOnly';
    else if (d.tools === undefined || d.loadedContext === undefined) agent = 'unknown';
    else agent = 'yes';
    return { ...d, fit, ...(needGb !== undefined ? { needGb } : {}), agent, notes };
  }

  export function recommend(m: MachineInfo): LocalRecommendation[] {
    return LOCAL_RECOMMENDATIONS.map((r) => ({
      ...r,
      pull: `ollama pull ${r.id}`,
      fit: estimateFit({ sizeGb: r.sizeGb, paramsB: r.paramsB, ctx: AGENT_MIN_CONTEXT }, m).fit,
      fitsDisk: m.diskFreeGb === undefined ? true : r.sizeGb + 1 <= m.diskFreeGb,
    }));
  }
  ```
  - Los tipos del bloque Interfaces van en `shared/src/types.ts`.
  - Códigos nuevos (`MSG_EN` + `es.ts core.*`):
    | Código | Inglés | Español |
    |---|---|---|
    | `local.smallContext` | Loaded with a {context}-token context; agent tasks need 32768. Set OLLAMA_CONTEXT_LENGTH=32768 (or the server's context setting) and restart it. | Cargado con un contexto de {context} tokens; las tareas de agente necesitan 32768. Pon OLLAMA_CONTEXT_LENGTH=32768 (o el ajuste de contexto del servidor) y reinícialo. |
    | `local.slowFirstToken` | The first answer took {seconds} s; this model is too heavy for agent tasks on this machine. | La primera respuesta tardó {seconds} s; este modelo es demasiado pesado para tareas de agente en este equipo. |
    | `local.cloudModel` | Runs in Ollama's cloud, not on this machine: your code leaves the computer. | Se ejecuta en la nube de Ollama, no en este equipo: tu código sale del ordenador. |

- [ ] **Step 4: `readMachine` con test** (`packages/core/src/machine.test.ts`; se inyectan `os`, `statfs` y `env`).
  ```ts
  import { describe, expect, it } from 'vitest';
  import { readMachine } from './machine';
  const os = (platform: string, arch: string) => ({
    totalmem: () => 24 * 2 ** 30, freemem: () => 10 * 2 ** 30, cpus: () => [{ model: 'Apple M4' }] as never,
    platform: () => platform as never, arch: () => arch, homedir: () => '/home/u',
  });
  describe('readMachine', () => {
    it('reads RAM, chip, unified memory and free disk of the models folder', async () => {
      const seen: string[] = [];
      const m = await readMachine({ os: os('darwin', 'arm64'), env: {}, statfs: async (p) => { seen.push(p); return { bavail: 84 * 2 ** 18, bsize: 4096 }; } });
      expect(m).toEqual({ totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84 });
      expect(seen[0]).toBe('/home/u/.ollama/models');
    });
    it('honours OLLAMA_MODELS, falls back to the parent and omits disk when unreadable', async () => {
      const seen: string[] = [];
      const m = await readMachine({ os: os('linux', 'x64'), env: { OLLAMA_MODELS: '/data/m' }, statfs: async (p) => { seen.push(p); throw new Error('ENOENT'); } });
      expect(seen).toEqual(['/data/m', '/data']);
      expect(m.unifiedMemory).toBe(false);
      expect(m.diskFreeGb).toBeUndefined();
    });
  });
  ```
  ```ts
  import * as nodeOs from 'node:os';
  import { statfs as fsStatfs } from 'node:fs/promises';
  import { dirname, join } from 'node:path';
  import type { MachineInfo } from '@hub/shared';
  const GB = 2 ** 30;
  const round1 = (n: number) => Math.round(n * 10) / 10;
  export async function readMachine(deps: { os?: Pick<typeof nodeOs, 'totalmem' | 'freemem' | 'cpus' | 'platform' | 'arch' | 'homedir'>; statfs?: (p: string) => Promise<{ bavail: number; bsize: number }>; env?: NodeJS.ProcessEnv } = {}): Promise<MachineInfo> {
    const os = deps.os ?? nodeOs;
    const statfs = deps.statfs ?? ((p: string) => fsStatfs(p));
    const env = deps.env ?? process.env;
    const dir = env.OLLAMA_MODELS || join(os.homedir(), '.ollama', 'models');
    let diskFreeGb: number | undefined;
    for (const p of [dir, dirname(dir)]) {
      try { const s = await statfs(p); diskFreeGb = round1((s.bavail * s.bsize) / GB); break; } catch { /* try the parent */ }
    }
    return {
      totalRamGb: round1(os.totalmem() / GB),
      freeRamGb: round1(os.freemem() / GB),
      chip: os.cpus()[0]?.model?.trim() || 'unknown',
      unifiedMemory: os.platform() === 'darwin' && os.arch() === 'arm64',
      ...(diskFreeGb !== undefined ? { diskFreeGb } : {}),
    };
  }
  ```
  Si la carpeta de modelos y su carpeta superior no se pueden leer, `diskFreeGb` no aparece en el resultado. Con `exactOptionalPropertyTypes` hay que mantener la forma de propagación condicional.

- [ ] **Step 5: Detalles de Ollama en `LocalClient`, con test** (en `local.test.ts`, ampliando el servidor falso con
  `/api/tags`, `/api/show` y `/api/ps`, que responden con los datos reales vistos el 2026-12-26).
  - `/api/tags` → `{ models: [{ name: 'qwen3:14b', size: 9276198565, details: { parameter_size: '14.8B' } }, { name: 'gemma4:31b-cloud', size: 342, details: {} }, { name: 'gemma4:e4b', size: 9461576343, details: { parameter_size: '' } }] }`
  - `/api/show` (POST `{ model }`) → para `gemma4:e4b`: `{ capabilities: ['completion','tools'], model_info: { 'general.parameter_count': 8074934862 } }`; para `qwen3:14b`: `{ capabilities: ['completion','tools','thinking'], model_info: {} }`
  - `/api/ps` → `{ models: [{ name: 'gemma4:e4b', context_length: 32768 }] }`
  - Con eso, `ollamaDetails()` debe devolver:
    ```ts
    [
      { id: 'qwen3:14b', sizeGb: 8.6, paramsB: 14.8, tools: true, cloud: false },
      { id: 'gemma4:31b-cloud', cloud: true },
      { id: 'gemma4:e4b', sizeGb: 8.8, paramsB: 8.1, loadedContext: 32768, tools: true, cloud: false },
    ]
    ```
    - `sizeGb` es `size / 2**30` con un decimal.
    - `paramsB` sale de `parameter_size` (`'14.8B'` → 14.8, `'500M'` → 0.5) o de `general.parameter_count / 1e9` con un
      decimal.
    - Para los modelos de la nube no se llama a `/api/show`.
  - Con un servidor que no es Ollama (`/api/tags` → 404), `ollamaDetails()` devuelve `undefined`.
  - Cada petición usa el timeout del cliente. La raíz de Ollama es `baseUrl` sin el `/v1` final.
  - `firstTokenMs(model)`: mide un `POST /chat/completions` con `max_tokens: 1` y un timeout de 120 s. Si falla, lanza
    una excepción.

- [ ] **Step 6: Conectarlo a `local.test`.**
  - El comando `local.test` de la Task 5 añade al evento:
    - `machine: await readMachine()`;
    - `models: (await client.ollamaDetails())?.map((d) => fitModel(d, machine, d.id === probeModel ? ms : undefined))`;
    - `recommendations: recommend(machine)`.
  - `probeModel` es el modelo que usa la llamada mínima: el primero que no sea de la nube.
  - Para servidores que no son Ollama, `models` son los ids con `fit: 'unknown'`.
  - Test en `local-provider.test.ts`: `local.testResult` lleva `machine`, `models` con `gemma4:31b-cloud` marcado como
    `cloud` y `recommendations` de longitud 4.

- [ ] **Step 7: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/router... --filter=@hub/adapters... --filter=@hub/core...`

- [ ] **Step 8: Commit.**
  ```bash
  git add -A && git commit -m "feat(core): machine-aware fit estimates and recommended local models" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

---

## Tanda 4 · Gemini dinámico y Doctor

### Task 8: Lista de modelos de Gemini desde `agy models`

**Files:**
- Create: `packages/adapters/src/antigravity/models.ts`
- Modify: `packages/adapters/src/antigravity/adapter.ts` (`MODELS` 18-22, `agyModelId` 24-29, `listModels` 84-86)
- Modify: `apps/desktop/src/screens/SettingsScreen.tsx:440-442` y `i18n/es.ts:90`, `en.ts:90` (quitar `settings.routing.neonNote`)
- Test: `packages/adapters/src/antigravity/antigravity.test.ts` (y una fixture `antigravity/fixtures/agy-models.txt`)

**Interfaces:**
- Produces:
  ```ts
  export const FALLBACK_MODELS: ModelInfo[]; // today's MODELS
  export function parseAgyModels(stdout: string): { models: ModelInfo[]; variants: Map<string, string[]> };
  export function agyModelId(model: string, effort?: string, variants?: Map<string, string[]>): string;
  ```

- [ ] **Step 1: Guardar la fixture y escribir los tests que fallan.**
  `fixtures/agy-models.txt` contiene esta salida real de `agy` 1.6.4, con tabuladores:
  ```
  Fetching available models...
  gemini-4-neon-high	Gemini Neon (High)
  gemini-4-neon-xhigh	Gemini Neon (XHigh)
  gemini-4-neon-medium	Gemini Neon (Medium)
  gemini-4-neon-low	Gemini Neon (Low)
  gemini-4-carbon-medium	Gemini Carbon (Medium)
  gemini-4-carbon-high	Gemini Carbon (High)
  gemini-4-carbon-low	Gemini Carbon (Low)
  gemini-helium-high	Gemini Helium (High)
  gemini-helium-xhigh	Gemini Helium (XHigh)
  gemini-helium-medium	Gemini Helium (Medium)
  gemini-helium-low	Gemini Helium (Low)
  gemini-4-hydrogen-high	Gemini Hydrogen (High)
  gemini-4-hydrogen-xhigh	Gemini Hydrogen (XHigh)
  gemini-4-hydrogen-medium	Gemini Hydrogen (Medium)
  gemini-4-hydrogen-low	Gemini Hydrogen (Low)
  gemini-pro-orchestrator-neon	Orchestrator (Neon)
  gemini-pro-orchestrator	Orchestrator (Carbon)
  claude-opus-5-5-low	Claude Opus 5.5 (Low)
  claude-opus-5-5-medium	Claude Opus 5.5 (Medium)
  claude-opus-5-5-high	Claude Opus 5.5 (High)
  claude-sonnet-5-5-low	Claude Sonnet 5.5 (Low)
  claude-sonnet-5-5-medium	Claude Sonnet 5.5 (Medium)
  claude-sonnet-5-5-high	Claude Sonnet 5.5 (High)
  ```
  ```ts
  const out = readFileSync(new URL('./fixtures/agy-models.txt', import.meta.url), 'utf8');
  it('groups effort variants and drops orchestrators and Claude', () => {
    const { models, variants } = parseAgyModels(out);
    expect(models).toEqual([
      { id: 'gemini-4-neon', label: 'Gemini Neon', provider: 'gemini' },
      { id: 'gemini-4-carbon', label: 'Gemini Carbon', provider: 'gemini' },
      { id: 'gemini-helium', label: 'Gemini Helium', provider: 'gemini' },
      { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', provider: 'gemini' },
    ]);
    expect(variants.get('gemini-4-carbon')).toEqual(['medium', 'high', 'low']);
  });
  it('picks the nearest existing effort variant', () => {
    const { variants } = parseAgyModels(out);
    expect(agyModelId('gemini-4-carbon', 'xhigh', variants)).toBe('gemini-4-carbon-high');
    expect(agyModelId('gemini-4-neon', 'low', variants)).toBe('gemini-4-neon-low');
    expect(agyModelId('gemini-4-neon', undefined, variants)).toBe('gemini-4-neon-medium');
    expect(agyModelId('gemini-4-neon-high')).toBe('gemini-4-neon-high'); // already has an effort
  });
  it('returns no models for empty or broken output', () => {
    expect(parseAgyModels('').models).toEqual([]);
  });
  ```
  Se mantienen los tests de `agyModelId` que ya existen (líneas 39-44); deben seguir pasando sin `variants`.

- [ ] **Step 2: Ejecutarlos y verlos fallar.**

- [ ] **Step 3: Escribir el código.**
  ```ts
  const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
  const SUFFIX = /-(low|medium|high|xhigh)$/;
  const LABEL_SUFFIX = /\s*\((Low|Medium|High|XHigh)\)\s*$/;

  export function parseAgyModels(stdout: string) {
    const models: ModelInfo[] = [];
    const variants = new Map<string, string[]>();
    for (const line of stdout.split('\n')) {
      const [id, name] = line.split('\t').map((s) => s?.trim());
      if (!id || !name || !id.startsWith('gemini-') || id.startsWith('gemini-pro-orchestrator')) continue;
      const m = SUFFIX.exec(id);
      const base = m ? id.slice(0, -m[0].length) : id;
      if (!variants.has(base)) {
        variants.set(base, []);
        models.push({ id: base, label: name.replace(LABEL_SUFFIX, ''), provider: 'gemini' });
      }
      if (m) variants.get(base)!.push(m[1]!);
    }
    return { models, variants };
  }

  export function agyModelId(model: string, effort?: string, variants?: Map<string, string[]>): string {
    if (SUFFIX.test(model)) return model;
    const want = effort ?? 'medium';
    const have = variants?.get(model);
    if (!have?.length || have.includes(want)) return `${model}-${want}`;
    const wi = EFFORTS.indexOf(want as (typeof EFFORTS)[number]);
    const nearest = [...have].sort((a, b) =>
      Math.abs(EFFORTS.indexOf(a as never) - wi) - Math.abs(EFFORTS.indexOf(b as never) - wi) ||
      EFFORTS.indexOf(b as never) - EFFORTS.indexOf(a as never))[0]!;
    return `${model}-${nearest}`;
  }
  ```
  - En el empate de distancia gana el esfuerzo **más bajo**. El test de `xhigh` → `high` funciona porque `xhigh` no
    existe en Carbon y `high` es el más cercano.
  - `AntigravityAdapter`:
    - `listModels()` ejecuta `probe(this.bin, ['models'], 20_000, undefined, this.env)` con una caché de 1 h, inyectable
      con `now` para los tests;
    - si la salida da 0 modelos o el comando falla, devuelve `FALLBACK_MODELS` (los de hoy, con las etiquetas sin el
      «4»: «Gemini Neon», «Gemini Carbon», «Gemini Hydrogen»);
    - guarda `variants` y las pasa a `agyModelId` en `modelIdFor` y en `structured`.
  - Quitar `settings.routing.neonNote` del escritorio y de los diccionarios.

- [ ] **Step 4: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/adapters... --filter=@hub/desktop` y `pnpm --filter @hub/desktop build`
  deben pasar.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(adapters): read Gemini models from agy models with a fallback list" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 9: Comprobaciones de Doctor para IA local y modelos obsoletos

**Files:**
- Modify: `packages/core/src/doctor.ts` (`runDoctor` 158+; `DoctorOptions`)
- Modify: `packages/shared/src/types.ts:554` (`DoctorCheckCode`: `'local.server' | 'local.opencode' | 'local.context' | 'routing.staleModels'`)
- Modify: `packages/shared/src/messages.ts`, `apps/desktop/src/i18n/es.ts`/`en.ts` (títulos `doctor.<code>.title` en la
  zona `doctor` del escritorio, como en la Task 9 de la fase 18)
- Modify: `packages/core/src/orchestrator.ts:2068` (pasar los datos nuevos a `runDoctor`)
- Test: `packages/core/src/doctor.test.ts` (o el archivo de tests de Doctor que ya existe)

**Interfaces:**
- Consumes: `LocalAdapter.isInstalled()` / `listModels()` (Task 5), el catálogo, `settings().table`.
- Produces: `DoctorOptions` gana `local?: { configured: boolean; ok: boolean; models: number; url: string; loadedContext?: number }` (`loadedContext` = el menor `context_length` de `/api/ps`, vía `LocalClient.ollamaDetails()` de la Task 7),
  `opencodeInstalled: boolean` y `staleSteps: { row: string; model: string }[]`.

- [ ] **Step 1: Escribir los tests que fallan.**
  - Sin `local.configured`, no aparecen `local.*`.
  - Configurado y `ok`: `local.server` sale en `status: 'ok'` con `detailMsg: msg('doctor.local.serverOk', { models: 3, url })`.
  - Caído: `status: 'warn'` con `doctor.local.serverDown`.
  - Configurado y sin OpenCode: `local.opencode` sale en `warn` con `doctor.local.needsOpencode`.
  - `staleSteps` no vacío: `routing.staleModels` sale en `warn` con
    `msg('doctor.routing.stale', { count: 2, models: 'gemini-4-argon, local/x' })`.
  - Vacío: `ok`.
  - `local.context`: con `local.loadedContext = 4096`, sale `warn` con `detailMsg` = `msg('local.smallContext', { context: 4096 })` (código de la Task 7). Con 32768 sale `ok` con `doctor.local.contextOk`, y sin dato no aparece.
  - Las comprobaciones nuevas van **después** de las de CLI y antes de `cli:git`.

- [ ] **Step 2: Ejecutarlos y verlos fallar.**

- [ ] **Step 3: Escribir el código.**
  - Códigos nuevos en `MSG_EN` y `es.ts`:
    | Código | Inglés | Español |
    |---|---|---|
    | `doctor.local.serverOk` | Local server at {url} answers with {models, plural, one {# model} other {# models}}. | El servidor local en {url} responde con {models, plural, one {# modelo} other {# modelos}}. |
    | `doctor.local.serverDown` | The local server at {url} is not responding. Start Ollama or LM Studio, or check the URL in Settings. | El servidor local en {url} no responde. Arranca Ollama o LM Studio, o revisa la URL en Ajustes. |
    | `doctor.local.needsOpencode` | Install OpenCode to run agent tasks on local models. Internal work runs without it. | Instala OpenCode para hacer tareas de agente con modelos locales. El trabajo interno funciona sin él. |
    | `doctor.local.opencodeOk` | OpenCode is installed. | OpenCode está instalado. |
    | `doctor.routing.stale` | {count, plural, one {# priority step points} other {# priority steps point}} to models that no longer exist: {models}. | {count, plural, one {# escalón de la tabla apunta} other {# escalones de la tabla apuntan}} a modelos que ya no existen: {models}. |
    | `doctor.local.contextOk` | The local model is loaded with a context of {context} tokens. | El modelo local está cargado con un contexto de {context} tokens. |
    | `doctor.routing.ok` | Every priority step points to an available model. | Todos los escalones de la tabla apuntan a modelos disponibles. |
  - En el escritorio, añadir los títulos en la zona `doctor`:
    - `doctor.local.server.title`: «Servidor de IA local» / «Local AI server»
    - `doctor.local.opencode.title`: «OpenCode para modelos locales» / «OpenCode for local models»
    - `doctor.local.context.title`: «Contexto del modelo local» / «Local model context»
    - `doctor.routing.staleModels.title`: «Tabla de prioridad» / «Priority table»
    - Seguir el mapa `TITLE_KEYS` de `DoctorModal.tsx`.
  - En `orchestrator.ts`:
    - `staleSteps` se calcula recorriendo `defaultChain` y `rows[].chain`, buscando ids que no están en el catálogo;
    - `opencodeInstalled` se toma de `cachedCliTools`;
    - `local` se toma de `LocalAdapter`.

- [ ] **Step 4: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/core... --filter=@hub/desktop` y después la puerta completa con
  `--force`.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(core): doctor checks for local AI and stale priority steps" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

---

## Tanda 5 · Interfaz y documentación

### Task 10: El proveedor `local` en el escritorio

**Files:** los sitios de la lista «Provider union» del mapa de integración:
- `ui/src/tokens.ts:18-19,49-52`
- `city/constants.ts:14,18-22`
- `city/BuildingMesh.tsx:175`, `city/Robot.tsx:22`
- `components/QuotasPanel.tsx:8,40,86,153-154`
- `components/WeeklyReport.tsx:9`
- `components/TopBar.tsx:149,158`
- `components/primitives.tsx:56,61,84,105-106`
- `components/fields.tsx:45-47`
- `components/TaskCard.tsx:88`
- `components/TaskDrawer.tsx:809-810`
- `screens/CanvasScreen.tsx:35-36,64-65,73,272,294`
- `screens/SettingsScreen.tsx:239-242,357-361,431,434,481-483`
- `screens/MapScreen.tsx:747,1115-1123`
- `state/store.ts:967`, `state/filters.ts:5`, `state/quotaBlock.ts:8`
- `i18n/es.ts:134`, `en.ts:134`
- `core/src/report.ts:136-138`, `core/src/cli-status.ts:27-31`, `core/src/doctor.ts:165-176`

**Interfaces:**
- Consumes: `Provider` con `'local'` (Task 2) y las entradas provisionales de la Task 2, que aquí se sustituyen por las
  definitivas.
- Produces: `providerColor('local')` y el icono `local`, el nombre «Local» en `es`/`en` y la tarjeta de Cuotas «Local ·
  sin límite».

- [ ] **Step 1: Escribir los tests que fallan.**
  - `apps/desktop/src/components/providerMeta.test.ts`: `providerLabel('local', t)` devuelve «Local» y
    `providerColor('local')` devuelve un token existente distinto de los de Claude y Gemini.
  - `quotaCards(local)` es una función pura nueva en `QuotasPanel` o en `state/`. Devuelve `['gemini', 'claude']` sin
    local y `['gemini', 'claude', 'local']` cuando `local.baseUrl` está configurado.

- [ ] **Step 2: Ejecutarlos y verlos fallar.**

- [ ] **Step 3: Escribir el código.**
  - **Color:** en `ui/src/tokens.ts`, el color de `local` reutiliza un token que ya exista en la paleta. No se añade CSS.
    Se comprueba que la clase resultante ya se genera, por ejemplo con un `grep` en `dist/assets/index-*.css` después
    del build.
  - **Icono:** uno que ya importe `lucide-react` en el proyecto, por ejemplo `Cpu` o `HardDrive`. Primero hay que
    mirar qué iconos se usan ya, para no aumentar el bundle; si hace falta uno nuevo, se importa por nombre.
  - **`ProviderCard provider="local"`:** muestra «Local · sin límite» (`quotas.localUnlimited`), el estado del servidor
    (`quotas.localOnline` / `quotas.localOffline`) y la URL. No tiene barras.
  - **Ciudad:** el color de los obreros locales y la entrada de leyenda `city.legend.localWorking`.
  - **Filtros:** `state/filters.ts:5` incluye `local`.
  - **Informe semanal:** el `Record` de `WeeklyReport.tsx:9` gana `local`.
  - **Simulador:** `dev.simulateQuota` sigue limitado a Claude y Gemini. Los modelos locales no tienen cuota.
  - **Core:**
    - `report.ts` cuenta las ejecuciones locales;
    - `cli-status.ts` gana `ADAPTER_META.local = { label: 'Local AI' }` con nota propia o, si local no está
      configurado, se excluye de la lista de CLIs;
    - `doctor.ts:165-176` excluye local de las comprobaciones de CLI, porque las propias van en la Task 9.

- [ ] **Step 4: Ejecutar la puerta.**
  `pnpm turbo run typecheck test --filter=@hub/desktop --filter=@hub/ui --filter=@hub/core...`,
  `pnpm --filter @hub/desktop build` (CSS 89,22 kB sin cambios o casi), `check-i18n` 0, e index JS comparado con el
  commit anterior.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(desktop): show the local provider across the app" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 11: Editor de cadenas en Ajustes y pasos de la elección en la tarea

**Files:**
- Create: `apps/desktop/src/state/priorityChain.ts`, `apps/desktop/src/state/priorityChain.test.ts`
- Modify: `apps/desktop/src/screens/SettingsScreen.tsx:390-443` (sección de enrutamiento; `setRow` 239-242)
- Modify: `packages/core/src/orchestrator.ts` (`emitSettings` incluye `routePreview`) y `packages/shared/src/types.ts`
  (el snapshot o evento de ajustes gana `routePreview`)
- Modify: `apps/desktop/src/components/TaskDrawer.tsx` (junto al selector de modelo, 871-880)
- Modify: `i18n/es.ts`, `en.ts` (zona `settings.routing.*`, `tasks.route.*`)

**Interfaces:**
- Consumes: `AssignmentTable` v2, `RouteStep`, `routePreview()` (Task 3), `MAX_CHAIN` (Task 2, se duplica la constante
  `5` en el escritorio con un comentario, para no importar `@hub/router` en el chunk de Ajustes).
- Produces:
  ```ts
  // state/priorityChain.ts
  export const MAX_STEPS = 5; // mirrors MAX_CHAIN in @hub/router
  export function moveStep(chain: string[], index: number, dir: -1 | 1): string[];
  export function removeStep(chain: string[], index: number): string[]; // no-op when length === 1
  export function addStep(chain: string[], model: string): string[];    // no-op when full or duplicate
  export function canAdd(chain: string[]): boolean;
  export function stepStatus(step: RouteStep | undefined, chosen: string | undefined, model: string): 'chosen' | 'skipped' | 'unreached';
  ```

- [ ] **Step 1: Escribir el test que falla** (`priorityChain.test.ts`).
  ```ts
  import { describe, expect, it } from 'vitest';
  import { addStep, canAdd, moveStep, removeStep, stepStatus } from './priorityChain';
  describe('priorityChain', () => {
    it('moves steps within bounds', () => {
      expect(moveStep(['a', 'b', 'c'], 1, -1)).toEqual(['b', 'a', 'c']);
      expect(moveStep(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
      expect(moveStep(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    });
    it('never removes the last step', () => {
      expect(removeStep(['a', 'b'], 0)).toEqual(['b']);
      expect(removeStep(['a'], 0)).toEqual(['a']);
    });
    it('adds without duplicates and up to five', () => {
      expect(addStep(['a'], 'b')).toEqual(['a', 'b']);
      expect(addStep(['a'], 'a')).toEqual(['a']);
      const full = ['a', 'b', 'c', 'd', 'e'];
      expect(addStep(full, 'f')).toEqual(full);
      expect(canAdd(full)).toBe(false);
    });
    it('labels each step against the preview', () => {
      expect(stepStatus({ model: 'a', skipped: { code: 'router.skip.session', message: 'x' } as never }, 'b', 'a')).toBe('skipped');
      expect(stepStatus({ model: 'b' }, 'b', 'b')).toBe('chosen');
      expect(stepStatus(undefined, 'b', 'c')).toBe('unreached');
    });
  });
  ```

- [ ] **Step 2: Ejecutarlo y verlo fallar.** Después, escribir `priorityChain.ts` (funciones puras, devuelven arrays
  nuevos) y volver a ejecutarlo hasta que pase.

- [ ] **Step 3: Publicar la vista previa desde el core.** `emitSettings()` añade `routePreview: this.routing.routePreview()`.
  También se reemite cuando cambia la cuota (en el mismo sitio donde hoy se emiten las actualizaciones de cuota) y
  después de `refreshCatalog`. El tipo del evento de ajustes en `events.ts`/`types.ts` gana
  `routePreview?: { key: string; steps: RouteStep[]; chosen?: string }[]`. En el store se guarda con un selector estable,
  sin crear objetos nuevos en el selector.

- [ ] **Step 4: Escribir la interfaz** (solo clases y componentes que ya existen).
  - Sustituir la tabla de las líneas 390-443 por una lista de filas:
    - «Por defecto» y cada `PriorityRow`, con su etiqueta por `routingRowLabel`.
    - Dentro de cada fila, los chips de la cadena, cada uno con:
      - el número;
      - `ProviderBadge` o el icono del proveedor;
      - el nombre del modelo (de `models`, o el id si no está en el catálogo, con la etiqueta
        `settings.routing.unavailable`);
      - el estado según `stepStatus` y el motivo con `describeMsg(step.skipped)`;
      - los botones ←, → y ✕, con `aria-label` `settings.routing.moveEarlier`, `moveLater` y `remove`.
  - Botón «+ Añadir» (`settings.routing.addStep`): abre el `ModelSelect` existente con todos los modelos agrupados por
    proveedor. Al elegir uno, se llama a `addStep` y se envía `settings.update` con la tabla entera. Está desactivado si
    `!canAdd`.
  - Debajo de cada fila, una línea de resumen:
    - `settings.routing.nowUses`: «Ahora usaría: {model}», o `settings.routing.noneAvailable`;
    - seguida de los motivos de los escalones saltados.
  - Botón `settings.routing.restoreDefaults`: envía la tabla de serie. La tabla de serie se envía como
    `{ c: 'settings.update', patch: { table: null } }` y el core la interpreta como «restaurar `DEFAULT_TABLE`». Así el
    escritorio no importa `@hub/router`. Esto se añade a `updateSettings` con un test en el core.
  - Si `settings.update` devuelve error (`routing.table.*`), se muestra con el toast de error existente.
  - Se quitan las cabeceras fijas «Claude» y «Gemini 4».
  - **TaskDrawer:** si `task.routeSteps` tiene más de un paso o alguno saltado, junto al selector de modelo aparece la
    línea:
    - `tasks.route.chosenStep`: «Escalón {n}: {model}»;
    - y por cada escalón saltado, `tasks.route.skipped`: «{model}: {reason}».
  - Claves es/en nuevas en `settings.routing.*` y `tasks.route.*`.

- [ ] **Step 5: Ejecutar la puerta.**
  - `pnpm turbo run typecheck test --filter=@hub/desktop --filter=@hub/core...`;
  - `pnpm --filter @hub/desktop build`: CSS ≤ 90 kB, y si crece se investiga; index JS comparado con el commit
    anterior; `ZodError` = 0;
  - `check-i18n` 0.

- [ ] **Step 6: Commit.**
  ```bash
  git commit -am "feat(desktop): edit priority chains in settings and show route steps on tasks" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 12: Sección «IA local» en Ajustes

**Files:**
- Modify: `apps/desktop/src/screens/SettingsScreen.tsx` (sección nueva después de enrutamiento)
- Create: `apps/desktop/src/state/localAi.ts`, `apps/desktop/src/state/localAi.test.ts`
- Modify: `apps/desktop/src/state/store.ts` (guardar `local.testResult`)
- Modify: `i18n/es.ts`, `en.ts` (zona `settings.local.*`)

**Interfaces:**
- Consumes: el comando `local.test`, el evento `local.testResult` y `settings.update` con `local` e `internalModel`
  (Task 5).
- Produces:
  ```ts
  // state/localAi.ts
  export const LOCAL_PRESETS = { ollama: 'http://localhost:11434/v1', lmstudio: 'http://localhost:1234/v1' } as const;
  export function isLoopbackUrl(url: string): boolean; // localhost, 127.0.0.1, [::1]; false for invalid URLs
  export function internalModelOptions(models: ModelRef[]): { value: string; label: string }[]; // '' = cloud, then local/* models
  ```

- [ ] **Step 1: Escribir el test que falla.**
  ```ts
  import { describe, expect, it } from 'vitest';
  import { LOCAL_PRESETS, internalModelOptions, isLoopbackUrl } from './localAi';
  describe('localAi', () => {
    it('detects loopback URLs', () => {
      expect(isLoopbackUrl(LOCAL_PRESETS.ollama)).toBe(true);
      expect(isLoopbackUrl('http://127.0.0.1:8080/v1')).toBe(true);
      expect(isLoopbackUrl('http://[::1]:1234/v1')).toBe(true);
      expect(isLoopbackUrl('http://192.168.1.20:11434/v1')).toBe(false);
      expect(isLoopbackUrl('not a url')).toBe(false);
    });
    it('offers the cloud default and local models only', () => {
      const models = [
        { provider: 'local', model: 'local/llama3.2', label: 'llama3.2 · Local' },
        { provider: 'claude', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
      ] as const;
      expect(internalModelOptions([...models]).map((o) => o.value)).toEqual(['', 'local/llama3.2']);
    });
  });
  ```
  En el test, la etiqueta de la opción `''` llega ya traducida desde el componente. La función devuelve
  `label: ''` para esa opción y el componente le pone `t('settings.local.internalCloud')`. Hay que documentarlo en la
  función.

- [ ] **Step 2: Ejecutarlo y verlo fallar.** Después, escribir `localAi.ts` y volver a ejecutarlo hasta que pase.

- [ ] **Step 3: Escribir la interfaz.** La sección `settings.local.*` usa solo los componentes de campos que ya existen
  (`fields.tsx`):
  - **Título y texto:** explican que puede ser Ollama, LM Studio o cualquier servidor compatible con OpenAI.
  - **Campo URL:** guarda al perder el foco con `settings.update { local: { ...local, baseUrl } }`. Al lado, dos botones
    con los atajos «Ollama» y «LM Studio».
  - **Campo «Clave (opcional)»:** de tipo contraseña.
  - **Aviso de privacidad:** si `!isLoopbackUrl(url)` y la URL no está vacía, se muestra
    `settings.local.remoteWarning`: «Tu código se enviará a esta dirección».
  - **Botón «Probar conexión»:**
    - envía `local.test`;
    - mientras espera, muestra el estado de carga;
    - el resultado sale de `local.testResult`, con los modelos, la latencia y si admite JSON con esquema
      (`settings.local.schemaYes` / `schemaNo`), o el error con `describeMsg(msg)`.
  - **Botón «Refrescar modelos»:** envía `models.refresh`.
  - **Selector «Trabajo interno»:** usa `internalModelOptions` y guarda con `settings.update { internalModel: value || undefined }`.
  - **«Tu equipo y modelos»:** se muestra después de «Probar conexión», con datos de `local.testResult` (Task 7):
    - una línea con la RAM total y libre, el chip, si la memoria es compartida y el disco libre;
    - una tabla de modelos instalados con id, tamaño, memoria estimada, `fit` (`settings.local.fit.good`, `tight`, `no`
      o `unknown`), `agent` (`settings.local.agent.yes`, `internalOnly` o `unknown`) y las notas con `describeMsg`;
    - los modelos de la nube con la etiqueta `settings.local.cloud`;
    - los modelos recomendados con su comando `ollama pull …` (texto seleccionable y botón de copiar existente si lo
      hay), su tamaño y si caben en RAM y en disco;
    - todo con la nota `settings.local.approx`: «Estimaciones aproximadas»;
    - el texto de ayuda `settings.local.parallelTip`, sobre `OLLAMA_NUM_PARALLEL` y la petición de título de OpenCode;
    - la función pura `fitLabelKey(fit)` / `agentLabelKey(agent)` en `state/localAi.ts`, con test, que devuelve la
      `MessageKey` tipada en lugar de construir la clave con el prefijo.
  - **Plan B de la Task 6:** si se aplicó, se añade el texto `settings.local.planB`: «Los modelos locales para tareas de
    agente se configuran en OpenCode».
  - Claves es/en nuevas. La persona no tiene que poder copiar ni ver la clave en claro después de guardarla: se muestra
    como «••••» con un botón para cambiarla.

- [ ] **Step 4: Ejecutar la puerta.** Es la misma que la de la Task 11.

- [ ] **Step 5: Commit.**
  ```bash
  git commit -am "feat(desktop): local AI settings with connection test and internal model" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
  ```

### Task 13: Puerta final, prueba real y documentación

**Files:**
- Modify: `docs/superpowers/specs/2026-12-26-model-priority-and-local-ai-design.md` (§12 «Notas de implementación»,
  nueva, en español)
- Modify: `docs/STATUS.md`, `docs/ESTADO.md`, `README.md`, `README.es.md` (sección de enrutamiento y de IA local)

- [ ] **Step 1: Puerta completa.**
  - `pnpm turbo run typecheck test --force`;
  - `pnpm --filter @hub/desktop build`, apuntando los tamaños de index JS, CSS y `en`;
  - `node apps/desktop/scripts/check-i18n.mjs`, que debe dar 0;
  - el checklist de `docs/PERFORMANCE.md`.

- [ ] **Step 2 (controlador): prueba en la app real** con la persona.
  - `pnpm app` en el puerto 1420, después de comprobar que está libre y de parar solo los procesos propios.
  - Pasos:
    1. Configurar la URL local y usar «Probar conexión».
    2. Poner un modelo local en el escalón 1 del nivel 1-2.
    3. Crear una tarea de nivel 1 y comprobar que elige el local y que el detalle muestra los pasos.
    4. Apagar el servidor local y comprobar que la siguiente tarea salta el escalón con «el servidor local no responde».
    5. Activar el trabajo interno local y comprobar que la clasificación lo usa.
    6. Revisar Doctor.

- [ ] **Step 3: Documentación.**
  - **README y README.es:** explicar la tabla de prioridad (orden estricto por nivel) y cómo conectar Ollama o LM
    Studio, incluido que el modo agente necesita OpenCode.
  - **STATUS y ESTADO:** marcar la fase 19 como hecha.
  - **Spec §12:** decisiones tomadas al implementar, el resultado de la prueba de la Task 1 y lo que queda pendiente.
  - Commit: `docs: finish phase 19 (model priority and local AI)`.
