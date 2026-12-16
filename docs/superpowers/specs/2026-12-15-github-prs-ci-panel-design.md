# Diseño · Panel Detallado de PRs y CI de GitHub (Plan 5 · Fase 15)

Fecha: 2026-12-15  
Estado: Aprobado en diseño · Pendiente revisión final de spec

---

## 1. Objetivo y alcance

Dar a Nexo un panel dedicado, interactivo y vivo (**«PRs y CI»**) para supervisar, revisar y actuar sobre los Pull Requests y pipelines de CI de GitHub del **repositorio activo**, siempre a través del CLI oficial local `gh` (sin leer ni tocar tokens OAuth).

### Principios y límites
- **Aislamiento por repositorio:** nunca se mezclan PRs de distintos repositorios. Al cambiar de repo en el `RepoSwitcher`, el panel muestra exclusivamente los PRs del repositorio activo.
- **Acciones explícitas:** cualquier escritura hacia GitHub (comentar, aprobar, pedir cambios, fusionar, re-ejecutar workflow o crear PR) ocurre solo tras clic explícito del usuario (y confirmación para fusionar).
- **Puente directo con agentes locales:** desde un check de CI en rojo o un hilo de comentarios de revisión se puede lanzar un agente sobre el worktree aislado del PR en 1 clic.
- **Presupuesto de rendimiento ([PERFORMANCE.md](../../PERFORMANCE.md)):** la pantalla y sus modales se cargan con `React.lazy`, el polling adaptativo solo corre cuando el panel está abierto y todos los popovers usan `bg-panel-solid` + `animate-[menu-in_.11s_ease-out]`.

---

## 2. Arquitectura y flujo de datos

### 2.1 Tipos compartidos (`packages/shared/src/types.ts` y `events.ts`)

```ts
export type PrStateFilter = 'open' | 'closed' | 'all';
export type PrCheckStatus = 'queued' | 'in_progress' | 'completed';
export type PrCheckConclusion = 'success' | 'failure' | 'neutral' | 'cancelled' | 'skipped' | 'timed_out' | 'action_required' | 'pending';

export interface PrCheckRun {
  id: string;
  name: string;
  workflowName?: string;
  status: PrCheckStatus;
  conclusion: PrCheckConclusion;
  startedAt?: string;
  completedAt?: string;
  detailsUrl?: string;
  /** Extracted GitHub Actions run id from detailsUrl, when available. */
  runId?: string;
}

export interface PrSummary {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  author: string;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | '';
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus?: string;
  labels: { name: string; color?: string }[];
  reviewRequests: string[];
  updatedAt: string;
  checks: PrCheckRun[];
  /** Linked local Nexo task id if already checked out as a task. */
  linkedTaskId?: string;
}

export interface PrReviewComment {
  id: number;
  author: string;
  body: string;
  path?: string;
  line?: number;
  diffHunk?: string;
  inReplyToId?: number;
  createdAt: string;
  url?: string;
}

export interface PrReviewEntry {
  id: string;
  author: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';
  body: string;
  submittedAt: string;
}

export interface PrCommitEntry {
  oid: string;
  messageHeadline: string;
  author: string;
  committedDate: string;
}

export interface PrFileEntry {
  path: string;
  additions: number;
  deletions: number;
  status?: string;
}

export interface PrDetail extends PrSummary {
  body: string;
  reviews: PrReviewEntry[];
  comments: PrReviewComment[];
  reviewThreads: PrReviewComment[][];
  commits: PrCommitEntry[];
  files: PrFileEntry[];
}
```

### 2.2 Comandos y eventos WebSocket

**Comandos (`HubCommand`):**
- `{ c: 'pr.list'; state?: PrStateFilter; force?: boolean }`
- `{ c: 'pr.detail'; number: number; force?: boolean }`
- `{ c: 'pr.diff'; number: number }`
- `{ c: 'pr.checkLog'; number: number; runId: string; checkName?: string }`
- `{ c: 'pr.watch'; active: boolean; number?: number }` — activa/ajusta el polling adaptativo solo mientras la pantalla está visible.
- `{ c: 'pr.comment'; number: number; body: string }`
- `{ c: 'pr.review'; number: number; event: 'approve' | 'request_changes' | 'comment'; body?: string }`
- `{ c: 'pr.merge'; number: number; method: 'squash' | 'merge' | 'rebase'; deleteBranch?: boolean }`
- `{ c: 'pr.rerunCheck'; number: number; runId: string; failedOnly?: boolean }`
- `{ c: 'pr.create'; title: string; body?: string; head: string; base?: string; draft?: boolean }`
- `{ c: 'pr.checkoutTask'; number: number }` — crea/reutiliza tarea local en el worktree del PR.
- `{ c: 'pr.fixCi'; number: number; runId?: string; checkName?: string; logExcerpt?: string }` — crea/reutiliza tarea en el worktree del PR y arranca un agente con el log del check fallido.
- `{ c: 'pr.addressReview'; number: number; commentIds?: number[] }` — crea/reutiliza tarea en el worktree del PR y arranca un agente con los comentarios de review seleccionados o pendientes.

