# Diseño · Fase 17: Grafo de código por edificio

**Fecha:** 2026-12-17  
**Estado:** Implementado  
**Paquetes afectados:** `@hub/city`, `@hub/db`, `@hub/core`, `@hub/context-hub`, `@hub/shared`, `@hub/desktop`

---

## 1. Objetivo y alcance

Los agentes que trabajan en una tarea de un edificio (módulo) de la ciudad pierden muchas llamadas explorando el repo a ciegas (`ls`, `grep`, `Read`) antes de encontrar los archivos relevantes. Esta fase da a **Nexo** un índice local de archivos inspirado en GitNexus y en el *repo map* de Aider, construido solo con piezas propias (sin dependencias de licencia restrictiva), para que:

1. **Al arrancar** una ejecución de una tarea con edificio, el agente reciba en su prompt un bloque corto con los **archivos clave del edificio**, ordenados por importancia.
2. **Durante** la ejecución, pueda consultar el índice con tres herramientas MCP del Context Hub: `key_files`, `find_files` y `related_files`.
3. **Nexo mida** si esto reduce la exploración, comparando ejecuciones con y sin el bloque.

Corresponde a la **etapa 1** del análisis de coste: grafo de imports a nivel de archivo + ranking + búsqueda ligera. No usa tree-sitter.

### Fuera de alcance (YAGNI)
- Símbolos con tree-sitter, grafo de llamadas entre funciones y análisis de impacto a nivel de símbolo (etapa 2).
- Embeddings / búsqueda semántica de archivos.
- Indexar el contenido completo de los archivos (el agente ya tiene `grep`).
- Lenguajes nuevos para imports más allá de los que ya resuelve la ciudad (JS/TS y familia, Python, PHP).
- Mostrar archivos clave en las tarjetas de edificio o una vista del grafo en la ciudad.
- Escribir archivos dentro del repo del usuario: todo vive en `.hub/hub.sqlite`.

---

## 2. Arquitectura

Se reutiliza la pasada de análisis de la ciudad (enfoque elegido: **aprovechar `CityService`**). Cada archivo se lee una sola vez y el índice usa siempre los mismos edificios que dibuja la ciudad.

```
CityService (core) ── refresh ──► @hub/city analyze()
      │                              └─ fileFacts(): loc, imports, symbols, doc   (caché por size:mtime)
      │                              └─ aristas archivo→archivo resueltas
      ▼
CodeIndexService (core, nuevo) ── diff + BEGIN/COMMIT ──► hub.sqlite: code_files · code_edges · code_fts
      │                                                          ▲
      ├─ keyFilesBlock() ──► Orchestrator.startRun → systemAppend  │ (solo lectura)
      └─ invalidación de caché de ranking                         │
                                                Context Hub (proceso aparte): key_files · find_files · related_files
```

| Unidad | Paquete | Responsabilidad | Depende de |
|---|---|---|---|
| `fileFacts` ampliado + `symbolsOf` / `docOf` | `@hub/city` (`analyze.ts`, nuevo `symbols.ts`) | Extraer símbolos, comentario inicial e imports resueltos a archivo | — |
| `rankFiles` | `@hub/city` (nuevo `rank.ts`) | Función pura de ranking (PageRank personalizado + ajustes) | — |
| `CodeIndex` (lectura) | `@hub/city` (nuevo `code-index.ts`) | Consultas sobre las tablas: archivos, aristas, FTS, ranking cacheado | `@hub/db`, `rank.ts` |
| `CodeIndexService` | `@hub/core` (nuevo `code-index-service.ts`) | Escribir el índice tras cada pasada de la ciudad, bloque de archivos clave, estado | `CityService`, `CodeIndex` |
| Métricas | `@hub/core` (nuevo `run-metrics.ts`) | Clasificar herramientas y escribir `run_metrics` | `@hub/db` |
| Herramientas MCP | `@hub/context-hub` (`server.ts`) | `key_files`, `find_files`, `related_files` | `CodeIndex` |
| Tarjeta "Grafo de código" | `@hub/desktop` (nuevo `CodeGraphCard.tsx`, lazy) | Estado, reindexar, comparación, modo control | store, protocolo |

`CodeIndex` vive en `@hub/city` para que el core y el Context Hub (procesos distintos) compartan exactamente las mismas consultas y el mismo ranking.

