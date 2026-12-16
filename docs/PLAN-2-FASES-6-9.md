# Plan 2 · Fases 6–9 en detalle

Este archivo detalla las fases 6 a 9 de `docs/PLAN-2.md`. La Fase 5 (ahorro) ya está hecha: ADR-0017 y ADR-0018.
Fecha: 2026-12-14. Rama: `fase-1`. Ciudad y gamificación (ideas 20–22) quedan para después de estas fases, como pidió el usuario.

**Reglas que siguen valiendo:**
- La interfaz va en español; el código y los commits, en inglés.
- Cada pieza lleva su test con el CLI simulado y su commit. Cada fase cierra con un ADR.
- Nunca se usan los tokens OAuth de los CLIs: siempre se lanza el binario oficial.
- Nada se publica en GitHub sin pedírselo al usuario.
- Las pruebas en vivo usan modelos gratis de OpenCode o Gemini Hydrogen, no Claude.
- Ante cualquier choque con un CLI real, se pregunta en vez de improvisar.

---

## Fase 6 — Flujos y agentes

### 6.0 Corrección previa: límite de 12 pasos
El esquema de flujos admite como máximo 12 pasos, pero añadir pasos en vivo no lo comprueba: el flujo «Rápido Hydrogen» llegó a 13.
- `WorkflowEngine.addStep` rechaza el paso si el flujo ya tiene 12, con el mensaje «Un flujo admite como máximo 12 pasos.».
- En el canvas, la paleta se desactiva al llegar a 12 y lo explica en el tooltip.
- Test: añadir el paso 13 devuelve un error y el flujo no cambia.

### 6.1 Elegir el modelo al añadir un paso en vivo
- **Interfaz** (`CanvasScreen.tsx`, modo `live`): un clic en un bloque abre un pequeño menú con el modelo propuesto para el rol y un `ModelSelect` con los modelos ofrecidos (incluye los de OpenCode elegidos en Ajustes), más «Añadir».
- Arrastrar un bloque al canvas sigue usando el modelo por defecto del rol, para que sea rápido.
- **Núcleo:** sin cambios. `workflow.addStep` ya acepta `step.model`; solo se valida que el modelo exista en el catálogo.
- Test: `addStep` con un modelo desconocido devuelve «Paso no válido».

### 6.2 Paso de aprobación humana
- **Esquema** (`packages/workflows/src/schema.ts`): nuevo rol `approval`. No lleva modelo y acepta un `message` opcional, por ejemplo «Revisa el plan antes de implementar». No consume tokens.
- **Motor** (`workflow-engine.ts`):
  - Al llegar a un paso `approval`, el flujo pasa a un estado nuevo, `waiting_approval`, que se guarda como el estado `paused` con la nota `approval`. No lanza ningún agente.
  - Emite un aviso y el evento `workflow.updated`.
  - Comandos nuevos:
    - `workflow.approve {workflowRunId, note?}`: marca el paso como hecho y sigue con el siguiente. La nota se añade al contexto del siguiente paso.
    - `workflow.reject {workflowRunId, note}`: vuelve al paso anterior con la nota como corrección. Usa el mismo camino que el reintento de 6.3.
- **Interfaz:**
  - En el canvas, el nodo «Aprobación» muestra un icono de mano y, en el panel, los botones «Aprobar» y «Pedir cambios», con campo de nota.
  - La tarjeta de la tarea muestra «espera tu aprobación».
  - El editor de flujos (`StepFields`) admite el rol nuevo.
- **Tests:**
  - El flujo se detiene en la aprobación sin lanzar ninguna ejecución.
  - `approve` continúa.
  - `reject` repite el paso anterior con la nota en su prompt.

### 6.3 Condiciones y reintento
- **Esquema:** campo opcional por paso, `onFail: { goto: <índice o nombre del paso>, max: 1–3 }`.
  - Ejemplo: en el Tester, `onFail: { goto: implementer, max: 2 }`.
  - Validación: `goto` tiene que apuntar a un paso anterior.
- **Qué cuenta como fallo de un paso:**
  1. La ejecución termina con error.
  2. El agente llama a la herramienta MCP `report_step_result {ok: false, reason}`. Es una herramienta nueva del Context Hub, solo visible dentro de un flujo.
  3. La fase 7.3 añadirá un tercer caso: el comando de tests del proyecto falla.
- **Motor** (`onRunFinished`):
  - Si el paso falla y tiene `onFail`, y los intentos (`workflow_runs.attempts`, un JSON `{[step]: n}` añadido en la migración 10) no superan `max`, vuelve al paso `goto`.
  - Ese paso recibe en su prompt el motivo del fallo y el traspaso.
  - Al superar `max`, el flujo se pausa con la nota «El Tester falló 2 veces: revisa».
