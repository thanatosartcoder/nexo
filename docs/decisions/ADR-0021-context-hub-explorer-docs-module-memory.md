# ADR-0021 · Context Hub: explorador de memoria, importación de documentos y memoria por módulo

## Contexto
Plan 2, Fase 8 (8.1–8.3). El Context Hub ya almacenaba decisiones, traspasos y embeddings locales (ADR-0004), pero solo los agentes podían leerlo por MCP: el usuario no tenía una interfaz para inspeccionar, buscar, corregir o borrar esa memoria, ni para importar documentación previa del repositorio o ver la memoria de cada edificio en el mapa.

## Decisión
- **Explorador de memoria (8.1):**
  - Se reemplaza el marcador de la sección «Context Hub» por una pantalla de tres columnas (`ContextScreen.tsx`): filtros (tipo, módulo, fecha), lista con búsqueda híbrida (`Memory.search`) y detalle/editor.
  - Comandos nuevos en el núcleo: `memory.list`, `memory.search`, `memory.update`, `memory.createNote` y `memory.delete`. Editar una decisión o nota la reindexa reemplazando su entrada `(source, ref)`; borrarla la quita de la tabla y de los índices FTS5/sqlite-vec.
  - `CONTEXT.md` se edita desde aquí con pestaña de vista previa y se guarda y reindexa en el repo.
- **Importar documentos (8.2):**
  - Se amplía `MemorySource` con `'doc'` (sin necesitar nueva migración SQLite porque `memory_chunks.source` ya es `TEXT`).
  - `memory.listDocs` detecta `README*`, `docs/**/*.md`, `CLAUDE.md`, `AGENTS.md` y ADRs; `memory.importDocs` trocea cada archivo por encabezados `##` (`ruta#ancla`) y los indexa con embeddings locales (0 tokens de modelo). Reimportar un archivo elimina antes los trozos previos (`removeByPrefix`).
- **Memoria por módulo en el mapa (8.3):**
  - El panel del edificio seleccionado (`BuildingCard` en `MapScreen.tsx`) incorpora la pestaña «Memoria» (solo lectura) con las decisiones, traspasos, notas y tareas recientes del módulo, más enlaces directos al explorador filtrado por ese módulo o entrada.
  - La asignación a módulo usa `tasks.module` y, para decisiones sin tarea, los archivos mencionados resueltos con `CityService.moduleFor`.

## Consecuencias
- Todas las secciones del menú lateral de Hub IA son ya pantallas funcionales (sin marcadores pendientes).
- Los agentes y el usuario comparten y corrigen la misma fuente de verdad local sin depender de servicios externos.