---

## 3. Datos e indexado

### 3.1 Extracción (en `@hub/city`)

`fileFacts()` ya lee cada archivo de código y cachea por `size:mtime`. En la misma lectura añade:

- **`symbols: string[]`** — nombres definidos, con expresiones regulares (máx. 30 por archivo, en orden de aparición, sin duplicados):
  - JS/TS: `export (default )?(async )?function X`, `export (abstract )?class X`, `export (const|let|var) X`, `export (interface|type|enum) X`, `export { X, Y as Z }` (toma el nombre exportado), y `function X` / `class X` / `const X = (…) =>` de nivel superior cuyo nombre empiece por mayúscula (componentes React).
  - Python: `def X` y `class X` sin indentación (se excluyen los que empiezan por `_`).
  - PHP: `class X`, `interface X`, `trait X`, `enum X`, `function X` (nivel superior y públicas de clase).
- **`doc: string | undefined`** — primer comentario del archivo: bloque `/** … */` o `/* … */`, líneas `//` consecutivas, docstring `"""…"""` de Python o `#` consecutivas, saltando shebang y licencias que contengan `copyright`/`license`. Se normalizan espacios y se corta a **200 caracteres**.
- **`importTargets`** — la resolución de imports hoy termina en el módulo; se amplía para devolver también el **archivo destino** cuando se puede determinar (ruta relativa probando extensiones e `index.*`, paquete del workspace a su `main`/`exports`/`src/index.*`, PSR-4 a su archivo). Si no se puede determinar el archivo, la arista solo cuenta para el agregado por edificio, como hoy.

Otros lenguajes de código que reconoce la ciudad entran en el índice con ruta, `doc` y `loc`, sin símbolos ni aristas.

### 3.2 Tablas (migración **v15** de `hub.sqlite`)

```sql
CREATE TABLE code_files (
  path TEXT PRIMARY KEY,
  path_terms TEXT NOT NULL,    -- ruta con / . - _ como espacios, para FTS
  module TEXT,                 -- edificio (top-level) al que pertenece, como city_buildings.module
  loc INTEGER NOT NULL DEFAULT 0,
  churn30d INTEGER NOT NULL DEFAULT 0,
  is_entry INTEGER NOT NULL DEFAULT 0,
  is_test INTEGER NOT NULL DEFAULT 0,
  doc TEXT,
  symbols TEXT,                -- nombres separados por espacio
  stamp TEXT NOT NULL,         -- size:mtime, para indexado incremental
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

CREATE VIRTUAL TABLE code_fts USING fts5(
  path_terms, symbols, doc,
  content='code_files', content_rowid='rowid',
  tokenize='unicode61 remove_diacritics 2'
);
-- + triggers AFTER INSERT/UPDATE/DELETE en code_files para mantener code_fts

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
```

- `is_entry`: nombre base `index|main|app|mod|__init__|server|cli` con extensión de código, o el archivo apuntado por `main`/`bin` de un `package.json`.
- `is_test`: la misma regla que ya usa la ciudad para contar archivos de test.
- `path_terms`: la ruta con `/`, `.`, `-` y `_` sustituidos por espacios (y camelCase partido), para que `prompt library` encuentre `prompt-library.ts`. Es la columna que indexa `code_fts` en lugar de `path`.

### 3.3 Cuándo se actualiza

- `CityService` ya reanaliza al abrir el proyecto, tras un merge y 1,5 s después de cambios (vigilante con debounce). Al terminar cada pasada de nivel superior, emite los hechos por archivo a `CodeIndexService.apply(facts)`.
- `apply` compara `stamp` con lo guardado y escribe solo **archivos nuevos, cambiados o borrados** (y sus aristas salientes) en **una transacción `BEGIN/COMMIT`**. Al final invalida la caché de ranking y emite `codeIndex.updated` con el estado.
- Si un proyecto se abre sin pasar por la vista de la ciudad, el core lanza igualmente la primera pasada en segundo plano tras arrancar (sin bloquear la carga del snapshot).
- Las pasadas de *drill-down* (sub-ciudades) no escriben en el índice; solo la pasada de nivel superior.
- Se respetan el tope de tamaño `MAX_BYTES` actual y los archivos que lista git (ignorados fuera).

