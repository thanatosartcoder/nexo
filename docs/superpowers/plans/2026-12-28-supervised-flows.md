# Flujos supervisados y tarjeta de punto de control: plan de implementación

> **Para agentes:** SUB-SKILL OBLIGATORIA: usa superpowers:subagent-driven-development (recomendada) o superpowers:executing-plans para ejecutar este plan tarea a tarea. Los pasos usan casillas (`- [ ]`) para el seguimiento.

**Objetivo:** que un flujo se pueda detener tras cada paso de agente (modo supervisado o `pause: true`) y enseñe una tarjeta. La tarjeta dice qué hizo el paso (handoff, archivos `+/−`, tests, tokens) y permite aprobar, rehacer el paso, editar las instrucciones del siguiente o saltarlo.

**Arquitectura:**
- **Reutiliza la pausa de aprobación del motor.** Un punto de control es `status = 'paused'` con `note = 'checkpoint'`.
- **Instantánea por paso.** Al empezar cada paso se guarda un árbol git escrito con un índice temporal. Al pausar se compara con el árbol actual.
- **Datos guardados.** Los datos de la tarjeta se calculan al pausar y se guardan en `workflow_runs.checkpoint`, así que `view()` sigue siendo síncrona.
- **Escritorio.** Una tarjeta nueva en el chunk de `TaskDrawer`, un interruptor al aplicar el flujo y una casilla en el editor de pasos.

**Stack:** TypeScript, Node (core), SQLite (better-sqlite3), zod, React 19, Zustand 5, Tailwind v4 (solo clases ya existentes), Vitest (entorno node, `renderToString`).

**Spec:** `docs/superpowers/specs/2026-12-28-supervised-flows-design.md`

## Restricciones globales

- **Idioma:** código, comentarios y commits en inglés; la documentación interna en español. La app se llama «Nexo».
- **Commits:** cada commit termina exactamente con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Usa `git add` con rutas explícitas: nunca añadas nada bajo `.superpowers/`.
- **No tocar:** `~/.hub-ia`, `.hub/`, las ramas `hub/<taskId>`. Nunca uses un `git stash` a secas.
- **CSS:**
  - El CSS global debe quedar en ≤ 90000 B; hoy está en 89788 B.
  - No se añaden clases nuevas de Tailwind, ni siquiera en comentarios o tests. Antes de usar un token de clase, comprueba que ya existe en `apps/desktop/src`.
  - Los valores dinámicos van en `style={{…}}`.
- **JS:**
  - Index eager + Lumi ≤ 168500 B; hoy está en 139386 B.
  - La tarjeta va en el chunk lazy de `TaskDrawer`.
  - `grep -c ZodError` sobre el chunk index tiene que dar 0.
- **i18n:**
  - Todo texto visible va por `t()`, con entradas en `apps/desktop/src/i18n/es.ts` y en `en.ts`. Las cadenas en español dicen «fusionar», no «mergear».
  - Los códigos nuevos de mensajes del core van en `packages/shared/src/messages.ts`, y su traducción en los catálogos del escritorio, como los `flow.*` que ya existen.
  - `pnpm check:i18n` tiene que dar 0.
- **Rendimiento:**
  - Selectores de Zustand estables: ninguno devuelve objetos o arrays nuevos.
  - Sin timers en reposo.
  - Las animaciones solo usan transform y opacity, y respetan el movimiento reducido.
  - Pasar `docs/PERFORMANCE.md`.
- **Seguridad:** git siempre con array de argumentos (`execFile`), nunca con shell. Las instrucciones editadas se limitan a 4000 caracteres (el mismo límite que `StepSchema.instructions`).
- **Gate final:** `pnpm turbo run typecheck test` (24/24), `pnpm check:i18n` = 0 y `npx vite build` en `apps/desktop` sin errores.

---

### Tarea 1: Contratos, esquema, DB y primitivas git

**Archivos:**
- Modificar: `packages/workflows/src/schema.ts` (`StepSchema`)
- Modificar: `packages/workflows/src/parse.ts` (`flowToYaml`; comprobar que `pause` sobrevive)
- Modificar: `packages/db/src/schema.ts` (migración 20)
- Modificar: `packages/shared/src/types.ts`, `packages/shared/src/events.ts`, `packages/shared/src/messages.ts`
- Modificar: `packages/core/src/git.ts`
- Tests: `packages/workflows/src/workflows.test.ts`, `packages/core/src/git-snapshot.test.ts` (nuevo)

