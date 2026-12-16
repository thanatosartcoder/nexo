# Plan de Implementación · Panel Detallado de PRs y CI de GitHub (Fase 15)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir una pantalla dedicada, interactiva y en vivo («PRs y CI») para el repositorio activo en Nexo usando el CLI `gh` local, con pipeline de CI línea por línea estilo GitHub, logs de fallos expandibles, acciones explícitas sobre PRs y puente directo a agentes en worktree.

**Architecture:** Se separa la lógica de consulta y mutación de GitHub en un servicio puro e inyectable (`packages/core/src/pr-panel.ts`) consumido por `Orchestrator` con caché por repo y polling adaptativo (15 s con checks en curso, 60 s en reposo, pausado al salir de la pantalla). La UI vive en `apps/desktop/src/screens/PrsScreen.tsx` (cargada con `React.lazy`) con subcomponentes enfocados (`PrCiPipeline.tsx`, `PrCreateModal.tsx`) reutilizando `diffSyntax.ts` de Fase 12.

**Tech Stack:** TypeScript 7, Node.js, Vitest, Zustand 5, React 19, Tailwind CSS 4, Lucide icons, CLI oficial `gh` (vía `probe` de `@hub/adapters`).

**Spec:** [docs/superpowers/specs/2026-12-15-github-prs-ci-panel-design.md](../specs/2026-12-15-github-prs-ci-panel-design.md)

## Global Constraints

- Nombre visible de la app: `Nexo`; texto de UI y documentación en español; identificadores de código, comentarios y mensajes de commit en inglés.
- Aislamiento estricto por repositorio: nunca mezclar PRs de repositorios distintos.
- Nunca leer ni tocar credenciales OAuth: toda interacción con GitHub pasa exclusivamente por el binario oficial `gh`.
- Toda escritura hacia GitHub (comentar, aprobar, pedir cambios, fusionar, re-ejecutar workflow, crear PR) solo ocurre bajo clic explícito del usuario.
- Presupuesto de rendimiento (`docs/PERFORMANCE.md`): `dist/assets/index-*.js <= 450 kB`, `index-*.css <= 90 kB`, 0 advertencias de Vite, `PrsScreen` y sus modales cargados con `React.lazy`, popovers/modales con `bg-panel-solid border border-line-strong animate-[menu-in_.11s_ease-out]` (sin `backdrop-blur-*` ni `animate-[pop_...]`), selectores estables en Zustand.
- Verificación obligatoria al cierre: `pnpm --filter @hub/desktop build`, `pnpm test`, `pnpm typecheck`.

---

## File Structure

- Modify: `packages/shared/src/types.ts` — tipos `PrStateFilter`, `PrCheckStatus`, `PrCheckConclusion`, `PrCheckRun`, `PrSummary`, `PrReviewComment`, `PrReviewEntry`, `PrCommitEntry`, `PrFileEntry`, `PrDetail`, `PrPanelError`.
- Modify: `packages/shared/src/events.ts` — comandos `pr.*` en `HubCommand` y eventos `pr.*` en `HubEvent`.
- Create: `packages/core/src/pr-panel.ts` — wrapper de `gh` con `probe` inyectable, normalizadores de `statusCheckRollup`, `extractRunId`, `parseUnifiedDiff`, `groupReviewThreads`, `classifyGhError`, consultas y acciones de PR/CI.
- Create: `packages/core/src/pr-panel.test.ts` — pruebas unitarias e integración con `Orchestrator`.
- Modify: `packages/core/src/orchestrator.ts` — handlers `pr.*`, caché por repo, polling adaptativo (`pr.watch`) y puente a worktree/agente (`pr.checkoutTask`, `pr.fixCi`, `pr.addressReview`).
- Modify: `packages/core/src/index.ts` — exportar helpers de `pr-panel.ts`.
- Modify: `apps/desktop/src/state/store.ts` — sección `'prs'`, estado de PRs/detalles/diffs/logs y reducers de eventos `pr.*`.
- Modify: `apps/desktop/src/components/IconRail.tsx` — botón `PRs y CI` con indicador vivo de fallos o checks en curso.
- Modify: `apps/desktop/src/components/CommandPalette.tsx` — ir a PRs y búsqueda directa de PRs cargados.
- Modify: `apps/desktop/src/App.tsx` — ruta lazy `<PrsScreen />`.
- Create: `apps/desktop/src/components/PrCiPipeline.tsx` — bloque de checks línea por línea estilo GitHub con contador de tiempo vivo, expansión de log fallido, re-ejecución y botón «Arreglar CI con agente».
- Create: `apps/desktop/src/components/PrCreateModal.tsx` — modal sólido para crear PRs desde cualquier rama/worktree local.
- Create: `apps/desktop/src/screens/PrsScreen.tsx` — pantalla maestro-detalle de PRs y CI (bandeja filtrable, cabecera de acciones, `PrCiPipeline`, pestañas Conversación/Archivos/Commits).