- **Interfaz:**
  - En el canvas, una flecha curva y discontinua va del paso hacia el destino de `goto`, con la etiqueta «si falla · máx. 2».
  - En vivo, el nodo muestra el intento: «intento 2/3».
- **Presupuesto:** los reintentos cuentan para el presupuesto del flujo, y el informe semanal ya los suma como desperdicio si fallan.
- **Tests:**
  - Un Tester que falla vuelve al Implementer y luego sigue.
  - Con `max` superado, el flujo se pausa.
  - Un `goto` hacia adelante se rechaza al validar.

### 6.4 Pasos en paralelo
- **Esquema:** un paso puede ser `{ parallel: [paso, paso, …] }` (de 2 a 3 pasos). Cuenta como un solo paso del flujo.
- **Motor:**
  - Lanza los pasos del grupo a la vez, cada uno en su propio worktree derivado del worktree del flujo. Reutiliza la mecánica de Arena (`ensureArenaWorktree` con la clave `p<i>`).
  - Al terminar todos, fusiona sus cambios en el worktree del flujo, uno detrás de otro.
  - Si hay conflicto, el flujo se pausa con la nota «Los pasos en paralelo chocan en X», y se ofrece el agente de conflictos de 7.4 cuando exista.
  - El grupo falla si falla cualquiera de sus pasos, y ese fallo aplica `onFail`.
- **Uso típico:** Docs y Tester a la vez después del Implementer.
- **Interfaz:** en el canvas, los nodos del grupo se apilan en vertical en la misma columna. La línea de tiempo de tokens muestra el grupo como un bloque con su suma.
- **Tests:**
  - Dos pasos que tocan archivos distintos terminan fusionados.
  - Dos que tocan el mismo archivo pausan el flujo con la nota del choque.
- **Riesgo:** es la pieza más compleja de la fase y va al final. Si se complica, se puede aplazar sin bloquear el resto.

### 6.5 Exportar e importar flujos
- **Exportar:** en Flujos, botón «Exportar», que descarga `<slug>.yaml` (o lo copia al portapapeles).
- **Importar:** botón «Importar» que acepta un archivo o YAML pegado.
  - Se valida con `validateFlow`. Los modelos que no existen se marcan como error, con la opción de cambiarlos antes de guardar.
  - Si el slug ya existe, se pregunta si reemplazar o guardar como copia (`slug-2`).
- **Núcleo:** reutiliza `flow.save`. No hace falta un comando nuevo para exportar, porque el YAML ya está en el snapshot.
- **Tests:**
  - Un YAML con un modelo desconocido devuelve errores.
  - Importar con un slug repetido crea `slug-2`.

### 6.6 Disparadores nuevos
El disparador `schedule` (cron) ya existe. Faltan dos:
- **`commit`:** `{ type: commit, branch?: string, paths?: string[] }`.
  - El núcleo vigila `refs/heads/<branch>` con el mismo bucle de 60 s, sin hooks de git, para no tocar la configuración del repo.
  - Cuando llega un commit nuevo que toca alguno de los `paths` (glob), se crea la tarea «Commit abc1234: <mensaje>» y se aplica el flujo.
  - La primera lectura solo guarda el commit actual (la misma idea de línea base que en los PR).
  - Se ignoran los commits de fusión hechos por Hub IA, para no disparar en bucle.
- **`ci_failed`:** `{ type: ci_failed, workflow?: string, branch?: string }`.
  - Cada 2 minutos, junto con el sondeo de PR, ejecuta `gh run list --status failure --json databaseId,name,headBranch,headSha,url,createdAt`.
  - Por cada fallo nuevo crea la tarea «CI falló: <name> en <branch>». La descripción incluye el enlace y las últimas 80 líneas de `gh run view <id> --log-failed`.
  - El worktree parte del `headSha`.
  - No se publica nada en GitHub.
- **Base de datos (migración 10):** tabla `trigger_seen (kind, ref, seen_at)` para los commits y las ejecuciones de CI ya vistos. Se puede generalizar `pull_requests` o crear esta tabla aparte.
- **Interfaz:** `FlowSettings.tsx` gana las dos opciones, con sus campos.
- **Tests:** con un repo real de prueba y un `gh` simulado, como en `pull-requests.test.ts`.

**ADR-0019:** aprobación, reintento, paralelo y disparadores nuevos.

---

## Fase 7 — Código y git

### 7.1 Limpiar worktrees
- **En la pantalla Worktrees:**
  - Cada fila con tarea fusionada o sin tarea gana una casilla de selección.
  - Botón «Limpiar seleccionados», que muestra cuántos son y el espacio que se libera.
  - Antes de borrar, un diálogo de confirmación lista los worktrees. Si alguno tiene cambios sin confirmar, avisa en rojo y deja esos sin marcar por defecto.