**Interfaces que produce:**
```ts
// packages/shared/src/types.ts
export interface CheckpointFile { path: string; status: FileDiff['status']; additions: number; deletions: number }
export interface CheckpointView {
  step: number;                // 0-based index of the step that just finished
  label: string;               // English step label (agentStepLabel)
  role?: Role;                 // role id when the step has no name, for UI translation
  model?: ModelRef;            // model of the step's last run
  tokens: number;
  tests?: { ok: boolean; durationMs: number };
  files?: CheckpointFile[];    // undefined = no snapshot / git failed
  filesTotal?: number;         // total changed files (files is capped at 50)
  handoff?: { done: string[]; pending: string[]; risks?: string };
  next?: { step: number; label: string; role?: Role; model?: ModelRef; instructions?: string; editable: boolean };
  at: string;
}
// WorkflowView gains:
supervised?: boolean;
checkpoint?: CheckpointView;
// TaskDiff gains:
scope?: { kind: 'step'; step: number; label: string; workflowRunId: string };
```
```ts
// packages/shared/src/events.ts (HubCommand)
| { c: 'flow.apply'; taskId: string; slug: string; supervised?: boolean }
| { c: 'workflow.approve'; workflowRunId: string; note?: string; nextInstructions?: string; skipNext?: boolean }
| { c: 'workflow.checkpointDiff'; workflowRunId: string }
```
```ts
// packages/shared/src/messages.ts
'flow.checkpointPending': 'Flow “{flow}” is waiting for your review after {step}.',
'flow.checkpointWaiting': 'Review what {step} did and approve, redo it or change the next step.',
'flow.stepSkipped': 'Flow “{flow}”: skipped {step}.',
'flow.checkpointGone': 'This step’s snapshot is no longer available.',
```
(`{step}` sigue la convención de `stepParams`: también llega `stepRole` cuando el paso no tiene nombre. Revisa cómo se traducen los `flow.*` existentes con `stepRole` en el escritorio y haz lo mismo.)

```ts
// packages/core/src/git.ts
/** Tree id of the worktree as it is now (tracked + untracked, respecting .gitignore), via a throwaway index. */
export async function snapshotTree(path: string): Promise<string>;
/** Files changed between two tree ids, parsed like taskDiff. */
export async function treeDiff(path: string, from: string, to: string): Promise<FileDiff[]>;
```

- [ ] **Paso 1: Esquema.** En `StepSchema` añade `pause: z.boolean({ error: 'flow.issue.pauseBoolean' }).optional()`, con un comentario: "Supervised flows (Fase 26): always stop after this step for review". Añade `'flow.issue.pauseBoolean': 'pause must be true or false.'` donde viven los demás `flow.issue.*`; búscalo con `grep -rn "flow.issue.integer" packages`. `flowToYaml` ya serializa `f.steps` tal cual: comprueba que `pause: false` no se escribe. Si zod lo conserva, normaliza en `flowToYaml` con `steps: f.steps.map(s => ('pause' in s && !s.pause ? omit(s, 'pause') : s))`, sin cambiar los pasos paralelos.

- [ ] **Paso 2: Test del esquema** (en `workflows.test.ts`):
```ts
it('accepts pause on a step and keeps it through YAML', () => {
  const yaml = `name: P\nversion: 1\ntrigger: manual\nsteps:\n  - role: planner\n    model: claude-opus-5-5\n    pause: true\n  - role: implementer\n    model: claude-sonnet-5-5\n`;
  const r = parseFlowYaml(yaml);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect((r.flow.steps[0] as { pause?: boolean }).pause).toBe(true);
  expect(flowToYaml(r.flow)).toContain('pause: true');
});
it('rejects a non-boolean pause', () => {
  const r = parseFlowYaml(`name: P\nversion: 1\ntrigger: manual\nsteps:\n  - role: planner\n    model: claude-opus-5-5\n    pause: "yes"\n`);
  expect(r.ok).toBe(false);
});
```
Ajusta los nombres `parseFlowYaml` y `flowToYaml` a lo que ya importa el archivo de tests. Ejecuta `cd packages/workflows && npx vitest run`.