---

### Task 1: Shared types and WebSocket protocol (`@hub/shared`)

**Files:**
- Modify: `packages/shared/src/types.ts`
- Modify: `packages/shared/src/events.ts`

**Interfaces:**
- Consumes: `FileDiff` in `packages/shared/src/types.ts`.
- Produces: `PrStateFilter`, `PrCheckStatus`, `PrCheckConclusion`, `PrCheckRun`, `PrSummary`, `PrReviewComment`, `PrReviewEntry`, `PrCommitEntry`, `PrFileEntry`, `PrDetail`, `PrPanelError`, plus `pr.*` variants in `HubCommand` and `HubEvent`.

- [ ] **Step 1: Add PR & CI domain types to `packages/shared/src/types.ts`**

Append at the end of `packages/shared/src/types.ts`:

```ts
export type PrStateFilter = 'open' | 'closed' | 'all';
export type PrCheckStatus = 'queued' | 'in_progress' | 'completed';
export type PrCheckConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'skipped'
  | 'timed_out'
  | 'action_required'
  | 'pending';

export interface PrCheckRun {
  id: string;
  name: string;
  workflowName?: string;
  status: PrCheckStatus;
  conclusion: PrCheckConclusion;
  startedAt?: string;
  completedAt?: string;
  detailsUrl?: string;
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

export interface PrPanelError {
  code: 'no-gh' | 'no-auth' | 'no-remote' | 'error';
  message: string;
}
```

- [ ] **Step 2: Add `pr.*` commands and events to `packages/shared/src/events.ts`**

Import `FileDiff`, `PrDetail`, `PrPanelError`, `PrStateFilter`, `PrSummary` from `./types`.

Add to `HubEvent`:

```ts
  | {
      t: 'pr.listed';
      state: PrStateFilter;
      prs: PrSummary[];
      viewerLogin?: string;
      updatedAt: string;
      pollingMs?: number;
      error?: PrPanelError;
    }
  | { t: 'pr.detailed'; detail: PrDetail; updatedAt: string }
  | { t: 'pr.diff'; number: number; files: FileDiff[] }
  | { t: 'pr.checkLog'; number: number; runId: string; log: string; truncated: boolean }
  | { t: 'pr.actionResult'; action: string; number?: number; ok: boolean; message: string; url?: string }
```

Add to `HubCommand`:

```ts
  /** Interactive GitHub PRs & CI panel (Plan 5, Fase 15). */
  | { c: 'pr.list'; state?: PrStateFilter; force?: boolean }
  | { c: 'pr.detail'; number: number; force?: boolean }
  | { c: 'pr.diff'; number: number }
  | { c: 'pr.checkLog'; number: number; runId: string; checkName?: string }
  | { c: 'pr.watch'; active: boolean; state?: PrStateFilter; number?: number }
  | { c: 'pr.comment'; number: number; body: string }
  | { c: 'pr.review'; number: number; event: 'approve' | 'request_changes' | 'comment'; body?: string }
  | { c: 'pr.merge'; number: number; method: 'squash' | 'merge' | 'rebase'; deleteBranch?: boolean }
  | { c: 'pr.rerunCheck'; number: number; runId: string; failedOnly?: boolean }
  | { c: 'pr.create'; title: string; body?: string; head: string; base?: string; draft?: boolean }
  | { c: 'pr.checkoutTask'; number: number }
  | { c: 'pr.fixCi'; number: number; runId?: string; checkName?: string; logExcerpt?: string }
  | { c: 'pr.addressReview'; number: number; commentIds?: number[] }
```

