# Plano del edificio (Fase 17b) — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usa superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para implementar este plan tarea a tarea. Los pasos usan casillas (`- [ ]`) para el seguimiento.

**Objetivo:** ver el grafo de archivos de un edificio como su plano (salas, alas, pasillos, puertas) y, desde una tarea, resaltar el plano entregado al agente y las obras que hizo.

**Arquitectura:** el core arma el plan de un edificio con el `CodeIndex` de la Fase 17 (comando `codeGraph.plan`) y añade la dirección de cada puerta desde las posiciones de la ciudad y, si hay tarea, sus archivos entregados (nueva columna `run_metrics.graph_paths`) y editados. La colocación es una función pura y determinista en `@hub/city/plan-layout` con `d3-force`. El escritorio la dibuja con `@xyflow/react` en un componente perezoso que sustituye a la ciudad 3D dentro de la pantalla del mapa.

**Stack:** TypeScript, node:sqlite, vitest, React 19, Zustand, `@xyflow/react` (ya instalada), `d3-force` (nueva, en el chunk `vendor-flow`).

**Spec:** `docs/superpowers/specs/2026-12-17-building-plan-design.md` (§8 recoge los ajustes de este plan).

## Restricciones globales

- Textos de UI, docs y mensajes al usuario en **español**; identificadores, comentarios de código y mensajes de commit en **inglés**.
- El nombre visible es **Nexo**; no tocar `~/.hub-ia`, `.hub/` ni las ramas `hub/<taskId>`.
- Escrituras por lotes en SQLite dentro de `BEGIN` / `COMMIT` (con `ROLLBACK` en error).
- Ningún fallo del plano o de las métricas puede bloquear una ejecución ni la ciudad: se captura, se registra y se sigue.
- Escritorio: selectores estables de Zustand (seleccionar campos del estado, nunca construir objetos/arrays dentro del selector), vistas nuevas con `React.lazy`, popovers `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`, sin `animate-[pop…]` ni `backdrop-blur` redundante; reutilizar tokens existentes (`border-line`, `text-blueprint`, `border-blueprint`, `text-cta`, `border-cta`, `text-danger`, `text-warn`, `bg-glass-hover`, `text-text-muted`, `label-mono`).
- Gate de rendimiento al terminar (docs/PERFORMANCE.md): `pnpm --filter @hub/desktop build` y `pnpm test && pnpm typecheck`; JS de `index` ≤ 450 kB, CSS ≤ 90 kB (hoy 88.888 B: cada clase nueva cuenta).
- Commits con el pie: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Límites: 150 salas por plano; 300 iteraciones de colocación; muros de carga = 10 % superior por importancia (mínimo 1); 4 símbolos por sala; `doc` de sala ≤ 90 caracteres.

## Mapa de archivos

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `packages/shared/src/types.ts` | Modificar | `PlanRoom`, `PlanCorridor`, `PlanDoor`, `BuildingPlan` |
| `packages/shared/src/events.ts` | Modificar | comando `codeGraph.plan`; eventos `codeGraph.plan`, `codeGraph.planError` |
| `packages/db/src/schema.ts` | Modificar | migración 16: `run_metrics.graph_paths` |
| `packages/db/src/db.test.ts` | Modificar | 16 migraciones + test de la columna |
| `packages/context-hub/src/code-index.ts` | Modificar | `keyFilesBlock` devuelve `paths`; `CodeIndex.plan(module, cap)` |
| `packages/context-hub/src/code-index.test.ts` | Modificar | tests de `paths` y `plan` |
| `packages/core/src/code-index-service.ts` | Modificar | `blockFor` propaga `paths` |
| `packages/core/src/run-metrics.ts` | Modificar | tracker con `graphPaths`; `writeRunMetrics` guarda `graph_paths` |
| `packages/core/src/building-plan.ts` | Crear | `buildingPlan(db, index, module, buildings, taskId?)` |
| `packages/core/src/orchestrator.ts` | Modificar | pasa `graphPaths` al tracker; maneja `codeGraph.plan` |
| `packages/core/src/building-plan.test.ts` | Crear | integración: plan, puertas, tarea, `graph_paths` |
| `packages/city/src/plan-layout.ts` | Crear | `layoutPlan`, `doorSide`, `roomSize` |
| `packages/city/src/plan-layout.test.ts` | Crear | determinismo, puertas, alas |
| `packages/city/package.json` | Modificar | dependencia `d3-force`, dev `@types/d3-force`, export `./plan-layout` |
| `apps/desktop/package.json` | Modificar | dependencia `@hub/city` |
| `apps/desktop/src/state/store.ts` | Modificar | `mapView`, `plan*`, `openPlan`/`backPlan`/`closePlan`, eventos |
| `apps/desktop/src/plan/BuildingPlan.tsx` | Crear | vista del plano (perezosa) |
| `apps/desktop/src/screens/MapScreen.tsx` | Modificar | botón «Plano», cambio de vista, teclado |
| `apps/desktop/src/components/TaskDrawer.tsx` | Modificar | «Ver en el plano» |
| `apps/desktop/src/components/CommandPalette.tsx` | Modificar | «Plano: «edificio»» |

---

### Tarea 1: Protocolo y migración v16

**Archivos:**
- Modificar: `packages/shared/src/types.ts`, `packages/shared/src/events.ts`, `packages/db/src/schema.ts`
- Test: `packages/db/src/db.test.ts`

**Interfaces:**
- Produce: tipos `PlanRoom`, `PlanCorridor`, `PlanDoor`, `BuildingPlan`; comando `{ c: 'codeGraph.plan'; module: string; taskId?: string }`; eventos `{ t: 'codeGraph.plan'; plan: BuildingPlan }` y `{ t: 'codeGraph.planError'; module: string; error: string }`; columna `run_metrics.graph_paths TEXT`.

- [ ] **Paso 1: test de la migración** — en `packages/db/src/db.test.ts`, cambia el recuento esperado de `_migrations` de `15` a `16` y añade dentro del `describe` principal:

```ts
  it('v16 adds run_metrics.graph_paths', () => {
    const db = openDb(':memory:');
    const cols = (db.prepare("SELECT name FROM pragma_table_info('run_metrics')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('graph_paths');
  });
```

- [ ] **Paso 2: verlo fallar**

Run: `pnpm --filter @hub/db test`
Expected: FAIL (`n: 15` y falta `graph_paths`).

- [ ] **Paso 3: migración** — añade al final del array `MIGRATIONS` en `packages/db/src/schema.ts` (tras la entrada 15):

```ts
  // 16 — Fase 17b: key-file paths injected into each run (building plan overlay).
  `ALTER TABLE run_metrics ADD COLUMN graph_paths TEXT;`,
```

- [ ] **Paso 4: tipos** — añade en `packages/shared/src/types.ts`, después de `CodeGraphStats`:

```ts
/** One file in a building plan (Fase 17b). */
export interface PlanRoom {
  path: string;
  /** First folder under the building's common root ('' for files at the root). */
  wing: string;
  /** 0..1, normalised within the building. */
  rank: number;
  loadBearing: boolean;
  symbols: string[];
  doc?: string;
  isTest: boolean;
  isEntry: boolean;
}
export interface PlanCorridor {
  from: string;
  to: string;
  weight: number;
}
/** Imports with another building; dx/dy point toward it in the city (0,0 when unknown). */
export interface PlanDoor {
  module: string;
  out: number;
  in: number;
  edits?: number;
  dx: number;
  dy: number;
}
export interface BuildingPlan {
  module: string;
  totalFiles: number;
  rooms: PlanRoom[];
  corridors: PlanCorridor[];
  doors: PlanDoor[];
  indexedAt?: string;
  task?: { id: string; title: string; delivered?: string[]; edited: string[] };
}
```

- [ ] **Paso 5: eventos y comando** — en `packages/shared/src/events.ts`, importa `BuildingPlan` junto a los demás tipos y añade tras `| { t: 'codeGraph.stats'; stats: CodeGraphStats }`:

```ts
  | { t: 'codeGraph.plan'; plan: BuildingPlan }
  | { t: 'codeGraph.planError'; module: string; error: string }
```

y tras `| { c: 'codeGraph.setControl'; enabled: boolean }`:

```ts
  | { c: 'codeGraph.plan'; module: string; taskId?: string }
```

- [ ] **Paso 6: verde y tipos**