- [ ] **Paso 3: Migración 20** al final del array de `packages/db/src/schema.ts`:
```ts
  // 20 · Fase 26: supervised flows. Per-step worktree snapshots (tree ids) and the stored checkpoint card.
  `
  ALTER TABLE workflow_runs ADD COLUMN supervised INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE workflow_runs ADD COLUMN step_bases TEXT;
  ALTER TABLE workflow_runs ADD COLUMN checkpoint TEXT;
  `,
```

- [ ] **Paso 4: Tipos, comandos y mensajes de shared.** Añade lo de *Interfaces que produce*. Si existe un validador zod de comandos (búscalo con `grep -rn "'workflow.reject'" packages`), añade los campos opcionales y el comando nuevo también allí.

- [ ] **Paso 5: Extrae el análisis del diff en `git.ts`.** Saca de `taskDiff` el bloque que convierte `names`, `nums` y `patch` en `FileDiff[]` a una función `parseDiffOutput(names: string, nums: string, patch: string): FileDiff[]`. `taskDiff` la llama y su resultado no cambia (los tests existentes lo cubren).

- [ ] **Paso 6: `snapshotTree` y `treeDiff`:**
```ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

async function gitEnv(cwd: string, args: string[], env: Record<string, string>): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, ...env } });
  return stdout;
}

export async function snapshotTree(path: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'nexo-snap-'));
  const env = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    await gitEnv(path, ['read-tree', 'HEAD'], env);
    await gitEnv(path, ['add', '-A'], env);
    return (await gitEnv(path, ['write-tree'], env)).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function treeDiff(path: string, from: string, to: string): Promise<FileDiff[]> {
  const [names, nums, patch] = await Promise.all([
    git(path, ['diff', '-M', '--name-status', from, to]),
    git(path, ['diff', '-M', '--numstat', from, to]),
    git(path, ['diff', '-M', from, to]),
  ]);
  return parseDiffOutput(names, nums, patch);
}
```

- [ ] **Paso 7: Test con un repo real** (`packages/core/src/git-snapshot.test.ts`). Crea un repo temporal con `git init`, configura `user.email t@example.com` y `user.name T` en el repo local, crea `a.txt` con 2 líneas y haz commit. Después:
```ts
it('snapshots without touching the index and diffs two trees', async () => {
  const before = await snapshotTree(dir);
  writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
  writeFileSync(join(dir, 'b.txt'), 'new\n');
  const after = await snapshotTree(dir);
  expect(await git(dir, ['diff', '--cached', '--name-only'])).toBe('');
  const files = await treeDiff(dir, before, after);
  expect(files.find((f) => f.path === 'a.txt')).toMatchObject({ status: 'modified', additions: 1, deletions: 0 });
  expect(files.find((f) => f.path === 'b.txt')).toMatchObject({ status: 'added', additions: 1 });
});
it('respects .gitignore', async () => {
  writeFileSync(join(dir, '.gitignore'), 'secret.txt\n');
  writeFileSync(join(dir, 'secret.txt'), 'x\n');
  const tree = await snapshotTree(dir);
  expect(await git(dir, ['ls-tree', '-r', '--name-only', tree])).not.toContain('secret.txt');
});
```
Ejecuta `cd packages/core && npx vitest run src/git-snapshot.test.ts` y el test de diff que ya existe (búscalo con `grep -ln taskDiff src/*.test.ts`).

- [ ] **Paso 8: Typecheck y commit.** Ejecuta `pnpm turbo run typecheck` y luego `git add` de los archivos tocados y `git commit -m "feat(core): flow step pause flag, snapshot trees and checkpoint contracts"`, con el trailer.

---

### Tarea 2: Motor de flujos y orquestador

**Archivos:**
- Modificar: `packages/core/src/repo.ts` (`insertWorkflowRun`, `updateWorkflowRun`)
- Modificar: `packages/core/src/workflow-engine.ts`
- Modificar: `packages/core/src/orchestrator.ts` (host, comandos)
- Modificar: `packages/core/src/agent-text.ts` (nota para el agente al rehacer)
- Test: `packages/core/src/orchestrator.fase26.test.ts` (nuevo; sigue el patrón de `orchestrator.fase6.test.ts`, que ya prueba approve y reject)