- [ ] **Step 3: Verify `@hub/shared` typechecks cleanly**

Run: `pnpm --filter @hub/shared typecheck`
Expected: PASS (exit 0).

- [ ] **Step 4: Commit Task 1**

```bash
git add packages/shared/src/types.ts packages/shared/src/events.ts
git commit -m "feat(shared): add GitHub PRs and CI panel types and protocol"
```

---

### Task 2: Core GitHub PRs & CI service (`packages/core/src/pr-panel.ts`)

**Files:**
- Create: `packages/core/src/pr-panel.ts`
- Create: `packages/core/src/pr-panel.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**
- Consumes: `probe` from `@hub/adapters`, PR types from `@hub/shared`.
- Produces:
  - `GhProbe` type `(bin: string, args: string[], timeoutMs: number, cwd: string) => Promise<{ ok: boolean; stdout: string; stderr: string }>`
  - `extractRunId(url?: string): string | undefined`
  - `normalizeCheckRollup(raw: unknown): PrCheckRun[]`
  - `hasRunningChecks(checks: readonly PrCheckRun[]): boolean`
  - `parseUnifiedDiff(raw: string): FileDiff[]`
  - `groupReviewThreads(comments: PrReviewComment[]): PrReviewComment[][]`
  - `classifyGhError(stderr: string, stdout?: string): PrPanelError`
  - `truncateCheckLog(raw: string, maxLines?: number, maxChars?: number): { log: string; truncated: boolean }`
  - `PrPanelService` class with methods: `viewerLogin()`, `list(state)`, `detail(number)`, `diff(number)`, `checkLog(runId)`, `comment(number, body)`, `review(number, event, body)`, `merge(number, method, deleteBranch)`, `rerunCheck(runId, failedOnly)`, `create(input)`.

- [ ] **Step 1: Write failing unit tests in `packages/core/src/pr-panel.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  PrPanelService,
  classifyGhError,
  extractRunId,
  groupReviewThreads,
  hasRunningChecks,
  normalizeCheckRollup,
  parseUnifiedDiff,
  truncateCheckLog,
  type GhProbe,
} from './pr-panel';

