# Fase 17 · Grafo de código por edificio — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: usa superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas (`- [ ]`) para el seguimiento.

**Objetivo:** que los agentes reciban al arrancar los archivos clave del edificio de su tarea y puedan consultar un índice local de archivos (`key_files`, `find_files`, `related_files`), midiendo si eso reduce la exploración.

**Arquitectura:** la pasada de análisis de la ciudad (`CityService`) ya lee cada archivo; `@hub/city` extrae además símbolos, comentario inicial e imports resueltos a archivo. Un `CodeIndexService` en el core escribe el índice incremental en `hub.sqlite`. La lectura (consultas + ranking PageRank) vive en `@hub/context-hub` (`CodeIndex`), que usan tanto el core (bloque inyectado en `systemAppend`) como el servidor MCP. Un contador por ejecución escribe `run_metrics` y una tarjeta en Ajustes compara con y sin grafo.

**Tech stack:** TypeScript, `node:sqlite` (FTS5), vitest, `@modelcontextprotocol/sdk`, zod, React 19 + Zustand, Tailwind.

**Spec:** [`docs/superpowers/specs/2026-12-17-code-graph-design.md`](../specs/2026-12-17-code-graph-design.md) (incluye la sección 11 «Ajustes durante la planificación», que manda sobre las secciones anteriores).

## Restricciones globales

- Textos de UI, descripciones de herramientas MCP, docs y mensajes al usuario en **español**; identificadores, comentarios de código y mensajes de commit en **inglés**.
- El nombre visible es **Nexo**; no tocar `~/.hub-ia`, `.hub/` ni las ramas `hub/<taskId>`.
- Nada se escribe en el repo del usuario: todo el índice vive en `.hub/hub.sqlite`.
- Escrituras por lotes en SQLite dentro de `BEGIN` / `COMMIT` (con `ROLLBACK` en error).
- Ningún fallo del índice o de las métricas puede bloquear la ciudad ni una ejecución: se captura, se registra y se sigue.
- Escritorio: selectores estables de Zustand, pantallas/tarjetas nuevas con `React.lazy`, popovers `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`, sin `animate-[pop…]` ni `backdrop-blur` redundante.
- Gate de rendimiento al terminar (docs/PERFORMANCE.md): `pnpm --filter @hub/desktop build` y `pnpm test && pnpm typecheck`; JS de `index` ≤ 450 kB, CSS ≤ 90 kB.
- Commits con el pie: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Límites numéricos: bloque inyectado 12 archivos y 1.500 caracteres; `key_files` 15 por defecto (máx. 50); `find_files` 10 (máx. 50); `related_files` 15 (máx. 50); `doc` 200 caracteres; 30 símbolos por archivo; 3 archivos «fuera del edificio»; comparación con mínimo 5 ejecuciones por grupo.

## Mapa de archivos

| Archivo | Acción | Responsabilidad |
|---|---|---|
| `packages/shared/src/types.ts` | Modificar | `CodeIndexStatus`, `CodeGraphGroupStats`, `CodeGraphStats`; `Snapshot.codeIndex` |
| `packages/shared/src/events.ts` | Modificar | Eventos `codeIndex.updated`, `codeGraph.stats`; comandos `codeGraph.*`; `task.create.module` |
| `packages/db/src/schema.ts` | Modificar | Migración 15: `code_files`, `code_edges`, `code_fts` + triggers, `run_metrics` |
| `packages/city/src/symbols.ts` | Crear | `symbolsOf`, `docOf`, `splitTerms` |
| `packages/city/src/resolve-file.ts` | Crear | `resolveImportFile` (import → archivo concreto) |
| `packages/city/src/analyze.ts` | Modificar | `FileFacts` con `symbols`, `doc`, `stamp`; exportar `fileFacts` |
| `packages/context-hub/src/rank.ts` | Crear | `pageRank`, `rankFiles` (puros) |
| `packages/context-hub/src/code-index.ts` | Crear | `CodeIndex` (lectura), `formatFileLine`, `keyFilesBlock` |
| `packages/context-hub/src/server.ts` | Modificar | Herramientas `key_files`, `find_files`, `related_files` |
| `packages/core/src/code-index-service.ts` | Crear | Escritura incremental del índice, estado, modo control, bloque para una tarea |
| `packages/core/src/task-module.ts` | Crear | `inferTaskModule` |
| `packages/core/src/run-metrics.ts` | Crear | `classifyTool`, `RunMetricsTracker`, `writeRunMetrics`, `codeGraphStats` |
| `packages/core/src/city.ts` | Modificar | Gancho `onComputed`, getter `churn` |
| `packages/core/src/orchestrator.ts` | Modificar | Cableado: índice, módulo de tarea, inyección, métricas, comandos, snapshot |
| `apps/desktop/src/screens/MapScreen.tsx` | Modificar | Enviar `module` al crear tarea desde un edificio |
| `apps/desktop/src/state/store.ts` | Modificar | `codeIndex`, `codeGraphStats` |
| `apps/desktop/src/components/CodeGraphCard.tsx` | Crear | Tarjeta «Grafo de código» (lazy) |
| `apps/desktop/src/screens/SettingsScreen.tsx` | Modificar | Sección que carga la tarjeta |

---

### Tarea 1: Protocolo y migración v15

**Archivos:**
- Modificar: `packages/shared/src/types.ts` (junto a `ReusableRule`, y `Snapshot` ~línea 613)
- Modificar: `packages/shared/src/events.ts` (unión `HubEvent` ~línea 124, unión de comandos ~línea 135 y ~línea 245)
- Modificar: `packages/db/src/schema.ts` (al final de `MIGRATIONS`)
- Test: `packages/db/src/db.test.ts`

**Interfaces:**
- Produce (`@hub/shared`):
  ```ts
  export interface CodeIndexStatus { files: number; edges: number; indexedAt?: string; state: 'idle' | 'indexing' | 'error'; error?: string; control: boolean }
  export interface CodeGraphGroupStats { runs: number; exploreBeforeEdit: number; toolTotal: number; graphToolCalls: number; inputTokens: number }
  export interface CodeGraphStats { withGraph: CodeGraphGroupStats; withoutGraph: CodeGraphGroupStats }
  // HubEvent
  | { t: 'codeIndex.updated'; status: CodeIndexStatus }
  | { t: 'codeGraph.stats'; stats: CodeGraphStats }
  // HubCommand
  | { c: 'codeGraph.reindex' } | { c: 'codeGraph.stats' } | { c: 'codeGraph.setControl'; enabled: boolean }
  // task.create gana: module?: string
  // Snapshot gana: codeIndex?: CodeIndexStatus
  ```
- Produce (`@hub/db`): tablas `code_files(id, path UNIQUE, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)`, `code_edges(from_path, to_path, weight)`, `code_fts(path_terms, symbol_terms, doc)`, `run_metrics(...)`.

- [ ] **Paso 1: test que falla** — en `packages/db/src/db.test.ts`, cambia el `toEqual({ n: 14 })` de «migrates once and is idempotent on reopen» por `{ n: 15 }` y añade:

```ts
  it('migrates hub.sqlite v15 with the code index, its FTS triggers and run_metrics', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, 'core', 10, 0, 0, 0, ?, ?, ?, '1:1', '2026-12-17T00:00:00Z')`,
    );
    ins.run('packages/core/src/prompt-library.ts', 'packages core src prompt library ts', 'Library of reusable prompts', 'PromptLibrary', 'PromptLibrary prompt library');
    const hit = () =>
      db.prepare(`SELECT f.path FROM code_fts JOIN code_files f ON f.id = code_fts.rowid WHERE code_fts MATCH ?`).all('"librar"*') as { path: string }[];
    expect(hit().map((r) => r.path)).toEqual(['packages/core/src/prompt-library.ts']);
    db.prepare(`UPDATE code_files SET symbol_terms = 'Other other', path_terms = 'x', doc = NULL WHERE path = ?`).run('packages/core/src/prompt-library.ts');
    expect(hit()).toEqual([]);
    db.prepare('DELETE FROM code_files').run();
    expect((db.prepare(`SELECT COUNT(*) AS n FROM code_fts WHERE code_fts MATCH '"other"*'`).get() as { n: number }).n).toBe(0);
    db.prepare(`INSERT INTO code_edges (from_path, to_path, weight) VALUES ('a.ts', 'b.ts', 2)`).run();
    db.prepare(`INSERT INTO run_metrics (run_id, task_id, module, graph_injected, graph_files, at) VALUES ('r1', 't1', 'core', 1, 12, 'now')`).run();
    expect(db.prepare('SELECT explore_total, tool_total FROM run_metrics').get()).toEqual({ explore_total: 0, tool_total: 0 });
  });
```

- [ ] **Paso 2: ejecútalo y comprueba que falla**

Run: `pnpm --filter @hub/db test`  
Expected: FAIL (`no such table: code_files` y `expected 14 to equal 15`).

- [ ] **Paso 3: añade la migración 15** al final del array `MIGRATIONS` de `packages/db/src/schema.ts`:

```ts
  // 15 · Plan 5 Fase 17: per-file code index (files, import edges, FTS) and per-run exploration metrics.
  `
  CREATE TABLE code_files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    path_terms TEXT NOT NULL,
    module TEXT,
    loc INTEGER NOT NULL DEFAULT 0,
    churn30d INTEGER NOT NULL DEFAULT 0,
    is_entry INTEGER NOT NULL DEFAULT 0,
    is_test INTEGER NOT NULL DEFAULT 0,
    doc TEXT,
    symbols TEXT NOT NULL DEFAULT '',
    symbol_terms TEXT NOT NULL DEFAULT '',
    stamp TEXT NOT NULL,
    indexed_at TEXT NOT NULL
  );
  CREATE INDEX code_files_module ON code_files(module);
  CREATE TABLE code_edges (
    from_path TEXT NOT NULL,
    to_path TEXT NOT NULL,
    weight INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (from_path, to_path)
  );
  CREATE INDEX code_edges_to ON code_edges(to_path);
  CREATE VIRTUAL TABLE code_fts USING fts5(path_terms, symbol_terms, doc, content='code_files', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER code_files_ai AFTER INSERT ON code_files BEGIN
    INSERT INTO code_fts(rowid, path_terms, symbol_terms, doc) VALUES (new.id, new.path_terms, new.symbol_terms, new.doc);
  END;
  CREATE TRIGGER code_files_ad AFTER DELETE ON code_files BEGIN
    INSERT INTO code_fts(code_fts, rowid, path_terms, symbol_terms, doc) VALUES ('delete', old.id, old.path_terms, old.symbol_terms, old.doc);
  END;
  CREATE TRIGGER code_files_au AFTER UPDATE ON code_files BEGIN
    INSERT INTO code_fts(code_fts, rowid, path_terms, symbol_terms, doc) VALUES ('delete', old.id, old.path_terms, old.symbol_terms, old.doc);
    INSERT INTO code_fts(rowid, path_terms, symbol_terms, doc) VALUES (new.id, new.path_terms, new.symbol_terms, new.doc);
  END;
  CREATE TABLE run_metrics (
    run_id TEXT PRIMARY KEY,
    task_id TEXT,
    module TEXT,
    graph_injected INTEGER NOT NULL DEFAULT 0,
    graph_files INTEGER NOT NULL DEFAULT 0,
    explore_before_edit INTEGER NOT NULL DEFAULT 0,
    explore_total INTEGER NOT NULL DEFAULT 0,
    tool_total INTEGER NOT NULL DEFAULT 0,
    graph_tool_calls INTEGER NOT NULL DEFAULT 0,
    status TEXT,
    at TEXT NOT NULL
  );
  CREATE INDEX run_metrics_task ON run_metrics(task_id);
  `,
```

- [ ] **Paso 4: tipos y protocolo** — en `packages/shared/src/types.ts`, encima de `export type LibraryScope`:

```ts
/** Code index state for the current project (Plan 5, Fase 17). */
export interface CodeIndexStatus {
  files: number;
  edges: number;
  indexedAt?: string;
  state: 'idle' | 'indexing' | 'error';
  error?: string;
  /** Control mode: key files are NOT injected (to compare runs). */
  control: boolean;
}

export interface CodeGraphGroupStats {
  runs: number;
  exploreBeforeEdit: number;
  toolTotal: number;
  graphToolCalls: number;
  inputTokens: number;
}

export interface CodeGraphStats {
  withGraph: CodeGraphGroupStats;
  withoutGraph: CodeGraphGroupStats;
}
```

y en `Snapshot`, tras `prompts?: ReusablePrompt[];`:

```ts
  /** Code index of the active project (Plan 5, Fase 17). */
  codeIndex?: CodeIndexStatus;
```

En `packages/shared/src/events.ts`: importa `CodeIndexStatus` y `CodeGraphStats` desde `./types` junto a los tipos ya importados; añade tras `library.updated`:

```ts
  | { t: 'codeIndex.updated'; status: CodeIndexStatus }
  | { t: 'codeGraph.stats'; stats: CodeGraphStats }