### 3.4 Errores

Si la extracción o la escritura fallan, se registra un aviso en el log del core, el estado del índice pasa a `error` con el mensaje, y la ciudad y las ejecuciones siguen sin cambios. Si el índice no existe aún, las herramientas responden `Índice de código no disponible todavía; usa grep/glob.` y no se inyecta el bloque.

---

## 4. Ranking

`rankFiles(graph, opts)` en `@hub/city/rank.ts`, función pura:

- **Entrada:** archivos (`path`, `module`, `churn30d`, `is_entry`, `is_test`), aristas (`from → to`, `weight`), el edificio objetivo (opcional), archivos semilla extra (de `task_files`), `limit`, `includeTests`.
- **PageRank personalizado** (amortiguación 0,85, 30 iteraciones máx., tolerancia 1e-6) sobre el grafo con aristas `from → to` (un archivo transfiere importancia a lo que importa). Vector de personalización: los archivos del edificio con peso 1, y los archivos tocados por tareas anteriores de ese edificio con peso 2. Sin edificio, personalización uniforme (PageRank global).
- **Puntuación final:** `ppr × (1 + log(1 + churn30d) / 4) × (is_entry ? 1.5 : 1)`.
- **Filtro:** los tests van al final salvo `includeTests`. Se devuelven archivos del edificio, más **hasta 3 archivos de fuera** con puntuación por encima de la mediana de los del edificio, marcados `outside: true`.
- **Desempate:** puntuación, luego `loc` descendente, luego `path`.
- **Caché:** `CodeIndex` cachea en memoria el ranking por edificio hasta la siguiente invalidación (core) o 30 s (Context Hub, que no recibe eventos y comprueba `MAX(indexed_at)`).

---

## 5. Herramientas MCP (Context Hub)

Tres herramientas de solo lectura (`readOnlyHint: true`), descripciones en español. El edificio por defecto es el `module` de la tarea `HUB_TASK_ID` (leído de `tasks` en `hub.sqlite`).

| Herramienta | Parámetros | Comportamiento |
|---|---|---|
| `key_files` | `module?: string`, `limit?: number` (15, máx. 50), `includeTests?: boolean` | Ranking del edificio. Sin edificio en la tarea ni `module`, ranking global del repo. |
| `find_files` | `query: string`, `module?: string`, `limit?: number` (10, máx. 50) | FTS5 sobre `path_terms`, `symbols`, `doc` (términos con prefijo `*`, unidos por AND; si no hay resultados, por OR). Orden: `bm25` combinado con la puntuación de ranking global (`0,7·bm25norm + 0,3·ranknorm`). |
| `related_files` | `path: string`, `limit?: number` (15, máx. 50) | Dos listas: "importa" (aristas salientes) y "lo importan" (entrantes), ordenadas por `weight` y ranking, con el edificio de cada archivo. Si `path` no está indexado, lo dice. |

**Descripciones (borrador):**
- `key_files`: "Archivos más importantes del edificio de la tarea (o del que indiques), según el grafo de imports y el historial. Úsalo al empezar en vez de listar carpetas."
- `find_files`: "Busca archivos por nombre, símbolos que definen o su comentario inicial. Úsalo antes de grep cuando no sepas cómo se llama el archivo."
- `related_files`: "Qué importa un archivo y quién lo importa. Úsalo antes de editar para ver el impacto."

**Formato de respuesta** (texto compacto, una línea por archivo):
```
packages/core/src/prompt-library.ts · PromptLibrary, resolveEffectiveRules · Library of reusable prompts and rules…
packages/shared/src/library.ts (fuera del edificio) · Rule, Prompt · Shared protocol types…
```
Se muestran como máximo 4 símbolos por línea y el `doc` cortado a 90 caracteres.

---

## 6. Inyección en el prompt

En `Orchestrator.startRun`, el mismo punto donde la Fase 16 añade `## Reglas activas`. Orden de `systemAppend`: **instrucciones base → archivos clave → reglas**. Los pasos de flujo y los participantes de arena pasan por `startRun` y lo reciben igual.

**Se inyecta solo si** la tarea tiene `module`, el índice tiene al menos un archivo de ese edificio y el **modo control** del proyecto está apagado. No se inyecta en revisiones de PR.

