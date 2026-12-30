# Del ticket al merge: paso Publicar y piloto de PR

**Fecha:** 2026-12-30 · **Estado:** parte 1 aprobada; parte 2 por diseñar.

- Parte 1 (Publicar): **aprobada el 2026-12-30**. Plan: [`2026-12-30-publish-step.md`](../plans/2026-12-30-publish-step.md).
- Parte 2 (piloto): decisiones tomadas, **falta diseñarla en detalle**.

## 1. Problema

- Los flujos terminan antes de publicar: el último paso es una aprobación y nadie abre el PR.
- Un paso personalizado que pide al agente abrir el PR funciona, pero depende de que obedezca. En la primera prueba no siguió la regla del nombre de la rama.
- Con Claude ese paso no puede funcionar: Nexo le niega sin preguntar los comandos que no están en la lista (`git push`, `gh`).
- Con el PR abierto, los arreglos automáticos (fase 22) se paran en «En revisión» y nunca suben. El PR sigue en rojo hasta que la persona sube el cambio.

## 2. Decisiones tomadas

| Tema | Decisión |
|---|---|
| Autonomía | **Por PR.** Al publicar, la persona decide si Nexo lleva ese PR. |
| Subir arreglos | Solo a la rama de ese PR, solo si pasan los checks locales y con 3 intentos como máximo. |
| Cuándo para y avisa | Al agotar los intentos, o si el arreglo toca archivos ajenos al PR. |
| Borrador → ready | Lo hace Nexo cuando los checks del borrador están en verde y el bot de revisión no tiene nada pendiente. Después vigila la suite completa. |
| Jira | Un botón: «Mover a revisión y añadir el enlace del PR». Nunca solo. |
| Comentarios de personas | Nexo propone la respuesta y el cambio; no responde solo. |
| Fusionar | Siempre lo decide la persona. |
| Arquitectura | Paso Publicar + piloto de PR como servicio aparte. |

### Alternativas descartadas

- **Todo dentro del flujo** (pasos «Esperar CI» y «Corregir»): el flujo quedaría abierto horas o días, bloqueando la tarea y gastando su presupuesto.
- **Ampliar el modo automático:** está pensado para pararse siempre en revisión, con un tope diario por repo y sin memoria de cada PR. Mezclar ahí dos reglas opuestas sobre subir código es arriesgado.

## 3. Entregas

1. **Publicar:** sustituye al paso personalizado que abre PRs.
2. **Piloto:** vigila, corrige, sube y pasa a ready, más el botón de Jira.

## 4. Parte 1: el paso Publicar

### Qué ocurre

1. El agente lee el diff y los traspasos y entrega un **borrador**: título, descripción, mensaje de commit y nombre de rama. No ejecuta `git push` ni `gh`.
2. El flujo se detiene y muestra una **tarjeta de publicación** con todo editable y la lista de archivos.
3. La persona pulsa **Publicar**. Nexo hace el commit, sube la rama, abre el PR en borrador y comprueba que existe.

La tarjeta sustituye a la aprobación previa al PR: una sola aprobación. Un flujo supervisado tampoco se para justo antes de este paso, salvo que el paso anterior tenga marcada su propia pausa.

### La tarjeta

- **Rama:** avisa si no lleva el ticket de la tarea.
- **Destino:** la rama base de la tarea; si no tiene, la rama por defecto del remoto. Se puede cambiar, y la lista de archivos se recalcula.
- **Título, descripción y mensaje de commit.**
- **Archivos ya en commits:** solo lectura.
- **Archivos sin commit:** con una casilla cada uno. Entran marcados, salvo los que parecen secretos (`.env`, claves).
- **Botones:** Descartar y Publicar. Descartar borra el borrador y cancela el flujo; el worktree se conserva.

La casilla «Que Nexo lleve este PR» llega con la parte 2.

### Reglas que aplica Nexo, no el agente

- El ticket sale del título o la descripción de la tarea. Si la rama no lo lleva, avisa; no bloquea.
- Nunca sube a la rama destino, a la rama por defecto, a una de nombre protegido (`main`, `staging`, `release/*`…) ni a una que GitHub marque como protegida.
- No fuerza el push y no se salta los hooks.
- El push lleva siempre el destino explícito: el upstream de un worktree puede ser la rama base. Nexo no cambia la configuración de upstream.
- Si ya hay un PR abierto para esa rama, lo actualiza en vez de crear otro. La tarjeta lo dice antes: si aparece uno que no se había mostrado, Nexo se para y vuelve a enseñar la tarjeta.
- Solo entran los archivos que la persona vio marcados.
- En flujos automáticos también espera a la persona.
- Mientras publica, no puede arrancar un agente en esa tarea, ni fusionarla ni descartarla.

### Si algo falla

- **Commit rechazado (pre-commit):** muestra la salida con «Enviar a un agente». No se sube nada. Cuando el agente termina, vuelve la tarjeta con el mismo borrador.
- **Push rechazado o GitHub caído:** conserva el borrador y permite reintentar. No repite el commit, porque los archivos ya no están pendientes.
- **Un hook de push en rojo:** igual que el pre-commit, se puede enviar a un agente.
- **El repositorio no admite PRs en borrador:** la rama queda subida y el mensaje manda a la pantalla de PRs para abrirlo.
- **Un merge a medias en el worktree:** no publica; pide terminarlo.
- **El agente no entrega borrador:** Nexo prepara uno básico con el título de la tarea y el último traspaso.

El borrador, los archivos desmarcados y el último fallo se guardan en la base de datos: siguen ahí al reiniciar Nexo.

### Fuera de los flujos

La misma tarjeta se abre con un botón desde cualquier tarea que ya haya corrido, no tenga un agente trabajando y conserve su worktree. Ahí el borrador básico lo prepara Nexo, sin gastar tokens.

### Después de publicar

- El PR queda enlazado a la tarea, así que los arreglos de CI y de revisión que ya existen trabajan en su mismo worktree.
- Un PR publicado así no dispara los flujos de «PR nuevo»: ya pasó por el suyo.
- La tarea queda en «En revisión». Si el flujo tiene más pasos, sigue.

### Límites

- Solo el remoto `origin`. Una tarea nacida del PR de un fork no se puede publicar.
- El paso no puede ir dentro de un grupo en paralelo.

## 5. Parte 2: el piloto (por diseñar)

Idea de partida: un servicio del core que guarda en la base de datos cada PR que lleva (estado, intentos, qué espera) y sigue tras reiniciar Nexo. Puede llevar también PRs que no salieron de un flujo.

### Lo que ya existe y se reutiliza

- Detección de CI fallido y conflictos, y el agente que los corrige (`automation.ts`, `runFix`).
- Atender comentarios de revisión (`pr.addressReview`).
- Crear PR, pasar a ready y actualizar la rama (`pr-panel.ts`).
- Lectura de tickets (`ticket-import.ts`). Escribir en Jira es nuevo.

### Preguntas abiertas

- Qué checks locales se exigen antes de subir y de dónde se leen.
- Cómo se sabe que el bot de revisión no tiene nada pendiente.
- Cómo convive con el modo automático para no arreglar dos veces el mismo fallo.
- Dónde se ve el estado del piloto: pantalla de PRs, tarea o ambas.
- Qué estado de Jira corresponde a «en revisión» en cada proyecto.

## 6. Después de esto

1. Flujos que aprenden de sus fallos, permisos denegados y correcciones.
2. Turno de noche: cola con límite de gasto y resumen por la mañana.
3. Nexo en el móvil, dividido en: conexión segura, avisos y aprobaciones, y la app.
