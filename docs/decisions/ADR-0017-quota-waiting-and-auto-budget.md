# ADR-0017 · Esperar cuota y presupuesto del trabajo automático

## Contexto
Hasta ahora, sin cuota en un modelo, Hub IA solo podía pasarse al respaldo o fallar. Además, los flujos que arrancan solos podían gastar toda la cuota semanal sin que nadie lo notara (Plan 2, Fase 5.1–5.2).

## Decisión
- **Presupuesto automático por proveedor** (`autoBudgetPct`): es el % semanal hasta el que puede llegar el trabajo que arranca solo (disparadores por nivel, por horario o por pull request; `workflow_runs.auto`). Al llegar, esos flujos esperan. Lo que lanza el usuario no se frena. Por defecto no hay tope.
- **Los flujos esperan en vez de fallar:** si ni el modelo de un paso ni su respaldo tienen cuota, y uno se recupera a una hora conocida (el reinicio de su ventana), el flujo se pausa con la nota «Esperando cuota…» y `wait_until`. Si no hay hora conocida, falla como antes.
- **Esperar cuota en tareas sueltas:** si el modelo de una tarea no tiene cuota, el panel ofrece «Esperar cuota» (`run.queue`, `tasks.queued_at`). La tarea arranca sola cuando haya: con su modelo si se eligió a mano, o con el del router.
- **Comprobación cada minuto** (la misma que detecta los reinicios): retoma los flujos en espera y arranca las tareas cuando hay un modelo con cuota. Las ventanas vencidas cuentan como 0 %, así que el reinicio basta para desbloquear.
- Un paso pendiente de una ejecución se puede **quitar desde el canvas** en vivo (complemento de añadir pasos).

## Consecuencias
- Ahorra cuota del proveedor caro sin intervención y no deja flujos fallados de madrugada.
- La espera depende de que `resetsAt` sea correcto. Si el CLI no informa el reinicio, se falla como antes en vez de esperar sin fin.