**Formato** (12 archivos máx., tope de **1.500 caracteres**):
```
## Archivos clave del edificio «core»
Ordenados por importancia según el grafo de imports y el historial de tareas.
- packages/core/src/orchestrator.ts — Orchestrator, startRun · Coordinates tasks, runs…
- packages/core/src/prompt-library.ts — PromptLibrary · Library of reusable prompts…
…
Para más: key_files, find_files("…"), related_files("ruta").
```
- Los archivos de `task_files` de **esta misma tarea** van primero, con el sufijo `(ya editado en esta tarea)`.
- Si se supera el tope se quitan archivos del final; la cabecera y la línea de herramientas nunca se recortan.
- `startRun` guarda `graph_injected` y `graph_files` para la fila de métricas.

**Modo control:** clave `codeGraph.control` en la tabla `settings` de `hub.sqlite` (`'1'` = no inyectar). Por defecto apagado. Las herramientas MCP siguen disponibles en modo control.

---

## 7. Métricas

**Clasificación** de eventos `{ type: 'tool', name, input }` del adaptador (`run-metrics.ts`):

| Categoría | Nombres |
|---|---|
| exploración | `Read`, `Grep`, `Glob`, `LS`, `read_file`, `grep`, `glob`, `list`, `search`; `Bash`/`shell` cuyo comando empiece por `ls`, `find`, `rg`, `grep`, `cat`, `head`, `tail`, `tree` |
| edición | `Edit`, `Write`, `MultiEdit`, `NotebookEdit`, `apply_patch`, `edit`, `write` |
| grafo | nombres que terminan en `key_files`, `find_files`, `related_files` (cuentan en `graph_tool_calls` y no como exploración) |
| otra | el resto (incluidos nombres desconocidos) |

`explore_before_edit` cuenta exploraciones hasta la primera edición (o hasta el final si no edita). El orquestador acumula los contadores en memoria por ejecución y escribe la fila de `run_metrics` al terminar la ejecución (cualquier estado final). Un fallo al escribir se registra y no afecta a la ejecución. Los tokens se obtienen cruzando `usage_events` por `run_id`.

**Comparación** (`codeGraph.stats`): solo ejecuciones terminadas con éxito de tareas con `module`, agrupadas por `graph_injected`. Por grupo: número de ejecuciones y medias de `explore_before_edit`, `tool_total`, `graph_tool_calls` y tokens de entrada.

---

## 8. Protocolo e interfaz

**Comandos nuevos** (`@hub/shared`): `codeGraph.status`, `codeGraph.reindex`, `codeGraph.stats`, `codeGraph.setControl { enabled: boolean }`.  
**Evento:** `codeIndex.updated { files, edges, indexedAt, state: 'idle' | 'indexing' | 'error', error? }`.  
El snapshot incluye el estado del índice (sin las estadísticas, que se piden al abrir la tarjeta).

**Tarjeta "Grafo de código"** en Ajustes (`CodeGraphCard.tsx`, cargada con `React.lazy`):
- **Estado:** archivos, aristas, última actualización y estado; botón **Reindexar**.
- **Comparación** en dos columnas, **Con archivos clave** / **Sin archivos clave**: ejecuciones, exploración antes de editar, llamadas totales, llamadas al grafo, tokens de entrada. Con menos de 5 ejecuciones en un lado muestra "Datos insuficientes".
- **Modo control:** interruptor "No inyectar archivos clave en este proyecto (para comparar)", apagado por defecto.

Sigue las reglas de `PERFORMANCE.md`: selectores estables de Zustand, popovers con `bg-panel-solid`, sin bundle nuevo en el arranque.

---

## 9. Pruebas y rendimiento

**Unitarias:**
- `symbols.ts`: símbolos y `doc` para JS/TS, Python y PHP, incluidos casos límite (licencias, shebang, `export { a as b }`).
- Resolución de imports a archivo: relativa con extensión implícita, `index.*`, paquete del workspace, PSR-4, no resoluble.
- `rank.ts`: grafo de ejemplo con resultado esperado, semillas de `task_files`, archivos de fuera, tests al final.
- `CodeIndexService.apply`: incremental (nuevo/cambiado/borrado), una sola transacción, FTS sincronizado.
- `find_files`: AND→OR, prefijos, sin tildes, rutas partidas.
- Herramientas MCP: módulo por defecto desde la tarea, sin índice, ruta no indexada.
- Bloque inyectado: formato, tope, archivos ya editados primero, modo control, tarea sin módulo.
- `run-metrics.ts`: clasificación y `explore_before_edit`.