- **Núcleo:** comando `worktrees.remove {keys[]}`, que usa `removeTaskWorktree` (es `git worktree remove` más borrar la rama `hub/*`).
  - Nunca toca worktrees que no estén en `.hub/worktrees`.
  - Nunca borra los de tareas en curso ni los que están en revisión con cambios, salvo que se marquen a mano.
- **Test:** se borran los elegidos y se rechaza uno en curso.

### 7.2 Abrir el worktree
- Botones «Abrir en el editor» y «Abrir terminal» en la tarea y en la fila de Worktrees.
- **Tauri:** comando `open_path {path, app}` en `lib.rs`, con la ruta limitada a `<repo>/.hub/worktrees/*`.
  - El editor es configurable en Ajustes: `code`, `cursor`, `zed` o el que se escriba. Por defecto, el primero que esté instalado.
  - La terminal es Terminal.app en macOS (`open -a Terminal <path>`).
- En el navegador de desarrollo, sin Tauri, los botones copian la ruta al portapapeles.

### 7.3 Tests del proyecto como semáforo
- **Ajustes del repo:** «Comando de tests», por ejemplo `pnpm test` o `node --test`. Se detecta solo a partir de `package.json` y se puede editar. Lleva un tiempo máximo de 5 min.
- **Motor:**
  - Tras cada paso que cambia archivos, si el flujo tiene `options.runTests: true` o el paso es Tester, corre el comando en el worktree.
  - Guarda el resultado en la tabla `test_runs (run_id, ok, duration_ms, tail)` de la migración 11.
  - Si falla, cuenta como fallo del paso para `onFail` (6.3).
- **Interfaz:** cada nodo del canvas muestra un punto verde, rojo o gris con los tests. Al hacer clic se ven las últimas líneas de la salida.
- **Informe semanal:** el «% terminado» por rol pasa a usar «terminado y con tests verdes» cuando hay datos. Esto mejora la señal de calidad de 5.5.
- **Seguridad:** el comando lo define el usuario, se ejecuta en el worktree y nunca se toma de un PR ni de un archivo del repo sin confirmación.

### 7.4 Agente para conflictos de fusión
- Si `task.merge` choca, hoy se muestra un error. Con este cambio:
  - Se ofrece «Resolver con un agente».
  - El núcleo hace la fusión inversa: trae la rama principal al worktree de la tarea y deja los marcadores de conflicto.
  - Lanza un paso con el rol `implementer`, un prompt específico (los archivos en conflicto y los dos traspasos) y el modelo elegido.
  - Cuando el agente termina sin marcadores pendientes, se reintenta la fusión normal.
- Si quedan marcadores, el flujo se pausa y se muestra el diff.
- **Test:** un conflicto simple en un archivo se resuelve con el CLI simulado y la fusión sale bien.

### 7.5 Revisión de PR como borrador local
- En las tareas creadas por el disparador `pull_request`, el último paso Reviewer puede escribir un borrador con la herramienta MCP `write_review_draft {summary, comments: [{path, line, body}]}`.
- **Interfaz:** en la tarea, un bloque «Borrador de revisión» con «Copiar todo» y un enlace al PR.
- Nunca se publica. Si algún día se quiere publicar con `gh pr review`, será una acción aparte que pide confirmación cada vez.

**ADR-0020:** limpieza, apertura, semáforo de tests, conflictos y borrador de revisión.

---

## Fase 8 — Context Hub

### 8.1 Explorador de memoria
- Reemplaza el marcador de la sección «Context Hub» con una pantalla de tres columnas:
  - **Filtros:** tipo (decisión, traspaso, nota, contexto), módulo y fecha.
  - **Lista** con buscador. Usa la búsqueda híbrida que ya existe (`Memory.search`).
  - **Detalle:** se puede editar el título y el texto de las decisiones y las notas, y borrar con confirmación.
- **Núcleo:** comandos `memory.list`, `memory.search`, `memory.update` y `memory.delete`. Al editar se reindexa (`Memory.index` reemplaza por `(source, ref)`).
- `CONTEXT.md` se edita desde aquí, con vista previa, y se guarda en el repo.
- **Tests:** editar una decisión cambia su resultado en la búsqueda; borrarla la quita del índice.

### 8.2 Importar documentos
- Botón «Importar documentos», que lista los candidatos del repo: `README*`, `docs/**/*.md`, `CLAUDE.md`, `AGENTS.md`, ADRs.
- El usuario marca cuáles. Se trocean por encabezados (`##`) y se indexan como `source: 'doc'` con `ref` = ruta y ancla.
- Hay que ampliar el tipo `MemorySource`, y la migración 12 solo si hace falta.
- Una reimportación reemplaza los trozos del mismo archivo.
- No llama a ningún modelo: los embeddings son locales.
- **Test:** un README con 3 secciones da 3 trozos, y buscarlos los encuentra.