```

añade `module?: string` al comando `task.create`:

```ts
  | { c: 'task.create'; title: string; description?: string; model?: string; baseBranch?: string; repoPath?: string; ruleSlugs?: string[]; module?: string }
```

y antes de `dev.simulateQuota`:

```ts
  /** Code graph (Plan 5, Fase 17). */
  | { c: 'codeGraph.reindex' }
  | { c: 'codeGraph.stats' }
  | { c: 'codeGraph.setControl'; enabled: boolean }
```

- [ ] **Paso 5: ejecuta tests y typecheck**

Run: `pnpm --filter @hub/db test && pnpm --filter @hub/shared typecheck`  
Expected: PASS.

- [ ] **Paso 6: commit**

```bash
git add packages/shared/src/types.ts packages/shared/src/events.ts packages/db/src/schema.ts packages/db/src/db.test.ts
git commit -m "feat(shared,db): add code index protocol and hub.sqlite v15 migration

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: Extracción en `@hub/city` (símbolos, comentario, import → archivo)

**Archivos:**
- Crear: `packages/city/src/symbols.ts`, `packages/city/src/resolve-file.ts`
- Modificar: `packages/city/src/analyze.ts` (`FileFacts` y `fileFacts`, líneas ~57-117), `packages/city/src/index.ts` (exports)
- Test: `packages/city/src/symbols.test.ts`, `packages/city/src/resolve-file.test.ts`

**Interfaces:**
- Produce:
  ```ts
  export function symbolsOf(file: string, text: string): string[]            // máx. 30, sin duplicados
  export function docOf(file: string, text: string): string | undefined      // máx. 200 chars
  export function splitTerms(s: string): string                              // "promptLibrary/x-y.ts" → "prompt library x y ts"
  export function resolveImportFile(from: string, spec: string, ctx: FileResolveContext): string | undefined
  export interface FileResolveContext { files: Set<string>; packages: Map<string, string>; psr4: Psr4Entry[] }
  export interface FileFacts { loc: number; imports: string[]; symbols: string[]; doc?: string; stamp: string }
  export async function fileFacts(repo: string, file: string, wantImports: boolean): Promise<FileFacts | undefined>
  ```
  (`packages` es el `Map` nombre de paquete → carpeta raíz que ya devuelve `packageNames(repo, roots)`.)

- [ ] **Paso 1: tests que fallan** — `packages/city/src/symbols.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { docOf, splitTerms, symbolsOf } from './symbols';

describe('symbolsOf', () => {
  it('reads JS/TS exports, re-exports and top-level PascalCase components', () => {
    const src = [
      'export default async function boot() {}',
      'export abstract class PromptLibrary {}',
      'export const MAX_RULES = 3, other = 1;',
      'export interface RuleInput {}',
      'export type Scope = string;',
      'export enum Kind { A }',
      'export { a as alias, b };',
      'function Panel() { return null }',
      'const Card = (p) => null;',
      'function helper() {}',
    ].join('\n');
    expect(symbolsOf('x.tsx', src)).toEqual(['boot', 'PromptLibrary', 'MAX_RULES', 'RuleInput', 'Scope', 'Kind', 'alias', 'b', 'Panel', 'Card']);
  });

  it('reads Python top-level defs and classes, skipping private ones and methods', () => {
    expect(symbolsOf('m.py', 'def run():\n  pass\nclass Repo:\n    def save(self): pass\ndef _hidden(): pass\n')).toEqual(['run', 'Repo']);
  });

  it('reads PHP classes, interfaces, traits, enums and functions', () => {
    const php = '<?php\nfinal class UserService {\n  public function store() {}\n  private function x() {}\n}\ninterface Repo {}\ntrait Logs {}\nenum Status {}\nfunction helper() {}\n';
    expect(symbolsOf('a.php', php)).toEqual(['UserService', 'store', 'Repo', 'Logs', 'Status', 'helper']);
  });

  it('caps at 30 names and ignores unsupported languages', () => {
    const many = Array.from({ length: 40 }, (_, i) => `export const v${i} = ${i};`).join('\n');
    expect(symbolsOf('a.ts', many)).toHaveLength(30);
    expect(symbolsOf('a.go', 'func Main() {}')).toEqual([]);
  });
});

describe('docOf', () => {
  it('takes the first JSDoc / block / line comment, skipping shebang and licenses', () => {
    expect(docOf('a.ts', '#!/usr/bin/env node\n/**\n * Reusable prompts and rules\n * for agents.\n */\nexport {}')).toBe('Reusable prompts and rules for agents.');
    expect(docOf('a.ts', '/* Copyright 2026 Foo. MIT License */\n// Real description\n// second line\nexport {}')).toBe('Real description second line');
    expect(docOf('a.ts', 'export const x = 1; // trailing')).toBeUndefined();
  });

  it('reads Python docstrings and # comments, and cuts at 200 characters', () => {
    expect(docOf('m.py', '"""Sync the repo."""\nimport os')).toBe('Sync the repo.');
    expect(docOf('m.py', '# Utility\n# helpers\nimport os')).toBe('Utility helpers');
    expect(docOf('a.ts', `// ${'x'.repeat(300)}`)!.length).toBe(200);
  });
});

describe('splitTerms', () => {
  it('splits paths, punctuation and camelCase into lowercase words, keeping the original word', () => {
    expect(splitTerms('packages/core/src/promptLibrary.ts')).toBe('packages core src promptlibrary prompt library ts');
    expect(splitTerms('PromptLibrary resolveEffectiveRules')).toBe('promptlibrary prompt library resolveeffectiverules resolve effective rules');
  });
});
```

`packages/city/src/resolve-file.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { resolveImportFile, type FileResolveContext } from './resolve-file';

const ctx: FileResolveContext = {
  files: new Set([
    'packages/core/src/orchestrator.ts',
    'packages/core/src/index.ts',
    'packages/core/src/util/index.ts',
    'packages/shared/src/index.ts',
    'packages/shared/src/types.ts',
    'src/components/Button.tsx',
    'app/services/sync.py',
    'app/services/__init__.py',
    'app/models.py',
    'src/Domain/User.php',
  ]),
  packages: new Map([
    ['@hub/shared', 'packages/shared'],
    ['@hub/core', 'packages/core'],
  ]),
  psr4: [{ prefix: 'App\\', dir: 'src' }],
};

describe('resolveImportFile', () => {
  it('resolves relative TS imports with implicit extension, .js specifiers and index files', () => {
    expect(resolveImportFile('packages/core/src/index.ts', './orchestrator', ctx)).toBe('packages/core/src/orchestrator.ts');
    expect(resolveImportFile('packages/core/src/index.ts', './orchestrator.js', ctx)).toBe('packages/core/src/orchestrator.ts');
    expect(resolveImportFile('packages/core/src/index.ts', './util', ctx)).toBe('packages/core/src/util/index.ts');
  });

  it('resolves workspace packages to their entry or subpath', () => {
    expect(resolveImportFile('packages/core/src/orchestrator.ts', '@hub/shared', ctx)).toBe('packages/shared/src/index.ts');
    expect(resolveImportFile('packages/core/src/orchestrator.ts', '@hub/shared/types', ctx)).toBe('packages/shared/src/types.ts');
  });

  it('resolves "@/" aliases, Python modules and PSR-4 classes', () => {
    expect(resolveImportFile('src/App.tsx', '@/components/Button', ctx)).toBe('src/components/Button.tsx');
    expect(resolveImportFile('app/main.py', 'app.services.sync', ctx)).toBe('app/services/sync.py');
    expect(resolveImportFile('app/services/sync.py', '..models', ctx)).toBe('app/models.py');
    expect(resolveImportFile('app/main.py', 'app.services', ctx)).toBe('app/services/__init__.py');
    expect(resolveImportFile('src/Http/Controller.php', 'App\\Domain\\User', ctx)).toBe('src/Domain/User.php');
  });

  it('returns undefined for external packages and missing files', () => {
    expect(resolveImportFile('packages/core/src/index.ts', 'react', ctx)).toBeUndefined();
    expect(resolveImportFile('packages/core/src/index.ts', './nope', ctx)).toBeUndefined();
  });
});
```

- [ ] **Paso 2: ejecútalos y comprueba que fallan**

Run: `pnpm --filter @hub/city test -- symbols resolve-file`  
Expected: FAIL (`Cannot find module './symbols'`).

- [ ] **Paso 3: implementa `packages/city/src/symbols.ts`**

```ts
import { extname } from 'node:path';

const MAX_SYMBOLS = 30;
const MAX_DOC = 200;
const JS_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro']);