describe('Fase 15 · pr-panel pure helpers and gh service', () => {
  it('normalizes both CheckRun and StatusContext entries and extracts GitHub Actions runId', () => {
    const checks = normalizeCheckRollup([
      {
        __typename: 'CheckRun',
        name: 'typecheck',
        workflowName: 'CI',
        status: 'COMPLETED',
        conclusion: 'SUCCESS',
        startedAt: '2026-12-15T10:00:00Z',
        completedAt: '2026-12-15T10:01:12Z',
        detailsUrl: 'https://github.com/acme/app/actions/runs/987654321/job/111',
      },
      {
        __typename: 'CheckRun',
        name: 'phpunit',
        workflowName: 'CI',
        status: 'IN_PROGRESS',
        conclusion: '',
        startedAt: '2026-12-15T10:01:00Z',
        detailsUrl: 'https://github.com/acme/app/actions/runs/987654321/job/222',
      },
      {
        __typename: 'StatusContext',
        context: 'vercel/preview',
        state: 'FAILURE',
        targetUrl: 'https://vercel.com/acme/deploy/1',
      },
    ]);

    expect(checks).toHaveLength(3);
    expect(checks[0]).toMatchObject({
      name: 'typecheck',
      workflowName: 'CI',
      status: 'completed',
      conclusion: 'success',
      runId: '987654321',
    });
    expect(checks[1]).toMatchObject({
      name: 'phpunit',
      status: 'in_progress',
      conclusion: 'pending',
      runId: '987654321',
    });
    expect(checks[2]).toMatchObject({
      name: 'vercel/preview',
      status: 'completed',
      conclusion: 'failure',
      runId: undefined,
    });
    expect(hasRunningChecks(checks)).toBe(true);
    expect(extractRunId('https://github.com/a/b/actions/runs/42/job/7')).toBe('42');
  });

  it('groups inline review comments into threads by inReplyToId', () => {
    const threads = groupReviewThreads([
      { id: 10, author: 'alice', body: 'Check null case', path: 'src/a.ts', line: 12, createdAt: '2026-12-15T10:00:00Z' },
      { id: 12, author: 'bob', body: 'Good catch', path: 'src/a.ts', line: 12, inReplyToId: 10, createdAt: '2026-12-15T10:05:00Z' },
      { id: 11, author: 'carol', body: 'Rename var', path: 'src/b.ts', line: 4, createdAt: '2026-12-15T10:02:00Z' },
    ]);
    expect(threads).toHaveLength(2);
    expect(threads[0]!.map((c) => c.id)).toEqual([10, 12]);
    expect(threads[1]!.map((c) => c.id)).toEqual([11]);
  });

  it('parses unified PR diff patches into FileDiff[]', () => {
    const raw = [
      'diff --git a/src/foo.ts b/src/foo.ts',
      'index 111..222 100644',
      '--- a/src/foo.ts',
      '+++ b/src/foo.ts',
      '@@ -1,2 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 3;',
      '+const c = 4;',
      'diff --git a/src/new.ts b/src/new.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/new.ts',
      '@@ -0,0 +1 @@',
      '+export const ok = true;',
    ].join('\n');

    const files = parseUnifiedDiff(raw);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({ path: 'src/foo.ts', status: 'modified', additions: 2, deletions: 1 });
    expect(files[1]).toMatchObject({ path: 'src/new.ts', status: 'added', additions: 1, deletions: 0 });
  });

  it('truncates long CI logs keeping the tail error lines and classifies gh errors', () => {
    const big = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join('\n');
    const res = truncateCheckLog(big, 50, 10_000);
    expect(res.truncated).toBe(true);
    expect(res.log.split('\n')).toHaveLength(50);
    expect(res.log).toContain('line 500');

    expect(classifyGhError('spawn gh ENOENT').code).toBe('no-gh');
    expect(classifyGhError('To get started with GitHub CLI, please run: gh auth login').code).toBe('no-auth');
    expect(classifyGhError('none of the git remotes configured for this repository point to a known GitHub host').code).toBe('no-remote');
  });

  it('lists PRs and fetches detail via injected gh probe without touching network', async () => {
    const fakeProbe: GhProbe = async (_bin, args) => {
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'alice\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'list') {
        return {
          ok: true,
          stderr: '',
          stdout: JSON.stringify([
            {
              number: 42,
              title: 'Add audit trail owner field',
              url: 'https://github.com/acme/app/pull/42',
              state: 'OPEN',
              isDraft: false,
              author: { login: 'alice' },
              headRefName: 'feature/APP-101',
              baseRefName: 'staging',
              headRefOid: 'abc123',
              additions: 120,
              deletions: 15,
              changedFiles: 5,
              reviewDecision: 'REVIEW_REQUIRED',
              mergeable: 'MERGEABLE',
              mergeStateStatus: 'CLEAN',
              labels: [{ name: 'backend', color: '0e8a16' }],
              reviewRequests: [{ login: 'reviewer1' }],
              updatedAt: '2026-12-15T20:00:00Z',
              statusCheckRollup: [
                { __typename: 'CheckRun', name: 'tests', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://github.com/acme/app/actions/runs/555/job/1' },
              ],
            },
          ]),
        };
      }
      if (args[0] === 'run' && args[1] === 'view') {
        return { ok: true, stdout: 'FAIL tests/OrderTest.php\nAssertion failed', stderr: '' };
      }
      return { ok: true, stdout: '', stderr: '' };
    };

    const svc = new PrPanelService('/tmp/repo', 'gh', fakeProbe);
    const listed = await svc.list('open');
    expect(listed.error).toBeUndefined();
    expect(listed.viewerLogin).toBe('alice');
    expect(listed.prs).toHaveLength(1);
    expect(listed.prs[0]!.checks[0]!.runId).toBe('555');

    const logRes = await svc.checkLog('555');
    expect(logRes.log).toContain('OrderTest.php');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @hub/core test -- src/pr-panel.test.ts`
Expected: FAIL (cannot find module `./pr-panel`).

- [ ] **Step 3: Implement `packages/core/src/pr-panel.ts` and export from `packages/core/src/index.ts`**

Implement `PrPanelService` and all exported pure helpers cleanly in `packages/core/src/pr-panel.ts`:
- `LIST_FIELDS = 'number,title,url,state,isDraft,author,headRefName,baseRefName,headRefOid,additions,deletions,changedFiles,reviewDecision,mergeable,mergeStateStatus,labels,reviewRequests,updatedAt,statusCheckRollup'`
- `DETAIL_FIELDS = '${LIST_FIELDS},body,reviews,comments,commits,files'`
- `viewerLogin()` cached per instance (`gh api user --jq .login`).
- `detail(number)` runs `gh pr view <num> --json ...` and `gh api repos/{owner}/{repo}/pulls/<num>/comments --paginate` in parallel, combining top-level comments and grouped `reviewThreads`.
- `diff(number)` runs `gh pr diff <num>` and parses via `parseUnifiedDiff`.
- `checkLog(runId)` runs `gh run view <runId> --log-failed` (falling back to `gh run view <runId> --log` if `--log-failed` returns empty) and truncates safely via `truncateCheckLog`.
- Write actions (`comment`, `review`, `merge`, `rerunCheck`, `create`) strictly validate inputs and execute `gh` with argument arrays (never shell string interpolation).

- [ ] **Step 4: Run test and verify it passes**

Run: `pnpm --filter @hub/core test -- src/pr-panel.test.ts`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit Task 2**

```bash
git add packages/core/src/pr-panel.ts packages/core/src/pr-panel.test.ts packages/core/src/index.ts
git commit -m "feat(core): implement GitHub PRs and CI service via local gh CLI"
```

---

### Task 3: Orchestrator integration, adaptive polling & agent bridge (`packages/core/src/orchestrator.ts`)

**Files:**
- Modify: `packages/core/src/orchestrator.ts`
- Modify: `packages/core/src/pr-panel.test.ts`

**Interfaces:**
- Consumes: `PrPanelService`, `hasRunningChecks` from `./pr-panel`, `fetchPullRequest`, `ensureTaskWorktree` from `./git`.
- Produces: Orchestrator `handle()` support for all `pr.*` commands, adaptive `prWatch` timer (15 s active / 60 s idle / stopped when inactive or on `close()`), and task/worktree creation & agent launch for `pr.checkoutTask`, `pr.fixCi`, `pr.addressReview`.

- [ ] **Step 1: Add integration tests to `packages/core/src/pr-panel.test.ts`**

Add a test verifying that:
- `Orchestrator` receives `{ c: 'pr.list', state: 'open' }` and emits `{ t: 'pr.listed', ... }` with `linkedTaskId` populated when a PR is in the `pull_requests` table.
- `pr.checkoutTask` / `pr.fixCi` reuses an existing linked task or creates a new task with CI error context.

- [ ] **Step 2: Wire `PrPanelService` and `pr.*` commands into `packages/core/src/orchestrator.ts`**

1. Add `private readonly prPanel: PrPanelService` (allow optional `ghProbe` in `OrchestratorConfig` for deterministic tests).
2. Add `prWatch` state: `{ active: boolean; state: PrStateFilter; number?: number; timer?: ReturnType<typeof setTimeout>; busy: boolean }` and clean `timer` in `close()`.
3. Implement `handlePrList`, `handlePrDetail`, `handlePrDiff`, `handlePrCheckLog`, `handlePrWatch`, `handlePrComment`, `handlePrReview`, `handlePrMerge`, `handlePrRerunCheck`, `handlePrCreate`, `ensurePrTask`, `handlePrFixCi`, `handlePrAddressReview`.
4. Adaptive polling: after emitting `pr.listed` or `pr.detailed` while `prWatch.active === true`, schedule next refresh in `15_000 ms` if any open PR or the watched PR has `hasRunningChecks(checks)`, otherwise `60_000 ms`. Always clear previous timeout before scheduling.
5. After write actions (`comment`, `review`, `merge`, `rerunCheck`, `create`), emit `pr.actionResult` + refresh the affected PR detail and list immediately so the UI feels alive.

- [ ] **Step 3: Run `@hub/core` tests and typecheck**

Run: `pnpm --filter @hub/core test && pnpm --filter @hub/core typecheck`
Expected: PASS (100% green).

- [ ] **Step 4: Commit Task 3**

```bash
git add packages/core/src/orchestrator.ts packages/core/src/pr-panel.test.ts
git commit -m "feat(core): wire PRs and CI commands, adaptive polling and agent bridge into Orchestrator"
```

---

### Task 4: Desktop store, IconRail badge, CommandPalette & lazy App route

**Files:**
- Modify: `apps/desktop/src/state/store.ts`
- Modify: `apps/desktop/src/components/IconRail.tsx`
- Modify: `apps/desktop/src/components/CommandPalette.tsx`
- Modify: `apps/desktop/src/App.tsx`

**Interfaces:**
- Consumes: `pr.*` events/commands from `@hub/shared`.
- Produces: `'prs'` section in `useHub`, state fields `prs`, `prStateFilter`, `prViewerLogin`, `prUpdatedAt`, `prPollingMs`, `prError`, `prLoading`, `prDetails`, `prDiffs`, `prCheckLogs`, `prSelectedNumber`, `prActionBusy`, actions `selectPr`, `setPrStateFilter`, plus lazy `<PrsScreen />` route and live `IconRail` indicator.

- [ ] **Step 1: Extend `apps/desktop/src/state/store.ts`**

- Add `'prs'` to `Section`.
- Add PR slice fields and reducers for `pr.listed`, `pr.detailed`, `pr.diff`, `pr.checkLog`, `pr.actionResult` (also push toast on `pr.actionResult` and clear PR cache on `switchedRepo` inside `snapshot`).
- Keep all defaults stable (`prs: []`, `prDetails: {}`, `prDiffs: {}`, `prCheckLogs: {}`).

- [ ] **Step 2: Update `IconRail.tsx`, `CommandPalette.tsx` and `App.tsx`**

- `IconRail.tsx`: add `{ id: 'prs', label: 'PRs y CI', icon: GitPullRequest }` to `ITEMS`; show a tiny amber pulsing dot on the `prs` button if any cached open PR has a running check, or red dot if any has a failed check.
- `CommandPalette.tsx`: add `prs` to `SECTIONS` and list cached `prs` under a `Pull Requests` group (clicking switches to `prs` and selects that PR).
- `App.tsx`: lazy-import `PrsScreen` (`const PrsScreen = lazy(() => import('./screens/PrsScreen').then((m) => ({ default: m.PrsScreen })))`) and render when `section === 'prs'`.

- [ ] **Step 3: Verify desktop typecheck (after stubbing or creating Task 5 files)**

Note: Execute immediately with Task 5 or create minimal `PrsScreen` shell if committing Task 4 separately.

---

### Task 5: Interactive `PrsScreen`, `PrCiPipeline` & `PrCreateModal` + full verification

**Files:**
- Create: `apps/desktop/src/components/PrCiPipeline.tsx`
- Create: `apps/desktop/src/components/PrCreateModal.tsx`
- Create: `apps/desktop/src/screens/PrsScreen.tsx`

**Interfaces:**
- Consumes: `useHub` PR slice, `parsePatchLines` & `highlightCode` from `./diffSyntax`, `parseChecklist` from `@hub/shared`, primitives `Glass`, `Pill`, `cx`.
- Produces: Lazy-loaded `PrsScreen` screen with full interactive master-detail PR & CI workflow.

- [ ] **Step 1: Build `apps/desktop/src/components/PrCiPipeline.tsx`**

- Renders summary header with segmented animated progress bar (`N/M pasaron`, failed count, running count), **Re-ejecutar fallidos** button, and **Arreglar CI con agente** CTA when failures exist.
- Renders each `PrCheckRun` as a dedicated GitHub-style line (`CheckRow` memoized subcomponent):
  - Animated amber spinner/pulse (`Loader2 animate-spin`) when `in_progress`/`queued` with isolated 1 s elapsed timer (`useEffect` inside `CheckRow` only when active).
  - Green `CheckCircle2` on `success`, red `XCircle` on `failure`/`timed_out`/`action_required`, muted `MinusCircle` on `skipped`/`neutral`/`cancelled`.
  - Check name, `workflowName` pill, formatted duration, external GitHub link, `Re-ejecutar` button (when `runId` present), and expandable inline log viewer on click for failed checks (`pr.checkLog`) with red/amber line highlighting, copy button, and **Enviar este fallo al agente** button.

- [ ] **Step 2: Build `apps/desktop/src/components/PrCreateModal.tsx`**

- Solid modal (`bg-panel-solid border border-line-strong shadow-2xl animate-[menu-in_.11s_ease-out]`, zero `backdrop-blur-*`).
- Source branch selector (local branches + `hub/<taskId>` task branches, auto-filling title/body from matching Nexo task), base branch selector, title, Markdown description, Draft toggle, and Submit (`pr.create`).

- [ ] **Step 3: Build `apps/desktop/src/screens/PrsScreen.tsx`**

- On mount, sends `{ c: 'pr.list', state }` and `{ c: 'pr.watch', active: true, state, number }`; on unmount sends `{ c: 'pr.watch', active: false }`.
- Left master pane (~340 px): filter chips (`Abiertos`, `Mis PRs`, `Para revisar`, `Borradores`, `Cerrados`), search input, live status pill (`En vivo · 15s` / `60s`), manual refresh button, `+ Crear PR` button, and PR cards with mini segmented CI bar.
- Right detail pane:
  - Sticky header: PR title, `#num`, `head → base`, mergeability pill, *Traer como tarea*, *Abrir en GitHub*, *Revisar ▾* solid popover (*Aprobar*, *Pedir cambios*, *Comentar*), *Fusionar ▾* solid popover (*Squash*, *Merge*, *Rebase*, delete branch toggle, explicit confirmation).
  - `<PrCiPipeline />` directly visible below header.
  - Sub-tabs: **Conversación y reviews**, **Archivos (`N`)** (lazy diff fetch `pr.diff` rendered with `parsePatchLines` + `highlightCode`), **Commits (`N`)**.
  - Inline review threads show `path:line`, collapsible `diffHunk`, messages, and **Atender con agente** button.
  - Clear setup/error card if `prError` is `no-gh`, `no-auth`, or `no-remote`, with 1-click button to open **Nexo Doctor**.

- [ ] **Step 4: Run full performance, build, test and typecheck gate (`docs/PERFORMANCE.md`)**

Run:
```bash
pnpm --filter @hub/desktop build
pnpm test
pnpm typecheck
```
Expected:
- `dist/assets/index-*.js <= 450 kB` (`<= 140 kB` gzip)
- `dist/assets/index-*.css <= 90 kB`
- `PrsScreen-*.js` emitted as its own lazy chunk, 0 Vite warnings
- All 10 test packages and 12 typecheck packages pass with 0 errors.

- [ ] **Step 5: Commit Tasks 4 & 5 and update docs**

```bash
git add apps/desktop/src/
git commit -m "feat(desktop): add interactive GitHub PRs and live CI panel (Phase 15)"
```