### 8.3 Memoria por módulo en el mapa
- Al elegir un edificio, el panel del mapa gana la pestaña «Memoria», con las decisiones y los traspasos de ese módulo y sus tareas recientes.
- **Núcleo:** filtra por `tasks.module`. Las decisiones sin tarea se asignan por los archivos que mencionan.
- Es solo lectura y enlaza al explorador de 8.1.

**ADR-0021:** el explorador, los documentos importados y la memoria por módulo.

---

## Fase 9 — Experiencia de uso

### 9.1 Notificaciones del sistema
- Plugin `tauri-plugin-notification`.
- **Eventos que notifican:**
  - flujo terminado;
  - aprobación pendiente (6.2);
  - cuota agotada;
  - cuota recuperada, cuando hay trabajo esperando;
  - tests en rojo (7.3);
  - PR o CI detectado.
- Se configura por tipo en Ajustes. Solo notifica si la ventana no está activa.
- El permiso del sistema lo concede el usuario: la app lo pide y nunca lo aprueba sola.

### 9.2 Paleta de comandos ⌘K completa
- Hoy ⌘K solo enfoca el campo de tarea nueva. La paleta pasa a buscar en:
  - acciones: crear tarea, aplicar flujo a la tarea abierta, pausar o reanudar, esperar cuota, ir a cualquier sección;
  - tareas, flujos y worktrees por nombre.
- Se navega con el teclado. Las acciones recientes van primero.
- Es solo interfaz: cada acción usa un comando que ya existe.

### 9.3 Icono en la barra de menús
- Tauri `tray-icon`. El menú muestra:
  - las cuotas (5 h y semana) de cada proveedor;
  - las tareas en curso con su paso;
  - «Abrir Hub IA» y «Pausar todo».
- El icono cambia de color cuando algún proveedor supera el 90 %.
- Cerrar la ventana deja la app en la barra, si así se elige en Ajustes.

### 9.4 Varios repos a la vez (la más grande, va al final)
- **Hoy:** un núcleo por repo (`--repo`).
- **Propuesta:**
  - Un solo núcleo con un `Orchestrator` por repo, dentro de un `Workspace`.
  - Las cuotas y el router son compartidos, porque la suscripción es una sola.
  - La base de datos va por repo (`.hub/hub.sqlite`, como ahora), más una global en `~/.hub-ia` para cuotas y ajustes.
- **Interfaz:** el selector «ui-repo ▾» de la barra superior lista los repos abiertos y permite añadir uno con un diálogo de carpeta. El informe semanal suma todos.
- **Migración:** las cuotas se mueven de la base de cada repo a la global.
- **Riesgos:**
  - Es un cambio de arquitectura y necesita su propio ADR (ADR-0022) antes de escribir código.
  - Hay que decidir si los worktrees y el Context Hub siguen separados por repo. La propuesta es que sí.

**ADR-0022:** el espacio de trabajo con varios repos. Las notificaciones, la paleta y la barra de menús van en ADR-0023.

---

## Orden y tamaño aproximado

| Fase | Piezas | Orden dentro de la fase | Tamaño |
|---|---|---|---|
| 6 | 6.0–6.6 | 6.0 → 6.1 → 6.5 → 6.2 → 6.3 → 6.6 → 6.4 | Grande (6.4 es la más compleja) |
| 7 | 7.1–7.5 | 7.1 → 7.2 → 7.3 → 7.5 → 7.4 | Mediana |
| 8 | 8.1–8.3 | 8.1 → 8.2 → 8.3 | Mediana |
| 9 | 9.1–9.4 | 9.2 → 9.1 → 9.3 → 9.4 | 9.4 es grande; el resto, pequeñas |

**Migraciones previstas:**
- 10: intentos por paso y `trigger_seen`.
- 11: `test_runs`.
- 12: fuente `doc` en memoria, si hace falta.
- 13: base de datos global para varios repos.

## Preguntas antes de algunas piezas

1. **6.4 Paralelo:** ¿cada paso trabaja en su propio worktree y luego se fusiona (propuesta), o todos en el mismo, con riesgo de que se pisen?
2. **7.2 Editor:** ¿cuál usas? (VS Code, Cursor, Zed…)
3. **7.3 Tests:** ¿se corren después de cada paso que cambia código, o solo en los pasos Tester? La propuesta es solo en Tester, más una opción por flujo.
4. **9.4 Varios repos:** ¿la cuota y el presupuesto automático se comparten entre repos? La propuesta es que sí, porque la suscripción es una sola.