**Interfaces que consume:** de la Tarea 1, `CheckpointView`, `snapshotTree`, `treeDiff`, los comandos y los mensajes.

**Interfaces que produce:**
- `EngineHost.snapshotWorktree?(taskId): Promise<string | undefined>`
- `EngineHost.stepDiff?(taskId, fromTree): Promise<FileDiff[] | undefined>`
- `WorkflowEngine.apply(taskId, slug, opts: { auto?: boolean; supervised?: boolean })`
- `WorkflowEngine.approve(wfId, note?, opts?: { nextInstructions?: string; skipNext?: boolean })`
- `WorkflowEngine.checkpointDiff(wfId): Promise<TaskDiff>`

- [ ] **Paso 1: Repo.**
  - `insertWorkflowRun` acepta `supervised?: boolean` y lo guarda (1 o 0).
  - `updateWorkflowRun` acepta `stepBases?: Record<string, string>`, que se guarda como JSON en `step_bases`.
  - También acepta `checkpoint?: CheckpointView | null`, como JSON o `NULL`.

- [ ] **Paso 2: Host en el orquestador.** Donde se construye el `EngineHost` (busca `startArena:` en `orchestrator.ts`), implementa:
  - `snapshotWorktree: async (taskId) => { const p = taskWorktreePath(this.repoPath, taskId); return existsSync(p) ? snapshotTree(p).catch(() => undefined) : undefined; }`. Usa el mismo nombre de ruta del repo que use el resto del orquestador.
  - `stepDiff: async (taskId, from) => { … const to = await snapshotTree(p); return treeDiff(p, from, to); }`, que devuelve `undefined` si algo falla.

- [ ] **Paso 3: `apply`.** Firma `apply(taskId, slug, opts: { auto?: boolean; supervised?: boolean } = {})`. La regla es `const supervised = !opts.auto && (opts.supervised ?? true)`; se pasa a `insertWorkflowRun`. En el orquestador: `case 'flow.apply': await this.workflows.apply(cmd.taskId, cmd.slug, { supervised: cmd.supervised })`. Las llamadas con `{ auto: true }` no cambian.

- [ ] **Paso 4: Instantánea al empezar un paso.**
  - En `startStep(wfId, i, opts)` añade a `opts` el campo `keepBase?: boolean`.
  - Después de las ramas `approval` y `arena`, para pasos de agente y también al principio de `startParallelStep`:
```ts
private async recordBase(wfId: string, i: number, keep: boolean): Promise<void> {
  const row = this.h.repo.workflowRun(wfId);
  if (!row || !this.h.snapshotWorktree) return;
  const bases = parseBases(row.step_bases);
  if (keep && bases[i]) return;
  const tree = await this.h.snapshotWorktree(row.task_id);
  if (!tree) return;
  bases[i] = tree;
  this.h.repo.updateWorkflowRun(wfId, { stepBases: bases });
}
```
  - Llámalo con `await` antes de `startRun`. Si falla, se ignora: nunca debe romper el paso.
  - `parseBases` es como `parseAttempts`, pero con valores string.