Run: `pnpm --filter @hub/db test && pnpm typecheck`
Expected: PASS. Si el typecheck falla por un `switch` exhaustivo de comandos en `orchestrator.ts` o `workspace.ts`, añade `case 'codeGraph.plan': break;` provisional junto a `codeGraph.stats` (la Tarea 4 lo implementa) y, en el store del escritorio, ignora los dos eventos nuevos (`case 'codeGraph.plan': case 'codeGraph.planError': break;`) si hay un `switch` exhaustivo de eventos.

- [ ] **Paso 7: commit**

```bash
git add packages/shared/src/types.ts packages/shared/src/events.ts packages/db/src/schema.ts packages/db/src/db.test.ts
git commit -m "feat(shared,db): add building plan protocol and v16 graph_paths column

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

(Incluye en el `git add` cualquier archivo tocado por el `case` provisional del Paso 6.)

---

### Tarea 2: Lectura del plano en el `CodeIndex`

**Archivos:**
- Modificar: `packages/context-hub/src/code-index.ts`
- Test: `packages/context-hub/src/code-index.test.ts`

**Interfaces:**
- Consume: `PlanRoom`, `PlanCorridor` (Tarea 1).
- Produce:
  - `keyFilesBlock(...)` devuelve `{ text: string; count: number; paths: string[] } | undefined` (`paths` = rutas de las líneas incluidas, en orden).
  - `CodeIndex.plan(module: string, cap = 150): { module: string; totalFiles: number; rooms: PlanRoom[]; corridors: PlanCorridor[]; doors: { module: string; out: number; in: number }[]; indexedAt?: string }` — nunca lanza por un edificio vacío: devuelve `totalFiles: 0` y arrays vacíos.

- [ ] **Paso 1: tests** — añade al final de `packages/context-hub/src/code-index.test.ts` (usa la función `seed` existente del archivo):

```ts
describe('CodeIndex.plan and keyFilesBlock paths', () => {
  it('keyFilesBlock reports the paths of the lines it included', () => {
    const db = openDb(':memory:');
    seed(db);
    const b = keyFilesBlock(new CodeIndex(db), 'core', [])!;
    expect(b.paths.length).toBe(b.count);
    expect(b.paths).toContain('packages/core/src/orchestrator.ts');
    for (const p of b.paths) expect(b.text).toContain(p);
  });

  it('plans a building: rooms by rank, wings under the common root, corridors inside, doors to other buildings', () => {
    const db = openDb(':memory:');
    seed(db);
    db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES ('packages/core/src/runs/queue.ts', 'x', 'core', 50, 0, 0, 0, NULL, 'RunQueue', 'runqueue', '1:1', '2026-12-17T10:00:00Z')`,
    ).run();
    db.prepare("INSERT INTO code_edges (from_path, to_path, weight) VALUES ('packages/core/src/runs/queue.ts', 'packages/core/src/orchestrator.ts', 1)").run();
    const p = new CodeIndex(db).plan('core');
    expect(p.totalFiles).toBe(4);
    expect(p.rooms.map((r) => r.path)).not.toContain('packages/shared/src/types.ts');
    expect(p.rooms[0]!.rank).toBe(1);
    expect(p.rooms.filter((r) => r.loadBearing)).toHaveLength(1);
    expect(p.rooms.find((r) => r.path === 'packages/core/src/runs/queue.ts')!.wing).toBe('runs');
    expect(p.rooms.find((r) => r.path === 'packages/core/src/orchestrator.ts')!.wing).toBe('');
    expect(p.rooms.find((r) => r.path === 'packages/core/src/index.ts')!.isEntry).toBe(true);
    expect(p.corridors).toContainEqual({ from: 'packages/core/src/orchestrator.ts', to: 'packages/core/src/prompt-library.ts', weight: 2 });
    expect(p.corridors.some((c) => c.to === 'packages/shared/src/types.ts')).toBe(false);
    expect(p.doors).toEqual([{ module: 'shared', out: 5, in: 0 }]);
    expect(p.indexedAt).toBe('2026-12-17T10:00:00Z');
  });

  it('caps rooms and keeps only corridors between shown rooms', () => {
    const db = openDb(':memory:');
    seed(db);
    const p = new CodeIndex(db).plan('core', 2);
    expect(p.rooms).toHaveLength(2);
    expect(p.totalFiles).toBe(3);
    const shown = new Set(p.rooms.map((r) => r.path));
    for (const c of p.corridors) expect(shown.has(c.from) && shown.has(c.to)).toBe(true);
  });

  it('returns an empty plan for a building with no indexed files', () => {
    const db = openDb(':memory:');
    seed(db);
    expect(new CodeIndex(db).plan('nada')).toMatchObject({ module: 'nada', totalFiles: 0, rooms: [], corridors: [], doors: [] });
  });
});
```

Nota sobre `out: 5` en el primer test: las puertas suman el peso de todos los imports del edificio hacia `shared` (`orchestrator → types` 4 + `prompt-library → types` 1).

- [ ] **Paso 2: verlo fallar**

Run: `pnpm --filter @hub/context-hub test`
Expected: FAIL (`paths` indefinido, `plan` no existe).

- [ ] **Paso 3: `paths` en `keyFilesBlock`** — sustituye en `keyFilesBlock` la construcción de `lines`, el bucle y el `return` por:

```ts
  const lines = [
    ...editedList.map((p) => ({ path: p, text: `- ${p} (ya editado en esta tarea)` })),
    ...ranked
      .filter((f) => !edited.has(f.path))
      .map((f) => {
        const rest = formatFileLine({ ...f, path: '', outside: false }).replace(/^ · /, '');
        return { path: f.path, text: `- ${f.outside ? `${f.path} (fuera del edificio)` : f.path}${rest ? ` — ${rest}` : ''}` };
      }),
  ].slice(0, KEY_FILES_MAX);
  const body: string[] = [];
  const paths: string[] = [];
  let size = head.join('\n').length + tail.length + 2;
  for (const l of lines) {
    if (size + l.text.length + 1 > KEY_FILES_MAX_CHARS) break;
    body.push(l.text);
    paths.push(l.path);
    size += l.text.length + 1;
  }
  return { text: [...head, ...body, tail].join('\n'), count: body.length, paths };
```

y cambia la firma a `): { text: string; count: number; paths: string[] } | undefined {`.

- [ ] **Paso 4: `CodeIndex.plan`** — importa los tipos al principio del archivo:

```ts
import type { PlanCorridor, PlanRoom } from '@hub/shared';
```

(si `@hub/shared` no es dependencia de `@hub/context-hub`, compruébalo en su `package.json`; ya lo es en el resto del monorepo — si faltara, añádela como `"@hub/shared": "workspace:*"` y ejecuta `pnpm install`). Añade este método a la clase `CodeIndex`, después de `relatedFiles`:

```ts
  /** Building plan (Fase 17b): rooms by rank (capped), wings, corridors between shown rooms and doors to other buildings. */
  plan(module: string, cap = 150): {
    module: string;
    totalFiles: number;
    rooms: PlanRoom[];
    corridors: PlanCorridor[];
    doors: { module: string; out: number; in: number }[];
    indexedAt?: string;
  } {
    this.load();
    const own = [...this.files.values()].filter((f) => f.module === module);
    const indexedAt = (this.db.prepare('SELECT MAX(indexed_at) AS at FROM code_files WHERE module = ?').get(module) as { at: string | null }).at ?? undefined;
    if (!own.length) return { module, totalFiles: 0, rooms: [], corridors: [], doors: [], indexedAt };
    const dirs = own.map((f) => f.path.split('/').slice(0, -1));
    let root = dirs[0]!.length;
    for (const d of dirs) {
      let i = 0;
      while (i < root && i < d.length && d[i] === dirs[0]![i]) i++;
      root = i;
    }
    const ranked = this.ranked(module, true).filter((r) => !r.outside).slice(0, Math.max(1, cap));
    const max = Math.max(...ranked.map((r) => r.score), 1e-12);
    const nonTest = ranked.filter((r) => !r.isTest);
    const loadBearing = new Set(nonTest.slice(0, Math.max(1, Math.ceil(nonTest.length * 0.1))).map((r) => r.path));
    const rooms: PlanRoom[] = ranked.map((r) => {
      const segs = r.path.split('/');
      return {
        path: r.path,
        wing: segs.length - 1 > root ? segs[root]! : '',
        rank: Math.round((r.score / max) * 1000) / 1000,
        loadBearing: loadBearing.has(r.path),
        symbols: r.symbols.slice(0, 4),
        ...(r.doc ? { doc: r.doc.length > 90 ? `${r.doc.slice(0, 89)}…` : r.doc } : {}),
        isTest: !!r.isTest,
        isEntry: !!r.isEntry,
      };
    });
    const shown = new Set(rooms.map((r) => r.path));
    const corridors = this.edges.filter((e) => shown.has(e.from) && shown.has(e.to)).map((e) => ({ from: e.from, to: e.to, weight: e.weight }));
    const doors = new Map<string, { module: string; out: number; in: number }>();
    const door = (m: string) => doors.get(m) ?? (doors.set(m, { module: m, out: 0, in: 0 }), doors.get(m)!);
    for (const e of this.edges) {
      const fm = this.files.get(e.from)?.module;
      const tm = this.files.get(e.to)?.module;
      if (fm === module && tm && tm !== module) door(tm).out += e.weight;
      else if (tm === module && fm && fm !== module) door(fm).in += e.weight;
    }
    return {
      module,
      totalFiles: own.length,
      rooms,
      corridors,
      doors: [...doors.values()].sort((a, b) => b.out + b.in - (a.out + a.in) || a.module.localeCompare(b.module)),
      indexedAt,
    };
  }
```

Comprueba que `RankNode` (en `rank.ts`) expone `isTest` e `isEntry` como en `toFile`; si los nombres difieren, usa los reales.

- [ ] **Paso 5: verde**

Run: `pnpm --filter @hub/context-hub test && pnpm --filter @hub/context-hub typecheck && pnpm --filter @hub/core typecheck`
Expected: PASS (el core sigue compilando: `paths` es un campo añadido).

- [ ] **Paso 6: commit**

```bash
git add packages/context-hub
git commit -m "feat(context-hub): add building plan read and key-file paths

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 3: Colocación del plano (`@hub/city/plan-layout`)

**Archivos:**
- Crear: `packages/city/src/plan-layout.ts`, `packages/city/src/plan-layout.test.ts`
- Modificar: `packages/city/package.json`

**Interfaces:**
- Produce (importable desde el navegador como `@hub/city/plan-layout`, sin código de Node):
  - `type DoorSide = 'n' | 's' | 'e' | 'w'`
  - `roomSize(rank: number): { w: number; h: number }`
  - `doorSide(dx: number, dy: number): DoorSide` (dy > 0 = sur, como el eje `y` de `Building.position`)
  - `layoutPlan(input: PlanLayoutInput, seed = 1): PlanLayout` con
    `PlanLayoutInput = { rooms: { path: string; wing: string; rank: number }[]; corridors: { from: string; to: string; weight: number }[]; doors: { module: string; dx: number; dy: number }[] }` y
    `PlanLayout = { rooms: Record<string, { x: number; y: number; w: number; h: number }>; wings: { wing: string; x: number; y: number; w: number; h: number }[]; doors: Record<string, { x: number; y: number; side: DoorSide }>; bounds: { x: number; y: number; w: number; h: number } }` (coordenadas de esquina superior izquierda para salas y alas; centro del borde para puertas).

- [ ] **Paso 1: dependencias y export** — en `packages/city/package.json` añade a `"exports"` la entrada `"./plan-layout": "./src/plan-layout.ts"`, a `"dependencies"` `"d3-force": "^3.0.0"` y a `"devDependencies"` `"@types/d3-force": "^3.0.10"`. Luego:

Run: `pnpm install`
Expected: instala `d3-force` (licencia ISC) sin errores.

- [ ] **Paso 2: tests** — crea `packages/city/src/plan-layout.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { doorSide, layoutPlan, roomSize, type PlanLayoutInput } from './plan-layout';

const chain = (wing: string, n: number) => Array.from({ length: n }, (_, i) => ({ path: `${wing}/f${i}.ts`, wing, rank: i === 0 ? 1 : 0.2 }));
const links = (wing: string, n: number) => Array.from({ length: n - 1 }, (_, i) => ({ from: `${wing}/f${i}.ts`, to: `${wing}/f${i + 1}.ts`, weight: 1 }));
const input: PlanLayoutInput = {
  rooms: [...chain('a', 6), ...chain('b', 6)],
  corridors: [...links('a', 6), ...links('b', 6)],
  doors: [
    { module: 'east', dx: 10, dy: 1 },
    { module: 'north', dx: 0, dy: -5 },
    { module: 'unknown', dx: 0, dy: 0 },
  ],
};
const center = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('plan layout', () => {
  it('doorSide maps directions to the border side', () => {
    expect(doorSide(5, 1)).toBe('e');
    expect(doorSide(-5, 1)).toBe('w');
    expect(doorSide(1, -5)).toBe('n');
    expect(doorSide(1, 5)).toBe('s');
    expect(doorSide(0, 0)).toBe('s');
  });

  it('roomSize grows with rank in three steps', () => {
    expect(roomSize(1).w).toBeGreaterThan(roomSize(0.5).w);
    expect(roomSize(0.5).w).toBeGreaterThan(roomSize(0).w);
  });

  it('is deterministic for the same seed', () => {
    expect(layoutPlan(input, 7)).toEqual(layoutPlan(input, 7));
  });

  it('keeps rooms inside the bounds and puts doors on the side they face', () => {
    const l = layoutPlan(input);
    const { x, y, w, h } = l.bounds;
    for (const r of Object.values(l.rooms)) {
      expect(r.x).toBeGreaterThanOrEqual(x);
      expect(r.y).toBeGreaterThanOrEqual(y);
      expect(r.x + r.w).toBeLessThanOrEqual(x + w);
      expect(r.y + r.h).toBeLessThanOrEqual(y + h);
    }
    expect(l.doors.east).toMatchObject({ side: 'e', x: x + w });
    expect(l.doors.north).toMatchObject({ side: 'n', y });
    expect(l.doors.unknown!.side).toBe('s');
  });

  it('groups rooms of the same wing closer together than rooms of another wing', () => {
    const l = layoutPlan(input);
    const pts = (wing: string) => input.rooms.filter((r) => r.wing === wing).map((r) => center(l.rooms[r.path]!));
    const a = pts('a');
    const b = pts('b');
    const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    const intra = avg([...a.flatMap((p, i) => a.slice(i + 1).map((q) => dist(p, q))), ...b.flatMap((p, i) => b.slice(i + 1).map((q) => dist(p, q)))]);
    const inter = avg(a.flatMap((p) => b.map((q) => dist(p, q))));
    expect(intra).toBeLessThan(inter);
    expect(l.wings.map((w) => w.wing).sort()).toEqual(['a', 'b']);
  });
});
```

- [ ] **Paso 3: verlo fallar**

Run: `pnpm --filter @hub/city exec vitest run src/plan-layout.test.ts`
Expected: FAIL («Cannot find module './plan-layout'»).

- [ ] **Paso 4: implementación** — crea `packages/city/src/plan-layout.ts` (sin imports de Node: se usa desde el navegador):

```ts
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';

/** Building plan layout (Fase 17b): pure and deterministic, shared by the desktop view and its tests. */
export type DoorSide = 'n' | 's' | 'e' | 'w';

export interface PlanLayoutInput {
  rooms: { path: string; wing: string; rank: number }[];
  corridors: { from: string; to: string; weight: number }[];
  doors: { module: string; dx: number; dy: number }[];
}

export interface PlanLayout {
  rooms: Record<string, { x: number; y: number; w: number; h: number }>;
  wings: { wing: string; x: number; y: number; w: number; h: number }[];
  doors: Record<string, { x: number; y: number; side: DoorSide }>;
  bounds: { x: number; y: number; w: number; h: number };
}

const ITERATIONS = 300;
const WING_PAD = 18;
const MARGIN = 72;

/** Three size steps by importance. */
export function roomSize(rank: number): { w: number; h: number } {
  if (rank >= 0.66) return { w: 176, h: 46 };
  if (rank >= 0.33) return { w: 152, h: 40 };
  return { w: 132, h: 34 };
}

/** Border side facing the other building; y grows southward like Building.position.y. */
export function doorSide(dx: number, dy: number): DoorSide {
  if (dx === 0 && dy === 0) return 's';
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'e' : 'w';
  return dy > 0 ? 's' : 'n';
}

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

interface Node extends SimulationNodeDatum {
  id: string;
  wing: string;
  w: number;
  h: number;
}
interface Link extends SimulationLinkDatum<Node> {
  weight: number;
}

export function layoutPlan(input: PlanLayoutInput, seed = 1): PlanLayout {
  const wingNames = [...new Set(input.rooms.map((r) => r.wing))].sort();
  const radius = wingNames.length > 1 ? 150 + 45 * wingNames.length : 0;
  const centers = new Map(
    wingNames.map((w, i) => {
      const a = (2 * Math.PI * i) / wingNames.length;
      return [w, { x: radius * Math.cos(a), y: radius * Math.sin(a) }];
    }),
  );
  const nodes: Node[] = input.rooms.map((r) => ({ id: r.path, wing: r.wing, ...roomSize(r.rank) }));
  const ids = new Set(nodes.map((n) => n.id));
  const links: Link[] = input.corridors
    .filter((c) => c.from !== c.to && ids.has(c.from) && ids.has(c.to))
    .map((c) => ({ source: c.from, target: c.to, weight: c.weight }));

  const sim = forceSimulation<Node>(nodes)
    .randomSource(lcg(seed))
    .force(
      'link',
      forceLink<Node, Link>(links)
        .id((d) => d.id)
        .distance(110)
        .strength((l) => Math.min(0.12 + 0.04 * l.weight, 0.45)),
    )
    .force('charge', forceManyBody<Node>().strength(-320))
    .force('x', forceX<Node>((d) => centers.get(d.wing)!.x).strength(0.14))
    .force('y', forceY<Node>((d) => centers.get(d.wing)!.y).strength(0.14))
    .force('collide', forceCollide<Node>((d) => Math.hypot(d.w, d.h) / 2 + 8))
    .stop();
  for (let i = 0; i < ITERATIONS; i++) sim.tick();

  const rooms: PlanLayout['rooms'] = {};
  for (const n of nodes) rooms[n.id] = { x: Math.round((n.x ?? 0) - n.w / 2), y: Math.round((n.y ?? 0) - n.h / 2), w: n.w, h: n.h };

  const wings: PlanLayout['wings'] = [];
  for (const wing of wingNames) {
    if (!wing) continue;
    const rs = nodes.filter((n) => n.wing === wing).map((n) => rooms[n.id]!);
    const x0 = Math.min(...rs.map((r) => r.x)) - WING_PAD;
    const y0 = Math.min(...rs.map((r) => r.y)) - WING_PAD - 14;
    const x1 = Math.max(...rs.map((r) => r.x + r.w)) + WING_PAD;
    const y1 = Math.max(...rs.map((r) => r.y + r.h)) + WING_PAD;
    wings.push({ wing, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }

  const all = [...Object.values(rooms), ...wings];
  const bx0 = (all.length ? Math.min(...all.map((r) => r.x)) : 0) - MARGIN;
  const by0 = (all.length ? Math.min(...all.map((r) => r.y)) : 0) - MARGIN;
  const bx1 = (all.length ? Math.max(...all.map((r) => r.x + r.w)) : 0) + MARGIN;
  const by1 = (all.length ? Math.max(...all.map((r) => r.y + r.h)) : 0) + MARGIN;
  const bounds = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };

  const doors: PlanLayout['doors'] = {};
  const bySide = new Map<DoorSide, PlanLayoutInput['doors']>();
  for (const d of input.doors) {
    const side = doorSide(d.dx, d.dy);
    bySide.set(side, [...(bySide.get(side) ?? []), d]);
  }
  for (const [side, list] of bySide) {
    const horizontal = side === 'n' || side === 's';
    const sorted = [...list].sort((a, b) => (horizontal ? a.dx - b.dx : a.dy - b.dy) || a.module.localeCompare(b.module));
    sorted.forEach((d, i) => {
      const t = (i + 1) / (sorted.length + 1);
      doors[d.module] = {
        side,
        x: Math.round(side === 'e' ? bounds.x + bounds.w : side === 'w' ? bounds.x : bounds.x + t * bounds.w),
        y: Math.round(side === 's' ? bounds.y + bounds.h : side === 'n' ? bounds.y : bounds.y + t * bounds.h),
      };
    });
  }
  return { rooms, wings, doors, bounds };
}
```

Si `forceSimulation(...).randomSource` no existe en la versión instalada (`d3-force` < 3), sube la versión a `^3.0.0`; no sustituyas el generador.

- [ ] **Paso 5: verde y rendimiento**

Run: `pnpm --filter @hub/city test && pnpm --filter @hub/city typecheck`
Expected: PASS. Añade temporalmente (no lo commitees) un caso con 150 salas y 400 pasillos aleatorios deterministas y mide `performance.now()`; anota el tiempo en el informe (objetivo 20–40 ms; si supera 80 ms, baja `ITERATIONS` a 200 y anótalo).

- [ ] **Paso 6: commit**

```bash
git add packages/city pnpm-lock.yaml
git commit -m "feat(city): add deterministic building plan layout with d3-force

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: Plano en el core (comando, puertas, tarea y `graph_paths`)

**Archivos:**
- Crear: `packages/core/src/building-plan.ts`, `packages/core/src/building-plan.test.ts`
- Modificar: `packages/core/src/code-index-service.ts`, `packages/core/src/run-metrics.ts`, `packages/core/src/orchestrator.ts`

**Interfaces:**
- Consume: `CodeIndex.plan`, `keyFilesBlock(...).paths` (Tarea 2); tipos y eventos (Tarea 1); `this.codeIndex.index` (instancia de `CodeIndex` dentro de `CodeIndexService`); `this.city.buildings` (`Building[]` con `module` y `position: { x, y }`).
- Produce:
  - `buildingPlan(db: HubDb, index: CodeIndex, module: string, buildings: { module: string; position: { x: number; y: number } }[], taskId?: string): BuildingPlan`
  - `CodeIndexService.blockFor(...)` devuelve `{ block?: { text: string; count: number; paths: string[] }; eligible: boolean }`
  - `RunMetricsTracker` acepta `{ graphInjected; graphFiles; graphPaths?: string[] }` y `row()` incluye `graphPaths`; `writeRunMetrics` guarda `graph_paths` (JSON o `NULL`).
  - `Orchestrator.handle({ c: 'codeGraph.plan', module, taskId? })` emite `codeGraph.plan` o `codeGraph.planError`.

- [ ] **Paso 1: tests** — crea `packages/core/src/building-plan.test.ts`:

```ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { BuildingPlan, HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

async function setup() {
  const repoPath = gitRepo();
  mkdirSync(join(repoPath, 'src', 'pagos', 'cobros'), { recursive: true });
  writeFileSync(join(repoPath, 'src', 'pagos', 'calc.ts'), '/** Totals for payments. */\nexport const total = 1;\n');
  writeFileSync(join(repoPath, 'src', 'pagos', 'index.ts'), "import { total } from './calc';\nexport function pay() { return total; }\n");
  writeFileSync(join(repoPath, 'src', 'pagos', 'cobros', 'tarifa.ts'), "import { total } from '../calc';\nexport const tarifa = total;\n");
  writeFileSync(join(repoPath, 'src', 'reportes', 'index.ts'), "import { total } from '../pagos/calc';\nexport const r = total;\n");
  const db = openDb(':memory:');
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db,
    globalDb: openGlobalDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [fakeAdapter('claude', CLAUDE, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  await orch.idle();
  orch.routing.updateSettings({ llmClassifier: false });
  const lastPlan = (): BuildingPlan => (events.filter((e) => e.t === 'codeGraph.plan').at(-1) as { plan: BuildingPlan }).plan;
  return { orch, events, db, lastPlan };
}

describe('Building plan', () => {
  it('plans a building with wings, corridors and a door toward the importing building', async () => {
    const { orch, lastPlan } = await setup();
    await orch.handle({ c: 'codeGraph.plan', module: 'pagos' });
    const p = lastPlan();
    expect(p.module).toBe('pagos');
    expect(p.rooms.map((r) => r.path).sort()).toEqual(['src/pagos/calc.ts', 'src/pagos/cobros/tarifa.ts', 'src/pagos/index.ts']);
    expect(p.rooms.find((r) => r.path === 'src/pagos/cobros/tarifa.ts')!.wing).toBe('cobros');
    expect(p.corridors).toContainEqual(expect.objectContaining({ from: 'src/pagos/index.ts', to: 'src/pagos/calc.ts' }));
    const door = p.doors.find((d) => d.module === 'reportes')!;
    expect(door).toMatchObject({ in: 1, out: 0 });
    const b = orch.snapshot().buildings;
    const me = b.find((x) => x.module === 'pagos')!.position;
    const other = b.find((x) => x.module === 'reportes')!.position;
    if (me.x !== other.x || me.y !== other.y) {
      expect(Math.sign(door.dx)).toBe(Math.sign(other.x - me.x));
      expect(Math.sign(door.dy)).toBe(Math.sign(other.y - me.y));
      expect(Math.hypot(door.dx, door.dy)).toBeCloseTo(1, 5);
    }
    expect(p.task).toBeUndefined();
  });

  it('records the injected paths of a run and shows them, with the edited files, for the task', async () => {
    const { orch, db, lastPlan } = await setup();
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    const row = db.prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ?').get(task.id) as { graph_paths: string | null };
    const delivered = JSON.parse(row.graph_paths!) as string[];
    expect(delivered).toContain('src/pagos/calc.ts');
    db.prepare("INSERT OR IGNORE INTO task_files (task_id, path, run_id, at) VALUES (?, 'src/pagos/cobros/tarifa.ts', NULL, 'now'), (?, 'src/reportes/index.ts', NULL, 'now')").run(task.id, task.id);
    await orch.handle({ c: 'codeGraph.plan', module: 'pagos', taskId: task.id });
    const p = lastPlan();
    expect(p.task).toMatchObject({ id: task.id, title: 'Arreglar totales', delivered });
    expect(p.task!.edited).toEqual(expect.arrayContaining(['src/pagos/cobros/tarifa.ts', 'src/reportes/index.ts']));
    expect(p.doors.find((d) => d.module === 'reportes')!.edits).toBe(1);
  });

  it('stores NULL graph_paths in control mode', async () => {
    const { orch, db } = await setup();
    await orch.handle({ c: 'codeGraph.setControl', enabled: true });
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(db.prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ?').get(task.id)).toEqual({ graph_paths: null });
  });

  it('returns an empty plan for a building without indexed code', async () => {
    const { orch, lastPlan } = await setup();
    await orch.handle({ c: 'codeGraph.plan', module: 'nada' });
    expect(lastPlan()).toMatchObject({ module: 'nada', totalFiles: 0, rooms: [], doors: [] });
  });
});
```

- [ ] **Paso 2: verlo fallar**

Run: `pnpm --filter @hub/core exec vitest run src/building-plan.test.ts`
Expected: FAIL (no se emite `codeGraph.plan`; `graph_paths` es `NULL`).

- [ ] **Paso 3: `blockFor` y el tracker** — en `packages/core/src/code-index-service.ts`, cambia el tipo de retorno de `blockFor` a `{ block?: { text: string; count: number; paths: string[] }; eligible: boolean }` (el cuerpo no cambia: `keyFilesBlock` ya devuelve `paths`). En `packages/core/src/run-metrics.ts`:
  - constructor: `constructor(private readonly init: { graphInjected: boolean; graphFiles: number; graphPaths?: string[] }) {}`
  - `row()`: añade `graphPaths: this.init.graphPaths,`
  - `writeRunMetrics`: sustituye la sentencia por

```ts
  db.prepare(
    `INSERT INTO run_metrics (run_id, task_id, module, graph_injected, graph_files, graph_paths, explore_before_edit, explore_total, tool_total, graph_tool_calls, status, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, explore_before_edit = excluded.explore_before_edit,
       explore_total = excluded.explore_total, tool_total = excluded.tool_total, graph_tool_calls = excluded.graph_tool_calls`,
  ).run(
    run.id,
    run.taskId,
    run.module ?? null,
    r.graphInjected ? 1 : 0,
    r.graphFiles,
    r.graphPaths?.length ? JSON.stringify(r.graphPaths) : null,
    r.exploreBeforeEdit,
    r.exploreTotal,
    r.toolTotal,
    r.graphToolCalls,
    run.status,
    now(),
  );
```

En `orchestrator.ts` (donde se crea el tracker, ~línea 1100):

```ts
    entry.metrics = new RunMetricsTracker({ graphInjected: !!graphBlock, graphFiles: graphBlock?.count ?? 0, graphPaths: graphBlock?.paths });
```

- [ ] **Paso 4: `buildingPlan`** — crea `packages/core/src/building-plan.ts`:

```ts
import type { CodeIndex } from '@hub/context-hub';
import type { HubDb } from '@hub/db';
import type { BuildingPlan, PlanDoor } from '@hub/shared';

/** Building plan (Fase 17b): the index's plan plus door directions from the city and the task overlay. */
export function buildingPlan(
  db: HubDb,
  index: CodeIndex,
  module: string,
  buildings: { module: string; position: { x: number; y: number } }[],
  taskId?: string,
): BuildingPlan {
  const base = index.plan(module);
  const me = buildings.find((b) => b.module === module)?.position;
  const dir = (other: string): { dx: number; dy: number } => {
    const o = buildings.find((b) => b.module === other)?.position;
    if (!me || !o) return { dx: 0, dy: 0 };
    const dx = o.x - me.x;
    const dy = o.y - me.y;
    const len = Math.hypot(dx, dy);
    return len ? { dx: dx / len, dy: dy / len } : { dx: 0, dy: 0 };
  };
  const doors = new Map<string, PlanDoor>(base.doors.map((d) => [d.module, { ...d, ...dir(d.module) }]));
  let task: BuildingPlan['task'];
  if (taskId) {
    const t = db.prepare('SELECT title FROM tasks WHERE id = ?').get(taskId) as { title: string } | undefined;
    if (t) {
      const edited = (db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
      const last = db
        .prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ? AND graph_paths IS NOT NULL ORDER BY at DESC LIMIT 1')
        .get(taskId) as { graph_paths: string } | undefined;
      let delivered: string[] | undefined;
      try {
        delivered = last ? (JSON.parse(last.graph_paths) as string[]) : undefined;
      } catch {
        delivered = undefined;
      }
      const moduleOf = db.prepare('SELECT module FROM code_files WHERE path = ?');
      for (const p of edited) {
        const m = (moduleOf.get(p) as { module: string | null } | undefined)?.module;
        if (!m || m === module) continue;
        const d = doors.get(m) ?? { module: m, out: 0, in: 0, ...dir(m) };
        doors.set(m, { ...d, edits: (d.edits ?? 0) + 1 });
      }
      task = { id: taskId, title: t.title, ...(delivered ? { delivered } : {}), edited };
    }
  }
  return { ...base, doors: [...doors.values()], ...(task ? { task } : {}) };
}
```

- [ ] **Paso 5: comando** — en `orchestrator.ts` importa `import { buildingPlan } from './building-plan';` y, en `handle`, junto a `case 'codeGraph.stats':` (sustituyendo el `case` provisional si lo añadiste en la Tarea 1):

```ts
        case 'codeGraph.plan':
          try {
            this.emit({ t: 'codeGraph.plan', plan: buildingPlan(this.cfg.db, this.codeIndex.index, cmd.module, this.city.buildings, cmd.taskId) });
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            console.warn(`[code-index] plan: ${error}`);
            this.emit({ t: 'codeGraph.planError', module: cmd.module, error });
          }
          break;
```

Si `codeIndex.index` es privado en `CodeIndexService`, hazlo `readonly index` público (ya lo usan los tests de la Fase 17). Comprueba que `Workspace` reenvía los eventos nuevos del orquestador activo igual que `codeIndex.updated` (si filtra por lista blanca, añade `codeGraph.plan` y `codeGraph.planError`).

- [ ] **Paso 6: verde**

Run: `pnpm --filter @hub/core test && pnpm --filter @hub/core typecheck`
Expected: PASS (incluidos los tests de la Fase 17 de `code-graph.test.ts` y `run-metrics.test.ts`).

- [ ] **Paso 7: commit**

```bash
git add packages/core
git commit -m "feat(core): serve building plans and record injected key-file paths

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: Vista del plano en el escritorio

**Archivos:**
- Crear: `apps/desktop/src/plan/BuildingPlan.tsx`
- Modificar: `apps/desktop/package.json`, `apps/desktop/src/state/store.ts`, `apps/desktop/src/screens/MapScreen.tsx`

**Interfaces:**
- Consume: `BuildingPlan`, eventos y comando (Tarea 1); `layoutPlan`, `roomSize` desde `@hub/city/plan-layout` (Tarea 3); `codeGraph.plan` del core (Tarea 4).
- Produce (store): `mapView: 'city' | 'plan'`, `plan?: BuildingPlan`, `planModule?: string`, `planTaskId?: string`, `planError?: string`, `planHistory: string[]`, `openPlan(module: string, opts?: { taskId?: string; viaDoor?: boolean }): void`, `backPlan(): void`, `closePlan(): void`.

- [ ] **Paso 1: dependencia** — en `apps/desktop/package.json` añade `"@hub/city": "workspace:*"` a `dependencies` y ejecuta `pnpm install`. El escritorio solo importa `@hub/city/plan-layout` (nunca `@hub/city` a secas, que usa `node:fs`).

- [ ] **Paso 2: store** — en `apps/desktop/src/state/store.ts`:
  - importa `BuildingPlan` de `@hub/shared`;
  - en la interfaz del estado, junto a `codeGraphStats?`:

```ts
  /** Fase 17b: the map shows the 3D city or a building plan. */
  mapView: 'city' | 'plan';
  plan?: BuildingPlan;
  planModule?: string;
  planTaskId?: string;
  planError?: string;
  /** Buildings visited through doors, for «Volver». */
  planHistory: string[];
  openPlan: (module: string, opts?: { taskId?: string; viaDoor?: boolean }) => void;
  backPlan: () => void;
  closePlan: () => void;
```

  - en el estado inicial: `mapView: 'city', planHistory: [],`
  - acciones (junto a `openMemory`):

```ts
  openPlan: (module, opts = {}) => {
    const s = get();
    const planHistory = opts.viaDoor && s.planModule ? [...s.planHistory, s.planModule] : opts.viaDoor ? s.planHistory : [];
    const planTaskId = opts.viaDoor ? s.planTaskId : opts.taskId;
    set({
      section: 'map',
      mapView: 'plan',
      planModule: module,
      planTaskId,
      planHistory,
      planError: undefined,
      plan: s.plan?.module === module && s.planTaskId === planTaskId ? s.plan : undefined,
    });
    s.send({ c: 'codeGraph.plan', module, ...(planTaskId ? { taskId: planTaskId } : {}) });
  },
  backPlan: () => {
    const s = get();
    const prev = s.planHistory.at(-1);
    if (!prev) return s.closePlan();
    set({ planHistory: s.planHistory.slice(0, -1), planModule: prev, plan: undefined, planError: undefined });
    s.send({ c: 'codeGraph.plan', module: prev, ...(s.planTaskId ? { taskId: s.planTaskId } : {}) });
  },
  closePlan: () => set({ mapView: 'city', plan: undefined, planModule: undefined, planTaskId: undefined, planError: undefined, planHistory: [] }),
```

  - en el bloque de reseteo por cambio de proyecto (donde está `codeGraphStats: undefined,`), añade `mapView: 'city', plan: undefined, planModule: undefined, planTaskId: undefined, planError: undefined, planHistory: [],`;
  - en `apply`:

```ts
      case 'codeGraph.plan':
        if (e.plan.module === get().planModule) set({ plan: e.plan, planError: undefined });
        break;
      case 'codeGraph.planError':
        if (e.module === get().planModule) set({ planError: e.error });
        break;
```

  - en el `case 'codeIndex.updated':` existente, tras el `set`, pide el plan de nuevo si está abierto y el índice terminó:

```ts
        {
          const s = get();
          if (s.mapView === 'plan' && s.planModule && e.status.state === 'idle') {
            s.send({ c: 'codeGraph.plan', module: s.planModule, ...(s.planTaskId ? { taskId: s.planTaskId } : {}) });
          }
        }
```

- [ ] **Paso 3: componente** — crea `apps/desktop/src/plan/BuildingPlan.tsx`:

```tsx
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowLeft, Construction, Copy, LogIn, Plus, RotateCcw, Search, X } from 'lucide-react';
import { layoutPlan, type PlanLayout } from '@hub/city/plan-layout';
import type { BuildingPlan as Plan, PlanDoor, PlanRoom } from '@hub/shared';
import { Glass, Pill, Toggle, cx } from '../components/primitives';
import { useHub } from '../state/store';

type RoomState = 'idle' | 'focus' | 'out' | 'in' | 'dim';
type RoomData = { room: PlanRoom; w: number; h: number; state: RoomState; delivered: boolean; edited: boolean; offPlan: boolean };
type DoorData = { door: PlanDoor; side: string };
type WingData = { label: string; w: number; h: number };

const layoutCache = new Map<string, PlanLayout>();
const STRIPES = 'repeating-linear-gradient(45deg, rgba(255,255,255,.07) 0 6px, transparent 6px 12px)';
const CENTER = { left: '50%', top: '50%', opacity: 0 } as const;

function baseName(p: string): string {
  return p.split('/').at(-1) ?? p;
}

function ago(iso?: string): string {
  if (!iso) return '—';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

const RoomNode = memo(function RoomNode({ data }: NodeProps<Node<RoomData>>) {
  const { room, w, h, state, delivered, edited, offPlan } = data;
  return (
    <div
      title={room.path}
      style={{ width: w, height: h, ...(edited ? { backgroundImage: STRIPES } : {}) }}
      className={cx(
        'flex items-center gap-1.5 rounded-[10px] border bg-panel-solid px-2 text-[11px] text-text transition-opacity',
        room.loadBearing ? 'border-2 border-blueprint' : 'border-line',
        state === 'focus' && 'border-2 border-text',
        state === 'out' && 'border-cta',
        state === 'in' && 'border-blueprint',
        state === 'dim' && 'opacity-30',
        room.isTest && state !== 'focus' && 'opacity-60',
        delivered && 'outline outline-2 outline-cta',
      )}
    >
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={CENTER} isConnectable={false} />
      {room.isEntry && <LogIn size={11} className="shrink-0 text-blueprint" />}
      {edited && <Construction size={11} className="shrink-0 text-warn" />}
      <span className="truncate">{baseName(room.path)}</span>
      {offPlan && <span className="ml-auto shrink-0 text-[9px] text-warn">fuera del plano</span>}
    </div>
  );
});

const DoorNode = memo(function DoorNode({ data }: NodeProps<Node<DoorData>>) {
  const { door } = data;
  return (
    <div className="flex h-7 items-center gap-1 rounded-full border border-blueprint bg-panel-solid px-2.5 text-[10.5px] text-blueprint">
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <span className="font-medium">{door.module}</span>
      <span className="text-text-muted">· {door.out + door.in}</span>
      {door.edits ? <span className="text-warn">· {door.edits} obras</span> : null}
    </div>
  );
});

const WingNode = memo(function WingNode({ data }: NodeProps<Node<WingData>>) {
  return (
    <div style={{ width: data.w, height: data.h }} className="rounded-[14px] border border-line">
      <p className="label-mono px-2 pt-1">{data.label}</p>
    </div>
  );
});

const nodeTypes = { room: RoomNode, door: DoorNode, wing: WingNode };

/** Building plan (Fase 17b): the building seen from inside — rooms, wings, corridors and doors. */
export function BuildingPlan() {
  const plan = useHub((s) => s.plan);
  const planModule = useHub((s) => s.planModule);
  const planError = useHub((s) => s.planError);
  const history = useHub((s) => s.planHistory);
  const indexState = useHub((s) => s.codeIndex?.state);
  const send = useHub((s) => s.send);
  const openPlan = useHub((s) => s.openPlan);
  const backPlan = useHub((s) => s.backPlan);
  const closePlan = useHub((s) => s.closePlan);
  const [showTests, setShowTests] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [created, setCreated] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSelected(undefined);
    setCreated(false);
  }, [planModule]);

  const rooms = useMemo(() => (plan ? plan.rooms.filter((r) => showTests || !r.isTest) : []), [plan, showTests]);
  const layout = useMemo(() => {
    if (!plan) return undefined;
    const key = `${plan.module}|${plan.indexedAt ?? ''}|${showTests}|${plan.rooms.length}`;
    const hit = layoutCache.get(key);
    if (hit) return hit;
    const l = layoutPlan({ rooms, corridors: plan.corridors, doors: plan.doors });
    layoutCache.set(key, l);
    return l;
  }, [plan, rooms, showTests]);

  const neighbors = useMemo(() => {
    const out = new Set<string>();
    const inn = new Set<string>();
    if (plan && selected) {
      for (const c of plan.corridors) {
        if (c.from === selected) out.add(c.to);
        if (c.to === selected) inn.add(c.from);
      }
    }
    return { out, inn };
  }, [plan, selected]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return new Set(rooms.filter((r) => r.path.toLowerCase().includes(q) || r.symbols.some((s) => s.toLowerCase().includes(q))).map((r) => r.path));
  }, [rooms, query]);

  const delivered = useMemo(() => new Set(plan?.task?.delivered ?? []), [plan]);
  const edited = useMemo(() => new Set(plan?.task?.edited ?? []), [plan]);

  const nodes = useMemo<Node[]>(() => {
    if (!plan || !layout) return [];
    const wingNodes: Node<WingData>[] = layout.wings.map((w) => ({
      id: `wing:${w.wing}`,
      type: 'wing',
      position: { x: w.x, y: w.y },
      data: { label: w.wing, w: w.w, h: w.h },
      selectable: false,
      draggable: false,
      zIndex: -1,
    }));
    const roomNodes: Node<RoomData>[] = rooms.map((room) => {
      const box = layout.rooms[room.path]!;
      const state: RoomState = selected
        ? room.path === selected
          ? 'focus'
          : neighbors.out.has(room.path)
            ? 'out'
            : neighbors.inn.has(room.path)
              ? 'in'
              : 'dim'
        : matches && !matches.has(room.path)
          ? 'dim'
          : 'idle';
      const isEdited = edited.has(room.path);
      return {
        id: room.path,
        type: 'room',
        position: { x: box.x, y: box.y },
        draggable: false,
        data: { room, w: box.w, h: box.h, state, delivered: delivered.has(room.path), edited: isEdited, offPlan: isEdited && !!plan.task?.delivered && !delivered.has(room.path) },
      };
    });
    const doorNodes: Node<DoorData>[] = plan.doors.flatMap((door) => {
      const p = layout.doors[door.module];
      return p ? [{ id: `door:${door.module}`, type: 'door', position: { x: p.x - 50, y: p.y - 14 }, draggable: false, data: { door, side: p.side } }] : [];
    });
    return [...wingNodes, ...roomNodes, ...doorNodes];
  }, [plan, layout, rooms, selected, neighbors, matches, delivered, edited]);

  const edges = useMemo<Edge[]>(() => {
    if (!plan) return [];
    const shown = new Set(rooms.map((r) => r.path));
    return plan.corridors
      .filter((c) => shown.has(c.from) && shown.has(c.to))
      .map((c) => {
        const hot = selected && (c.from === selected || c.to === selected);
        return {
          id: `${c.from}>${c.to}`,
          source: c.from,
          target: c.to,
          type: 'straight',
          style: {
            strokeWidth: 1 + Math.min(c.weight, 4) * 0.5,
            stroke: hot ? (c.from === selected ? 'var(--color-cta)' : 'var(--color-blueprint)') : 'var(--color-line)',
            opacity: selected && !hot ? 0.2 : 0.8,
          },
        };
      });
  }, [plan, rooms, selected]);

  const selectedRoom = plan?.rooms.find((r) => r.path === selected);
  const ordered = useMemo(() => [...neighbors.out, ...neighbors.inn], [neighbors]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (typing) (e.target as HTMLElement).blur();
        else if (selected) setSelected(undefined);
        else closePlan();
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (!typing && selected && ordered.length && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const i = ordered.indexOf(selected);
        setSelected(ordered[(i + step + ordered.length) % ordered.length]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, ordered, closePlan]);

  const refetch = () => planModule && send({ c: 'codeGraph.plan', module: planModule });

  if (planError) {
    return (
      <div className="grid h-full place-items-center text-center text-[13px] text-text-muted">
        <div className="flex flex-col items-center gap-3">
          <p>No se pudo dibujar el plano.</p>
          <Pill onClick={refetch}>
            <RotateCcw size={13} /> Reintentar
          </Pill>
        </div>
      </div>
    );
  }
  if (!plan || !layout) {
    return <div className="grid h-full place-items-center text-[13px] text-text-muted">Dibujando el plano…</div>;
  }
  if (!plan.rooms.length) {
    return (
      <div className="grid h-full place-items-center text-center text-[13px] text-text-muted">
        <div className="flex flex-col items-center gap-3">
          <p>{indexState === 'indexing' ? 'Dibujando el plano…' : `«${plan.module}» aún no tiene plano.`}</p>
          {indexState !== 'indexing' && (
            <Pill onClick={() => send({ c: 'codeGraph.reindex' })}>
              <RotateCcw size={13} /> Reindexar
            </Pill>
          )}
        </div>
      </div>
    );
  }

  const task = plan.task;
  return (
    <div className="relative h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        minZoom={0.2}
        maxZoom={2}
        nodesConnectable={false}
        proOptions={{ hideAttribution: true }}
        onNodeClick={(_, n) => {
          if (n.type === 'room') setSelected(n.id === selected ? undefined : n.id);
          else if (n.type === 'door') openPlan((n.data as DoorData).door.module, { viaDoor: true });
        }}
        onPaneClick={() => setSelected(undefined)}
      >
        <Background variant={BackgroundVariant.Lines} gap={28} color="rgba(105,179,242,0.07)" />
      </ReactFlow>

      <Glass className="absolute left-5 top-5 z-20 flex w-[300px] flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" aria-label="Volver" onClick={backPlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
              <ArrowLeft size={14} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="label-mono">Plano</p>
            <h3 className="truncate text-[15px] text-blueprint">{plan.module}</h3>
          </div>
          <button type="button" aria-label="Volver a la ciudad" onClick={closePlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={14} />
          </button>
        </div>
        <p className="text-[11px] text-text-muted">
          {rooms.length} salas · {edges.length} pasillos · indexado {ago(plan.indexedAt)}
        </p>
        {plan.totalFiles > plan.rooms.length && (
          <p className="text-[11px] text-warn">
            Mostrando las {plan.rooms.length} salas más importantes de {plan.totalFiles}.
          </p>
        )}
        <label className="flex h-8 items-center gap-2 rounded-full border border-line px-3">
          <Search size={13} className="text-text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar sala o símbolo ( / )"
            aria-label="Buscar en el plano"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none"
          />
        </label>
        <Toggle checked={showTests} label="Mostrar tests" onChange={setShowTests} />
      </Glass>

      {task && (
        <div className="absolute left-1/2 top-5 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-cta bg-panel-solid px-3.5 py-1.5 text-[12px] text-text">
          <span className="max-w-[240px] truncate">Tarea: «{task.title}»</span>
          <span className="text-text-muted">
            · {task.delivered ? `${task.delivered.length} archivos en el plano` : 'sin datos del plano entregado'} · {task.edited.length} obras
          </span>
          <button type="button" aria-label="Quitar resaltado de la tarea" onClick={() => openPlan(plan.module)} className="rounded-full p-0.5 text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={13} />
          </button>
        </div>
      )}

      {selectedRoom && (
        <Glass className="absolute bottom-5 right-5 top-5 z-20 flex w-[310px] flex-col gap-3 overflow-y-auto p-4">
          <div>
            <p className="label-mono">Sala</p>
            <h3 className="mt-0.5 break-all text-[13px] text-text">{selectedRoom.path}</h3>
          </div>
          {selectedRoom.symbols.length > 0 && <p className="text-[12px] text-text-muted">{selectedRoom.symbols.join(', ')}</p>}
          {selectedRoom.doc && <p className="text-[12px] text-text">{selectedRoom.doc}</p>}
          {(
            [
              ['Importa', [...neighbors.out]],
              ['Lo importan', [...neighbors.inn]],
            ] as const
          ).map(([label, list]) => (
            <div key={label}>
              <p className="label-mono">{label}</p>
              {list.length ? (
                <ul className="mt-1 flex flex-col">
                  {list.map((p) => (
                    <li key={p}>
                      <button type="button" onClick={() => setSelected(p)} className="w-full truncate rounded-[8px] px-1.5 py-1 text-left text-[12px] text-text hover:bg-glass-hover" title={p}>
                        {baseName(p)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-[12px] text-text-muted">—</p>
              )}
            </div>
          ))}
          <div className="mt-auto flex flex-col gap-2">
            <Pill onClick={() => void navigator.clipboard?.writeText(selectedRoom.path)}>
              <Copy size={13} /> Copiar ruta
            </Pill>
            <Pill
              onClick={() => {
                send({ c: 'task.create', title: `Revisar ${baseName(selectedRoom.path)}`, description: `Archivo: ${selectedRoom.path}`, module: plan.module });
                setCreated(true);
              }}
            >
              <Plus size={13} /> {created ? 'Tarea creada' : 'Nueva tarea sobre este archivo'}
            </Pill>
          </div>
        </Glass>
      )}
    </div>
  );
}
```

Ajustes permitidos al implementar (anótalos en el informe): nombres reales de las variables CSS del tema si `--color-cta`, `--color-blueprint` o `--color-line` no existen (búscalas en `apps/desktop/src/*.css`); la firma real de `Pill` y `Toggle` en `components/primitives.tsx`; el tipo genérico de `NodeProps` según la versión instalada de `@xyflow/react`. No añadas clases de Tailwind que no existan ya en `apps/desktop/src` salvo que sea imprescindible, y mide el CSS.

- [ ] **Paso 4: integración en el mapa** — en `apps/desktop/src/screens/MapScreen.tsx`:
  - importa `lazy`, `Suspense` de `react` y declara junto a los imports:

```ts
const BuildingPlan = lazy(() => import('../plan/BuildingPlan').then((m) => ({ default: m.BuildingPlan })));
```

  - en el componente principal (el que renderiza `<City …/>`), lee `const mapView = useHub((s) => s.mapView);` y sustituye `<City … />` por:

```tsx
        {mapView === 'plan' ? (
          <Suspense fallback={<div className="grid h-full place-items-center text-[13px] text-text-muted">Dibujando el plano…</div>}>
            <BuildingPlan />
          </Suspense>
        ) : (
          <City
            {/* mismas props que ahora, sin cambios */}
          />
        )}
```

    (desmontar la ciudad mientras el plano está abierto libera la GPU; la spec pedía «pausar»: ver §8 de la spec).
  - muestra los paneles de la ciudad solo con la ciudad: envuelve el bloque superior izquierdo (`BreadcrumbBar`, `RepoLanguagesPill`, Rayos X), `<FlowPanel />`, `<BuildingCard />`, el minimapa y la barra inferior de controles de ciudad con `mapView === 'city' && (…)`.
  - en el `useEffect` de teclado del drill-down (comentario «Keyboard navigation for drill-down»), añade al principio del manejador `if (useHub.getState().mapView === 'plan') return;` para que Escape/Enter/Backspace no actúen sobre la ciudad oculta.
  - en `BuildingCard`, pestaña `summary`, justo antes del botón «Entrar (N submódulos)», añade (solo en vivo):

```tsx
          {live && (
            <button
              type="button"
              onClick={() => openPlan(cityScope[0] ?? b.module)}
              className="flex h-9 w-full items-center gap-2 rounded-[12px] border border-blueprint/50 px-3 text-left text-[13px] font-medium text-text transition-colors hover:bg-glass-hover"
            >
              <LayoutGrid size={15} className="text-blueprint" />
              Plano
            </button>
          )}
```

    con `const openPlan = useHub((s) => s.openPlan);` junto a los demás selectores de `BuildingCard` (`LayoutGrid` ya está importado).

- [ ] **Paso 5: tipos y build**

Run: `pnpm typecheck && pnpm --filter @hub/desktop build`
Expected: PASS. Anota en el informe: tamaño del chunk de `BuildingPlan-*.js`, que `d3-force` cae en `vendor-flow` (ya regla `/(@xyflow|d3-)/` en `vite.config.ts`), JS de `index-*.js` (≤ 450 kB) y CSS (≤ 90 kB, hoy 88.888 B). Si el CSS pasa de 90 kB, sustituye clases nuevas por existentes o por `style` en línea antes de seguir.

- [ ] **Paso 6: commit**

```bash
git add apps/desktop pnpm-lock.yaml
git commit -m "feat(desktop): add lazy building plan view to the map

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 6: Entradas desde la tarea y la paleta

**Archivos:**
- Modificar: `apps/desktop/src/components/TaskDrawer.tsx`, `apps/desktop/src/components/CommandPalette.tsx`

**Interfaces:**
- Consume: `openPlan(module, { taskId })`, `openTask(undefined)` (store).

- [ ] **Paso 1: «Ver en el plano» en el detalle de tarea** — en `TaskDrawer.tsx`, lee `const openPlan = useHub((s) => s.openPlan);` y, en la cabecera, dentro de la columna derecha (junto a `StatusBadge`/cerrar, antes del botón que depende de `live && latest`), añade:

```tsx
          {live && task.module && task.module !== '—' && (
            <button
              type="button"
              onClick={() => {
                openPlan(task.module, { taskId: task.id });
                openTask(undefined);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blueprint/50 px-2.5 text-[11px] text-blueprint hover:bg-glass-hover"
            >
              <LayoutGrid size={12} /> Ver en el plano
            </button>
          )}
```

(importa `LayoutGrid` de `lucide-react` si no está.)

- [ ] **Paso 2: paleta** — en `CommandPalette.tsx`, lee `const buildings = useHub((s) => s.buildings);`, `const cityScope = useHub((s) => s.cityScope);` y `const openPlan = useHub((s) => s.openPlan);`; donde se construyen los items de «Acciones» (y en las dependencias del `useMemo` que los construye), añade:

```ts
    if (live && cityScope.length === 0) {
      for (const b of buildings) {
        items.push({
          id: `plan:${b.module}`,
          group: 'Acciones',
          title: `Plano: «${b.module}»`,
          keywords: 'plano grafo archivos edificio imports',
          icon: MapIcon,
          run: () => openPlan(b.module),
        });
      }
    }
```

(Dentro de un submódulo los edificios del store son submódulos; por eso solo se ofrecen en el nivel raíz.)

- [ ] **Paso 3: tipos y build**

Run: `pnpm typecheck && pnpm --filter @hub/desktop build`
Expected: PASS; JS de `index` y CSS dentro de presupuesto (anótalos).

- [ ] **Paso 4: commit**

```bash
git add apps/desktop/src/components/TaskDrawer.tsx apps/desktop/src/components/CommandPalette.tsx
git commit -m "feat(desktop): open the building plan from a task and the command palette

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 7: Gate, prueba en la app y cierre

**Archivos:**
- Modificar: `docs/superpowers/plans/2026-12-17-building-plan.md` (casillas), `docs/superpowers/specs/2026-12-17-building-plan-design.md` (estado)

- [ ] **Paso 1: gate completo**

Run: `pnpm test && pnpm typecheck && pnpm --filter @hub/desktop build`
Expected: todo en verde; registra JS de `index`, CSS y el chunk de `BuildingPlan` frente a la línea base (JS `index` 148,4 kB, CSS 88.888 B).

- [ ] **Paso 2: prueba sin interfaz** — con el mismo montaje de la Fase 17 (core real en un puerto libre distinto de 4317, repo temporal con dos edificios, `--global-db` temporal, CLI falso), envía `codeGraph.plan` para un edificio y comprueba salas, alas, pasillos y puertas; crea y ejecuta una tarea y comprueba que `codeGraph.plan` con `taskId` trae `delivered` y `edited`.

- [ ] **Paso 3: prueba en la app real** (la hace el controlador con el usuario): abrir el mapa → seleccionar `core` → «Plano»; pulsar una sala (vecinos resaltados, panel lateral), una puerta (plano del otro edificio, «Volver»), Escape (vuelve a la ciudad); abrir una tarea ejecutada → «Ver en el plano» (banda, plano entregado y obras).

- [ ] **Paso 4: cierre** — marca las casillas de este plan, cambia el estado de la spec a `Implementado` y commitea:

```bash
git add docs/superpowers/plans/2026-12-17-building-plan.md docs/superpowers/specs/2026-12-17-building-plan-design.md
git commit -m "docs: mark phase 17b building plan as done

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