**Integración:** como en la Fase 16, un CLI falso captura los argumentos: comprobar que `systemAppend` contiene el bloque antes de `## Reglas activas` y que se escribe la fila de `run_metrics`.

**Rendimiento:**
- Medir la duración de una pasada completa e incremental del índice sobre el propio repo de Nexo; objetivo: la pasada incremental añade < 50 ms a la pasada de la ciudad.
- `pnpm --filter @hub/desktop build`, `pnpm test`, `pnpm typecheck`; presupuestos JS ≤ 450 kB y CSS ≤ 90 kB, sin crecer el JS de arranque más allá de lo necesario (la tarjeta es lazy).

---

## 10. Criterios de aceptación

1. Tras abrir un proyecto, `code_files` contiene sus archivos de código con módulo, símbolos y comentario, y `code_edges` sus imports resueltos a archivo.
2. Editar un archivo actualiza su fila en < 3 s sin reescribir el resto.
3. Una ejecución de una tarea con edificio lleva el bloque de archivos clave en `systemAppend`; con modo control activado, no.
4. `key_files`, `find_files` y `related_files` responden en el Context Hub con el formato descrito.
5. Cada ejecución terminada deja una fila en `run_metrics`, y la tarjeta compara ambos grupos.
6. Ningún fallo del índice bloquea la ciudad ni una ejecución.
7. Gate de `PERFORMANCE.md` en verde.

---

## 11. Ajustes durante la planificación

Al revisar el código para escribir el plan cambiaron estos puntos. **Mandan sobre las secciones anteriores.**

1. **Edificio de la tarea al crearla (nuevo).** Hoy `tasks.module` solo se rellena cuando un agente ya editó archivos, así que la primera ejecución, la que más explora, nunca recibiría el bloque. Ahora:
   - `task.create` acepta `module`, y la tarjeta de edificio del mapa lo envía (el edificio de nivel superior);
   - si no viene, el core lo deduce del título y la descripción: primero una línea `Módulo: X`, después el edificio al que pertenecen más rutas mencionadas y, por último, un único nombre de edificio mencionado como palabra.
2. **Dónde vive la lectura del índice.** `CodeIndex` y `rankFiles` van en `@hub/context-hub` (no en `@hub/city`): el core ya depende de ese paquete y así `@hub/city` no necesita depender de `@hub/db`. La extracción (símbolos, `doc`, import → archivo) sigue en `@hub/city`.
3. **Columnas de búsqueda.** `code_files` usa `id INTEGER PRIMARY KEY` (`path` es `UNIQUE`) y guarda `symbol_terms` además de `path_terms`, ambos con camelCase partido, para que «library» encuentre `PromptLibrary`. `code_fts` indexa `path_terms`, `symbol_terms` y `doc`.
4. **Caché del ranking.** En lugar de 30 s de caducidad, `CodeIndex` comprueba en cada llamada una firma barata (número de archivos + último `indexed_at` + número de aristas + número de `task_files`) y recarga solo si cambió. Funciona igual en el core y en el Context Hub.
5. **`is_entry`.** Solo por nombre de archivo (`index|main|app|mod|__init__|server|cli`); se descarta leer `main`/`bin` de `package.json`.
6. **Protocolo.** No hay comando `codeGraph.status`: el estado llega en el snapshot (`codeIndex`) y en el evento `codeIndex.updated { status }`. Las estadísticas se piden con `codeGraph.stats` y llegan en el evento `codeGraph.stats { stats }`.
7. **Medición del indexado.** Hay un test de rendimiento opcional (`HUB_BENCH_REPO=<repo>`) que comprueba que una pasada incremental sin cambios tarda menos de 50 ms.
8. **Semillas fuera del edificio.** Las semillas de tareas anteriores que quedan fuera del edificio de la tarea se descartan: el ranking se centra en el edificio.
9. **Rama base.** El índice se construye desde el checkout principal, así que las tareas sobre otra rama base pueden ver rankings ligeramente desactualizados.
