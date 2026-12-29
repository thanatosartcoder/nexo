# ADR-0020 · Código y git: limpieza y apertura de worktrees, semáforo de tests, conflictos y borrador de PR

## Contexto
Plan 2, Fase 7 (7.1–7.5). Hub IA ya aislaba cada tarea en un worktree (`.hub/worktrees/<id>`), mostraba su lista (ADR-0016), hacía diff y merge y detectaba PRs (ADR-0015). Faltaba cerrar el ciclo diario de git y código: limpiar worktrees sin peligro, abrirlos en el editor o terminal, validar cambios con los tests reales del repo, resolver conflictos de fusión con un agente y dejar borradores locales de revisión de PR.

## Decisión
- **Limpieza segura de worktrees (7.1):**
  - Comando `worktrees.remove { keys }`. Solo acepta claves presentes en `.hub/worktrees`, rechaza siempre tareas en curso o Arenas abiertas y elimina el worktree y su rama `hub/*`.
  - En la pantalla Worktrees, las filas de tareas fusionadas o huérfanas llevan casilla de selección; los worktrees con cambios sin confirmar quedan sin marcar al usar «Seleccionar limpiables» y muestran aviso rojo en el diálogo de confirmación.
- **Abrir worktree en editor o terminal (7.2):**
  - Comando Tauri `open_path { path, app }` en `apps/desktop/src-tauri/src/lib.rs`, restringido con `canonicalize` estrictamente a subdirectorios de `<repo>/.hub/worktrees/*`.
  - El editor se configura en Ajustes (`settings.editor`, vacío = autodetecta `cursor`, `code`, `antigravity-ide`, `windsurf`, `zed`, `phpstorm`, `subl`). En macOS busca primero la app instalada (`/Applications`, `~/Applications`) y después el comando del PATH; si no hay ninguno muestra un error, nunca abre Finder. La terminal abre `Terminal.app` en macOS. En navegador de desarrollo (sin Tauri) copia la ruta al portapapeles.
- **Tests del proyecto como semáforo (7.3):**
  - `detectTestCommand` sugiere un comando desde `package.json` o `composer.json` (`pnpm test`, `php artisan test`, `vendor/bin/phpunit`…), pero **nunca se ejecuta** hasta que el usuario lo confirma en Ajustes (`settings.testCommand`). Tiempo máximo de 5 min.
  - Corre en el worktree tras cada paso `tester` o tras cualquier paso con cambios cuando el flujo activa `options.runTests: true`.
  - Migración 11 añade `test_runs (run_id, ok, duration_ms, tail, at)`. Un fallo cuenta como fallo del paso para `onFail` (ADR-0019) y el informe semanal (ADR-0018) pasa a exigir `COALESCE(test_runs.ok, 1) = 1` para el «% terminado» por rol.
- **Borrador local de revisión de PR (7.5):**
  - Nueva herramienta MCP `write_review_draft { summary, comments }` en el Context Hub, activada solo en pasos `reviewer` de tareas creadas desde `pull_requests` (`HUB_PR_REVIEW=1`), guardada en `review_drafts` (migración 11).
  - `TaskDrawer` muestra el bloque «Borrador de revisión» con «Copiar todo» y enlace al PR. Nada se publica en GitHub.
- **Agente para conflictos de fusión (7.4):**
  - Si `task.merge` choca (`MergeConflictError`), `task.diff` informa los archivos en conflicto y `DiffView` ofrece «Resolver con un agente» con selector de modelo.
  - `task.resolveConflicts` hace la fusión inversa de la rama destino dentro del worktree de la tarea dejando los marcadores de conflicto, lanza un `implementer` y, cuando termina sin marcadores pendientes (`remainingConflicts`), confirma la fusión inversa y reintenta `task.merge` automáticamente. Si quedan marcadores, deja la tarea en revisión y muestra el diff.

## Consecuencias
- La señal de calidad por rol en el informe semanal mejora de forma real en cuanto el usuario configura su comando de tests.
- Todas las operaciones potencialmente destructivas (borrar worktrees, ejecutar tests del repo, abrir rutas locales) tienen límites explícitos y confirmación del usuario.
