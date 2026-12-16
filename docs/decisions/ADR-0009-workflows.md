# ADR-0009 · Flujos: formato, ejecución, presupuestos y fusión

**Estado:** aceptada (2026-12-14).

## Formato (`@hub/workflows`)
- Los flujos viven en `.hub/flujos/<slug>.yaml`, versionados con el repo, con el esquema zod de SPEC §9.1.
- Dos campos extra:
  - `budget.onExceed`: `pause` o `fallback`;
  - `trigger.task` en `schedule`: el título de la tarea que crea.
- Los errores salen en español, con ruta (`pasos[2].modelo`) y número de línea del YAML.
- Un modelo que no está en el catálogo da un aviso, no un error: el CLI podría conocerlo.
- Al guardar desde la app se escribe el texto del usuario. Un watcher (`fs.watch`) recarga las ediciones hechas fuera de la app. Un archivo inválido aparece en la biblioteca con su error y nunca se ejecuta.
- Plantillas incluidas: Feature completa, Bugfix rápido, Refactor seguro y Revisión cruzada de PR.

## Ejecución (`WorkflowEngine`)
- Cada paso es una ejecución normal del orquestador en el worktree de la tarea. Lleva el rol y las instrucciones del paso en el system prompt, y su tope de tokens.
- El paso siguiente arranca del traspaso que escribió el anterior por MCP. Si no lo escribió, Hub IA sintetiza uno con la salida.
- La definición del flujo se copia en `workflow_runs.def`: editar el YAML nunca cambia un flujo en marcha.
- **Respaldo por paso:**
  - Al empezar, si el proveedor del modelo no tiene cuota, se usa el respaldo y se avisa.
  - Si el paso falla, se reintenta una vez con el respaldo.
  - Un cambio de proveedor por cuota dentro de un paso va primero al respaldo del paso y luego al router.
  - `options.confirmProviderSwitch: false` cambia sin el aviso de 6 s.
- **Presupuestos (§8.5):**
  - Aviso al 80 % del tope del paso y del flujo.
  - Al 100 % del flujo, pausa.
  - Al 100 % de un paso, pausa, o el respaldo si `onExceed: fallback`.
  - «Reanudar» tras un tope da un 50 % más de presupuesto sobre lo ya gastado.
  - Si el tope se cruza justo cuando el paso termina bien, al reanudar se sigue con el paso siguiente.
- **Detener, pausar y cancelar:**
  - «Detener» una ejecución dentro de un flujo lo pone en pausa.
  - Cancelar el flujo deja la tarea en «Por hacer».
  - Una tarea con un flujo en pausa no acepta ejecuciones sueltas.
- **Disparadores:**
  - `manual`: con «Aplicar flujo».
  - `task_level_gte`: se evalúa cuando la clasificación es definitiva, es decir, después del clasificador barato. Solo actúa sobre tareas que nadie empezó; gana el umbral más estricto.
  - `schedule`: con croner; crea la tarea y aplica el flujo.
  - `pull_request` y los pasos `arena` todavía no están disponibles: se rechazan con un mensaje claro.
- **Generación por descripción:** un modelo barato con cuota (Haiku y, si no, Hydrogen) devuelve el flujo como JSON. Se valida con zod y se muestra como borrador para revisar y guardar.

## Diff y fusión
- **Diff:** el worktree de la tarea (con commits o sin ellos, archivos nuevos incluidos con `--intent-to-add`) contra el `merge-base` con la rama actual del repo.
- **Fusionar:**
  1. Hace commit de lo que quedó en el worktree. Si no hay identidad git configurada, firma como «Hub IA».
  2. Hace `merge --no-ff` en la rama que el usuario tiene activa: un merge único y fácil de revertir.
  3. Borra el worktree y la rama `hub/<tarea>`.

  Se niega si la rama activa tiene cambios sin guardar en archivos versionados. Ante conflictos, hace `merge --abort` y dice qué archivos chocan.
- **Descartar:** borra el worktree y la rama, y la tarea vuelve a «Por hacer».
