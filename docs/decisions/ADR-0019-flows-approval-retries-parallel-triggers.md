# ADR-0019 · Flujos: aprobación humana, reintentos, pasos en paralelo y nuevos disparadores

## Contexto
Plan 2, Fase 6 (6.0–6.6). Los flujos de Fase 3 eran estrictamente lineales y solo se disparaban a mano, por nivel, por cron o por PR. Hacía falta controlar el tamaño en vivo, elegir el modelo al vuelo, intercambiar flujos en YAML, pausar para aprobación humana, reintentar pasos fallidos, ejecutar ramas en paralelo sin pisarse y reaccionar a commits o fallos de CI.

## Decisión
- **Límite de 12 pasos y elección de modelo en vivo (6.0, 6.1):**
  - `WorkflowEngine.addStep` rechaza añadir pasos cuando el flujo ya tiene 12 y valida que el modelo exista en el catálogo instalado.
  - En el Canvas en modo vivo, la paleta se desactiva al llegar a 12 pasos; un clic abre un selector con el modelo sugerido para el rol y todos los modelos ofrecidos (incluidos los de OpenCode elegidos en Ajustes), mientras que arrastrar sigue usando el modelo sugerido para mantener la rapidez.
- **Exportar e importar flujos YAML (6.5):**
  - Se exporta desde el editor descargando `<slug>.yaml` (o copiando el YAML).
  - La importación (`validateImportYaml`) trata los modelos ausentes del catálogo como error y ofrece sustituirlos antes de guardar; ante colisión de slug pregunta si guardar como copia (`slug-2`) o reemplazar el existente, reutilizando `flow.save`.
- **Paso de aprobación humana (6.2):**
  - Nuevo rol `approval` sin modelo ni consumo de tokens, con `message` opcional.
  - En SQLite se guarda como `status = 'paused'` y `note = 'approval'` para que siga contando como flujo abierto; la vista lo expone como `waiting_approval`.
  - Comandos `workflow.approve` (sigue al paso siguiente con la nota opcional) y `workflow.reject` (vuelve al paso anterior no-aprobación con la nota de corrección).
- **Condiciones y reintento `onFail` (6.3):**
  - Campo opcional `onFail: { goto, max }` (1–3 reintentos) validado para apuntar estrictamente a un paso anterior (por número 1-based, rol o nombre).
  - Nueva herramienta MCP `report_step_result { ok, reason }` en el Context Hub, registrada únicamente cuando la ejecución pertenece a un flujo (`HUB_RUN_ID` + `HUB_WORKFLOW_RUN_ID`).
  - Migración 10 añade `workflow_runs.attempts`, `runs.step_result` y la tabla `trigger_seen`. Al agotar `max`, el flujo se pausa para revisión humana.
- **Pasos en paralelo (6.4):**
  - Un elemento de `steps` puede ser `{ parallel: [paso, …] }` (2–3 subpasos sin `arena` ni `approval`).
  - Cada rama corre en su propio worktree derivado del worktree del flujo (`<taskId>--p<step>-<branch>`, reutilizando `ensureArenaWorktree`). Al terminar todas, sus cambios se fusionan uno tras otro en el worktree del flujo; si hay conflicto, se aborta la fusión, se limpian los worktrees temporales y el flujo se pausa indicando los archivos en conflicto.
- **Disparadores `commit` y `ci_failed` (6.6):**
  - `commit` vigila `refs/heads/<branch>` cada 60 s sin hooks de git, toma línea base en la primera lectura, ignora commits/fusiones de Hub IA y filtra por globs de `paths`.
  - `ci_failed` consulta `gh run list --status failure` cada 2 min, adjunta las últimas 80 líneas de `gh run view --log-failed` y arranca el worktree desde `headSha`. Nada se publica en GitHub.

## Consecuencias
- Los conflictos entre ramas paralelas dejan el worktree del flujo limpio y pausan el flujo; cuando exista el agente de conflictos (Fase 7.4) podrá engancharse aquí.
- El historial de fallos y reintentos (`runs.status = 'failed'`) se refleja de forma automática en el informe semanal de desperdicio (ADR-0018).