- [ ] **Paso 5: Decidir y pausar.** En `onRunFinished`, dentro de `if (outcome.ok) { if (i + 1 < flow.steps.length) {`, **antes** de lanzar el siguiente paso:
```ts
if (this.wantsCheckpoint(row, flow, i)) {
  // Synchronously paused so nothing else (resume, triggers) can start the next step meanwhile.
  this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'checkpoint', waitUntil: null });
  this.h.track(this.fillCheckpoint(wfId, i).catch((err) => this.h.emit(errorEvent(err))));
  return false;
}
```
```ts
private wantsCheckpoint(row: Record<string, any>, flow: Flow, i: number): boolean {
  const step = flow.steps[i];
  const next = flow.steps[i + 1];
  if (!step || !next) return false;
  if (!isParallelStep(next) && next.role === 'approval') return false;
  if (!isParallelStep(step) && (step.role === 'arena' || step.role === 'approval')) return false;
  if (row.supervised === 1 && !row.auto) return true;
  return !isParallelStep(step) && step.pause === true;
}
```
  - Haz la misma comprobación en el sitio donde termina un paso paralelo y se pasa al siguiente: busca `finishParallel`, donde se llama a `startStep(wfId, i + 1`.
  - `fillCheckpoint(wfId, i)`:
    1. Busca los runs del paso (`workflowStepRuns`, filtrando por `step === i`): el último da el modelo, y la suma da los tokens.
    2. Los tests salen de `workflowTestRuns`, como `latestTest` en `view()`.
    3. Los archivos salen de `stepDiff(taskId, bases[i])` si hay base: `slice(0, 50)`, y `filesTotal` es la longitud.
    4. El handoff sale de `await this.h.handoffFor(taskId)`, dentro de un `try`: `done` y `pending` se recortan a 6 elementos de 200 caracteres como máximo, y `risks` a 300.
    5. `next` sale del paso `i + 1`: `editable` es `!isParallelStep && role !== 'approval' && role !== 'arena'`, y las `instructions` son las suyas.
    6. Guarda `checkpoint` con `at: new Date().toISOString()` y pasa la tarea a `review` si no está `done`.
    7. Emite `task.updated`, el aviso `noticeEvent('warn', msg('flow.checkpointPending', { flow: flow.name, ...stepParams(step) }))` y `emitView(wfId)`.
    8. Antes de escribir, vuelve a leer el row: si ya no está en `paused` con `note === 'checkpoint'` (por ejemplo, se canceló), no escribas nada.

- [ ] **Paso 6: Vista.**
  - `isCheckpoint(row) = row.status === 'paused' && row.note === 'checkpoint'`.
  - `isWaitingApproval(row, flow)` devuelve `true` también si `isCheckpoint(row)`. Así `resume` lo rechaza y la vista dice `waiting_approval`, sin más cambios.
  - En `view()`:
    - con `isCheckpoint`, el `noteMsg` es `msg('flow.checkpointWaiting', stepParams(flow.steps[row.step]!))`;
    - se añade `checkpoint: JSON.parse(row.checkpoint)` si existe, con un `try` y el valor `undefined` si falla;
    - se añade `supervised: row.supervised === 1`;
    - el `state` del paso `row.step` en un checkpoint es `'done'`, porque terminó bien. El estado `waiting_approval` solo se usa para los pasos de rol `approval`.

- [ ] **Paso 7: `approve` con opciones.**
```ts
async approve(wfId: string, note?: string, opts: { nextInstructions?: string; skipNext?: boolean } = {}): Promise<void>
```
  - Si el row **no** es un checkpoint, el comportamiento sigue como hoy y las opciones se ignoran.
  - Si es un checkpoint:
    1. Comprueba `taskBusy` como hoy y calcula `i = row.step`.
    2. Si hay `nextInstructions?.trim()` y el paso `i + 1` es editable, cópialo con `instructions: text.slice(0, 4000)` y guárdalo con `updateWorkflowDef`. Si no es editable, lanza `HubError(msg('flow.onlyPendingSteps'))`.
    3. Calcula `target = opts.skipNext ? i + 2 : i + 1`. Con `skipNext`, emite `noticeEvent('info', msg('flow.stepSkipped', { flow: flow.name, ...stepParams(flow.steps[i + 1]!) }))`.
    4. Limpia con `updateWorkflowRun(wfId, { checkpoint: null })`.
    5. Si `target >= steps.length`, llama a `this.finish(wfId, 'done')`. Si no, pasa la tarea a `running` (salvo que el destino sea un paso de aprobación) y llama a `startStep(wfId, target, { note: note?.trim() ? AGENT.stepNotes.approvalNote(note.trim()) : undefined })`, con el mismo `.catch` que hoy.
  - En el orquestador: `await this.workflows.approve(cmd.workflowRunId, cmd.note, { nextInstructions: cmd.nextInstructions, skipNext: cmd.skipNext })`.

- [ ] **Paso 8: `reject` en un checkpoint = rehacer.** Al principio de `reject`, después de validar la nota y `taskBusy`:
```ts
if (this.isCheckpoint(row)) {
  const i = row.step;
  this.h.repo.updateWorkflowRun(wfId, { checkpoint: null });
  this.h.repo.updateTask(row.task_id, { status: 'running' });
  this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
  this.h.emit(noticeEvent('info', msg('flow.changesRequested', { flow: flow.name, ...stepParams(flow.steps[i]!) })));
  await this.startStep(wfId, i, { note: AGENT.stepNotes.redoStep(note.trim()), keepBase: true }).catch((err) => {
    this.finish(wfId, 'failed', toErrorMsg(err));
    throw err;
  });
  return;
}
```
  En `agent-text.ts`, dentro de `stepNotes`: `redoStep: (note: string): string => \`The person reviewed this step and asked you to redo it: ${note}. Your previous work is still in the worktree; change it as asked.\``.

