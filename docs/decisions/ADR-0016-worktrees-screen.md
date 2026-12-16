# ADR-0016 · Pantalla de worktrees

## Contexto
Cada tarea, propuesta de Arena y PR crea un worktree en `.hub/worktrees/`. Hasta ahora solo se veían desde la tarea. El usuario pidió verlos todos juntos.

## Decisión
- **Pantalla «Worktrees»** en el riel lateral. Lista cada worktree de Hub IA con:
  - su tarea, su estado y su rama;
  - sus cambios frente al punto donde nació (archivos modificados con +/−, archivos nuevos, commits propios, si hay trabajo sin confirmar);
  - el último modelo que trabajó en él, su tamaño en disco y su última actividad.
- **Tipos:** «Tarea», «Arena» (una propuesta) y «Huérfano» (su tarea ya no existe).
- **Acciones:** ver el diff y abrir la tarea. Fusionar y descartar siguen en la vista de diff.
- **Bajo demanda:** se calcula solo al abrir la pantalla o al pulsar «Actualizar» (`worktrees.list`), con `git worktree list --porcelain`, `git diff --numstat <merge-base>` y `du -sk`. Nada corre en segundo plano.

## Consecuencias
- Esta versión solo muestra. Limpiar huérfanos o worktrees de tareas terminadas queda para cuando el usuario lo pida.