**Eventos (`HubEvent`):**
- `{ t: 'pr.listed'; state: PrStateFilter; prs: PrSummary[]; viewerLogin?: string; updatedAt: string; error?: { code: 'no-gh' | 'no-auth' | 'no-remote' | 'error'; message: string } }`
- `{ t: 'pr.detailed'; detail: PrDetail; updatedAt: string }`
- `{ t: 'pr.diff'; number: number; files: FileDiff[] }`
- `{ t: 'pr.checkLog'; number: number; runId: string; log: string; truncated: boolean }`
- `{ t: 'pr.actionResult'; action: string; number?: number; ok: boolean; message: string; url?: string }`

### 2.3 Servicio de núcleo (`packages/core/src/pr-panel.ts`)

Módulo dedicado, con ejecutor `probe` inyectable para pruebas unitarias rápidas sin red:
- **Normalización de `statusCheckRollup`:** GitHub devuelve tanto objetos `CheckRun` (`__typename: 'CheckRun'`, `status`, `conclusion`, `workflowName`, `detailsUrl`, `startedAt`, `completedAt`) como `StatusContext` clásicos (`__typename: 'StatusContext'`, `context`, `state`, `targetUrl`). Ambos se unifican a `PrCheckRun`.
- **Extracción de `runId`:** regex `/\/actions\/runs\/(\d+)/` sobre `detailsUrl`.
- **Logs de fallos:** `gh run view <runId> --log-failed` con recorte seguro a las últimas 400 líneas / 120 KB para mantener el canal WebSocket ágil.
- **Parseo de diff:** `gh pr diff <num>` convertido a `FileDiff[]` (reutilizando/compartiendo la lógica de parseo de patches de `packages/core/src/git.ts`).
- **Agrupación de hilos de revisión:** `gh api repos/{owner}/{repo}/pulls/<num>/comments --paginate` agrupado por raíz (`in_reply_to_id`) y ordenado cronológicamente por archivo y línea.
- **Polling adaptativo (en `Orchestrator`):**
  - Desactivado por defecto cuando `prWatch.active === false`.
  - Cuando `prWatch.active === true`: intervalo de **15 s** si cualquier PR abierto o el PR seleccionado tiene al menos un check `queued` o `in_progress`; **60 s** si todos los checks están completados.
  - Deduplicación de refrescos concurrentes (`busy` guard) y limpieza total en `close()`.
- **Vínculo con tareas locales:** se consulta la tabla `pull_requests` de `hub.sqlite` para marcar `linkedTaskId` en cada `PrSummary` y reutilizar la misma tarea/worktree al lanzar `pr.fixCi`, `pr.addressReview` o `pr.checkoutTask`.

---

## 3. Experiencia de usuario (`apps/desktop/src/screens/PrsScreen.tsx`)

### 3.1 Navegación y señales vivas
- Nuevo botón en `IconRail`: **«PRs y CI»** (`GitPullRequest`), con punto discreto en rojo si hay fallos de CI en el listado actual o pulso ámbar si hay checks corriendo.
- Entrada en `CommandPalette` (`⌘K`): *Ir a PRs y CI* y búsqueda rápida de los PRs cargados del repo activo.

### 3.2 Layout maestro-detalle
- **Columna izquierda (~340 px):**
  - Chips de filtro: `Abiertos`, `Mis PRs`, `Para revisar`, `Borradores`, `Cerrados`.
  - Buscador por título, `#número`, rama o autor.
  - Barra de estado viva: indicador verde con pulso suave cuando el monitoreo automático está activo (`En vivo · 15s` / `60s`), timestamp de última actualización, botón de refresco manual y botón **`+ Crear PR`**.
  - Tarjetas de PR con: `#num`, título, badge de estado, autor, `head → base`, etiquetas, `+N / -M`, veredicto de review y **mini-barra segmentada de CI** (cada segmento refleja un check: verde, rojo, gris o pulso ámbar animado si está corriendo).