- [ ] **Paso 9: `checkpointDiff`.**
```ts
async checkpointDiff(wfId: string): Promise<TaskDiff>
```
  - Necesita un checkpoint (si no, `HubError(msg('flow.notWaitingApproval'))`) y una base para `row.step`.
  - Si no hay base, o `stepDiff` devuelve `undefined`, responde `{ taskId, available: false, ...diffReason(msg('flow.checkpointGone')), files: [], scope }`. `diffReason` sale de git.ts: expórtalo si no lo está.
  - Si todo va bien, responde `{ taskId, available: true, files, scope: { kind: 'step', step: row.step, label: agentStepLabel(step), workflowRunId: wfId } }`.
  - En el orquestador: `case 'workflow.checkpointDiff': this.emit({ t: 'task.diff', diff: await this.workflows.checkpointDiff(cmd.workflowRunId) }); break;`.

- [ ] **Paso 10: Tests** (`orchestrator.fase26.test.ts`). Copia el arranque de `orchestrator.fase6.test.ts`: el repo temporal, el adaptador falso que termina bien y el flujo con varios pasos. Para la instantánea basta con que el host real funcione sobre el repo temporal. Casos:
  1. Supervisado (por defecto): al terminar el paso 1 de 3, el flujo queda `waiting_approval` y `checkpoint.step === 0`. El run del paso 2 no ha empezado, la tarea está en `review` y `checkpoint.next.step === 1`.
  2. Con `{ auto: true }`, no pausa: el paso 2 empieza.
  3. Con `supervised: false` y `pause: true` en el paso 1, pausa. Sin `pause`, no pausa.
  4. No pausa si el paso 2 es `approval`, y tampoco tras el último paso (el flujo termina `done`).
  5. Si el adaptador falso escribe un archivo en el worktree, `checkpoint.files` lo contiene con `+N`.
  6. `approve` con `skipNext` empieza el paso 3. Con `nextInstructions: 'Only docs'`, la definición del run tiene esas instrucciones en el paso 2 y ese paso empieza.
  7. `reject(wfId, 'fix names')` en un checkpoint vuelve a lanzar el paso 1 (con `step_index` 0) con la nota de rehacer en el prompt. La base del paso 0 no cambia.
  8. `resume` en un checkpoint lanza el error `flow.approveFirst`.
  9. `checkpointDiff` devuelve `scope.kind === 'step'` y los archivos.

  Ejecuta `cd packages/core && npx vitest run src/orchestrator.fase26.test.ts src/orchestrator.fase6.test.ts`. Los tests de fase 6 tienen que seguir pasando. Si alguno aplicaba un flujo a mano sin `auto` y esperaba que siguiera solo, pásale `supervised: false` y explícalo en el informe.

- [ ] **Paso 11:** suite del core completa (`npx vitest run` en `packages/core`), typecheck y commit: `feat(core): supervised flows pause at checkpoints with step diff, redo, skip and edit-next`.

---

### Tarea 3: Escritorio

**Archivos:**
- Crear: `apps/desktop/src/components/CheckpointCard.tsx`
- Modificar: `apps/desktop/src/components/TaskDrawer.tsx` (`FlowSection` y el selector de flujos)
- Modificar: `apps/desktop/src/components/StepFields.tsx` (casilla «pause»)
- Modificar: `apps/desktop/src/state/flowDraft.ts`, si el borrador necesita el campo `pause`
- Modificar: `apps/desktop/src/components/DiffView.tsx` (cabecera con scope)
- Modificar: `apps/desktop/src/i18n/es.ts`, `apps/desktop/src/i18n/en.ts` (y los catálogos de mensajes del core, si los códigos `flow.*` se traducen en otro sitio)
- Tests: `apps/desktop/src/components/CheckpointCard.test.tsx` (nuevo) y los tests existentes de `StepFields` y `TaskDrawer`, si los hay

