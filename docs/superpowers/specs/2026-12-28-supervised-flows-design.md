# Fase 26 · Flujos supervisados y tarjeta de punto de control

**Fecha:** 2026-12-28
**Estado:** aprobado en el chat. Las decisiones de diseño son de la persona; este documento las fija.
**Rama:** `feat/phase-26-supervised-flows` (sale de `feat/phase-25-agent-console` hasta que se fusione el #11).

## 1. Problema

Hoy un flujo va en línea recta: termina un paso y empieza el siguiente. Nadie ve qué hizo cada agente hasta el final. El motor ya sabe pausar sin gastar tokens (paso «Aprobación»), pero:
- hay que añadir ese paso a mano;
- ninguna plantilla lo trae;
- al pausar no enseña qué cambió el paso anterior.

La persona necesita un punto en el que pueda **ver, corregir, aprobar y escribir** antes de que el flujo siga.

## 2. Decisiones (tomadas en el chat)

1. **Cuándo se pausa:** interruptor global y marca por paso.
   - El interruptor «Supervisado», al aplicar un flujo, pausa después de cada paso de agente.
   - La marca `pause: true` en un paso hace que ese paso pare siempre, aunque el interruptor esté apagado.
2. **Valor por defecto:** encendido para los flujos que se lanzan a mano.
   - Las automatizaciones (modo automático de Lumi, disparadores, flujos programados; es decir, `auto: true`) nunca pausan por el interruptor. Solo pausan por la marca `pause: true`.
3. **Fuera de alcance:**
   - hablar con el agente a mitad de un paso (pieza 3);
   - la herramienta `ask_user` (pieza 4);
   - puntos de control dentro de las ramas de un paso paralelo.

## 3. Comportamiento

### 3.1 Cuándo hay punto de control

Cuando un paso `i` termina bien, el flujo se detiene en un punto de control si se cumplen todas estas condiciones:
- hay un paso siguiente (`i + 1 < steps.length`);
- ese paso siguiente **no** es de rol `approval` (no se pausa dos veces);
- el paso `i` no es de rol `arena` ni `approval` (Arena ya termina con una elección humana);
- y además:
  - el flujo es supervisado y no automático (`supervised && !auto`), o
  - el paso `i` no es paralelo y tiene `pause: true`.

Un paso paralelo cuenta como un único paso: si el flujo es supervisado, pausa al final del grupo, con el diff combinado. Después del último paso no hay punto de control: ya existe la revisión final de la tarea.

### 3.2 Qué pasa al pausar

Al pausar:
- El flujo queda en `status = 'paused'` con `note = 'checkpoint'`, que es un marcador interno, y `step = i`.
- La vista lo presenta como `waiting_approval`.
- La tarea pasa a «En revisión».
- Sale un aviso: «El flujo X espera tu revisión tras el paso Y». Lumi lo cuenta igual que las aprobaciones pendientes.
- `workflow.resume` se rechaza con `flow.approveFirst`, como en las aprobaciones.

### 3.3 Instantánea por paso

Al empezar cada paso de agente que no sea de aprobación, Nexo guarda el árbol del worktree:
- Usa un índice temporal (`GIT_INDEX_FILE` en un archivo temporal, `read-tree HEAD`, `add -A`, `write-tree`).
- No toca el índice de la persona ni crea commits.
- Guarda el id del árbol por índice de paso.
- Al rehacer un paso no se sustituye la instantánea: el diff del paso muestra todo lo que el paso cambió desde que empezó la primera vez.
- Si git falla (por ejemplo, no hay worktree), el paso sigue sin instantánea y la tarjeta no muestra archivos.

### 3.4 Datos de la tarjeta

Se calculan al pausar y se guardan con el flujo, así que la vista sigue siendo síncrona:
- **Paso:** índice, etiqueta, modelo del último run y tokens del paso.
- **Archivos:** cambiados desde la instantánea hasta el árbol actual. De cada archivo se guarda la ruta, el estado y `+/−`. Como mucho 50 archivos, más el total.
- **Tests:** el último resultado de tests del paso, si hubo (ya existe en `WorkflowStepView.tests`).
- **Handoff:** lo hecho (`done`), lo pendiente (`pending`) y los riesgos (`risks`) del último handoff. `done` y `pending`: máximo 6 elementos de 200 caracteres; `risks` es un texto recortado a 300 caracteres.
- **Siguiente paso:** etiqueta, modelo e instrucciones actuales, para poder editarlas.

### 3.5 Acciones

| Acción | Comando | Efecto |
|---|---|---|
| Aprobar | `workflow.approve { workflowRunId, note? }` | Empieza `i + 1`. La nota va como `approvalNote`. |
| Editar instrucciones del siguiente | `workflow.approve { …, nextInstructions }` | Antes de empezar, reemplaza `instructions` del paso `i + 1` en la definición copiada del run (`updateWorkflowDef`). No vale para pasos paralelos ni de aprobación. |
| Saltar el siguiente | `workflow.approve { …, skipNext: true }` | Empieza `i + 2`. Si no existe, el flujo termina (`done`). |
| Rehacer este paso | `workflow.reject { workflowRunId, note }` | En un punto de control vuelve a lanzar **el mismo paso `i`** con `changesRequested(note)` y conserva la instantánea. En un paso de aprobación sigue como hoy: repite el paso anterior. |
| Ver diff del paso | `workflow.checkpointDiff { workflowRunId }` | Emite `task.diff` con `scope: { kind: 'step', step, label }` y los archivos del paso. Se abre en el visor de diff existente. |

Al aprobar o rehacer se borran los datos del punto de control.

### 3.6 Interfaz

- **Aplicar flujo (cajón de la tarea):**
  - Al lado del selector de flujos, un interruptor «Supervisado», encendido por defecto.
  - Envía `flow.apply { taskId, slug, supervised }`.
  - La paleta de comandos no envía el campo, así que el core usa `true` para los flujos manuales.
- **Editor de flujos:** en los pasos que no son de aprobación, arena ni paralelos, una casilla «Pausar después de este paso» (`pause: true`).
- **Tarjeta de punto de control**, en la sección de flujo del cajón, en lugar de la caja de aprobación cuando hay `checkpoint`:
  - Cabecera: «Paso 2 de 4 · Implementación terminó», el modelo, los tokens y un chip de tests (verde o rojo) si los hubo.
  - Listas «Hecho», «Pendiente» y «Riesgos» del handoff.
  - Lista de archivos con `+/−` (8 visibles, más un «y N más») y el botón «Ver diff del paso».
  - Un campo de texto y los botones: **Aprobar**, **Rehacer este paso** (activo solo si hay texto), **Saltar siguiente** y **Editar siguiente**. Editar siguiente abre un textarea con las instrucciones actuales del siguiente paso; al aprobar se envían como `nextInstructions`.
- **Visor de diff:** cuando `scope.kind === 'step'`, la cabecera dice «Cambios del paso N · etiqueta» en vez de la rama.

## 4. Datos y protocolo

- **DB:** migración nueva con estas columnas en `workflow_runs`:
  - `supervised INTEGER NOT NULL DEFAULT 0`;
  - `step_bases TEXT` (JSON `{ [step]: treeSha }`);
  - `checkpoint TEXT` (JSON de los datos de la tarjeta).
- **Esquema de flujos:** `StepSchema.pause: z.boolean().optional()`. `flowToYaml` lo serializa solo cuando es `true`.
- **Shared:**
  - `WorkflowView.supervised?: boolean`;
  - `WorkflowView.checkpoint?: CheckpointView`;
  - `TaskDiff.scope?: { kind: 'step'; step: number; label: string }`;
  - comandos `flow.apply.supervised?`, `workflow.approve.nextInstructions?` y `.skipNext?`, y `workflow.checkpointDiff`;
  - mensajes `flow.checkpointPending` y `flow.checkpointWaiting`, y `flow.stepSkipped` para el aviso al saltar.
- **Core host:** `snapshotWorktree(taskId): Promise<string | undefined>` y `stepDiff(taskId, fromTree): Promise<TaskDiff>`, implementados en git.ts con `snapshotTree(path)` y `treeDiff(path, from, to)`. El análisis de `--name-status`, `--numstat` y el parche se saca de `taskDiff` a una función común.

## 5. Pruebas

- **git.ts, sobre un repo real temporal:**
  - `snapshotTree` no cambia el índice (`git diff --cached` vacío antes y después);
  - `treeDiff` detecta archivos nuevos, modificados y borrados con sus `+/−`.
- **Motor:**
  - pausa con supervisado;
  - no pausa con `auto`;
  - pausa con `pause: true` aunque el interruptor esté apagado;
  - no pausa antes de un paso de aprobación ni tras el último paso;
  - `approve` con `skipNext` y con `nextInstructions`;
  - `reject` en un punto de control rehace el mismo paso y conserva la instantánea;
  - `resume` se rechaza.
- **Esquema:** `pause` se acepta, se valida como booleano y sobrevive al viaje YAML ↔ borrador.
- **Escritorio (renderToString):**
  - la tarjeta muestra el handoff, los archivos y el «y N más»;
  - «Rehacer» está desactivado sin texto;
  - el interruptor del selector sale encendido;
  - la casilla del editor aparece solo en los roles válidos.
- **Presupuestos:** CSS ≤ 90000 B sin clases nuevas, i18n 0, ZodError 0, index eager sin crecimiento notable (la tarjeta vive en el chunk de `TaskDrawer`).

## 6. Riesgos

- **Árboles huérfanos.** Los árboles de las instantáneas no los referencia nada y `git gc` puede borrarlos pasadas dos semanas. Si la instantánea ya no existe, el diff del paso devuelve `available: false` con un motivo.
- **Cambios de la persona durante la pausa.** Si la persona edita el worktree mientras el flujo está pausado, esos cambios aparecen en el diff del paso. Se considera aceptable: es el estado real que verá el siguiente agente.

## 7. Notas de implementación

- **Base del paso 0:** el worktree de la tarea no existe hasta que arranca el primer run, así que la instantánea del paso 0 es el árbol de la referencia de partida (rama base o HEAD), el mismo commit del que nace el worktree.
- **Reinicios del mismo paso** (reanudar tras parar a mitad, modelo de respaldo, cambio de proveedor o de modelo por presupuesto, rehacer): conservan la base original. Reanudar tras una pausa con el paso ya terminado, o tras esperar cuota sin haber empezado, toma una base nueva.
- **Instantáneas solo cuando hacen falta:** se toman si el flujo es supervisado y manual, o si algún paso tiene `pause: true`.
- **Carrera al tomar la instantánea:** tras el `await` se vuelve a comprobar que el flujo sigue en marcha en ese paso; si se pausó o se canceló, el paso no arranca.
- **Diff del paso:** su botón de recarga pide `workflow.checkpointDiff`, y sus comentarios en línea se envían como `workflow.reject` (rehacer el paso con ellos), porque con el flujo en pausa no se puede lanzar un run suelto.
- **Instrucciones del siguiente paso:** enviar `nextInstructions` vacío las borra.
- **Tarjeta:** incluye un botón Cancelar, porque sustituye a la caja de aprobación. El lienzo en vivo permite rehacer el paso 0 en un punto de control.
- **Interfaz al pausar:** la vista se emite en cuanto el flujo pausa; la tarjeta se rellena después.
