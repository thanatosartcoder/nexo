# ADR-0022 · Espacio de trabajo con varios repositorios

- **Estado:** Aceptado
- **Fecha:** 2026-12-15
- **Contexto:** Plan 2, Fase 9.4 ([PLAN-2-FASES-6-9.md](../PLAN-2-FASES-6-9.md))

## Problema

Hasta ahora Hub IA lanzaba un núcleo por repositorio (`--repo <ruta>`). Cambiar de proyecto reiniciaba el proceso del núcleo, detenía tareas o flujos en curso del repositorio anterior y mantenía las cuotas y el presupuesto automático aislados por carpeta, aunque la suscripción de Claude/Gemini/OpenCode sea una sola para toda la máquina.

Además, el informe semanal solo mostraba el uso del repositorio abierto en ese momento.

## Decisión

### 1. Un solo núcleo con `Workspace` y un `Orchestrator` por repositorio
- Se introduce `Workspace` en `packages/core/src/workspace.ts`, que mantiene un mapa `ruta -> Orchestrator` y una ruta activa (`activePath`).
- El bus WebSocket (`packages/core/src/server.ts`) acepta cualquier `CoreTarget` (`snapshot()`, `subscribe()`, `handle()`), de modo que `Workspace` y `Orchestrator` hablan el mismo protocolo y todos los tests unitarios de un solo repo siguen funcionando sin cambios.
- Los eventos del repositorio activo se reenvían tal cual a la interfaz. Los eventos globales (`quota.updated`, `forecast.updated`, `settings.updated`) de cualquier repositorio abierto se propagan siempre a los clientes conectados, y cuando la cuota se recupera el `Workspace` despierta las colas en espera (`startWaiting()`) de todos los repositorios abiertos.
- Para evitar lecturas duplicadas de los CLIs externos (`agy /usage`, etc.), solo un orquestador realiza el sondeo periódico de cuotas mientras los demás comparten la misma base global.

### 2. Separación de bases de datos: global en `~/.hub-ia/global.sqlite` y por repo en `.hub/hub.sqlite`
- **`openGlobalDb(path)` (`@hub/db`):** abre y migra una base SQLite global (por defecto `~/.hub-ia/global.sqlite`, configurable con `--global-db` o `HUB_GLOBAL_DB`) que guarda únicamente el estado compartido entre repositorios:
  - `workspace_repos (path, name, added_at, active)`: lista persistida de repositorios abiertos y cuál está activo.
  - `quota_windows` y `quota_samples`: ventanas de 5 h y 7 días e historial de muestras, compartidos porque las suscripciones son únicas por usuario.
  - `model_prices`: tabla de precios equivalentes por modelo.
  - `settings` globales: configuración del router (`router`, `default_model`), presupuestos automáticos (`autoBudgetPct`), editor preferido, notificaciones y minimizar a la barra de menús.
- **Migración transparente desde un solo repo:** al abrir un repositorio con `globalDb`, si la base global aún no tiene cuotas, muestras, precios o ajustes `router`, se importan automáticamente (`INSERT OR IGNORE`) desde `<repo>/.hub/hub.sqlite` para no perder historial ni configuración existente.
- **Estado estrictamente separado por repositorio (confirmado con el usuario):**
  - `<repo>/.hub/hub.sqlite`: tareas, ejecuciones, `usage_events`, flujos en curso (`workflow_runs`), arenas, ciudad, logros/XP, `test_runs`, `review_drafts`, `pull_requests`, `trigger_seen`, ajustes locales del repo (`test_command`, baselines de triggers) y toda la memoria del Context Hub (`decisions`, `handoffs`, `memory_chunks`, FTS5/vec).
  - `<repo>/.hub/worktrees/*`: worktrees aislados por repositorio.
  - `<repo>/.hub/flujos/*.yaml`, `<repo>/.hub/city.json`, `CONTEXT.md` y el servidor MCP Context Hub de cada agente: aislados por repositorio.

### 3. Informe semanal y proyecciones agregadas
- `weeklyReportMulti(dbs, modelRef)` en `packages/core/src/report.ts` suma el uso semanal, el coste equivalente, las tareas fusionadas, el desperdicio y las estadísticas por rol de los últimos 30 días de todos los repositorios abiertos en el `Workspace`, y calcula las recomendaciones (`tipsFor`) sobre el conjunto.
- Las proyecciones de cuota (`tokensSince`) agregan el consumo de todos los repositorios abiertos para reflejar el ritmo real de la suscripción.

### 4. Protocolo WebSocket e interfaz
- `Snapshot` añade `repos?: RepoRef[]` (`{ path, name, active, runningCount }`).
- Nuevos comandos WebSocket:
  - `workspace.addRepo { path }`: abre e inicializa el repositorio (sin reiniciar el núcleo), lo registra en `workspace_repos`, lo marca como activo y difunde un `snapshot` completo.
  - `workspace.switchRepo { path }`: cambia el repositorio activo y difunde su `snapshot`.
  - `workspace.removeRepo { path }`: cierra un repositorio (si no tiene tareas activas y queda al menos otro abierto), lo quita de `workspace_repos` y difunde un `snapshot` actualizado.
- En la barra superior (`TopBar.tsx`), el botón `proyecto ▾` despliega la lista de repositorios abiertos, muestra cuántas ejecuciones activas tiene cada uno, permite quitar repositorios inactivos e incluye «+ Añadir repositorio…» con el selector de carpetas nativo de Tauri.
- En Tauri (`open_path`), abrir un worktree en editor o terminal valida que la ruta pertenezca a `<repo>/.hub/worktrees/*` de un repositorio válido con `.hub/hub.sqlite`, funcionando indistintamente para cualquier repositorio abierto en el `Workspace`.

## Consecuencias

- Cambiar entre repositorios es instantáneo y no interrumpe agentes ni flujos que siguen ejecutándose en otro repositorio.
- Un gasto de cuota o límite de presupuesto automático en el repo A frena o redirige al router en el repo B al instante.
- El Context Hub, las decisiones técnicas y los worktrees nunca mezclan código ni contexto de proyectos distintos.
- Los tests existentes de `Orchestrator` siguen funcionando sin requerir `globalDb` (por defecto `CoreRepo` usa la base local cuando no se pasa `globalDb`).