**Interfaces que consume:** `WorkflowView.checkpoint`, `WorkflowView.supervised`, `TaskDiff.scope` y los comandos de la Tarea 1.

- [ ] **Paso 1: i18n.** Claves nuevas (es / en). Usa el tono de las existentes:
  - `tasks.flow.supervised`: «Supervisado» / "Supervised"
  - `tasks.flow.supervisedHint`: «Se detiene tras cada paso para que lo revises» / "Stops after each step so you can review it"
  - `tasks.checkpoint.title`: «Paso {n} de {total} · {step} terminó» / "Step {n} of {total} · {step} finished"
  - `tasks.checkpoint.done`: «Hecho» / "Done"
  - `tasks.checkpoint.pending`: «Pendiente» / "Pending"
  - `tasks.checkpoint.risks`: «Riesgos» / "Risks"
  - `tasks.checkpoint.files`: «{n} archivos cambiados» / "{n} files changed"
  - `tasks.checkpoint.more`: «y {n} más» / "and {n} more"
  - `tasks.checkpoint.noFiles`: «Sin cambios en archivos» / "No file changes"
  - `tasks.checkpoint.viewDiff`: «Ver diff del paso» / "View step diff"
  - `tasks.checkpoint.testsOk`: «Tests en verde» / "Tests passed"
  - `tasks.checkpoint.testsFail`: «Tests en rojo» / "Tests failed"
  - `tasks.checkpoint.notePlaceholder`: «Instrucciones para el siguiente paso, o qué rehacer…» / "Instructions for the next step, or what to redo…"
  - `tasks.checkpoint.approve`: «Aprobar y seguir» / "Approve and continue"
  - `tasks.checkpoint.redo`: «Rehacer este paso» / "Redo this step"
  - `tasks.checkpoint.skipNext`: «Saltar {step}» / "Skip {step}"
  - `tasks.checkpoint.editNext`: «Editar {step}» / "Edit {step}"
  - `tasks.checkpoint.nextInstructions`: «Instrucciones de {step}» / "Instructions for {step}"
  - `tasks.checkpoint.aria`: «Punto de control del flujo» / "Flow checkpoint"
  - `diff.stepHeading`: «Cambios del paso {n} · {step}» / "Changes in step {n} · {step}"
  - `flows.fields.pause`: «Pausar después de este paso» / "Pause after this step"
  - `flows.fields.pauseHint`: «El flujo se detiene aquí para que lo revises, aunque no sea supervisado» / "The flow stops here for your review, even when it isn't supervised"

  Traduce también los mensajes del core nuevos (`flow.checkpointPending`, `flow.checkpointWaiting`, `flow.stepSkipped`, `flow.checkpointGone`, `flow.issue.pauseBoolean`) donde se traducen los `flow.*` que ya existen. Para el nombre del paso, sigue el patrón de `stepRole`.

- [ ] **Paso 2: Selector de flujos** (la rama `if (busy) return null; return (<div className="flex items-end gap-2">…` de `TaskDrawer.tsx`):
  - Estado `const [supervised, setSupervised] = useState(true)`.
  - Usa el componente `Toggle` de `primitives.tsx` con la etiqueta `t('tasks.flow.supervised')` y `title` con el hint.
  - Envía `send({ c: 'flow.apply', taskId, slug, supervised })`.
  - Colócalo en una fila debajo o al lado, solo con clases que ya existan.