- **Panel derecho (detalle):**
  - **Cabecera sticky:** título, `#num`, ramas `head → base`, estado de mergeabilidad (*Listo*, *Conflictos*, *Checks pendientes*), botones: *Traer como tarea*, *Abrir en GitHub*, popover *Revisar* (*Aprobar* / *Pedir cambios* / *Comentar*) y popover *Fusionar* (estrategia Squash/Merge/Rebase + checkbox borrar rama + confirmación).
  - **Sección protagonista · Pipeline de CI línea por línea:**
    - Cabecera con barra de progreso animada (*N/M pasaron*, contador de fallos y en curso), botón **Re-ejecutar fallidos** y CTA **«Arreglar CI con agente»** cuando existe al menos un fallo.
    - Lista línea por línea estilo GitHub: cada `PrCheckRun` en su propia fila con:
      - Icono de estado vivo: spinner animado ámbar si `in_progress`/`queued`, `✓` verde si `success`, `✗` rojo si `failure`/`timed_out`/`action_required`, `○` gris si `skipped`/`neutral`/`cancelled`.
      - Nombre del check + etiqueta discreta del `workflowName`.
      - Duración calculada (con contador vivo por segundo únicamente dentro del subcomponente de una fila `in_progress`).
      - Botón **Re-ejecutar** (si tiene `runId`), enlace externo a GitHub y expansión inline al hacer clic en cualquier check fallido para leer el log con resaltado de líneas de error, botón copiar y **«Enviar este fallo al agente»**.
  - **Pestañas del detalle:**
    1. **Conversación y reviews (`N`):** descripción con checklists Markdown, chips de revisores, hilos de revisión inline (mostrando `archivo:línea`, fragmento de `diffHunk` y mensajes) con botón **«Atender con agente»** por hilo o global, y caja de comentario rápido.
    2. **Archivos (`N`):** lista filtrable con `+N / -M` y visor de diff con resaltado ligero (`diffSyntax.ts`).
    3. **Commits (`N`):** lista de commits con SHA corto, mensaje, autor y fecha.

### 3.3 Modal `+ Crear PR`
- Superficie sólida `bg-panel-solid border border-line-strong animate-[menu-in_.11s_ease-out]`.
- Permite elegir la rama origen (incluyendo ramas de worktrees `hub/<taskId>` pre-rellenando título y descripción de la tarea asociada), rama destino, título, cuerpo Markdown y toggle *Crear como borrador (Draft)*.

### 3.4 Manejo de errores y estados vacíos
- Si `gh` no está instalado (`no-gh`), falta sesión (`no-auth`) o la carpeta no tiene remoto de GitHub (`no-remote`), el panel muestra un estado claro con el comando correspondiente (`gh auth login`, `brew install gh`) y botón directo a **Nexo Doctor**.
- Si una acción de escritura falla (p. ej. permisos insuficientes o protección de rama al fusionar), se muestra el mensaje exacto de `gh` en un aviso claro sin perder el borrador escrito por el usuario.

---

## 4. Rendimiento y pruebas

- **Lazy loading:** `PrsScreen` y subcomponentes en chunk diferido (`React.lazy` en `App.tsx`), manteniendo `dist/assets/index-*.js <= 450 kB`.
- **Cero parpadeo sobre WebGL:** todos los popovers y modales (*Revisar*, *Fusionar*, *Crear PR*) usan `bg-panel-solid` y `animate-[menu-in_.11s_ease-out]`, sin `backdrop-blur-*` ni `animate-[pop_...]`.
- **Aislamiento de re-renders:** temporizador de duración de checks en curso encapsulado dentro del componente de fila `CheckRow`, y constantes `EMPTY` en selectores de Zustand.
- **Tests (`packages/core/src/pr-panel.test.ts`):**
  1. Normalización de `CheckRun` y `StatusContext`, extracción de `runId` y detección de checks activos para polling adaptativo.
  2. Parseo y truncado seguro de logs fallidos (`pr.checkLog`) y diff de PR (`pr.diff`).
  3. Agrupación de hilos de review por `in_reply_to_id`.
  4. Clasificación de errores de `gh` (`no-gh`, `no-auth`, `no-remote`).
  5. Integración con `Orchestrator`: `pr.checkoutTask`, `pr.fixCi` y `pr.addressReview` creando/reutilizando tarea y worktree con el contexto correcto.