const JS_DECL = /^export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const JS_MORE_CONST = /,\s*([A-Za-z_$][\w$]*)\s*=/g;
const JS_REEXPORT = /^export\s*\{([^}]*)\}/;
const JS_COMPONENT = /^(?:function\s+([A-Z][\w$]*)\s*\(|(?:const|let)\s+([A-Z][\w$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/;
const PY_DECL = /^(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)/;
const PHP_TYPE = /^(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/;
const PHP_FN = /^(?:public\s+(?:static\s+)?)?function\s+&?([A-Za-z_]\w*)/;

/** Names a file defines (exports, top-level classes/functions), in order of appearance. */
export function symbolsOf(file: string, text: string): string[] {
  const ext = extname(file).toLowerCase();
  const out: string[] = [];
  const add = (n: string | undefined) => {
    if (n && !out.includes(n) && out.length < MAX_SYMBOLS) out.push(n);
  };
  for (const raw of text.split('\n')) {
    if (out.length >= MAX_SYMBOLS) break;
    if (JS_EXT.has(ext)) {
      const line = raw.trimEnd();
      const decl = JS_DECL.exec(line);
      if (decl) {
        add(decl[1]);
        if (/^export\s+(?:const|let|var)\s/.test(line)) for (const m of line.matchAll(JS_MORE_CONST)) add(m[1]);
        continue;
      }
      const re = JS_REEXPORT.exec(line);
      if (re) {
        for (const part of re[1]!.split(',')) add(part.trim().split(/\s+as\s+/).pop()?.trim() || undefined);
        continue;
      }
      const comp = JS_COMPONENT.exec(line);
      if (comp) add(comp[1] ?? comp[2]);
    } else if (ext === '.py') {
      const m = PY_DECL.exec(raw);
      if (m && !m[1]!.startsWith('_')) add(m[1]);
    } else if (ext === '.php') {
      const line = raw.trim();
      const t = PHP_TYPE.exec(line);
      if (t) {
        add(t[1]);
        continue;
      }
      const f = PHP_FN.exec(line);
      if (f) add(f[1]);
    }
  }
  return out;
}

const LICENSE = /copyright|license|licence|spdx/i;
const clip = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, MAX_DOC) : undefined;
};

/** First descriptive comment / docstring of a file (licenses and shebangs skipped). */
export function docOf(file: string, text: string): string | undefined {
  const ext = extname(file).toLowerCase();
  const lines = text.split('\n');
  let i = 0;
  if (lines[0]?.startsWith('#!')) i++;
  if (ext === '.php' && lines[i]?.trim().startsWith('<?php')) i++;
  while (i < lines.length) {
    const l = lines[i]!.trim();
    if (!l) {
      i++;
      continue;
    }
    let body: string | undefined;
    if (l.startsWith('/*')) {
      const buf: string[] = [];
      for (; i < lines.length; i++) {
        buf.push(lines[i]!);
        if (lines[i]!.includes('*/')) break;
      }
      i++;
      body = buf.join(' ').replace(/^\s*\/\*+!?/, '').replace(/\*+\/\s*$/, '').replace(/(^|\s)\*(?=\s|$)/g, ' ');
    } else if (l.startsWith('//') || (l.startsWith('#') && (ext === '.py' || ext === '.sh' || ext === '.rb'))) {
      const mark = l.startsWith('//') ? '//' : '#';
      const buf: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(mark)) buf.push(lines[i++]!.trim().slice(mark.length));
      body = buf.join(' ');
    } else if (ext === '.py' && /^[rubf]*("""|''')/i.test(l)) {
      const q = l.includes('"""') ? '"""' : "'''";
      const start = l.indexOf(q) + 3;
      const end = l.indexOf(q, start);
      if (end >= 0) body = l.slice(start, end);
      else {
        const buf = [l.slice(start)];
        for (i++; i < lines.length && !lines[i]!.includes(q); i++) buf.push(lines[i]!);
        if (i < lines.length) buf.push(lines[i]!.slice(0, lines[i]!.indexOf(q)));
        body = buf.join(' ');
      }
      i++;
    } else {
      return undefined; // code before any comment
    }
    if (body !== undefined && !LICENSE.test(body)) return clip(body);
  }
  return undefined;
}

/** Lowercase search terms: path separators and punctuation split, camelCase words added after the whole word. */
export function splitTerms(s: string): string {
  const out: string[] = [];
  for (const word of s.split(/[^A-Za-z0-9]+/).filter(Boolean)) {
    out.push(word.toLowerCase());
    const parts = word.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
    if (parts.length > 1) out.push(...parts.map((p) => p.toLowerCase()));
  }
  return out.join(' ');
}
```

- [ ] **Paso 4: implementa `packages/city/src/resolve-file.ts`**

```ts
import { dirname, join, normalize } from 'node:path';
import type { Psr4Entry } from './modules';

export interface FileResolveContext {
  /** All repo-relative files. */
  files: Set<string>;
  /** Workspace package name → package root (from packageNames). */
  packages: Map<string, string>;
  psr4: Psr4Entry[];
}

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro'];

/** First existing file for a base path: as is, with a code extension, or as a folder index. */
function pick(base: string, files: Set<string>, exts = JS_EXTS, indexNames = ['index']): string | undefined {
  const clean = normalize(base).replace(/^\.\//, '');
  if (files.has(clean)) return clean;
  const noExt = clean.replace(/\.(m|c)?jsx?$/, '');
  for (const e of exts) if (files.has(noExt + e)) return noExt + e;
  for (const n of indexNames) for (const e of exts) if (files.has(`${clean}/${n}${e}`)) return `${clean}/${n}${e}`;
  return undefined;
}

/** Resolves an import specifier to the concrete repo file it loads (undefined: external or not found). */
export function resolveImportFile(from: string, spec: string, ctx: FileResolveContext): string | undefined {
  const { files } = ctx;
  if (from.endsWith('.php') || spec.includes('\\')) {
    const clean = spec.replace(/^\\+/, '');
    for (const e of ctx.psr4) {
      if (clean.toLowerCase().startsWith(e.prefix.toLowerCase())) {
        const hit = pick(`${e.dir}/${clean.slice(e.prefix.length).replaceAll('\\', '/')}`, files, ['.php'], []);
        if (hit) return hit;
      }
    }
    return pick(clean.replaceAll('\\', '/'), files, ['.php'], []);
  }
  if (from.endsWith('.py')) {
    const py = (p: string) => pick(p, files, ['.py'], ['__init__']);
    if (spec.startsWith('.')) {
      const dots = spec.match(/^\.+/)![0].length;
      let dir = dirname(from);
      for (let i = 1; i < dots; i++) dir = dirname(dir);
      const rest = spec.slice(dots).replace(/\./g, '/');
      return py(rest ? join(dir, rest) : dir);
    }
    const asPath = spec.replace(/\./g, '/');
    return py(asPath) ?? py(`src/${asPath}`);
  }
  if (spec.startsWith('.')) return pick(join(dirname(from), spec), files);
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  const root = ctx.packages.get(name);
  if (root) {
    const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
    return sub ? (pick(`${root}/src/${sub}`, files) ?? pick(`${root}/${sub}`, files)) : (pick(`${root}/src`, files) ?? pick(root, files));
  }
  if (/^[@~]\//.test(spec)) return pick(spec.replace(/^[@~]\//, 'src/'), files);
  return pick(spec, files);
}
```

- [ ] **Paso 5: amplía `FileFacts` en `packages/city/src/analyze.ts`** — importa `import { docOf, symbolsOf } from './symbols';`, cambia la interfaz y la función:

```ts
export interface FileFacts {
  loc: number;
  imports: string[];
  /** Names the file defines (Fase 17). */
  symbols: string[];
  /** First descriptive comment (Fase 17). */
  doc?: string;
  /** `size:mtime`, used by the code index to skip unchanged files. */
  stamp: string;
}
```

y dentro de `fileFacts`, sustituye la línea `const facts = { loc: … }` por:

```ts
  const facts: FileFacts = {
    loc: countCode(text),
    imports: wantImports && IMPORT_EXT.has(extname(file)) ? importsOf(file, text) : [],
    symbols: symbolsOf(file, text),
    doc: docOf(file, text),
    stamp: key,
  };
```

Nota: la caché guarda los hechos de la primera lectura; si se pidió con `wantImports=false` y luego con `true` devolvería imports vacíos. Hoy todas las llamadas usan `true`; añade al principio de `fileFacts`, tras calcular `key`: `if (hit?.key === key && (hit.facts.imports.length || !wantImports || !IMPORT_EXT.has(extname(file)))) return hit.facts;` en lugar de la comprobación actual.

- [ ] **Paso 6: exports** — en `packages/city/src/index.ts`, cambia la línea de `./analyze` e incluye los módulos nuevos:

```ts
export { analyze, countCode, fileFacts, importsOf, resolveImport, isCode, type Dependency, type FileFacts, type ModuleStats } from './analyze';
export * from './symbols';
export * from './resolve-file';
```

- [ ] **Paso 7: tests**

Run: `pnpm --filter @hub/city test && pnpm --filter @hub/city typecheck`  
Expected: PASS (los tests existentes de la ciudad siguen en verde).

- [ ] **Paso 8: commit**

```bash
git add packages/city/src
git commit -m "feat(city): extract symbols, leading doc and file-level import targets

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 3: Ranking y lectura del índice en `@hub/context-hub`

**Archivos:**
- Crear: `packages/context-hub/src/rank.ts`, `packages/context-hub/src/code-index.ts`
- Modificar: `packages/context-hub/src/index.ts`
- Test: `packages/context-hub/src/code-index.test.ts`

**Interfaces:**
- Consume: tablas de la Tarea 1 (`code_files`, `code_edges`, `code_fts`), `tasks(module)`, `task_files(task_id, path)`.
- Produce:
  ```ts
  // rank.ts
  export interface RankNode { path: string; module: string | null; loc: number; churn30d: number; isEntry: boolean; isTest: boolean }
  export interface RankEdge { from: string; to: string; weight: number }
  export interface RankOptions { module?: string; seeds?: string[]; limit: number; includeTests?: boolean }
  export interface RankResult { path: string; score: number; outside: boolean }
  export function pageRank(paths: string[], edges: RankEdge[], personalization: Map<string, number>): Map<string, number>
  export function rankFiles(nodes: RankNode[], edges: RankEdge[], opts: RankOptions): RankResult[]
  // code-index.ts
  export interface IndexedFile extends RankNode { doc?: string; symbols: string[] }
  export interface RankedFile extends IndexedFile { score: number; outside: boolean }
  export interface RelatedFile { path: string; module: string | null; weight: number }
  export class CodeIndex {
    constructor(db: HubDb)
    status(): { files: number; edges: number; indexedAt?: string }
    moduleOfTask(taskId: string): string | undefined
    keyFiles(opts?: { module?: string; limit?: number; includeTests?: boolean }): RankedFile[]
    findFiles(query: string, opts?: { module?: string; limit?: number }): RankedFile[]
    relatedFiles(path: string, limit?: number): { file?: IndexedFile; imports: RelatedFile[]; importedBy: RelatedFile[] }
  }
  export function formatFileLine(f: Pick<RankedFile, 'path' | 'symbols' | 'doc'> & { outside?: boolean }, sep?: string): string
  export function keyFilesBlock(index: CodeIndex, module: string, editedInTask: string[]): { text: string; count: number } | undefined
  export const KEY_FILES_MAX = 12; export const KEY_FILES_MAX_CHARS = 1500;
  ```

- [ ] **Paso 1: test que falla** — `packages/context-hub/src/code-index.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { openDb, type HubDb } from '@hub/db';
import { CodeIndex, formatFileLine, keyFilesBlock } from './code-index';
import { pageRank, rankFiles, type RankNode } from './rank';

const node = (path: string, module: string | null, over: Partial<RankNode> = {}): RankNode => ({ path, module, loc: 10, churn30d: 0, isEntry: false, isTest: false, ...over });

describe('rank', () => {
  it('pageRank sends importance to what many files import', () => {
    const r = pageRank(['a', 'b', 'c'], [{ from: 'a', to: 'c', weight: 1 }, { from: 'b', to: 'c', weight: 1 }], new Map());
    expect(r.get('c')!).toBeGreaterThan(r.get('a')!);
    expect([...r.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(1, 5);
  });

  it('ranks inside the module, adds up to 3 central outside files and puts tests last', () => {
    const nodes = [
      node('core/a.ts', 'core'),
      node('core/b.ts', 'core'),
      node('core/index.ts', 'core', { isEntry: true }),
      node('core/a.test.ts', 'core', { isTest: true }),
      node('shared/types.ts', 'shared'),
      node('ui/x.ts', 'ui'),
    ];
    const edges = [
      { from: 'core/a.ts', to: 'shared/types.ts', weight: 3 },
      { from: 'core/b.ts', to: 'shared/types.ts', weight: 1 },
      { from: 'core/index.ts', to: 'core/a.ts', weight: 1 },
      { from: 'core/b.ts', to: 'core/a.ts', weight: 1 },
      { from: 'core/a.test.ts', to: 'core/a.ts', weight: 1 },
    ];
    const out = rankFiles(nodes, edges, { module: 'core', limit: 10 });
    expect(out.filter((r) => !r.outside)[0]!.path).toBe('core/a.ts');
    expect(out.find((r) => r.path === 'shared/types.ts')).toMatchObject({ outside: true });
    expect(out.some((r) => r.path === 'ui/x.ts')).toBe(false);
    expect(out.at(-1)!.path).toBe('core/a.test.ts');
    expect(rankFiles(nodes, edges, { module: 'core', limit: 10, seeds: ['core/b.ts'] }).findIndex((r) => r.path === 'core/b.ts')).toBeLessThan(
      out.findIndex((r) => r.path === 'core/b.ts'),
    );
  });
});

function seed(db: HubDb) {
  const ins = db.prepare(
    `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
     VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?, ?, '1:1', '2026-12-17T10:00:00Z')`,
  );
  ins.run('packages/core/src/orchestrator.ts', 'packages core src orchestrator ts', 'core', 900, 0, 'Coordinates tasks and runs', 'Orchestrator startRun', 'orchestrator start run startrun');
  ins.run('packages/core/src/prompt-library.ts', 'packages core src prompt library ts', 'core', 300, 0, 'Library of reusable prompts and rules', 'PromptLibrary', 'promptlibrary prompt library');
  ins.run('packages/core/src/index.ts', 'packages core src index ts', 'core', 5, 1, null, '', '');
  ins.run('packages/shared/src/types.ts', 'packages shared src types ts', 'shared', 600, 0, 'Shared protocol types', 'Task Rule', 'task rule');
  const e = db.prepare('INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, ?)');
  e.run('packages/core/src/index.ts', 'packages/core/src/orchestrator.ts', 1);
  e.run('packages/core/src/orchestrator.ts', 'packages/core/src/prompt-library.ts', 2);
  e.run('packages/core/src/orchestrator.ts', 'packages/shared/src/types.ts', 4);
  e.run('packages/core/src/prompt-library.ts', 'packages/shared/src/types.ts', 1);
  db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('t1', 'p', 'x', 'todo', 'core', 'now', 'now')`).run();
}

describe('CodeIndex', () => {
  it('reports status and the task module', () => {
    const db = openDb(':memory:');
    const idx = new CodeIndex(db);
    expect(idx.status()).toEqual({ files: 0, edges: 0, indexedAt: undefined });
    seed(db);
    expect(idx.status()).toEqual({ files: 4, edges: 4, indexedAt: '2026-12-17T10:00:00Z' });
    expect(idx.moduleOfTask('t1')).toBe('core');
    expect(idx.moduleOfTask('nope')).toBeUndefined();
  });

  it('keyFiles ranks the building and caches until the index changes', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    const first = idx.keyFiles({ module: 'core' });
    expect(first.map((f) => f.path)).toContain('packages/core/src/prompt-library.ts');
    expect(first.find((f) => f.path === 'packages/shared/src/types.ts')?.outside).toBe(true);
    db.prepare(`UPDATE code_files SET indexed_at = '2026-12-17T11:00:00Z', loc = 1 WHERE path = 'packages/core/src/orchestrator.ts'`).run();
    expect(idx.keyFiles({ module: 'core' }).find((f) => f.path === 'packages/core/src/orchestrator.ts')!.loc).toBe(1);
  });

  it('findFiles matches path words, camelCase parts and doc without accents, AND then OR', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    expect(idx.findFiles('Librárý')[0]?.path).toBe('packages/core/src/prompt-library.ts'); // accents never block a prefix match
    expect(idx.findFiles('librerias reusables')).toEqual([]); // the tokenizer strips accents, it does not translate
    expect(idx.findFiles('prompt library')[0]?.path).toBe('packages/core/src/prompt-library.ts');
    expect(idx.findFiles('startRun')[0]?.path).toBe('packages/core/src/orchestrator.ts');
    expect(idx.findFiles('orchestrator zzz')[0]?.path).toBe('packages/core/src/orchestrator.ts');
    expect(idx.findFiles('types', { module: 'core' })).toEqual([]);
    expect(idx.findFiles('   ')).toEqual([]);
  });

  it('relatedFiles lists imports and importers with their buildings', () => {
    const db = openDb(':memory:');
    seed(db);
    const r = new CodeIndex(db).relatedFiles('packages/core/src/orchestrator.ts');
    expect(r.file?.module).toBe('core');
    expect(r.imports.map((x) => x.path)).toEqual(['packages/shared/src/types.ts', 'packages/core/src/prompt-library.ts']);
    expect(r.importedBy).toEqual([{ path: 'packages/core/src/index.ts', module: 'core', weight: 1 }]);
    expect(new CodeIndex(db).relatedFiles('missing.ts').file).toBeUndefined();
  });

  it('keyFilesBlock puts files edited in the task first and respects the character cap', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    const block = keyFilesBlock(idx, 'core', ['packages/core/src/index.ts'])!;
    const lines = block.text.split('\n');
    expect(lines[0]).toBe('## Archivos clave del edificio «core»');
    expect(lines[2]).toBe('- packages/core/src/index.ts (ya editado en esta tarea)');
    expect(lines.at(-1)).toBe('Para más: key_files, find_files("…"), related_files("ruta").');
    expect(block.text.length).toBeLessThanOrEqual(1500);
    expect(block.count).toBeGreaterThanOrEqual(3);
    expect(keyFilesBlock(idx, 'nada', [])).toBeUndefined();
  });

  it('formatFileLine shows up to 4 symbols and a 90-char doc', () => {
    expect(formatFileLine({ path: 'a.ts', symbols: ['A', 'B', 'C', 'D', 'E'], doc: 'x'.repeat(120), outside: true })).toBe(
      `a.ts (fuera del edificio) · A, B, C, D · ${'x'.repeat(89)}…`,
    );
    expect(formatFileLine({ path: 'b.ts', symbols: [], doc: undefined })).toBe('b.ts');
  });
});
```

- [ ] **Paso 2: ejecútalo y comprueba que falla**

Run: `pnpm --filter @hub/context-hub test -- code-index`  
Expected: FAIL (`Cannot find module './code-index'`).

- [ ] **Paso 3: implementa `packages/context-hub/src/rank.ts`**

```ts
export interface RankNode {
  path: string;
  module: string | null;
  loc: number;
  churn30d: number;
  isEntry: boolean;
  isTest: boolean;
}
export interface RankEdge {
  from: string;
  to: string;
  weight: number;
}
export interface RankOptions {
  /** Building to rank; omitted = whole repo. */
  module?: string;
  /** Files touched by earlier tasks of the building (personalization weight 2). */
  seeds?: string[];
  limit: number;
  includeTests?: boolean;
}
export interface RankResult {
  path: string;
  score: number;
  outside: boolean;
}

const DAMPING = 0.85;
const MAX_ITER = 30;
const TOL = 1e-6;
const MAX_OUTSIDE = 3;

/** Personalized PageRank over `from → to` edges (a file passes importance to what it imports). */
export function pageRank(paths: string[], edges: RankEdge[], personalization: Map<string, number>): Map<string, number> {
  const n = paths.length;
  if (!n) return new Map();
  const idx = new Map(paths.map((p, i) => [p, i]));
  const out: { to: number; w: number }[][] = paths.map(() => []);
  const outW = new Float64Array(n);
  for (const e of edges) {
    const a = idx.get(e.from);
    const b = idx.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    out[a]!.push({ to: b, w: e.weight });
    outW[a]! += e.weight;
  }
  const p = new Float64Array(n);
  let pSum = 0;
  for (const [path, w] of personalization) {
    const i = idx.get(path);
    if (i !== undefined && w > 0) (p[i]! += w), (pSum += w);
  }
  if (pSum === 0) p.fill(1 / n);
  else for (let i = 0; i < n; i++) p[i]! /= pSum;
  let r = Float64Array.from(p);
  for (let iter = 0; iter < MAX_ITER; iter++) {
    const next = new Float64Array(n);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      if (outW[i] === 0) dangling += r[i]!;
      else for (const { to, w } of out[i]!) next[to]! += (DAMPING * r[i]! * w) / outW[i]!;
    }
    let diff = 0;
    for (let i = 0; i < n; i++) {
      next[i]! += (1 - DAMPING) * p[i]! + DAMPING * dangling * p[i]!;
      diff += Math.abs(next[i]! - r[i]!);
    }
    r = next;
    if (diff < TOL) break;
  }
  return new Map(paths.map((path, i) => [path, r[i]!]));
}

/** Key files of a building (or of the repo): PageRank × churn × entry bonus, tests last, ≤ 3 central outsiders. */
export function rankFiles(nodes: RankNode[], edges: RankEdge[], opts: RankOptions): RankResult[] {
  const pers = new Map<string, number>();
  if (opts.module !== undefined) for (const n of nodes) if (n.module === opts.module) pers.set(n.path, 1);
  for (const s of opts.seeds ?? []) if (pers.has(s) || opts.module === undefined) pers.set(s, 2);
  if (opts.module !== undefined && !pers.size) return [];
  const pr = pageRank(nodes.map((n) => n.path), edges, pers);
  const scored = nodes.map((n) => ({
    n,
    score: (pr.get(n.path) ?? 0) * (1 + Math.log1p(n.churn30d) / 4) * (n.isEntry ? 1.5 : 1),
  }));
  const order = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    Number(a.n.isTest) - Number(b.n.isTest) || b.score - a.score || b.n.loc - a.n.loc || a.n.path.localeCompare(b.n.path);
  const usable = scored.filter((s) => opts.includeTests || !s.n.isTest || opts.module !== undefined);
  if (opts.module === undefined) return usable.sort(order).slice(0, opts.limit).map((s) => ({ path: s.n.path, score: s.score, outside: false }));
  const inside = usable.filter((s) => s.n.module === opts.module);
  const scores = inside.filter((s) => !s.n.isTest).map((s) => s.score).sort((a, b) => a - b);
  const median = scores.length ? scores[Math.floor((scores.length - 1) / 2)]! : 0;
  const outside = usable
    .filter((s) => s.n.module !== opts.module && !s.n.isTest && s.score > median)
    .sort(order)
    .slice(0, MAX_OUTSIDE);
  return [...inside.map((s) => ({ ...s, outside: false })), ...outside.map((s) => ({ ...s, outside: true }))]
    .sort(order)
    .slice(0, opts.limit)
    .map((s) => ({ path: s.n.path, score: s.score, outside: s.outside }));
}
```

- [ ] **Paso 4: implementa `packages/context-hub/src/code-index.ts`**

```ts
import type { HubDb } from '@hub/db';
import { rankFiles, type RankEdge, type RankNode } from './rank';

export interface IndexedFile extends RankNode {
  doc?: string;
  symbols: string[];
}
export interface RankedFile extends IndexedFile {
  score: number;
  outside: boolean;
}
export interface RelatedFile {
  path: string;
  module: string | null;
  weight: number;
}

export const KEY_FILES_MAX = 12;
export const KEY_FILES_MAX_CHARS = 1500;
const clampLimit = (v: number | undefined, def: number) => Math.min(Math.max(Math.trunc(v ?? def), 1), 50);

interface Row {
  path: string;
  module: string | null;
  loc: number;
  churn30d: number;
  is_entry: number;
  is_test: number;
  doc: string | null;
  symbols: string;
}
const toFile = (r: Row): IndexedFile => ({
  path: r.path,
  module: r.module,
  loc: r.loc,
  churn30d: r.churn30d,
  isEntry: !!r.is_entry,
  isTest: !!r.is_test,
  doc: r.doc ?? undefined,
  symbols: r.symbols ? r.symbols.split(' ') : [],
});

/** Read side of the code index (Fase 17): shared by the core (injection) and the Context Hub MCP tools. */
export class CodeIndex {
  private stamp = '';
  private files = new Map<string, IndexedFile>();
  private edges: RankEdge[] = [];
  private rankCache = new Map<string, RankedFile[]>();

  constructor(private readonly db: HubDb) {}

  status(): { files: number; edges: number; indexedAt?: string } {
    const f = this.db.prepare('SELECT COUNT(*) AS n, MAX(indexed_at) AS at FROM code_files').get() as { n: number; at: string | null };
    const e = this.db.prepare('SELECT COUNT(*) AS n FROM code_edges').get() as { n: number };
    return { files: f.n, edges: e.n, indexedAt: f.at ?? undefined };
  }

  moduleOfTask(taskId: string): string | undefined {
    return ((this.db.prepare('SELECT module FROM tasks WHERE id = ?').get(taskId) as { module: string | null } | undefined)?.module) ?? undefined;
  }

  /** Reloads files/edges when the index or the task history changed (cheap aggregate check per call). */
  private load(): void {
    const s = this.db
      .prepare(`SELECT (SELECT COUNT(*) || ':' || IFNULL(MAX(indexed_at), '') FROM code_files) || '|' || (SELECT COUNT(*) FROM code_edges) || '|' || (SELECT COUNT(*) FROM task_files) AS s`)
      .get() as { s: string };
    if (s.s === this.stamp) return;
    this.stamp = s.s;
    this.rankCache.clear();
    this.files = new Map(
      (this.db.prepare('SELECT path, module, loc, churn30d, is_entry, is_test, doc, symbols FROM code_files').all() as unknown as Row[]).map((r) => [r.path, toFile(r)]),
    );
    this.edges = (this.db.prepare('SELECT from_path AS "from", to_path AS "to", weight FROM code_edges').all() as unknown as RankEdge[]);
  }

  private seedsFor(module: string): string[] {
    return (
      this.db
        .prepare('SELECT DISTINCT tf.path FROM task_files tf JOIN tasks t ON t.id = tf.task_id WHERE t.module = ?')
        .all(module) as { path: string }[]
    ).map((r) => r.path);
  }

  private ranked(module: string | undefined, includeTests: boolean): RankedFile[] {
    this.load();
    const key = `${module ?? '*'}|${includeTests}`;
    const hit = this.rankCache.get(key);
    if (hit) return hit;
    const res = rankFiles([...this.files.values()], this.edges, {
      module,
      seeds: module === undefined ? [] : this.seedsFor(module),
      limit: 50,
      includeTests,
    }).map((r) => ({ ...this.files.get(r.path)!, score: r.score, outside: r.outside }));
    this.rankCache.set(key, res);
    return res;
  }

  keyFiles(opts: { module?: string; limit?: number; includeTests?: boolean } = {}): RankedFile[] {
    return this.ranked(opts.module, !!opts.includeTests).slice(0, clampLimit(opts.limit, 15));
  }

  findFiles(query: string, opts: { module?: string; limit?: number } = {}): RankedFile[] {
    const terms = query
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    if (!terms.length) return [];
    this.load();
    const limit = clampLimit(opts.limit, 10);
    const global = new Map(this.ranked(undefined, true).map((r, i, all) => [r.path, all.length ? 1 - i / all.length : 0]));
    const run = (joiner: string) =>
      this.db
        .prepare(
          `SELECT f.path, -bm25(code_fts) AS s FROM code_fts JOIN code_files f ON f.id = code_fts.rowid
           WHERE code_fts MATCH ? ${opts.module ? 'AND f.module = ?' : ''} ORDER BY bm25(code_fts) LIMIT 200`,
        )
        .all(...[terms.map((t) => `"${t}"*`).join(joiner), ...(opts.module ? [opts.module] : [])]) as { path: string; s: number }[];
    let rows = run(' AND ');
    if (!rows.length && terms.length > 1) rows = run(' OR ');
    if (!rows.length) return [];
    const max = Math.max(...rows.map((r) => r.s), 1e-9);
    return rows
      .map((r) => ({ r, score: 0.7 * (r.s / max) + 0.3 * (global.get(r.path) ?? 0) }))
      .sort((a, b) => b.score - a.score || a.r.path.localeCompare(b.r.path))
      .slice(0, limit)
      .flatMap(({ r, score }) => {
        const f = this.files.get(r.path);
        return f ? [{ ...f, score, outside: false }] : [];
      });
  }

  relatedFiles(path: string, limit?: number): { file?: IndexedFile; imports: RelatedFile[]; importedBy: RelatedFile[] } {
    this.load();
    const file = this.files.get(path);
    if (!file) return { imports: [], importedBy: [] };
    const n = clampLimit(limit, 15);
    const rank = new Map(this.ranked(undefined, true).map((r, i) => [r.path, i]));
    const rel = (p: string, weight: number): RelatedFile => ({ path: p, module: this.files.get(p)?.module ?? null, weight });
    const sort = (a: RelatedFile, b: RelatedFile) => b.weight - a.weight || (rank.get(a.path) ?? 1e9) - (rank.get(b.path) ?? 1e9);
    return {
      file,
      imports: this.edges.filter((e) => e.from === path).map((e) => rel(e.to, e.weight)).sort(sort).slice(0, n),
      importedBy: this.edges.filter((e) => e.to === path).map((e) => rel(e.from, e.weight)).sort(sort).slice(0, n),
    };
  }
}

/** One compact line per file: path · first 4 symbols · doc (90 chars). */
export function formatFileLine(f: Pick<RankedFile, 'path' | 'symbols' | 'doc'> & { outside?: boolean }, sep = ' · '): string {
  const parts = [f.outside ? `${f.path} (fuera del edificio)` : f.path];
  if (f.symbols.length) parts.push(f.symbols.slice(0, 4).join(', '));
  if (f.doc) parts.push(f.doc.length > 90 ? `${f.doc.slice(0, 89)}…` : f.doc);
  return parts.join(sep);
}

/** `## Archivos clave del edificio «X»` block for systemAppend (Fase 17 §6), or undefined when the building has no indexed files. */
export function keyFilesBlock(index: CodeIndex, module: string, editedInTask: string[]): { text: string; count: number } | undefined {
  const ranked = index.keyFiles({ module, limit: 50 });
  if (!ranked.some((f) => !f.outside)) return undefined;
  const edited = new Set(editedInTask);
  const head = [`## Archivos clave del edificio «${module}»`, 'Ordenados por importancia según el grafo de imports y el historial de tareas.'];
  const tail = 'Para más: key_files, find_files("…"), related_files("ruta").';
  const lines = [
    ...editedInTask.map((p) => `- ${p} (ya editado en esta tarea)`),
    ...ranked
      .filter((f) => !edited.has(f.path))
      .map((f) => {
        const rest = formatFileLine({ ...f, path: '' }).replace(/^ · /, '');
        return `- ${f.outside ? `${f.path} (fuera del edificio)` : f.path}${rest ? ` — ${rest}` : ''}`;
      }),
  ].slice(0, KEY_FILES_MAX);
  const body: string[] = [];
  let size = head.join('\n').length + tail.length + 2;
  for (const l of lines) {
    if (size + l.length + 1 > KEY_FILES_MAX_CHARS) break;
    body.push(l);
    size += l.length + 1;
  }
  return { text: [...head, ...body, tail].join('\n'), count: body.length };
}
```

En el bloque la ruta se separa con ` — ` de lo demás, y símbolos y comentario con ` · ` (spec §6); por eso `formatFileLine` se llama con `path: ''` y se le quita el separador inicial.

- [ ] **Paso 5: exports** — en `packages/context-hub/src/index.ts` añade:

```ts
export * from './rank';
export * from './code-index';
```

- [ ] **Paso 6: tests**

Run: `pnpm --filter @hub/context-hub test && pnpm --filter @hub/context-hub typecheck`  
Expected: PASS.

- [ ] **Paso 7: commit**

```bash
git add packages/context-hub/src/rank.ts packages/context-hub/src/code-index.ts packages/context-hub/src/code-index.test.ts packages/context-hub/src/index.ts
git commit -m "feat(context-hub): add code index reader with personalized PageRank ranking

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: `CodeIndexService` en el core (escritura incremental, estado, comandos)

**Archivos:**
- Crear: `packages/core/src/code-index-service.ts`
- Modificar: `packages/core/src/city.ts` (gancho y getter), `packages/core/src/orchestrator.ts` (construcción ~línea 246, `snapshot()` ~línea 839, `handle()` ~línea 557)
- Test: `packages/core/src/code-index-service.test.ts`

**Interfaces:**
- Consume: `fileFacts`, `isCode`, `isTestFile`, `packageNames`, `psr4Prefixes`, `splitTerms`, `resolveImportFile` (`@hub/city`, Tarea 2); `CodeIndex`, `keyFilesBlock` (`@hub/context-hub`, Tarea 3).
- Produce:
  ```ts
  export interface CodeIndexInput { files: string[]; churn: Map<string, number>; roots: string[]; moduleFor: (path: string) => string | undefined }
  export class CodeIndexService {
    constructor(db: HubDb, repoPath: string, emit: (s: CodeIndexStatus) => void)
    readonly index: CodeIndex
    sync(input: CodeIndexInput): Promise<{ written: number; removed: number }>
    status(): CodeIndexStatus
    control(): boolean
    setControl(enabled: boolean): void
    blockFor(module: string | undefined, taskId: string): { text: string; count: number } | undefined
  }
  // CityService gana: onComputed?: () => Promise<void> | void; get churn(): Map<string, number>
  ```

- [ ] **Paso 1: test que falla** — `packages/core/src/code-index-service.test.ts`:

```ts
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import type { CodeIndexStatus } from '@hub/shared';
import { CodeIndexService } from './code-index-service';
import { gitRepo } from './test-helpers';

function setup() {
  const repo = gitRepo();
  writeFileSync(join(repo, 'src', 'pagos', 'index.ts'), "/** Payments entry. */\nimport { total } from './calc';\nimport { fmt } from '../reportes';\nexport function pay() {}\n");
  writeFileSync(join(repo, 'src', 'pagos', 'calc.ts'), 'export const total = 1;\n');
  writeFileSync(join(repo, 'src', 'reportes', 'index.ts'), '// Report helpers\nexport const fmt = 2;\n');
  const db = openDb(':memory:');
  const statuses: CodeIndexStatus[] = [];
  const svc = new CodeIndexService(db, repo, (s) => statuses.push(s));
  const files = ['src/pagos/index.ts', 'src/pagos/calc.ts', 'src/reportes/index.ts', 'CONTEXT.md'];
  const input = {
    files,
    churn: new Map([['src/pagos/calc.ts', 3]]),
    roots: ['src/pagos', 'src/reportes'],
    moduleFor: (p: string) => (p.startsWith('src/pagos') ? 'pagos' : p.startsWith('src/reportes') ? 'reportes' : undefined),
  };
  return { repo, db, svc, statuses, input };
}

describe('CodeIndexService', () => {
  it('indexes code files with module, symbols, doc, entry flag and file-level edges', async () => {
    const { db, svc, statuses, input } = setup();
    expect(await svc.sync(input)).toEqual({ written: 3, removed: 0 });
    const row = db.prepare('SELECT module, is_entry, doc, symbols FROM code_files WHERE path = ?').get('src/pagos/index.ts');
    expect(row).toEqual({ module: 'pagos', is_entry: 1, doc: 'Payments entry.', symbols: 'pay' });
    expect(db.prepare('SELECT churn30d FROM code_files WHERE path = ?').get('src/pagos/calc.ts')).toEqual({ churn30d: 3 });
    expect(db.prepare('SELECT from_path, to_path, weight FROM code_edges ORDER BY to_path').all()).toEqual([
      { from_path: 'src/pagos/index.ts', to_path: 'src/pagos/calc.ts', weight: 1 },
      { from_path: 'src/pagos/index.ts', to_path: 'src/reportes/index.ts', weight: 1 },
    ]);
    expect(statuses.map((s) => s.state)).toEqual(['indexing', 'idle']);
    expect(svc.status()).toMatchObject({ files: 3, edges: 2, state: 'idle', control: false });
  });

  it('rewrites only changed files and removes deleted ones in one pass', async () => {
    const { repo, db, svc, input } = setup();
    await svc.sync(input);
    await new Promise((r) => setTimeout(r, 5));
    writeFileSync(join(repo, 'src', 'pagos', 'calc.ts'), 'export const total = 1;\nexport const tax = 2;\n');
    rmSync(join(repo, 'src', 'reportes', 'index.ts'));
    const res = await svc.sync({ ...input, files: input.files.filter((f) => f !== 'src/reportes/index.ts') });
    expect(res).toEqual({ written: 1, removed: 1 });
    expect(db.prepare('SELECT symbols FROM code_files WHERE path = ?').get('src/pagos/calc.ts')).toEqual({ symbols: 'total tax' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM code_edges WHERE to_path = ?').get('src/reportes/index.ts')).toEqual({ n: 0 });
  });

  it('builds the key-files block for a task unless control mode is on', async () => {
    const { db, svc, input } = setup();
    await svc.sync(input);
    db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('t1', 'p', 'x', 'todo', 'pagos', 'now', 'now')`).run();
    expect(svc.blockFor('pagos', 't1')?.text).toContain('## Archivos clave del edificio «pagos»');
    expect(svc.blockFor(undefined, 't1')).toBeUndefined();
    svc.setControl(true);
    expect(svc.control()).toBe(true);
    expect(svc.blockFor('pagos', 't1')).toBeUndefined();
  });

  it('reports an error state instead of throwing', async () => {
    const { svc, statuses, input } = setup();
    const bad = { ...input, moduleFor: () => { throw new Error('boom'); } };
    await expect(svc.sync(bad)).resolves.toEqual({ written: 0, removed: 0 });
    expect(statuses.at(-1)).toMatchObject({ state: 'error', error: 'boom' });
  });
});
```

- [ ] **Paso 2: ejecútalo y comprueba que falla**

Run: `pnpm --filter @hub/core test -- code-index-service`  
Expected: FAIL (`Cannot find module './code-index-service'`).

- [ ] **Paso 3: implementa `packages/core/src/code-index-service.ts`**

```ts
import { basename } from 'node:path';
import { fileFacts, isCode, isTestFile, packageNames, psr4Prefixes, resolveImportFile, splitTerms } from '@hub/city';
import { CodeIndex, keyFilesBlock } from '@hub/context-hub';
import { now, type HubDb } from '@hub/db';
import type { CodeIndexStatus } from '@hub/shared';

export interface CodeIndexInput {
  files: string[];
  churn: Map<string, number>;
  /** Module roots of the top-level city (for workspace package names). */
  roots: string[];
  moduleFor: (path: string) => string | undefined;
}

const CONTROL_KEY = 'codeGraph.control';
const ENTRY = /^(index|main|app|mod|__init__|server|cli)\.[a-z]+$/i;

/**
 * Write side of the code index (Plan 5, Fase 17): after every top-level city pass,
 * stores only new/changed/deleted files and their outgoing import edges in one transaction.
 */
export class CodeIndexService {
  readonly index: CodeIndex;
  private state: CodeIndexStatus['state'] = 'idle';
  private error?: string;

  constructor(
    private readonly db: HubDb,
    private readonly repoPath: string,
    private readonly emit: (s: CodeIndexStatus) => void,
  ) {
    this.index = new CodeIndex(db);
  }

  control(): boolean {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(CONTROL_KEY) as { value: string } | undefined)?.value === '1';
  }

  setControl(enabled: boolean): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(CONTROL_KEY, enabled ? '1' : '0');
    this.emit(this.status());
  }

  status(): CodeIndexStatus {
    return { ...this.index.status(), state: this.state, ...(this.error ? { error: this.error } : {}), control: this.control() };
  }

  async sync(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
    this.state = 'indexing';
    this.error = undefined;
    this.emit(this.status());
    try {
      const res = await this.write(input);
      this.state = 'idle';
      return res;
    } catch (err) {
      this.state = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      console.warn(`[code-index] ${this.error}`);
      return { written: 0, removed: 0 };
    } finally {
      this.emit(this.status());
    }
  }

  private async write(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
    const code = input.files.filter(isCode);
    const fileSet = new Set(input.files);
    const stored = new Map(
      (this.db.prepare('SELECT path, stamp, module, churn30d FROM code_files').all() as { path: string; stamp: string; module: string | null; churn30d: number }[]).map(
        (r) => [r.path, r],
      ),
    );
    const ctx = { files: fileSet, packages: packageNames(this.repoPath, input.roots), psr4: psr4Prefixes(this.repoPath) };
    const changed: { path: string; facts: NonNullable<Awaited<ReturnType<typeof fileFacts>>>; module: string | null; churn: number }[] = [];
    const seen = new Set<string>();
    for (const path of code) {
      const facts = await fileFacts(this.repoPath, path, true);
      if (!facts) continue;
      seen.add(path);
      const module = input.moduleFor(path) ?? null;
      const churn = input.churn.get(path) ?? 0;
      const old = stored.get(path);
      if (old && old.stamp === facts.stamp && old.module === module && old.churn30d === churn) continue;
      changed.push({ path, facts, module, churn });
    }
    const removed = [...stored.keys()].filter((p) => !seen.has(p));
    if (!changed.length && !removed.length) return { written: 0, removed: 0 };

    const at = now();
    const upsert = this.db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET path_terms = excluded.path_terms, module = excluded.module, loc = excluded.loc,
         churn30d = excluded.churn30d, is_entry = excluded.is_entry, is_test = excluded.is_test, doc = excluded.doc,
         symbols = excluded.symbols, symbol_terms = excluded.symbol_terms, stamp = excluded.stamp, indexed_at = excluded.indexed_at`,
    );
    const dropEdgesFrom = this.db.prepare('DELETE FROM code_edges WHERE from_path = ?');
    const dropEdgesTo = this.db.prepare('DELETE FROM code_edges WHERE to_path = ?');
    const dropFile = this.db.prepare('DELETE FROM code_files WHERE path = ?');
    const addEdge = this.db.prepare(
      'INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, 1) ON CONFLICT(from_path, to_path) DO UPDATE SET weight = weight + 1',
    );
    this.db.exec('BEGIN');
    try {
      for (const p of removed) {
        dropEdgesFrom.run(p);
        dropEdgesTo.run(p);
        dropFile.run(p);
      }
      for (const c of changed) {
        const symbols = c.facts.symbols.join(' ');
        upsert.run(
          c.path,
          splitTerms(c.path),
          c.module,
          c.facts.loc,
          c.churn,
          ENTRY.test(basename(c.path)) ? 1 : 0,
          isTestFile(c.path) ? 1 : 0,
          c.facts.doc ?? null,
          symbols,
          splitTerms(symbols),
          c.facts.stamp,
          at,
        );
        dropEdgesFrom.run(c.path);
        for (const spec of c.facts.imports) {
          const target = resolveImportFile(c.path, spec, ctx);
          if (target && target !== c.path) addEdge.run(c.path, target);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { written: changed.length, removed: removed.length };
  }

  /** Key-files block for a run, or undefined (no module, control mode, empty building, or any read error). */
  blockFor(module: string | undefined, taskId: string): { text: string; count: number } | undefined {
    if (!module || this.control()) return undefined;
    try {
      const edited = (this.db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
      return keyFilesBlock(this.index, module, edited);
    } catch (err) {
      console.warn(`[code-index] ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }
}
```

Nota: `isTestFile` está exportado desde `@hub/city` (`export * from './languages'`). Si `fileFacts` devuelve `undefined` para un archivo (binario, > 1 MB, borrado), no entra en `seen` y se elimina del índice si estaba.

- [ ] **Paso 4: gancho en `CityService`** (`packages/core/src/city.ts`): añade el campo público y el getter, y llama al gancho al final de `compute()` (tras `this.locSource = city.locSource;`):

```ts
  /** Called after every top-level pass (Fase 17: the code index syncs here). Errors are swallowed by the caller. */
  onComputed?: () => Promise<void> | void;

  get churn(): Map<string, number> {
    return this.lastChurn;
  }
```

```ts
    await this.onComputed?.();
```

- [ ] **Paso 5: cableado en el orquestador** (`packages/core/src/orchestrator.ts`):
  1. Importa `import { CodeIndexService } from './code-index-service';` y añade el campo `readonly codeIndex: CodeIndexService;`.
  2. Justo después de crear `this.city = new CityService(...)`:

```ts
    this.codeIndex = new CodeIndexService(cfg.db, cfg.repoPath, (status) => this.emit({ t: 'codeIndex.updated', status }));
    this.city.onComputed = () =>
      this.codeIndex
        .sync({ files: this.city.lastFiles, churn: this.city.churn, roots: this.city.roots, moduleFor: (p) => this.city.moduleFor(p) })
        .then(() => undefined);
```

  3. En `snapshot()`, tras `prompts: …`: `codeIndex: this.codeIndex.status(),`
  4. En `handle()`, junto a `case 'settings.update':`:

```ts
        case 'codeGraph.reindex':
          this.cfg.db.prepare('DELETE FROM code_edges').run();
          this.cfg.db.prepare('DELETE FROM code_files').run();
          await this.refreshCity();
          break;
        case 'codeGraph.setControl':
          this.codeIndex.setControl(cmd.enabled);
          break;
```

- [ ] **Paso 6: tests**

Run: `pnpm --filter @hub/core test -- code-index-service city && pnpm --filter @hub/core typecheck`  
Expected: PASS.

- [ ] **Paso 7: commit**

```bash
git add packages/core/src/code-index-service.ts packages/core/src/code-index-service.test.ts packages/core/src/city.ts packages/core/src/orchestrator.ts
git commit -m "feat(core): add incremental CodeIndexService synced after each city pass

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: Edificio de la tarea al crearla

Sin esto la primera ejecución de una tarea nunca recibe archivos clave: hoy `tasks.module` solo se rellena cuando un agente ya editó archivos (ver spec §11).

**Archivos:**
- Crear: `packages/core/src/task-module.ts`
- Modificar: `packages/core/src/orchestrator.ts` (`createTask` ~línea 919 y `case 'task.create'` ~línea 513), `apps/desktop/src/screens/MapScreen.tsx` (~línea 369)
- Test: `packages/core/src/task-module.test.ts`

**Interfaces:**
- Produce:
  ```ts
  export function inferTaskModule(text: string, modules: string[], moduleFor: (path: string) => string | undefined): string | undefined
  // createTask opts gana: module?: string
  ```

- [ ] **Paso 1: test que falla** — `packages/core/src/task-module.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { inferTaskModule } from './task-module';

const modules = ['core', 'desktop', 'Pagos'];
const moduleFor = (p: string) => (p.startsWith('packages/core/') ? 'core' : p.startsWith('apps/desktop/') ? 'desktop' : undefined);

describe('inferTaskModule', () => {
  it('reads the "Módulo:" line written by the city card (first segment of a drill-down scope)', () => {
    expect(inferTaskModule('Arreglar algo\nMódulo: desktop/Componentes\nRutas: apps/desktop/src', modules, moduleFor)).toBe('desktop');
  });

  it('uses the building most mentioned file paths belong to', () => {
    expect(inferTaskModule('Ver packages/core/src/a.ts y packages/core/src/b.ts, y apps/desktop/x.tsx', modules, moduleFor)).toBe('core');
  });

  it('falls back to exactly one building name mentioned as a word, case and accent insensitive', () => {
    expect(inferTaskModule('Refactor del módulo pagos', modules, moduleFor)).toBe('Pagos');
    expect(inferTaskModule('core y desktop', modules, moduleFor)).toBeUndefined();
    expect(inferTaskModule('nada que ver', modules, moduleFor)).toBeUndefined();
  });
});
```

- [ ] **Paso 2: ejecútalo y comprueba que falla**

Run: `pnpm --filter @hub/core test -- task-module`  
Expected: FAIL.

- [ ] **Paso 3: implementa `packages/core/src/task-module.ts`**

```ts
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const PATH = /(?:^|[\s(`'"])((?:[\w.@-]+\/)+[\w.@-]+)/g;

/** Building a new task is about (Fase 17): explicit "Módulo:" line, then file paths, then a single building name. */
export function inferTaskModule(text: string, modules: string[], moduleFor: (path: string) => string | undefined): string | undefined {
  const line = /^Módulo:\s*([^\n/]+)/m.exec(text)?.[1]?.trim();
  if (line) {
    const hit = modules.find((m) => fold(m) === fold(line));
    if (hit) return hit;
  }
  const counts = new Map<string, number>();
  for (const m of text.matchAll(PATH)) {
    const mod = moduleFor(m[1]!.replace(/^\.\//, ''));
    if (mod) counts.set(mod, (counts.get(mod) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1]);
  if (best.length && (best.length === 1 || best[0]![1] > best[1]![1])) return best[0]![0];
  const folded = fold(text);
  const named = modules.filter((m) => new RegExp(`(^|[^\\p{L}\\p{N}])${fold(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(folded));
  return named.length === 1 ? named[0] : undefined;
}
```

- [ ] **Paso 4: úsalo al crear** — en `createTask` añade `module?: string` al tipo de `opts` y, tras `this.repo.updateTask(id, { level: … })`:

```ts
    const module = opts.module?.trim() || inferTaskModule([title, description].filter(Boolean).join('\n'), this.moduleNames(), (p) => this.city.moduleFor(p));
    if (module) this.repo.updateTask(id, { module });
```

(importa `inferTaskModule` de `./task-module`). En `case 'task.create':` pasa `module: cmd.module` dentro de las opciones.

- [ ] **Paso 5: el mapa envía el edificio** — en `apps/desktop/src/screens/MapScreen.tsx`, en el `onSubmit` de la creación rápida:

```tsx
                send({ c: 'task.create', title, description: desc, module: cityScope[0] ?? b.module });
```

- [ ] **Paso 6: tests**

Run: `pnpm --filter @hub/core test && pnpm typecheck`  
Expected: PASS.

- [ ] **Paso 7: commit**

```bash
git add packages/core/src/task-module.ts packages/core/src/task-module.test.ts packages/core/src/orchestrator.ts apps/desktop/src/screens/MapScreen.tsx
git commit -m "feat(core,desktop): assign a building to tasks at creation

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 6: Inyección de archivos clave y métricas por ejecución

**Archivos:**
- Crear: `packages/core/src/run-metrics.ts`
- Modificar: `packages/core/src/orchestrator.ts` (`ActiveRun` ~línea 150, `startRun` ~línea 1046-1068, `consume` tras `finishRun` ~línea 1312, `onAdapterEvent` casos `tool` y `file_changed` ~línea 1367, `handle()`)
- Test: `packages/core/src/run-metrics.test.ts`, `packages/core/src/code-graph.test.ts`

**Interfaces:**
- Consume: `CodeIndexService.blockFor` (Tarea 4).
- Produce:
  ```ts
  export type ToolCategory = 'explore' | 'edit' | 'graph' | 'other';
  export function classifyTool(name: string, input: unknown): ToolCategory
  export class RunMetricsTracker {
    constructor(init: { graphInjected: boolean; graphFiles: number })
    onTool(name: string, input: unknown): void
    onEdit(): void
    row(): { graphInjected: boolean; graphFiles: number; exploreBeforeEdit: number; exploreTotal: number; toolTotal: number; graphToolCalls: number }
  }
  export function writeRunMetrics(db: HubDb, run: { id: string; taskId: string; module?: string; status: string }, m: RunMetricsTracker): void
  export function codeGraphStats(db: HubDb): CodeGraphStats
  ```

- [ ] **Paso 1: tests que fallan** — `packages/core/src/run-metrics.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import { RunMetricsTracker, classifyTool, codeGraphStats, writeRunMetrics } from './run-metrics';

describe('classifyTool', () => {
  it('maps CLI tool names to categories', () => {
    expect(classifyTool('Read', {})).toBe('explore');
    expect(classifyTool('glob', {})).toBe('explore');
    expect(classifyTool('Bash', { command: 'rg -n foo src' })).toBe('explore');
    expect(classifyTool('shell', { command: ['ls', '-la'] })).toBe('explore');
    expect(classifyTool('Bash', { command: 'pnpm test' })).toBe('other');
    expect(classifyTool('MultiEdit', {})).toBe('edit');
    expect(classifyTool('apply_patch', {})).toBe('edit');
    expect(classifyTool('mcp__context-hub__find_files', {})).toBe('graph');
    expect(classifyTool('WebFetch', {})).toBe('other');
  });
});

describe('RunMetricsTracker + stats', () => {
  it('counts exploration before the first edit and aggregates by graph group', () => {
    const db = openDb(':memory:');
    const a = new RunMetricsTracker({ graphInjected: true, graphFiles: 12 });
    for (const n of ['Read', 'mcp__context-hub__key_files', 'Grep']) a.onTool(n, {});
    a.onTool('Edit', {});
    a.onTool('Read', {});
    expect(a.row()).toEqual({ graphInjected: true, graphFiles: 12, exploreBeforeEdit: 2, exploreTotal: 3, toolTotal: 5, graphToolCalls: 1 });
    const b = new RunMetricsTracker({ graphInjected: false, graphFiles: 0 });
    b.onTool('Read', {});
    b.onEdit();
    b.onTool('Read', {});
    writeRunMetrics(db, { id: 'r1', taskId: 't1', module: 'core', status: 'done' }, a);
    writeRunMetrics(db, { id: 'r2', taskId: 't2', module: 'core', status: 'done' }, b);
    writeRunMetrics(db, { id: 'r3', taskId: 't3', module: 'core', status: 'failed' }, b);
    db.prepare(`INSERT INTO usage_events (run_id, task_id, input_tokens, output_tokens, at) VALUES ('r1', 't1', 1000, 5, 'now'), ('r2', 't2', 3000, 5, 'now')`).run();
    expect(codeGraphStats(db)).toEqual({
      withGraph: { runs: 1, exploreBeforeEdit: 2, toolTotal: 5, graphToolCalls: 1, inputTokens: 1000 },
      withoutGraph: { runs: 1, exploreBeforeEdit: 1, toolTotal: 2, graphToolCalls: 0, inputTokens: 3000 },
    });
  });
});
```

`packages/core/src/code-graph.test.ts` (integración con adaptador que captura, como en la Fase 16):

```ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const GEMINI = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

function capturing(provider: 'claude' | 'gemini', captured: RunInput[]): ProviderAdapter {
  const inner = fakeAdapter(provider, provider === 'claude' ? CLAUDE : GEMINI, QUICK);
  return { ...inner, run: (input) => (captured.push(input), inner.run(input)) };
}

async function setup() {
  const repoPath = gitRepo();
  writeFileSync(join(repoPath, 'src', 'pagos', 'calc.ts'), '/** Totals for payments. */\nexport const total = 1;\n');
  writeFileSync(join(repoPath, 'src', 'pagos', 'index.ts'), "import { total } from './calc';\nexport function pay() { return total; }\n");
  const captured: RunInput[] = [];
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
    adapters: [capturing('claude', captured), capturing('gemini', captured)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, captured, db };
}

describe('Code graph: injection and metrics', () => {
  it('injects key files before the rules block for a task with a building and records run_metrics', async () => {
    const { orch, events, captured, db } = await setup();
    expect(orch.snapshot().codeIndex).toMatchObject({ state: 'idle', control: false });
    expect(orch.snapshot().codeIndex!.files).toBeGreaterThanOrEqual(3);
    await orch.handle({ c: 'rule.save', rule: { slug: 'r', title: 'r', body: 'Regla.', scope: 'global', scopeId: '', autoApply: true, roles: [], tags: [] } });
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    expect(task.module).toBe('pagos');
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(events.filter((e) => e.t === 'error')).toEqual([]);
    const sys = captured[0]!.systemAppend!;
    expect(sys).toContain('## Archivos clave del edificio «pagos»');
    expect(sys).toContain('src/pagos/calc.ts');
    expect(sys.indexOf('## Archivos clave')).toBeLessThan(sys.indexOf('## Reglas activas'));
    expect(db.prepare('SELECT graph_injected, module FROM run_metrics').get()).toEqual({ graph_injected: 1, module: 'pagos' });
  });

  it('control mode skips the block and stats come back as an event', async () => {
    const { orch, events, captured } = await setup();
    await orch.handle({ c: 'codeGraph.setControl', enabled: true });
    await orch.handle({ c: 'task.create', title: 'Otra', description: 'src/pagos/index.ts' });
    await orch.handle({ c: 'run.start', taskId: orch.snapshot().tasks[0]!.id });
    await orch.idle();
    expect(captured[0]!.systemAppend).not.toContain('## Archivos clave');
    await orch.handle({ c: 'codeGraph.stats' });
    expect(events.findLast((e) => e.t === 'codeGraph.stats')).toMatchObject({ stats: { withoutGraph: { runs: 1 } } });
  });
});
```

Nota: `listRepoFiles` usa `git ls-files --cached --others --exclude-standard`, así que los archivos escritos tras el commit inicial de `gitRepo()` también se indexan.

- [ ] **Paso 2: ejecútalos y comprueba que fallan**

Run: `pnpm --filter @hub/core test -- run-metrics code-graph`  
Expected: FAIL.

- [ ] **Paso 3: implementa `packages/core/src/run-metrics.ts`**

```ts
import { now, type HubDb } from '@hub/db';
import type { CodeGraphGroupStats, CodeGraphStats } from '@hub/shared';

export type ToolCategory = 'explore' | 'edit' | 'graph' | 'other';

const EXPLORE = new Set(['read', 'grep', 'glob', 'ls', 'read_file', 'list', 'search', 'list_directory', 'find']);
const EDIT = new Set(['edit', 'write', 'multiedit', 'notebookedit', 'apply_patch', 'write_file', 'replace']);
const SHELL = new Set(['bash', 'shell', 'run_shell_command', 'exec']);
const SHELL_EXPLORE = /^\s*(ls|find|rg|grep|cat|head|tail|tree)\b/;
const GRAPH = /(^|__)(key_files|find_files|related_files)$/;

function commandOf(input: unknown): string {
  const c = (input as { command?: unknown } | null)?.command;
  return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : '';
}

export function classifyTool(name: string, input: unknown): ToolCategory {
  if (GRAPH.test(name)) return 'graph';
  const n = name.toLowerCase();
  if (EXPLORE.has(n)) return 'explore';
  if (EDIT.has(n)) return 'edit';
  if (SHELL.has(n)) return SHELL_EXPLORE.test(commandOf(input)) ? 'explore' : 'other';
  return 'other';
}

/** Per-run exploration counters (Plan 5, Fase 17 §7). */
export class RunMetricsTracker {
  private edited = false;
  private exploreBeforeEdit = 0;
  private exploreTotal = 0;
  private toolTotal = 0;
  private graphToolCalls = 0;

  constructor(private readonly init: { graphInjected: boolean; graphFiles: number }) {}

  onTool(name: string, input: unknown): void {
    this.toolTotal++;
    const cat = classifyTool(name, input);
    if (cat === 'graph') this.graphToolCalls++;
    else if (cat === 'explore') {
      this.exploreTotal++;
      if (!this.edited) this.exploreBeforeEdit++;
    } else if (cat === 'edit') this.edited = true;
  }

  /** Some CLIs only report file changes, not the edit tool itself. */
  onEdit(): void {
    this.edited = true;
  }

  row() {
    return {
      graphInjected: this.init.graphInjected,
      graphFiles: this.init.graphFiles,
      exploreBeforeEdit: this.exploreBeforeEdit,
      exploreTotal: this.exploreTotal,
      toolTotal: this.toolTotal,
      graphToolCalls: this.graphToolCalls,
    };
  }
}

export function writeRunMetrics(db: HubDb, run: { id: string; taskId: string; module?: string; status: string }, m: RunMetricsTracker): void {
  const r = m.row();
  db.prepare(
    `INSERT INTO run_metrics (run_id, task_id, module, graph_injected, graph_files, explore_before_edit, explore_total, tool_total, graph_tool_calls, status, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, explore_before_edit = excluded.explore_before_edit,
       explore_total = excluded.explore_total, tool_total = excluded.tool_total, graph_tool_calls = excluded.graph_tool_calls`,
  ).run(run.id, run.taskId, run.module ?? null, r.graphInjected ? 1 : 0, r.graphFiles, r.exploreBeforeEdit, r.exploreTotal, r.toolTotal, r.graphToolCalls, run.status, now());
}

/** Averages of successful runs of tasks with a building, split by whether key files were injected. */
export function codeGraphStats(db: HubDb): CodeGraphStats {
  const rows = db
    .prepare(
      `SELECT m.graph_injected AS g, COUNT(*) AS runs,
              AVG(m.explore_before_edit) AS ebe, AVG(m.tool_total) AS tt, AVG(m.graph_tool_calls) AS gtc,
              AVG((SELECT COALESCE(SUM(u.input_tokens), 0) FROM usage_events u WHERE u.run_id = m.run_id)) AS tok
       FROM run_metrics m WHERE m.status = 'done' AND m.module IS NOT NULL GROUP BY m.graph_injected`,
    )
    .all() as { g: number; runs: number; ebe: number; tt: number; gtc: number; tok: number }[];
  const pick = (g: number): CodeGraphGroupStats => {
    const r = rows.find((x) => x.g === g);
    const round = (v: number | undefined) => Math.round((v ?? 0) * 10) / 10;
    return { runs: r?.runs ?? 0, exploreBeforeEdit: round(r?.ebe), toolTotal: round(r?.tt), graphToolCalls: round(r?.gtc), inputTokens: Math.round(r?.tok ?? 0) };
  };
  return { withGraph: pick(1), withoutGraph: pick(0) };
}
```

- [ ] **Paso 4: inyección y contadores en el orquestador**
  1. `ActiveRun` gana `metrics?: RunMetricsTracker;` (importa `RunMetricsTracker, codeGraphStats, writeRunMetrics` de `./run-metrics`).
  2. En `startRun`, tras calcular `prReview` y `rulesBlock`:

```ts
    const graphBlock = prReview ? undefined : this.codeIndex.blockFor(row.module ?? undefined, taskId);
    entry.metrics = new RunMetricsTracker({ graphInjected: !!graphBlock, graphFiles: graphBlock?.count ?? 0 });
```

  y sustituye `systemAppend: rulesBlock ? … : baseSystem,` por:

```ts
      systemAppend: [baseSystem, graphBlock?.text, rulesBlock].filter(Boolean).join('\n\n'),
```

  3. En `onAdapterEvent`: en `case 'tool':` añade `entry.metrics?.onTool(ev.name, ev.input);` y en `case 'file_changed':` añade `entry.metrics?.onEdit();`.
  4. En `consume`, justo después de `this.repo.finishRun(run.id, status, summary, error);`:

```ts
    if (entry.metrics) {
      try {
        writeRunMetrics(this.cfg.db, { id: run.id, taskId: run.taskId, module: entry.module ?? this.repo.taskRow(run.taskId)?.module ?? undefined, status }, entry.metrics);
      } catch (err) {
        console.warn(`[run-metrics] ${err instanceof Error ? err.message : String(err)}`);
      }
    }
```

  5. En `handle()`, junto a los demás `codeGraph.*`:

```ts
        case 'codeGraph.stats':
          this.emit({ t: 'codeGraph.stats', stats: codeGraphStats(this.cfg.db) });
          break;
```

- [ ] **Paso 5: tests**

Run: `pnpm --filter @hub/core test && pnpm --filter @hub/core typecheck`  
Expected: PASS (incluidos los tests de la Fase 16 que comprueban `## Reglas activas`).

- [ ] **Paso 6: commit**

```bash
git add packages/core/src/run-metrics.ts packages/core/src/run-metrics.test.ts packages/core/src/code-graph.test.ts packages/core/src/orchestrator.ts
git commit -m "feat(core): inject building key files into runs and record exploration metrics

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 7: Herramientas MCP del Context Hub

**Archivos:**
- Modificar: `packages/context-hub/src/server.ts`, `packages/context-hub/src/bin.ts`
- Test: `packages/context-hub/src/context-hub.test.ts`

**Interfaces:**
- Consume: `CodeIndex`, `formatFileLine` (Tarea 3).
- Produce: `createContextHubServer(store, memory, ctx, codeIndex?: CodeIndex)` — cuarto parámetro opcional; si falta, las herramientas no se registran (los tests antiguos siguen igual).

- [ ] **Paso 1: test que falla** — en `context-hub.test.ts`, deja intacto el test «exposes the six tools» y añade un `describe` nuevo:

```ts
import { CodeIndex } from './code-index';

describe('MCP code graph tools', () => {
  async function connect(withTaskModule: boolean) {
    const { store, memory, db } = setup();
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, ?, 10, 0, 0, 0, ?, ?, ?, '1:1', 'now')`,
    );
    ins.run('src/pagos/calc.ts', 'src pagos calc ts', 'pagos', 'Totals for payments', 'total', 'total');
    ins.run('src/pagos/index.ts', 'src pagos index ts', 'pagos', null, 'pay', 'pay');
    ins.run('src/reportes/index.ts', 'src reportes index ts', 'reportes', null, 'fmt', 'fmt');
    db.prepare(`INSERT INTO code_edges (from_path, to_path, weight) VALUES ('src/pagos/index.ts', 'src/pagos/calc.ts', 1)`).run();
    if (withTaskModule) db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('task-env', 'p', 'x', 'todo', 'pagos', 'now', 'now')`).run();
    const server = createContextHubServer(store, memory, { taskId: 'task-env' }, new CodeIndex(db));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(b);
    return async (name: string, args: Record<string, unknown> = {}) =>
      ((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
  }

  it('key_files defaults to the building of the task', async () => {
    const call = await connect(true);
    const out = await call('key_files');
    expect(out.split('\n')[0]).toBe('Archivos clave de «pagos»:');
    expect(out).toContain('src/pagos/calc.ts · total · Totals for payments');
    expect(out).not.toContain('src/reportes');
  });

  it('key_files without a task building ranks the whole repo', async () => {
    const call = await connect(false);
    expect((await call('key_files')).split('\n')[0]).toBe('Archivos clave del repositorio:');
  });

  it('find_files and related_files answer in compact lines', async () => {
    const call = await connect(true);
    expect(await call('find_files', { query: 'payments' })).toContain('src/pagos/calc.ts');
    expect(await call('find_files', { query: 'zzz' })).toBe('Sin resultados para «zzz».');
    const rel = await call('related_files', { path: 'src/pagos/index.ts' });
    expect(rel).toContain('Importa:\n- src/pagos/calc.ts (pagos)');
    expect(rel).toContain('Lo importan:\n- (ninguno)');
    expect(await call('related_files', { path: 'x.ts' })).toBe('«x.ts» no está en el índice de código.');
  });

  it('says the index is not ready when it is empty', async () => {
    const { store, memory, db } = setup();
    const server = createContextHubServer(store, memory, {}, new CodeIndex(db));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(b);
    const r = (await c.callTool({ name: 'find_files', arguments: { query: 'x' } })) as { content: { text: string }[] };
    expect(r.content[0]!.text).toBe('Índice de código no disponible todavía; usa grep/glob.');
  });
});
```

- [ ] **Paso 2: ejecútalo y comprueba que falla**

Run: `pnpm --filter @hub/context-hub test -- context-hub`  
Expected: FAIL (`Tool key_files not found`).

- [ ] **Paso 3: registra las herramientas** — en `server.ts`, importa `import { formatFileLine, type CodeIndex } from './code-index';`, añade el parámetro `codeIndex?: CodeIndex` a `createContextHubServer` y, antes de `if (ctx.workflowRunId && ctx.runId)`:

```ts
  if (codeIndex) {
    const NOT_READY = 'Índice de código no disponible todavía; usa grep/glob.';
    const ready = () => codeIndex.status().files > 0;
    const lines = (files: { path: string; symbols: string[]; doc?: string; outside?: boolean }[]) => files.map((f) => formatFileLine(f)).join('\n');

    server.registerTool(
      'key_files',
      {
        annotations: { readOnlyHint: true },
        description:
          'Archivos más importantes del edificio de la tarea (o del que indiques), según el grafo de imports y el historial. Úsalo al empezar en vez de listar carpetas.',
        inputSchema: {
          module: z.string().optional().describe('Edificio (módulo). Por defecto, el de la tarea.'),
          limit: z.number().int().min(1).max(50).optional(),
          includeTests: z.boolean().optional(),
        },
      },
      async ({ module, limit, includeTests }) => {
        if (!ready()) return text(NOT_READY);
        const mod = module ?? (ctx.taskId ? codeIndex.moduleOfTask(ctx.taskId) : undefined);
        const files = codeIndex.keyFiles({ module: mod, limit, includeTests });
        if (!files.length) return text(mod ? `El edificio «${mod}» no tiene archivos indexados.` : 'Sin archivos indexados.');
        return text(`${mod ? `Archivos clave de «${mod}»:` : 'Archivos clave del repositorio:'}\n${lines(files)}`);
      },
    );

    server.registerTool(
      'find_files',
      {
        annotations: { readOnlyHint: true },
        description: 'Busca archivos por nombre, símbolos que definen o su comentario inicial. Úsalo antes de grep cuando no sepas cómo se llama el archivo.',
        inputSchema: {
          query: z.string().describe('Palabras a buscar'),
          module: z.string().optional(),
          limit: z.number().int().min(1).max(50).optional(),
        },
      },
      async ({ query, module, limit }) => {
        if (!ready()) return text(NOT_READY);
        const files = codeIndex.findFiles(query, { module, limit });
        return text(files.length ? lines(files) : `Sin resultados para «${query}».`);
      },
    );

    server.registerTool(
      'related_files',
      {
        annotations: { readOnlyHint: true },
        description: 'Qué importa un archivo y quién lo importa. Úsalo antes de editar para ver el impacto.',
        inputSchema: { path: z.string().describe('Ruta relativa al repo'), limit: z.number().int().min(1).max(50).optional() },
      },
      async ({ path, limit }) => {
        if (!ready()) return text(NOT_READY);
        const r = codeIndex.relatedFiles(path, limit);
        if (!r.file) return text(`«${path}» no está en el índice de código.`);
        const list = (xs: { path: string; module: string | null }[]) => (xs.length ? xs.map((x) => `- ${x.path}${x.module ? ` (${x.module})` : ''}`).join('\n') : '- (ninguno)');
        return text(`${formatFileLine(r.file)}\n\nImporta:\n${list(r.imports)}\n\nLo importan:\n${list(r.importedBy)}`);
      },
    );
  }
```

- [ ] **Paso 4: pásalo desde el binario** — en `bin.ts`, importa `CodeIndex` desde `./code-index` y cambia la creación del servidor:

```ts
const server = createContextHubServer(
  store,
  memory,
  {
    taskId: process.env.HUB_TASK_ID || undefined,
    model: process.env.HUB_MODEL || undefined,
    runId: process.env.HUB_RUN_ID || undefined,
    workflowRunId: process.env.HUB_WORKFLOW_RUN_ID || undefined,
    prReview: process.env.HUB_PR_REVIEW === '1',
  },
  new CodeIndex(db),
);
```

- [ ] **Paso 5: tests y bundle**

Run: `pnpm --filter @hub/context-hub test && pnpm --filter @hub/context-hub build`  
Expected: PASS y `dist/context-hub.mjs` generado sin errores.

- [ ] **Paso 6: commit**

```bash
git add packages/context-hub/src/server.ts packages/context-hub/src/bin.ts packages/context-hub/src/context-hub.test.ts
git commit -m "feat(context-hub): expose key_files, find_files and related_files MCP tools

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 8: Tarjeta «Grafo de código» en Ajustes

**Archivos:**
- Crear: `apps/desktop/src/components/CodeGraphCard.tsx`
- Modificar: `apps/desktop/src/state/store.ts` (estado ~línea 178/352, snapshot ~línea 480, eventos ~línea 614), `apps/desktop/src/screens/SettingsScreen.tsx`

**Interfaces:**
- Consume: `CodeIndexStatus`, `CodeGraphStats`, eventos `codeIndex.updated` / `codeGraph.stats`, comandos `codeGraph.*` (Tarea 1).
- Produce: campos de store `codeIndex?: CodeIndexStatus`, `codeGraphStats?: CodeGraphStats`.

- [ ] **Paso 1: store** — en `apps/desktop/src/state/store.ts` importa los dos tipos de `@hub/shared`; añade a la interfaz del estado:

```ts
  codeIndex?: CodeIndexStatus;
  codeGraphStats?: CodeGraphStats;
```

en el `case 'snapshot'`, dentro del `set({...})`, añade `codeIndex: s.codeIndex,`; y junto a `case 'library.updated':`

```ts
      case 'codeIndex.updated':
        set({ codeIndex: e.status });
        break;
      case 'codeGraph.stats':
        set({ codeGraphStats: e.stats });
        break;
```

- [ ] **Paso 2: tarjeta** — `apps/desktop/src/components/CodeGraphCard.tsx`:

```tsx
import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CodeGraphGroupStats } from '@hub/shared';
import { useHub } from '../state/store';
import { Toggle } from './primitives';

const MIN_RUNS = 5;

const ROWS: { key: keyof CodeGraphGroupStats; label: string }[] = [
  { key: 'runs', label: 'Ejecuciones' },
  { key: 'exploreBeforeEdit', label: 'Exploración antes de editar' },
  { key: 'toolTotal', label: 'Llamadas a herramientas' },
  { key: 'graphToolCalls', label: 'Llamadas al grafo' },
  { key: 'inputTokens', label: 'Tokens de entrada' },
];

function ago(iso?: string): string {
  if (!iso) return 'nunca';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? 'hace un momento' : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
}

/** Code index status, A/B comparison and control mode (Plan 5, Fase 17). Lazy-loaded from Settings. */
export function CodeGraphCard() {
  const status = useHub((s) => s.codeIndex);
  const stats = useHub((s) => s.codeGraphStats);
  const send = useHub((s) => s.send);

  useEffect(() => {
    send({ c: 'codeGraph.stats' });
  }, [send, status?.indexedAt]);

  if (!status) return <p className="text-sm text-text-muted">Abre un proyecto para ver su índice de código.</p>;

  const enough = !!stats && stats.withGraph.runs >= MIN_RUNS && stats.withoutGraph.runs >= MIN_RUNS;
  const state =
    status.state === 'indexing' ? 'Indexando…' : status.state === 'error' ? `Error: ${status.error ?? 'desconocido'}` : `Actualizado ${ago(status.indexedAt)}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-text">
          <span className="font-medium">{status.files}</span> archivos · <span className="font-medium">{status.edges}</span> relaciones
          <span className={status.state === 'error' ? 'ml-2 text-amber-400' : 'ml-2 text-text-muted'}>{state}</span>
        </div>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-text-muted hover:bg-white/5 hover:text-text disabled:opacity-50"
          disabled={status.state === 'indexing'}
          onClick={() => send({ c: 'codeGraph.reindex' })}
        >
          <RefreshCw size={13} className={status.state === 'indexing' ? 'animate-spin' : undefined} /> Reindexar
        </button>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-text-muted">
            <th className="py-1 font-normal" />
            <th className="py-1 text-right font-normal">Con archivos clave</th>
            <th className="py-1 text-right font-normal">Sin archivos clave</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.key} className="border-t border-white/5">
              <td className="py-1.5 text-text-muted">{r.label}</td>
              <td className="py-1.5 text-right tabular-nums text-text">{stats ? stats.withGraph[r.key].toLocaleString('es') : '—'}</td>
              <td className="py-1.5 text-right tabular-nums text-text">{stats ? stats.withoutGraph[r.key].toLocaleString('es') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!enough && (
        <p className="text-xs text-text-muted">
          Datos insuficientes: hacen falta al menos {MIN_RUNS} ejecuciones terminadas en cada columna. Activa el modo control durante unas tareas para llenar la segunda.
        </p>
      )}

      <Toggle
        checked={status.control}
        label="Modo control: no inyectar archivos clave en este proyecto (para comparar)"
        onChange={(enabled) => send({ c: 'codeGraph.setControl', enabled })}
      />
    </div>
  );
}
```

- [ ] **Paso 3: sección en Ajustes** — en `SettingsScreen.tsx` añade `lazy, Suspense` al import de React, y fuera del componente:

```tsx
const CodeGraphCard = lazy(() => import('../components/CodeGraphCard').then((m) => ({ default: m.CodeGraphCard })));
```

y una sección nueva después de la de «Clasificador»:

```tsx
        <Section
          title="Grafo de código"
          hint="Nexo indexa los archivos del proyecto y da a los agentes los archivos clave del edificio de cada tarea. Aquí ves si eso reduce la exploración."
        >
          <Suspense fallback={<p className="text-sm text-text-muted">Cargando…</p>}>
            <CodeGraphCard />
          </Suspense>
        </Section>
```

- [ ] **Paso 4: build y comprobaciones**

Run: `pnpm --filter @hub/desktop build && pnpm typecheck`  
Expected: PASS; aparece un chunk propio `CodeGraphCard-*.js`; `index-*.js` + chunks precargados ≤ 450 kB y CSS ≤ 90 kB. Anota los tamaños para la Tarea 9.

- [ ] **Paso 5: commit**

```bash
git add apps/desktop/src/components/CodeGraphCard.tsx apps/desktop/src/state/store.ts apps/desktop/src/screens/SettingsScreen.tsx
git commit -m "feat(desktop): add lazy Code graph card to Settings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 9: Medición, prueba manual y cierre

**Archivos:**
- Crear: `packages/core/src/code-index.bench.test.ts`
- Modificar: `docs/superpowers/plans/2026-12-17-code-graph.md` (casillas), `docs/superpowers/specs/2026-12-17-code-graph-design.md` (estado)

**Interfaces:**
- Consume: `CodeIndexService` (Tarea 4), `computeCity` / `moduleForSpecPath` (`@hub/city`), `listRepoFiles` / `churn30d` (`./git`).

- [ ] **Paso 1: medición del indexado sobre un repo real** — crea `packages/core/src/code-index.bench.test.ts` (se salta salvo que se pida con una variable de entorno, así que no ralentiza `pnpm test`):

```ts
import { describe, expect, it } from 'vitest';
import { computeCity, moduleForSpecPath } from '@hub/city';
import { openDb } from '@hub/db';
import { CodeIndexService } from './code-index-service';
import { churn30d, listRepoFiles } from './git';

const repo = process.env.HUB_BENCH_REPO;

describe.skipIf(!repo)('code index benchmark', () => {
  it('full pass, then an incremental pass with no changes under 50 ms', async () => {
    const files = await listRepoFiles(repo!);
    const churn = await churn30d(repo!);
    const city = await computeCity(repo!, files, churn, []);
    const svc = new CodeIndexService(openDb(':memory:'), repo!, () => {});
    const input = { files, churn, roots: city.roots, moduleFor: (p: string) => moduleForSpecPath(city.modules, p) };
    let t = performance.now();
    const full = await svc.sync(input);
    console.log(`full: ${full.written} files in ${(performance.now() - t).toFixed(0)} ms`, svc.status());
    t = performance.now();
    const inc = await svc.sync(input);
    const ms = performance.now() - t;
    console.log(`incremental: ${inc.written} files in ${ms.toFixed(0)} ms`);
    expect(inc).toEqual({ written: 0, removed: 0 });
    expect(ms).toBeLessThan(50);
  }, 120_000);
});
```

Run: `HUB_BENCH_REPO=$(git rev-parse --show-toplevel) pnpm --filter @hub/core exec vitest run src/code-index.bench.test.ts`  
Expected: PASS; anota los tiempos de la pasada completa e incremental. Si la incremental pasa de 50 ms, perfila `CodeIndexService.write()` (normalmente, el `stat` de cada archivo en `fileFacts`) antes de seguir.

- [ ] **Paso 2: gate completo**

Run: `pnpm test && pnpm typecheck && pnpm --filter @hub/desktop build`  
Expected: todo en verde; registra tamaños JS/CSS frente a la línea base de la Fase 16 (JS de arranque 284,7 kB, CSS 88,88 kB).

- [ ] **Paso 3: prueba manual aislada** (mismo montaje que en la Fase 16: core con `--repo` y `--global-db` temporales, Vite en :1420, CLI falso primero en el `PATH` que guarda argv en `FAKE_CLI_ARGS_OUT`):
  1. Crear una tarea desde la tarjeta de un edificio en el mapa → la tarea muestra ese edificio.
  2. Ejecutarla → en el argv guardado aparece `## Archivos clave del edificio «…»` antes de `## Reglas activas`.
  3. Ajustes → «Grafo de código»: archivos y relaciones > 0, «Reindexar» pasa por «Indexando…» y vuelve; activar modo control, ejecutar otra tarea y comprobar que el bloque ya no aparece y que la columna «Sin archivos clave» suma una ejecución.

- [ ] **Paso 4: cierre de documentación** — marca las casillas de este plan, cambia el estado de la spec a `Implementado` y commitea:

```bash
git add packages/core/src/code-index.bench.test.ts docs/superpowers/plans/2026-12-17-code-graph.md docs/superpowers/specs/2026-12-17-code-graph-design.md
git commit -m "docs: mark phase 17 code graph plan as done

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