- [ ] **Paso 3: `CheckpointCard`.** Las props son `{ wf: WorkflowView & { checkpoint: CheckpointView }; live: boolean }`.
  - Envía con `useHub((s) => s.send)`.
  - Nombra los pasos con la misma función que usa `FlowSection` para las etiquetas (`stepLabel` de `../state/flowDraft` u otra parecida); no inventes una.
  - Estructura:
    - `<section aria-label={t('tasks.checkpoint.aria')}>`.
    - Cabecera con el título, el modelo (`ProviderBadge` pequeño o el label), los tokens (`fmtTokens`, como en el cajón) y, si hay tests, un chip verde o rojo con `testsOk` o `testsFail`.
    - Listas «Hecho», «Pendiente» y «Riesgos», cada una solo si tiene contenido.
    - Archivos: los 8 primeros como `ruta +a −d` (en mono; `+` con `text-success` o la clase verde que ya use `DiffView`, y `−` con la de borrado), «y N más» si `filesTotal > 8`, y el botón `viewDiff`. El botón envía `{ c: 'workflow.checkpointDiff', workflowRunId: wf.id }` y abre el visor de diff igual que el botón «Changes» del cajón: busca cómo lo abre (`diffOpen` o una acción del store) y reutilízalo.
    - Si `files` es `undefined`, no se muestra la sección de archivos. Si es `[]`, se muestra `noFiles`.
    - `textarea` con la nota; por defecto 2 filas, `aria-label` = placeholder.
    - Si `next.editable`, el botón «Editar {siguiente}» despliega un segundo `textarea`, inicializado con `next.instructions ?? ''` y limitado a `maxLength={4000}`.
    - Botones:
      - **Aprobar y seguir** (`variant="cta"`): envía `{ c: 'workflow.approve', workflowRunId, note?, nextInstructions? }`. `nextInstructions` solo va si el editor está abierto y el texto cambió.
      - **Rehacer este paso**: `disabled={!live || !note.trim()}` y envía `{ c: 'workflow.reject', workflowRunId, note }`.
      - **Saltar {siguiente}**: envía `{ c: 'workflow.approve', workflowRunId, skipNext: true, note? }`.
    - Todos los botones se desactivan con `!live`.
  - En `FlowSection`, cuando `wf.status === 'waiting_approval' && wf.checkpoint`, renderiza `<CheckpointCard>` en lugar de la caja de aprobación actual. Los pasos de aprobación siguen mostrando la caja de siempre.

- [ ] **Paso 4: Casilla en `StepFields`.** Para `role` que no sea `approval` ni `arena`, y solo en pasos que no son ramas de un paralelo (mira cómo distingue `StepFields` las ramas; si no lo hace, muéstrala siempre en pasos simples), añade un `Toggle` o un checkbox con la etiqueta `flows.fields.pause`, el hint y `checked={!!step.pause}`. Al cambiar, llama a `setStep(index, { pause: v || undefined })`. Asegúrate de que el borrador (`flowDraft.ts`) conserva `pause` al ir y volver del YAML.

- [ ] **Paso 5: `DiffView`.** Si `diff.scope?.kind === 'step'`, la cabecera muestra `t('diff.stepHeading', { n: scope.step + 1, step: <etiqueta traducida> })` en vez de `${diff.branch} → ${diff.target}`. Además se ocultan las acciones de fusionar y descartar, que no aplican al diff de un paso. Comprueba qué botones dependen de `diff.target` o `diff.branch`.

- [ ] **Paso 6: Tests** (`CheckpointCard.test.tsx`, con `renderToString`, siguiendo el patrón de otros tests de componentes del escritorio con store). Casos:
  1. Muestra el título con el paso, los elementos de `done` y `pending`, 8 archivos y «y 4 más» cuando `filesTotal` es 12.
  2. «Rehacer este paso» se renderiza `disabled` con la nota vacía.
  3. Sin `next.editable` no aparece «Editar».
  4. Con `files: []` aparece `noFiles`. Con `files` `undefined` no aparece la sección.
  5. El chip de tests en rojo aparece con `tests.ok = false`.

  Si hay un test del selector de flujos o de `StepFields`, añade: el interruptor sale encendido, y la casilla aparece para `implementer` pero no para `approval`. Ejecuta `cd apps/desktop && npx vitest run`.

- [ ] **Paso 7:** typecheck, `pnpm check:i18n` = 0 y `npx vite build`. Comprueba que `dist/assets/index-*.css` mide ≤ 90000 B y que el chunk index no creció más de unos 1 kB. Después, commit: `feat(desktop): checkpoint card, supervised switch and pause-after-step field`.

---

### Tarea 4: Documentación (la hace el controlador al final)

- [ ] README.md y README.es.md: una sección «Supervised flows» / «Flujos supervisados», y cambiar «Phases 0 through 25» por «Phases 0 through 26».
- [ ] docs/STATUS.md y docs/ESTADO.md: la entrada de la Fase 26 con lo verificado (tests, presupuestos), lo diferido y los límites conocidos.
- [ ] El §7 del spec, con las notas de implementación.
