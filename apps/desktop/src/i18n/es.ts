import type { MsgCode } from '@hub/shared';

/** Source dictionary (Spanish). Zones grow batch by batch; en.ts mirrors the same shape. */
export const es = {
  common: {
    justNow: 'hace un momento',
    cancel: 'Cancelar',
    close: 'Cerrar',
    save: 'Guardar',
    undo: 'Deshacer',
  },
  settings: {
    language: {
      hint: 'Se aplica al momento en toda la app y en la bandeja.',
      loadFailed: 'No se pudo cargar el idioma. Inténtalo de nuevo.',
    },
  },
  topbar: {
    simulated: 'Simulado',
    simulatedTitle: 'Sin orquestador: datos simulados',
    filters: {
      provider: 'Proveedor',
      level: 'Nivel',
      status: 'Estado',
      flow: 'Flujo',
      all: 'Todos',
      levelLow: 'Bajo · 1–2',
      levelMid: 'Medio · 3',
      levelHigh: 'Alto · 4–5',
      statusTodo: 'En cola',
      statusRunning: 'En curso',
      statusReview: 'Revisión',
      statusDone: 'Hecha',
      withFlow: 'Con flujo',
      withoutFlow: 'Sin flujo',
    },
    quota: {
      ariaWeek: '{name}: {pct}% de la semana',
      ariaSession: '{name}: {pct}% de la sesión de 5 horas',
      ariaUnknown: '{name}: sin datos de cuota recientes',
      staleHint: 'La ventana se reinició: se actualiza en la próxima ejecución',
      weekShort: 'sem',
    },
    quotaMenu: { title: 'Cuotas y uso', viewAll: 'Ver todo' },
    newTask: {
      label: 'Nueva tarea',
      placeholder: 'Nueva tarea o pega link Jira / #42…',
      importTitle: 'Importar título, descripción y rama desde Jira, GitHub Issues o Linear',
      import: 'Importar',
      expandTitle: 'Añadir descripción y modelo a la tarea',
      paletteTitle: 'Abrir paleta de comandos (⌘K)',
      detailsLabel: 'Detalles de la nueva tarea',
      detailsHeader: 'Nueva tarea · con descripción',
      importing: 'Importando ticket…',
      goToSettings: 'Ir a Ajustes',
      titlePlaceholder: 'Título corto (ej. APP-101: Soporte de auditoría)',
      descLabel: 'Descripción de la nueva tarea',
      descPlaceholder: 'Descripción, criterios de aceptación, ticket de Jira… (escribe / para usar un prompt)',
      subtasks: 'Subtareas',
      subtasksCount: 'Subtareas ({n})',
      removeSubtask: 'Quitar subtarea {item}',
      addSubtaskPlaceholder: '+ Añadir subtarea (Enter)…',
      addSubtask: 'Añadir subtarea',
      baseBranchLabel: 'Rama base (opcional)',
      baseBranchPlaceholder: 'Rama base: actual ({branch})',
      modelLabel: 'Modelo',
      modelAuto: 'Modelo: router automático',
      create: 'Crear tarea',
    },
    repo: {
      noProfile: 'Sin perfil',
      switchTitle: 'Cambiar repositorio o gestionar perfiles de workspace',
      menuLabel: 'Repositorios abiertos',
      workspaceHeader: 'Espacio de trabajo · cuotas compartidas',
      profiles: 'Perfiles',
      runningTitle: '{n, plural, one {# ejecución activa} other {# ejecuciones activas}}',
      removeTitle: 'Quitar {name} del espacio de trabajo',
      removeAria: 'Quitar {name}',
      noRepo: 'Sin repositorio abierto',
      newProfile: 'Nuevo perfil de workspace',
      profilePlaceholder: 'Ej. Trabajo · Personal',
      colorAria: 'Color {color}',
      moreOptions: 'Más opciones en Ajustes →',
      pathPlaceholder: '/ruta/al/repositorio',
      open: 'Abrir',
      addRepo: 'Añadir repositorio…',
      createProfile: 'Crear perfil de workspace…',
    },
  },
  toasts: {
    handoffReady: 'Traspaso listo. El siguiente agente arranca con el contexto del Context Hub.',
    flowGenerated: 'Flujo generado con {model}. Revísalo y guárdalo.',
    flowGeneratedFrom: 'Flujo generado desde {source} con {model}. Revísalo y guárdalo.',
    warningsSuffix: ' Avisos: {warnings}',
    testsFailedTitle: 'Tests en rojo',
    githubActivityTitle: 'Actividad en GitHub',
    permissionTitle: 'Permiso de comando',
    permissionBody: '«{title}» pide ejecutar: {command}',
    workflowFinished: 'Flujo terminado: revisa los cambios y fusiona.',
    viewChanges: 'Ver cambios',
    workflowFinishedTitle: 'Flujo terminado',
    workflowFinishedInModule: '«{slug}» terminó en {module}. Revisa los cambios.',
    workflowFinishedInRepo: '«{slug}» terminó en el repo. Revisa los cambios.',
    achievementUnlocked: 'Logro desbloqueado: {name}. Su premio ya está equipado en el mapa.',
    approvalPendingTitle: 'Aprobación pendiente',
    approvalPendingBody: '«{name}» espera tu visto bueno.',
    quotaExhaustedTitle: 'Cuota agotada',
    quotaExhaustedBody: '{name} ({window}) llegó al 100 %.',
    quotaRecoveredTitle: 'Cuota recuperada',
    quotaRecoveredBody: '{name} vuelve a tener cuota para el trabajo en espera.',
    switchConfirmed: 'Ahora en {label}. El contexto viajó por el Context Hub.',
    switchConfirmedPlain: 'Proveedor cambiado.',
    switchUndone: 'Cambio deshecho. La tarea volvió a su modelo original.',
    pathCopied: 'Ruta copiada al portapapeles: {path}',
    worktreeAt: 'Worktree en: {path}',
  },
  core: {
    error: { raw: '{detail}' },
    arena: {
      ready: 'Arena lista: compara las propuestas y elige la ganadora.',
      allFailed: 'Ninguna propuesta de la Arena terminó bien.',
      picked: 'Ganó {model}: su propuesta es ahora el trabajo de la tarea.',
    },
    workspace: {
      flowFinished: '[{repo}] Flujo «{flow}» terminado.',
      repoAdded: 'Repositorio «{repo}» añadido al espacio de trabajo.',
      repoRemoved: 'Repositorio «{repo}» quitado del espacio de trabajo.',
      taskCreated: 'Tarea «{title}» creada en {repo}.',
    },
    library: {
      templatesAdded:
        'Plantillas añadidas: {rules, plural, one {# regla} other {# reglas}} y {prompts, plural, one {# prompt} other {# prompts}}.',
      templatesPresent: 'Las plantillas ya estaban en tu librería.',
    },
    task: {
      quotaBack: '«{title}»: {model} tiene cuota de nuevo; la tarea arranca.',
      merged: '«{title}» fusionada en {target} ({files, plural, one {# archivo} other {# archivos}}).',
    },
    flow: { savedWithWarnings: 'Flujo guardado con avisos: {warnings}' },
    memory: {
      contextSaved: 'CONTEXT.md guardado y reindexado.',
      decisionUpdated: 'Decisión actualizada y reindexada.',
      noteUpdated: 'Nota actualizada y reindexada.',
      noteSaved: 'Nota guardada en el Context Hub.',
      entryDeleted: 'Entrada eliminada de la memoria.',
      imported:
        '{files, plural, one {# documento importado} other {# documentos importados}} ({chunks, plural, one {# sección indexada} other {# secciones indexadas}} localmente).',
    },
    rules: {
      missing: 'Reglas no encontradas en la librería: {slugs}.',
      truncated: 'Las reglas activas superan {max} caracteres: se aplicaron solo las {count} primeras.',
    },
    tests: { failed: 'Tests del proyecto en rojo ({seconds} s).' },
    merge: {
      conflictsLeft: 'Aún quedan marcadores de conflicto en {files}. Revisa el diff antes de fusionar.',
      resolving: 'Resolviendo conflictos en {files} con {model}…',
    },
    run: {
      budgetWarning: '{model} va por el {pct} % del presupuesto de la ejecución ({used} de {limit}).',
      budgetStopped: 'Ejecución detenida: llegó a su presupuesto de {limit} tokens. Puedes continuarla con Pasar la posta.',
    },
    quota: {
      overage:
        '{provider} superó el límite de la sesión y está usando uso adicional, que se cobra aparte de la suscripción. Nexo no le asignará trabajo nuevo.',
      overageUntil:
        '{provider} superó el límite de la sesión y está usando uso adicional, que se cobra aparte de la suscripción. Nexo no le asignará trabajo nuevo hasta las {time}.',
    },
    worktrees: {
      removed: '{count, plural, one {# worktree eliminado} other {# worktrees eliminados}}.',
      removedFreed: '{count, plural, one {# worktree eliminado} other {# worktrees eliminados}} ({size} liberados).',
      orphansRemoved: '{count, plural, one {# worktree huérfano eliminado} other {# worktrees huérfanos eliminados}}.',
    },
    city: {
      interiorReset: 'Interior de «{module}» restablecido a subcarpetas automáticas.',
      interiorOrganized: 'Interior de «{module}» organizado con {model}: {count} sub-módulos guardados en .hub/city.json.',
      organized: 'Ciudad organizada con {model}: {count} módulos guardados en .hub/city.json.',
    },
    doctor: {
      statusLineInstalled: 'statusLine de Claude instalado en {path}.',
      statusLineInstalledBackup: 'statusLine de Claude instalado en {path} (respaldo guardado en settings.json.bak).',
    },
    pr: {
      commentPosted: 'Comentario publicado en GitHub.',
      approved: 'PR #{number} aprobado en GitHub.',
      changesRequested: 'Cambios solicitados en el PR #{number} publicados en GitHub.',
      reviewPosted: 'Revisión del PR #{number} publicada en GitHub.',
      merged: 'PR #{number} fusionado en GitHub ({method}).',
      failedChecksRerun: 'Checks fallidos relanzados en GitHub Actions.',
      ciRerun: 'Ejecución de CI relanzada en GitHub Actions.',
      created: 'PR #{number} creado en GitHub.',
      createdNoNumber: 'PR creado en GitHub.',
      taskCreated: 'Tarea creada en el worktree del PR #{number} ({taskId}).',
      alreadyLinked: 'PR #{number} ya está vinculado a la tarea {taskId}.',
      fixCiStarted: 'Agente iniciado en el worktree del PR #{number} para corregir el CI (tarea {taskId}).',
      addressReviewStarted: 'Agente iniciado en el worktree del PR #{number} para atender la revisión (tarea {taskId}).',
      triggerUnavailable:
        'Hay flujos con disparador de pull request, pero no puedo leer los PR: revisa que `gh` esté instalado, con sesión (`gh auth login`) y que el repo tenga un remoto en GitHub.',
      flowApplied: 'PR #{number}: se aplica el flujo «{flow}».',
    },
    commit: { flowApplied: 'Commit {sha} en {branch}: se aplica el flujo «{flow}».' },
    ci: {
      triggerUnavailable:
        'Hay flujos con disparador de fallo de CI, pero no puedo leer GitHub Actions: revisa que `gh` esté instalado y con sesión (`gh auth login`).',
      flowApplied: 'CI falló ({run}): se aplica el flujo «{flow}».',
    },
  },
} as const;

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
type Paths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];

export type Messages = Widen<typeof es>;
export type MessageKey = Paths<Messages>;

// Every core message code needs its Spanish text (spec §6): fails typecheck if one is missing.
type MissingCore = Exclude<`core.${MsgCode}`, MessageKey>;
export const _coreComplete: [MissingCore] extends [never] ? true : MissingCore = true;
