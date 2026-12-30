# Paso Publicar — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Desde un flujo o desde una tarea terminada, la persona revisa una tarjeta, pulsa Publicar y Nexo hace el commit, sube la rama y abre (o actualiza) el PR en borrador.

**Architecture:** El rol de flujo `publish` hace que un agente entregue un borrador con la herramienta `write_publish_draft` del Context Hub; el motor se detiene con el marcador `publish`. `PublishService` (core) construye la tarjeta y ejecuta la publicación con dos piezas aisladas: `publish-git.ts` (commit y push) y `PrPanelService` (`gh`). No hay máquina de estados: cada paso comprueba lo que ya está hecho, así que reintentar es volver a llamar.

**Tech Stack:** TypeScript, Node, `node:sqlite`, git, GitHub CLI, zod, React 19, Zustand, Tailwind 4, Vitest.

**Spec:** [`docs/superpowers/specs/2026-12-30-ticket-to-merge-design.md`](../specs/2026-12-30-ticket-to-merge-design.md), §4

## Global Constraints

- **Solo la persona publica.** `publish.send` es la única vía a `commitSelected`, `pushBranch` y `gh pr create`; la envía solo el botón Publicar. Ningún flujo, disparador ni modo automático la llama.
- Nunca `--force`, `--no-verify` ni un push sin destino explícito (`HEAD:refs/heads/<rama>`). Nexo no cambia la configuración de upstream.
- Los agentes no reciben permisos nuevos: siguen sin `git push` ni `gh`.
- La tarea que reciben los agentes en los demás roles no cambia, en ningún proveedor.
- Interfaz y `docs/` en español e inglés; código, comentarios y commits en inglés. Todo mensaje del core va en `messages.ts` y en `core.*` de `es.ts`. `pnpm check:i18n` = 0.
- `index-*.js` ≤ 450 kB y CSS inicial ≤ 90 kB (hoy 89,89 kB): **solo clases de Tailwind que ya existan**; comprobar con `git grep`. Sin `.glass` en la tarjeta.
- El repositorio es público: ni datos de trabajo ni rutas personales en código, tests, docs o commits. Direcciones y tickets inventados (`acme/app`, `APP-101`).
- Las pruebas nunca tocan GitHub: el remoto es un repositorio *bare* local y `gh` es una función falsa (`ghProbe`).
- Cada commit termina con la línea de atribución vigente en la sesión que lo crea. No se hace push sin permiso de la persona.

## Datos comprobados que condicionan el plan

Probado en un repositorio temporal con el git de este equipo.

| Hecho | Consecuencia |
|---|---|
| `taskDiff` deja archivos con *intent-to-add* (` A`) en el índice del worktree | Antes de añadir lo elegido se hace `git reset -q`, que no toca los archivos |
| Un `reset` durante un merge borra `MERGE_HEAD` | Con un merge a medias no se publica |
| `git status --porcelain=v1 -z --no-renames` da un renombrado como borrado + añadido | Cada ruta es una entrada; no hay parejas que interpretar |
| `we[i]rd *.txt` se interpreta como patrón | `git --literal-pathspecs add` |
| `git add -- ruta` falla si la ruta ya no tiene cambios | Se cruza lo elegido con el estado actual; por eso un reintento no repite el commit |
| `git push origin HEAD:refs/heads/x` no escribe configuración de rama | Cumple la regla del upstream |
| Repetir ese push da «up to date» y código 0 | Reintentar es seguro |

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `packages/shared/src/publish.ts` (nuevo) | Tipos de la tarjeta y reglas puras: ticket, rama sugerida, ramas prohibidas, archivos sensibles |
| `packages/core/src/publish-git.ts` (nuevo) | Archivos pendientes y en commits, commit de lo elegido, push |
| `packages/core/src/pr-panel.ts` | PR abierto de una rama, rama protegida, actualizar PR, rama de un PR |
| `packages/db/src/schema.ts`, `packages/core/src/repo.ts` | Tabla `publish_drafts` |
| `packages/context-hub/src/{server,store,bin,agent-text}.ts` | Herramienta `write_publish_draft` |
| `packages/core/src/publish.ts` (nuevo) | `PublishService`: construir la tarjeta, publicar, descartar, enviar a un agente |
| `packages/workflows/src/*`, `packages/core/src/workflow-engine.ts` | Rol `publish` y su espera |
| `packages/core/src/orchestrator.ts` | Comandos, conexión y bloqueos |
| `apps/desktop/src/components/PublishCard.tsx` (nuevo) | La tarjeta |
| `TaskDrawer.tsx`, `CanvasScreen.tsx`, `StepFields.tsx`, `flowDraft.ts`, etiquetas de rol, i18n | Dónde aparece |

---

### Task 1: Tipos, reglas puras y mensajes

**Files:**
- Create: `packages/shared/src/publish.ts`, `packages/shared/src/publish.test.ts`
- Modify: `packages/shared/src/index.ts`, `packages/shared/src/events.ts` (eventos tras `task.diff`, comandos tras `workflow.reject`), `packages/shared/src/messages.ts` (tras `browser.*`), `apps/desktop/src/i18n/es.ts` (`core.publish`, tras `core.browser`)

**Interfaces:**
- Consumes: `Msg` (`@hub/shared`).
- Produces: `PublishDraft`, `PublishInput`, `PublishFile`, `PublishPhase`, `PublishFailure`, `PublishView`; `ticketIn(title, description?)`, `branchCarriesTicket(branch, ticket)`, `suggestBranch(title, ticket?)`, `branchProblem(branch, {base, defaultBranch?})`, `looksSensitive(path)`; comandos `publish.open|send|discard|fix`; eventos `publish.view|phase|done`.

- [ ] **Step 1: Write the failing test** — `packages/shared/src/publish.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { branchCarriesTicket, branchProblem, looksSensitive, suggestBranch, ticketIn } from './publish';

describe('ticketIn', () => {
  it('reads the key an imported ticket leaves in the title', () => {
    expect(ticketIn('APP-101: Audit owner')).toBe('APP-101');
    expect(ticketIn('[APP-101] Audit owner')).toBe('APP-101');
    expect(ticketIn('#123: Crash on save')).toBe('#123');
  });
  it('falls back to a ticket link in the description', () => {
    expect(ticketIn('Audit owner', 'See https://acme.example/browse/APP-7')).toBe('APP-7');
    expect(ticketIn('Crash', 'https://github.com/acme/app/issues/9')).toBe('#9');
  });
  it('does not take technical names for tickets', () => {
    expect(ticketIn('Read UTF-8 files with SHA-256')).toBeUndefined();
    expect(ticketIn('Audit owner')).toBeUndefined();
  });
});

describe('branchCarriesTicket', () => {
  it('matches the whole key, whatever the case', () => {
    expect(branchCarriesTicket('feature/app-101-audit', 'APP-101')).toBe(true);
    expect(branchCarriesTicket('feature/APP-1011-audit', 'APP-101')).toBe(false);
    expect(branchCarriesTicket('fix/9-crash', '#9')).toBe(true);
  });
});

describe('suggestBranch', () => {
  it('puts the ticket first and keeps a short ASCII slug', () => {
    expect(suggestBranch('APP-101: Añadir dueño a la auditoría', 'APP-101')).toBe('feature/APP-101-anadir-dueno-a-la-auditoria');
    expect(suggestBranch('#9: Crash', '#9')).toBe('feature/9-crash');
    expect(suggestBranch('¿?')).toBe('nexo/task');
  });
});

describe('branchProblem', () => {
  const ctx = { base: 'staging', defaultBranch: 'trunk' };
  it('refuses the base, the default branch and protected names', () => {
    expect(branchProblem('', ctx)).toBe('empty');
    expect(branchProblem('Staging', ctx)).toBe('base');
    expect(branchProblem('trunk', ctx)).toBe('protected');
    expect(branchProblem('main', ctx)).toBe('protected');
    expect(branchProblem('release/2.0', ctx)).toBe('protected');
    expect(branchProblem('feature/APP-101-x', ctx)).toBeUndefined();
  });
});

describe('looksSensitive', () => {
  it('flags secrets but not their examples', () => {
    for (const p of ['.env', 'api/.env.local', 'certs/server.pem', '.ssh/id_rsa']) expect(looksSensitive(p)).toBe(true);
    for (const p of ['.env.example', 'src/env.ts', 'docs/keys.md']) expect(looksSensitive(p)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it** — `pnpm --filter @hub/shared exec vitest run src/publish.test.ts` → FAIL (`Failed to resolve import "./publish"`).

- [ ] **Step 3: Implement** — `packages/shared/src/publish.ts`

```ts
import type { Msg } from './messages';

/** What an agent prepares, and the person edits, before a pull request. */
export interface PublishDraft {
  title: string;
  body: string;
  commitMessage: string;
  branch: string;
}

/** What the person approved in the card. */
export interface PublishInput extends PublishDraft {
  base: string;
  /** Uncommitted files that go in. Only paths the card showed. */
  include: string[];
  /** The open PR the card showed for the branch; another one stops the publication. */
  expectedPr?: number;
}

export interface PublishFile {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  /** Looks like a secret: left out unless the person ticks it. */
  sensitive?: boolean;
}

export type PublishPhase = 'idle' | 'checking' | 'committing' | 'pushing' | 'opening';

export interface PublishFailure {
  phase: PublishPhase;
  msg: Msg;
  /** What git or a hook printed, without colors or credentials. */
  output?: string;
  /** A hook rejected the change: an agent can fix it. */
  fixable: boolean;
}

export interface PublishView {
  taskId: string;
  phase: PublishPhase;
  draft: PublishDraft;
  /** Changes when the draft is written again; the form starts over only then. */
  draftAt: string;
  base: string;
  defaultBranch?: string;
  ticket?: string;
  /** Files already in commits, against the base (at most 300). */
  committed: PublishFile[];
  committedTotal: number;
  uncommitted: (PublishFile & { include: boolean })[];
  existingPr?: { number: number; url: string };
  /** GitHub could not be asked: the card shows only what is local. */
  githubError?: Msg;
  failure?: PublishFailure;
}

const KEY = /(?:^|[\s[(])([A-Z][A-Z0-9_]{1,12}-\d+)(?=$|[\s:\]),.])/g;
/** Written like a ticket key, but technical names. */
const NOT_A_TICKET = /^(?:UTF|SHA|ISO|RFC|HTTP|TLS|AES|RSA|CVE|MD|ES)-/;
const LINK_KEY = /https?:\/\/\S+?\/(?:browse|issue|issues)\/([A-Z][A-Z0-9_]+-\d+)\b/i;
const GH_ISSUE = /https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/issues\/(\d+)\b/i;

/** Ticket of a task: the key its title carries (importing a ticket writes it there), else a ticket link in the description. */
export function ticketIn(title: string, description?: string): string | undefined {
  for (const m of title.matchAll(KEY)) if (!NOT_A_TICKET.test(m[1]!)) return m[1]!;
  const issue = /^#(\d+)\b/.exec(title.trim());
  if (issue) return `#${issue[1]}`;
  const text = description ?? '';
  const link = LINK_KEY.exec(text);
  if (link) return link[1]!.toUpperCase();
  const gh = GH_ISSUE.exec(text);
  return gh ? `#${gh[1]}` : undefined;
}

export function branchCarriesTicket(branch: string, ticket: string): boolean {
  const key = ticket.replace(/^#/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z0-9])${key}(?:$|[^a-z0-9])`, 'i').test(branch);
}

export function suggestBranch(title: string, ticket?: string): string {
  const rest = ticket ? title.replace(ticket, ' ') : title;
  const slug = rest
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 40)
    .replace(/-+$/, '');
  if (!ticket) return `nexo/${slug || 'task'}`;
  return `feature/${ticket.replace(/^#/, '')}${slug ? `-${slug}` : ''}`;
}

const PROTECTED = /^(?:main|master|trunk|develop|development|dev|staging|stage|production|prod|release|releases\/.+|release\/.+)$/i;

/** Why Nexo will not push to this branch, before asking GitHub. */
export function branchProblem(branch: string, ctx: { base: string; defaultBranch?: string }): 'empty' | 'base' | 'protected' | undefined {
  const name = branch.trim().toLowerCase();
  if (!name) return 'empty';
  if (name === ctx.base.trim().toLowerCase()) return 'base';
  if (name === ctx.defaultBranch?.toLowerCase() || PROTECTED.test(name)) return 'protected';
  return undefined;
}

/** Files that usually hold secrets. A hint for the default ticks, not a scan of their content. */
export function looksSensitive(path: string): boolean {
  const name = path.split('/').at(-1)!.toLowerCase();
  if (/^\.env(?:\.|$)/.test(name)) return !/\.(?:example|sample|template|dist)$/.test(name);
  return /\.(?:pem|key|p12|pfx|keystore)$/.test(name) || /^id_(?:rsa|dsa|ecdsa|ed25519)$/.test(name);
}
```

En `index.ts`: `export * from './publish';`.

En `events.ts`, importar `PublishInput, PublishPhase, PublishView` y añadir:

```ts
  /** The publish card of a task: what `publish.open` answers, and each change after it. */
  | { t: 'publish.view'; taskId: string; view?: PublishView; error?: Msg }
  | { t: 'publish.phase'; taskId: string; phase: PublishPhase }
  | { t: 'publish.done'; taskId: string; number: number; url: string }
```

```ts
  /** Build the publish card. `base` recomputes the file list against another target. */
  | { c: 'publish.open'; taskId: string; base?: string }
  /** The person pressed Publish: the only command that commits, pushes and opens the PR. */
  | { c: 'publish.send'; taskId: string; input: PublishInput }
  | { c: 'publish.discard'; taskId: string }
  /** Send the hook error of the last attempt to an agent. */
  | { c: 'publish.fix'; taskId: string }
```

En `MSG_EN`:

```ts
  'publish.noWorktree': 'This task has no worktree left to publish.',
  'publish.taskBusy': 'The task has an agent working: wait for it before publishing.',
  'publish.flowOpen': 'The task has a flow in progress: it publishes from its own step.',
  'publish.busy': 'This task is being published: wait for it to finish.',
  'publish.noRemote': 'This repository has no “origin” remote to push to.',
  'publish.forkPr': 'This task comes from a pull request of a fork: publish it from there.',
  'publish.emptyFields': 'The title, the commit message, the branch and the target are required.',
  'publish.badBranch': '“{branch}” is not a valid branch name.',
  'publish.isBase': '“{branch}” is the target branch: choose another one for the changes.',
  'publish.protected': '“{branch}” is protected: Nexo never pushes to it.',
  'publish.baseMissing': 'The target branch “{base}” is not on GitHub.',
  'publish.merging': 'There is an unfinished merge in the worktree: finish it before publishing.',
  'publish.prChanged': 'Branch “{branch}” has a pull request the card was not showing. Check it and publish again.',
  'publish.nothing': 'There is nothing to publish: no commits and no files selected.',
  'publish.commitFailed': 'The commit was rejected. Nothing was pushed.',
  'publish.pushFailed': 'The push was rejected. The commit is kept: you can retry.',
  'publish.noDrafts': 'This repository does not allow draft pull requests. The branch is pushed: open the pull request from the PRs screen.',
  'publish.notVerified': 'The branch is pushed, but GitHub does not show the pull request yet. Retry to check again.',
  'publish.nothingToFix': 'There is no hook error to send to an agent.',
  'publish.published': 'PR #{number} is on GitHub as a draft.',
  'publish.updated': 'PR #{number} updated on GitHub.',
```

En `es.ts`, `core.publish`:

```ts
    publish: {
      noWorktree: 'Esta tarea ya no tiene worktree que publicar.',
      taskBusy: 'La tarea tiene un agente trabajando: espera a que termine para publicar.',
      flowOpen: 'La tarea tiene un flujo en marcha: se publica desde su propio paso.',
      busy: 'Esta tarea se está publicando: espera a que termine.',
      noRemote: 'Este repositorio no tiene un remoto «origin» al que subir.',
      forkPr: 'Esta tarea viene del PR de un fork: publícala desde allí.',
      emptyFields: 'Faltan el título, el mensaje de commit, la rama o el destino.',
      badBranch: '«{branch}» no es un nombre de rama válido.',
      isBase: '«{branch}» es la rama destino: elige otra para los cambios.',
      protected: '«{branch}» está protegida: Nexo nunca sube a ella.',
      baseMissing: 'La rama destino «{base}» no está en GitHub.',
      merging: 'Hay un merge a medias en el worktree: termínalo antes de publicar.',
      prChanged: 'La rama «{branch}» tiene un PR que la tarjeta no mostraba. Revísalo y vuelve a publicar.',
      nothing: 'No hay nada que publicar: ni commits ni archivos marcados.',
      commitFailed: 'El commit fue rechazado. No se subió nada.',
      pushFailed: 'El push fue rechazado. El commit se conserva: puedes reintentar.',
      noDrafts: 'Este repositorio no admite PRs en borrador. La rama ya está subida: abre el PR desde la pantalla de PRs.',
      notVerified: 'La rama está subida, pero GitHub aún no muestra el PR. Reintenta para comprobarlo.',
      nothingToFix: 'No hay ningún error de hook que enviar a un agente.',
      published: 'El PR #{number} está en GitHub como borrador.',
      updated: 'PR #{number} actualizado en GitHub.',
    },
```

- [ ] **Step 4: Run** — `pnpm --filter @hub/shared exec vitest run && pnpm --filter @hub/desktop exec vitest run src/i18n && pnpm typecheck` → PASS.

- [ ] **Step 5: Commit** — `git add packages/shared apps/desktop/src/i18n/es.ts && git commit -m "feat(shared): publish card types and branch rules"`

---

### Task 2: Commit y push

**Files:**
- Create: `packages/core/src/publish-git.ts`, `packages/core/src/publish-git.test.ts`
- Modify: `packages/core/src/test-helpers.ts` (repositorio con remoto)

**Interfaces:**
- Consumes: `git` (`./git`), `stripAnsi` (`./pr-panel`), `looksSensitive`, `PublishFile`.
- Produces: `class GitStepError extends Error { output: string }`; `uncommittedFiles(path): Promise<PublishFile[]>`; `committedFiles(path, baseRef): Promise<PublishFile[]>`; `commitSelected(path, include, message): Promise<boolean>`; `pushBranch(path, branch): Promise<void>`; `isRemoteProblem(output): boolean`; `defaultBranch(repo)`, `hasOrigin(repo)`, `validBranch(repo, name)`; en test-helpers `repoWithRemote(): { repo, remote }`.

- [ ] **Step 1: Write the failing test**

En `test-helpers.ts`:

```ts
/** gitRepo() with a local bare repository as `origin`, main pushed and set as its default branch. */
export function repoWithRemote(): { repo: string; remote: string } {
  const repo = gitRepo();
  const remote = mkdtempSync(join(tmpdir(), 'hub-remote-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  g('remote', 'add', 'origin', remote);
  g('push', '-q', 'origin', 'main');
  g('remote', 'set-head', 'origin', 'main');
  return { repo, remote };
}
```

`packages/core/src/publish-git.test.ts`:

```ts
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureTaskWorktree, excludeHubDirs, taskDiff } from './git';
import { GitStepError, commitSelected, committedFiles, defaultBranch, hasOrigin, isRemoteProblem, pushBranch, uncommittedFiles, validBranch } from './publish-git';
import { gitRepo, repoWithRemote } from './test-helpers';

async function setup() {
  const { repo, remote } = repoWithRemote();
  await excludeHubDirs(repo);
  const path = await ensureTaskWorktree(repo, 't1');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: path, encoding: 'utf8' }).trim();
  const inRemote = (...a: string[]) => execFileSync('git', a, { cwd: remote, encoding: 'utf8' }).trim();
  const hook = (name: string, body: string) => {
    const file = join(repo, '.git', 'hooks', name);
    mkdirSync(join(repo, '.git', 'hooks'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  return { repo, path, g, inRemote, hook };
}

describe('publish-git', () => {
  it('lists pending files one by one, also after the diff view staged intents', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'src/pagos/index.ts'), 'export const a = 1;\n');
    rmSync(join(s.path, 'src/reportes/index.ts'));
    writeFileSync(join(s.path, 'ñu [1].txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    await taskDiff(s.repo, 't1');
    expect(await uncommittedFiles(s.path)).toEqual([
      { path: '.env', status: 'added', sensitive: true },
      { path: 'src/pagos/index.ts', status: 'modified' },
      { path: 'src/reportes/index.ts', status: 'deleted' },
      { path: 'ñu [1].txt', status: 'added' },
    ]);
  });

  it('commits only what was chosen, and a retry commits nothing', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a[1].txt'), 'x\n');
    writeFileSync(join(s.path, 'a1.txt'), 'x\n');
    rmSync(join(s.path, 'src/reportes/index.ts'));
    s.g('add', 'a1.txt'); // Staged by the agent, but not chosen.
    const chosen = ['a[1].txt', 'src/reportes/index.ts'];
    expect(await commitSelected(s.path, chosen, 'feat: x\n\n#1 body')).toBe(true);
    expect(await committedFiles(s.path, 'origin/main')).toEqual([
      { path: 'a[1].txt', status: 'added' },
      { path: 'src/reportes/index.ts', status: 'deleted' },
    ]);
    expect(s.g('log', '-1', '--format=%B')).toBe('feat: x\n\n#1 body');
    expect((await uncommittedFiles(s.path)).map((f) => f.path)).toEqual(['a1.txt']);
    expect(await commitSelected(s.path, chosen, 'again')).toBe(false);
  });

  it('reports what the pre-commit hook said and makes no commit', async () => {
    const s = await setup();
    const head = s.g('rev-parse', 'HEAD');
    s.hook('pre-commit', 'echo "lint: missing semicolon"; exit 1');
    writeFileSync(join(s.path, 'b.txt'), 'x\n');
    const err = await commitSelected(s.path, ['b.txt'], 'feat: b').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitStepError);
    expect((err as GitStepError).output).toContain('lint: missing semicolon');
    expect(s.g('rev-parse', 'HEAD')).toBe(head);
  });

  it('refuses while a merge is unfinished, without losing it', async () => {
    const s = await setup();
    s.g('checkout', '-q', '-b', 'other');
    writeFileSync(join(s.path, 'c.txt'), 'other\n');
    s.g('add', '.');
    s.g('commit', '-qm', 'other');
    s.g('checkout', '-q', 'hub/t1');
    s.g('merge', '-q', '--no-ff', '--no-commit', 'other');
    await expect(commitSelected(s.path, ['c.txt'], 'x')).rejects.toMatchObject({ msg: { code: 'publish.merging' } });
    expect(s.g('rev-parse', '--verify', 'MERGE_HEAD')).toBeTruthy();
  });

  it('pushes to the named branch only, leaves no upstream and can be repeated', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'd.txt'), 'x\n');
    await commitSelected(s.path, ['d.txt'], 'feat: d');
    const main = s.inRemote('rev-parse', 'main');
    await pushBranch(s.path, 'feature/APP-1-d');
    await pushBranch(s.path, 'feature/APP-1-d');
    expect(s.inRemote('rev-parse', 'feature/APP-1-d')).toBe(s.g('rev-parse', 'HEAD'));
    expect(s.inRemote('rev-parse', 'main')).toBe(main);
    expect(readFileSync(join(s.repo, '.git', 'config'), 'utf8')).not.toContain('[branch');
  });

  it('never forces: a branch that moved on is rejected as a remote problem', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'e.txt'), 'x\n');
    await commitSelected(s.path, ['e.txt'], 'feat: e');
    await pushBranch(s.path, 'feature/e');
    s.g('commit', '-q', '--amend', '-m', 'rewritten');
    const err = (await pushBranch(s.path, 'feature/e').catch((e: unknown) => e)) as GitStepError;
    expect(err).toBeInstanceOf(GitStepError);
    expect(isRemoteProblem(err.output)).toBe(true);
  });

  it('tells a red pre-push hook from a remote problem', async () => {
    const s = await setup();
    s.hook('pre-push', 'echo "2 tests failed"; exit 1');
    const err = (await pushBranch(s.path, 'feature/f').catch((e: unknown) => e)) as GitStepError;
    expect(err.output).toContain('2 tests failed');
    expect(isRemoteProblem(err.output)).toBe(false);
  });

  it('reads the remote and checks branch names', async () => {
    const s = await setup();
    expect(await hasOrigin(s.repo)).toBe(true);
    expect(await hasOrigin(gitRepo())).toBe(false);
    expect(await defaultBranch(s.repo)).toBe('main');
    expect(await validBranch(s.repo, 'feature/APP-1')).toBe(true);
    for (const bad of ['--force', 'a b', 'a..b', 'x:main', '+x', '@{-1}']) expect(await validBranch(s.repo, bad)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it** — `pnpm --filter @hub/core exec vitest run src/publish-git.test.ts` → FAIL (`Failed to resolve import "./publish-git"`).

- [ ] **Step 3: Implement** — `packages/core/src/publish-git.ts`

```ts
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HubError, looksSensitive, msg, type PublishFile } from '@hub/shared';
import { stripAnsi } from './pr-panel';

const exec = promisify(execFile);
const HOOK_TIMEOUT_MS = 15 * 60_000;
const ADD_BATCH = 200;

/** A git command that failed, with what it and its hooks printed. */
export class GitStepError extends Error {
  constructor(readonly output: string) {
    super(output.split('\n')[0] || 'git failed');
  }
}

/** End of the output, where the failure is, without colors or the credentials a remote URL may carry. */
function cleanOutput(text: string): string {
  return stripAnsi(text).replace(/(\w+:\/\/)[^/\s@]+@/g, '$1').trim().slice(-4000);
}

async function run(cwd: string, args: string[], timeout = 60_000): Promise<string> {
  try {
    // Nobody can answer a password or an editor here.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' };
    return (await exec('git', args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, env })).stdout;
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    throw new GitStepError(cleanOutput([e.stdout, e.stderr].filter(Boolean).join('\n')) || cleanOutput(e.message ?? ''));
  }
}

/** Reading must not take the index lock: the card may be opened while a commit runs. */
const read = (cwd: string, args: string[]) => run(cwd, ['--no-optional-locks', ...args]);

const toFile = (path: string, status: PublishFile['status']): PublishFile => ({ path, status, ...(looksSensitive(path) ? { sensitive: true } : {}) });
const byPath = (a: PublishFile, b: PublishFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Everything in the worktree that is not in a commit; a rename is a deleted and an added file. */
export async function uncommittedFiles(path: string): Promise<PublishFile[]> {
  const out = await read(path, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']);
  const files = new Map<string, PublishFile>();
  for (const entry of out.split('\0').filter(Boolean)) {
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    // Deleted in the index but created again on disk gives two entries: the file is there.
    if (files.has(file)) files.set(file, toFile(file, 'modified'));
    else files.set(file, toFile(file, code.includes('D') ? 'deleted' : /[?A]/.test(code) ? 'added' : 'modified'));
  }
  return [...files.values()].sort(byPath);
}

/** Files the branch's commits change, from where it left `baseRef`. */
export async function committedFiles(path: string, baseRef: string): Promise<PublishFile[]> {
  const from = (await read(path, ['merge-base', baseRef, 'HEAD'])).trim();
  const parts = (await read(path, ['diff', '--name-status', '-z', '--no-renames', from, 'HEAD'])).split('\0').filter(Boolean);
  const files: PublishFile[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) files.push(toFile(parts[i + 1]!, parts[i] === 'A' ? 'added' : parts[i] === 'D' ? 'deleted' : 'modified'));
  return files.sort(byPath);
}

/**
 * Commits only the chosen files, running the project's hooks. Returns false when none of them is pending any more,
 * which is what a retry after a failed push finds.
 */
export async function commitSelected(path: string, include: readonly string[], message: string): Promise<boolean> {
  const merging = await read(path, ['rev-parse', '--quiet', '--verify', 'MERGE_HEAD']).then(
    () => true,
    () => false,
  );
  // The reset below would drop the merge.
  if (merging) throw new HubError(msg('publish.merging'));
  const wanted = new Set(include);
  const chosen = (await uncommittedFiles(path)).map((f) => f.path).filter((p) => wanted.has(p));
  if (!chosen.length) return false;
  // Only the index: whatever agents or the diff view staged is chosen again, file by file.
  await run(path, ['reset', '-q']);
  for (let i = 0; i < chosen.length; i += ADD_BATCH) {
    await run(path, ['--literal-pathspecs', 'add', '-A', '--', ...chosen.slice(i, i + ADD_BATCH)]);
  }
  await run(path, ['commit', '-q', '-m', message], HOOK_TIMEOUT_MS);
  return true;
}

/** Explicit destination, never forced and never the upstream: a worktree's upstream may be the base branch. */
export async function pushBranch(path: string, branch: string): Promise<void> {
  await run(path, ['push', 'origin', `HEAD:refs/heads/${branch}`], HOOK_TIMEOUT_MS);
}

/** The remote or the network refused, so no agent can fix it; anything else came from a hook. */
export function isRemoteProblem(output: string): boolean {
  return /\[(?:remote )?rejected\]|non-fast-forward|fetch first|could not read|permission denied|authentication failed|unable to access|could not resolve host|repository not found|does not appear to be a git repository|connection (?:refused|reset|closed|timed out)|operation timed out/i.test(output);
}

export async function hasOrigin(repo: string): Promise<boolean> {
  return read(repo, ['remote', 'get-url', 'origin']).then(
    () => true,
    () => false,
  );
}

export async function defaultBranch(repo: string): Promise<string | undefined> {
  const ref = await read(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']).catch(() => '');
  return ref.trim().replace(/^origin\//, '') || undefined;
}

/** Also what keeps a branch name from being read as an option, a refspec or a forced push. */
export async function validBranch(repo: string, name: string): Promise<boolean> {
  if (/^[-+@]/.test(name)) return false;
  return read(repo, ['check-ref-format', `refs/heads/${name}`]).then(
    () => true,
    () => false,
  );
}
```

- [ ] **Step 4: Run** — el mismo comando → PASS (8 tests).

- [ ] **Step 5: Commit** — `git add packages/core/src/publish-git* packages/core/src/test-helpers.ts && git commit -m "feat(core): commit chosen files and push to an explicit branch"`

---

### Task 3: Lo que falta de GitHub

**Files:**
- Modify: `packages/core/src/pr-panel.ts` (tras `create`)
- Test: `packages/core/src/pr-panel.test.ts` (dentro de `describe('PrPanelService')`)

**Interfaces:**
- Produces, en `PrPanelService`: `openPr(branch): Promise<OpenPr | undefined>`, `headOf(number): Promise<{ branch: string; open: boolean; fork: boolean }>`, `isProtected(branch): Promise<boolean>`, `update(number, { title, body, base }): Promise<void>`; `export interface OpenPr { number: number; url: string; title: string; body: string; base: string }`.

- [ ] **Step 1: Write the failing test**

```ts
  describe('publishing', () => {
    const answering = (reply: (args: string[]) => { ok?: boolean; stdout?: string; stderr?: string }) => {
      const calls: string[][] = [];
      const probe: GhProbe = async (_bin, args) => (calls.push(args), { ok: true, stdout: '', stderr: '', ...reply(args) });
      return { calls, svc: new PrPanelService('/repo', 'gh', probe) };
    };

    it('finds the open PR of a branch and ignores a fork with the same branch name', async () => {
      const pr = { number: 7, url: 'https://github.com/acme/app/pull/7', title: 'T', body: 'B', baseRefName: 'main' };
      const { svc, calls } = answering(() => ({ stdout: JSON.stringify([{ ...pr, number: 6, isCrossRepository: true }, { ...pr, isCrossRepository: false }]) }));
      expect(await svc.openPr('feature/x')).toEqual({ number: 7, url: pr.url, title: 'T', body: 'B', base: 'main' });
      expect(calls[0]!.slice(0, 6)).toEqual(['pr', 'list', '--head', 'feature/x', '--state', 'open']);
      expect(await answering(() => ({ stdout: '[]' })).svc.openPr('x')).toBeUndefined();
    });

    it('treats a branch GitHub does not have as unprotected, and any other failure as a failure', async () => {
      const { svc, calls } = answering(() => ({ stdout: 'true\n' }));
      expect(await svc.isProtected('release/2')).toBe(true);
      expect(calls[0]).toEqual(['api', 'repos/{owner}/{repo}/branches/release%2F2', '--jq', '.protected']);
      expect(await answering(() => ({ ok: false, stderr: 'gh: Branch not found (HTTP 404)' })).svc.isProtected('new')).toBe(false);
      await expect(answering(() => ({ ok: false, stderr: 'HTTP 502' })).svc.isProtected('x')).rejects.toBeInstanceOf(HubError);
    });

    it('updates title, body and base, keeping a value that starts with @ as text', async () => {
      const { svc, calls } = answering(() => ({ stdout: '{}' }));
      await svc.update(7, { title: 'T', body: '@file', base: 'main' });
      expect(calls[0]).toEqual(['api', '--method', 'PATCH', 'repos/{owner}/{repo}/pulls/7', '--raw-field', 'title=T', '--raw-field', 'body=@file', '--raw-field', 'base=main', '--silent']);
    });

    it('says which branch a PR comes from', async () => {
      const { svc } = answering(() => ({ stdout: JSON.stringify({ headRefName: 'fix/y', isCrossRepository: true, state: 'OPEN' }) }));
      expect(await svc.headOf(7)).toEqual({ branch: 'fix/y', open: true, fork: true });
    });
  });
```

- [ ] **Step 2: Run it** — `pnpm --filter @hub/core exec vitest run src/pr-panel.test.ts -t publishing` → FAIL (`svc.openPr is not a function`). Importar `HubError` en el test si falta.

- [ ] **Step 3: Implement**

```ts
/** The open pull request of a branch, as the publish card needs it. */
export interface OpenPr {
  number: number;
  url: string;
  title: string;
  body: string;
  base: string;
}
```

```ts
  private async gh(args: string[]): Promise<string> {
    const res = await this.runProbe(this.ghBin, args, DEFAULT_TIMEOUT_MS, this.repoPath);
    if (!res.ok) throw ghFailure(res.stderr, res.stdout);
    return res.stdout;
  }

  /** The open PR whose head is this branch of this repository. */
  async openPr(branch: string): Promise<OpenPr | undefined> {
    const out = await this.gh(['pr', 'list', '--head', branch, '--state', 'open', '--limit', '10', '--json', 'number,url,title,body,baseRefName,isCrossRepository']);
    const list = JSON.parse(out || '[]') as { number: number; url: string; title: string; body?: string; baseRefName: string; isCrossRepository?: boolean }[];
    // `--head` compares only the name, so a fork's branch can match too.
    const own = list.find((p) => !p.isCrossRepository);
    return own && { number: own.number, url: safeHttpUrl(own.url) ?? '', title: own.title, body: own.body ?? '', base: own.baseRefName };
  }

  async headOf(number: number): Promise<{ branch: string; open: boolean; fork: boolean }> {
    const pr = JSON.parse(await this.gh(['pr', 'view', String(number), '--json', 'headRefName,isCrossRepository,state'])) as { headRefName: string; isCrossRepository?: boolean; state: string };
    return { branch: pr.headRefName, open: pr.state === 'OPEN', fork: !!pr.isCrossRepository };
  }

  /** Protected on GitHub. A branch that is not there yet is not. */
  async isProtected(branch: string): Promise<boolean> {
    const res = await this.runProbe(this.ghBin, ['api', `repos/{owner}/{repo}/branches/${encodeURIComponent(branch)}`, '--jq', '.protected'], DEFAULT_TIMEOUT_MS, this.repoPath);
    if (res.ok) return res.stdout.trim() === 'true';
    if (/HTTP 404/.test(`${res.stderr}\n${res.stdout}`)) return false;
    throw ghFailure(res.stderr, res.stdout);
  }

  /** The REST call instead of `gh pr edit`, which also reads the PR's classic projects and fails on some accounts. */
  async update(number: number, pr: { title: string; body: string; base: string }): Promise<void> {
    await this.gh(['api', '--method', 'PATCH', `repos/{owner}/{repo}/pulls/${number}`, '--raw-field', `title=${pr.title}`, '--raw-field', `body=${pr.body}`, '--raw-field', `base=${pr.base}`, '--silent']);
  }
```

- [ ] **Step 4: Run** — `pnpm --filter @hub/core exec vitest run src/pr-panel.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git add packages/core/src/pr-panel* && git commit -m "feat(core): find, update and check the pull request of a branch"`

---

### Task 4: Guardar el borrador y la herramienta del agente

**Files:**
- Modify: `packages/db/src/schema.ts` (migración 22, al final de `MIGRATIONS`), `packages/core/src/repo.ts` (tras `reviewDraft`; `prForTask`), `packages/context-hub/src/{agent-text,store,server,bin}.ts`, `apps/desktop/src/state/agentActivity.ts:55` y su texto en `i18n`
- Test: `packages/context-hub/src/context-hub.test.ts`, `packages/core/src/publish-drafts.test.ts` (nuevo)

**Interfaces:**
- Consumes: `PublishDraft`, `PublishFailure`.
- Produces: `ContextStore.writePublishDraft(taskId, draft: PublishDraft, model?)`; `RunContext.publish?: boolean` (env `HUB_PUBLISH=1`); en `CoreRepo`: `publishDraft(taskId): StoredPublishDraft | undefined`, `savePublishDraft(taskId, patch: PublishDraft & { base?: string; excluded?: string[] })`, `setPublishFailure(taskId, failure: PublishFailure | null)`, `deletePublishDraft(taskId)`; `interface StoredPublishDraft { draft: PublishDraft; at: string; base?: string; excluded?: string[]; failure?: PublishFailure }`.

- [ ] **Step 1: Write the failing tests**

`packages/core/src/publish-drafts.test.ts`:

```ts
import { HashEmbedder, ContextStore, Memory } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { msg, type ModelRef } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { CoreRepo } from './repo';

const draft = { title: 'T', body: 'B', commitMessage: 'feat: t', branch: 'feature/APP-1-t' };

function setup() {
  const db = openDb(':memory:');
  const repo = new CoreRepo(db, (id) => ({ provider: 'claude', model: id, label: id }) as ModelRef);
  return { repo, store: new ContextStore(db, new Memory(db, new HashEmbedder()), '/repo') };
}

describe('publish drafts', () => {
  it("keeps the person's target, choices and draft date across edits and failures", () => {
    const { repo } = setup();
    repo.savePublishDraft('t1', { ...draft, base: 'main', excluded: ['.env'] });
    const { at } = repo.publishDraft('t1')!;
    const failure = { phase: 'committing' as const, msg: msg('publish.commitFailed'), output: 'lint', fixable: true };
    repo.setPublishFailure('t1', failure);
    repo.savePublishDraft('t1', { ...draft, title: 'T2' });
    expect(repo.publishDraft('t1')).toEqual({ draft: { ...draft, title: 'T2' }, at, base: 'main', excluded: ['.env'], failure });
  });

  it('a draft an agent writes again replaces the text, not the choices, and clears the failure', async () => {
    const { repo, store } = setup();
    repo.savePublishDraft('t1', { ...draft, base: 'main', excluded: ['.env'] });
    repo.setPublishFailure('t1', { phase: 'pushing', msg: msg('publish.pushFailed'), fixable: false });
    const before = repo.publishDraft('t1')!.at;
    await new Promise((r) => setTimeout(r, 5));
    store.writePublishDraft('t1', { ...draft, title: ' New ' }, 'm');
    const after = repo.publishDraft('t1')!;
    expect(after).toMatchObject({ draft: { title: 'New' }, base: 'main', excluded: ['.env'] });
    expect(after.failure).toBeUndefined();
    expect(after.at).not.toBe(before);
    repo.deletePublishDraft('t1');
    expect(repo.publishDraft('t1')).toBeUndefined();
  });
});
```

En `context-hub.test.ts`, moviendo `connect(ctx)` del bloque `write_browser_report` al nivel del archivo para usarla desde los dos:

```ts
  it('offers write_publish_draft only to a publish step and stores the draft', async () => {
    const plain = await connect({ taskId: 't1' });
    expect((await plain.client.listTools()).tools.map((t) => t.name)).not.toContain('write_publish_draft');
    const { client, db } = await connect({ taskId: 't1', publish: true });
    const args = { title: 'Add owner', body: 'Why', commitMessage: 'feat: add owner', branch: 'feature/APP-1-owner' };
    await client.callTool({ name: 'write_publish_draft', arguments: args });
    expect(db.prepare('SELECT title, branch FROM publish_drafts WHERE task_id = ?').get('t1')).toEqual({ title: 'Add owner', branch: 'feature/APP-1-owner' });
    const bad = await client.callTool({ name: 'write_publish_draft', arguments: { ...args, branch: 'a b' } });
    expect(bad.isError).toBe(true);
  });
```

- [ ] **Step 2: Run them** — `pnpm --filter @hub/core exec vitest run src/publish-drafts.test.ts; pnpm --filter @hub/context-hub exec vitest run` → FAIL (`savePublishDraft is not a function`; la herramienta no existe).

- [ ] **Step 3: Implement**

Migración 22:

```ts
  // 22 · Publish step: the draft of a task's pull request, the person's choices and the last failed attempt.
  `
  CREATE TABLE publish_drafts (
    task_id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, commit_message TEXT NOT NULL, branch TEXT NOT NULL,
    base TEXT, excluded TEXT, failure TEXT, author_model TEXT, at TEXT NOT NULL
  );
  `,
```

`context-hub/src/store.ts`:

```ts
  /** Pull request draft of a publish step. Nothing is published: the person reviews it in Nexo first. */
  writePublishDraft(taskId: string, d: PublishDraft, authorModel?: string): void {
    // The target and the files the person chose survive a rewrite; the last failure does not.
    this.db
      .prepare(
        `INSERT INTO publish_drafts (task_id, title, body, commit_message, branch, author_model, at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET title = excluded.title, body = excluded.body, commit_message = excluded.commit_message,
           branch = excluded.branch, author_model = excluded.author_model, at = excluded.at, failure = NULL`,
      )
      .run(taskId, d.title.trim(), d.body.trim(), d.commitMessage.trim(), d.branch.trim(), authorModel ?? null, now());
  }
```

`server.ts` (`publish?: boolean;` en `RunContext`, con el comentario `/** Publish step (enables write_publish_draft). */`):

```ts
  if (ctx.publish) {
    server.registerTool(
      'write_publish_draft',
      {
        description: AGENT.tools.writePublishDraft,
        inputSchema: {
          title: z.string().trim().min(1).max(250).describe(AGENT.tools.publishTitle),
          body: z.string().max(60_000).describe(AGENT.tools.publishBody),
          commitMessage: z.string().trim().min(1).max(5000).describe(AGENT.tools.publishCommit),
          branch: z.string().trim().regex(/^[^\s~^:?*[\\+@-][^\s~^:?*[\\]*$/).max(200).describe(AGENT.tools.publishBranch),
        },
      },
      async (draft) => {
        store.writePublishDraft(requireTask(undefined, ctx), draft, ctx.model);
        return text(AGENT.replies.publishDraftSaved);
      },
    );
  }
```

`bin.ts`: `publish: process.env.HUB_PUBLISH === '1',`. `agent-text.ts`:

```ts
    writePublishDraft: 'Saves the draft of the pull request for this task. The person reviews it in Nexo, which then commits, pushes and opens the PR. Required in a publish step.',
    publishTitle: 'Pull request title, following the project conventions',
    publishBody: 'Pull request description in Markdown: what changes, why and how it was verified. Use the repository template if there is one',
    publishCommit: 'Commit message for the changes that are not committed yet, following the project conventions',
    publishBranch: "Branch name following the project conventions. It must contain the task's ticket when there is one",
```

```ts
    publishDraftSaved: 'Publish draft saved. Nothing was committed or pushed: the person reviews it now.',
```

`repo.ts`:

```ts
/** The draft of a task's pull request with the person's choices and the last failed attempt. */
export interface StoredPublishDraft {
  draft: PublishDraft;
  at: string;
  base?: string;
  excluded?: string[];
  failure?: PublishFailure;
}
```

```ts
  publishDraft(taskId: string): StoredPublishDraft | undefined {
    const r = this.db.prepare('SELECT * FROM publish_drafts WHERE task_id = ?').get(taskId) as Row | undefined;
    if (!r) return undefined;
    return {
      draft: { title: r.title, body: r.body, commitMessage: r.commit_message, branch: r.branch },
      at: r.at,
      ...(r.base ? { base: r.base } : {}),
      ...(r.excluded ? { excluded: JSON.parse(r.excluded) as string[] } : {}),
      ...(r.failure ? { failure: JSON.parse(r.failure) as PublishFailure } : {}),
    };
  }

  /** The person's edits: `at` stays, because it tells the card when an agent wrote a new draft. */
  savePublishDraft(taskId: string, d: PublishDraft & { base?: string; excluded?: string[] }): void {
    this.db
      .prepare(
        `INSERT INTO publish_drafts (task_id, title, body, commit_message, branch, base, excluded, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET title = excluded.title, body = excluded.body, commit_message = excluded.commit_message,
           branch = excluded.branch, base = COALESCE(excluded.base, base), excluded = COALESCE(excluded.excluded, publish_drafts.excluded)`,
      )
      .run(taskId, d.title, d.body, d.commitMessage, d.branch, d.base ?? null, d.excluded ? JSON.stringify(d.excluded) : null, now());
  }

  setPublishFailure(taskId: string, failure: PublishFailure | null): void {
    this.db.prepare('UPDATE publish_drafts SET failure = ? WHERE task_id = ?').run(failure ? JSON.stringify(failure) : null, taskId);
  }

  deletePublishDraft(taskId: string): void {
    this.db.prepare('DELETE FROM publish_drafts WHERE task_id = ?').run(taskId);
  }
```

En SQLite, dentro de `DO UPDATE`, `excluded.x` es la fila entrante. La columna también llamada `excluded` se nombra `publish_drafts.excluded`; `base` sin prefijo es la guardada. La primera prueba cubre los dos casos.

`prForTask`: con más de un PR, el último → `ORDER BY seen_at DESC LIMIT 1`.

Para que la salida del agente lo muestre, añadir `publishDraft` junto a cada `testReport`: el tipo (`agentActivity.ts:14`), el mapa (`write_publish_draft: 'publishDraft'`, línea 55), el icono (`AgentActivity.tsx:48`, `ClipboardCheck`), la lista de `agentActivity.test.ts:71` y los textos `Prepara el borrador del PR` / `Prepares the PR draft`.

- [ ] **Step 4: Run** — los comandos del paso 2, más `pnpm --filter @hub/db test && pnpm --filter @hub/desktop exec vitest run src/state/agentActivity.test.ts` → PASS.

- [ ] **Step 5: Commit** — `git add packages apps/desktop/src && git commit -m "feat(context-hub): agents hand in a pull request draft"`

---

### Task 5: Servicio de publicación, sin flujos

**Files:**
- Create: `packages/core/src/publish.ts`, `packages/core/src/publish.test.ts`
- Modify: `packages/core/src/orchestrator.ts` (construcción tras `prPanel`; `handle`; `startRun`, `merge`, `resolveConflicts`, `discard`), `packages/core/src/agent-text.ts`

**Interfaces:**
- Consumes: Tasks 1–4; `prBaseRef`, `taskWorktreePath`.
- Produces: `PublishService(host: PublishHost)` con `isBusy(taskId)`, `open(taskId, base?)`, `send(taskId, input)`, `discard(taskId)`, `fix(taskId)`; `PublishHost` (abajo). Task 6 rellena `flowState`, `cancelFlow`, `fixInFlow` y `onPublished` con el motor; aquí valen `'none'` y nada.

- [ ] **Step 1: Write the failing test** — `packages/core/src/publish.test.ts`

```ts
import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, PublishInput, PublishView, RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { ensureTaskWorktree } from './git';
import { Orchestrator } from './orchestrator';
import type { GhProbe } from './pr-panel';
import { fakeAdapter, fixture, repoWithRemote } from './test-helpers';

/** GitHub as far as publishing sees it. `down` makes every call fail. */
export function fakeGitHub() {
  const gh = {
    down: false,
    noDrafts: false,
    prs: [] as { number: number; head: string; title: string; body: string; base: string; draft: boolean }[],
    calls: [] as string[][],
    probe: undefined as unknown as GhProbe,
  };
  const flag = (args: string[], name: string) => args[args.indexOf(name) + 1]!;
  gh.probe = async (_bin, args) => {
    gh.calls.push(args);
    const ok = (stdout: string) => ({ ok: true, stdout, stderr: '' });
    if (gh.down) return { ok: false, stdout: '', stderr: 'HTTP 502: Bad Gateway' };
    const url = (n: number) => `https://github.com/acme/app/pull/${n}`;
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args.includes('--head') ? flag(args, '--head') : undefined;
      if (head === undefined) return ok('[]');
      return ok(JSON.stringify(gh.prs.filter((p) => p.head === head).map((p) => ({ number: p.number, url: url(p.number), title: p.title, body: p.body, baseRefName: p.base, isCrossRepository: false }))));
    }
    if (args[0] === 'pr' && args[1] === 'create') {
      if (gh.noDrafts) return { ok: false, stdout: '', stderr: 'GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)' };
      const number = 40 + gh.prs.length;
      gh.prs.push({ number, head: flag(args, '--head'), title: flag(args, '--title'), body: flag(args, '--body'), base: flag(args, '--base'), draft: args.includes('--draft') });
      return ok(`${url(number)}\n`);
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const pr = gh.prs.find((p) => p.number === Number(args[2]))!;
      return ok(JSON.stringify({ headRefName: pr.head, isCrossRepository: false, state: 'OPEN' }));
    }
    if (args.includes('PATCH')) {
      const pr = gh.prs.find((p) => args.some((a) => a.endsWith(`/pulls/${p.number}`)))!;
      for (const a of args) if (a.startsWith('title=')) pr.title = a.slice(6);
      return ok('');
    }
    if (args[0] === 'api') return { ok: false, stdout: '', stderr: 'gh: Branch not found (HTTP 404)' };
    return ok('{}');
  };
  return gh;
}

async function setup() {
  const { repo, remote } = repoWithRemote();
  const gh = fakeGitHub();
  const runs: RunInput[] = [];
  const base = fakeAdapter('claude', [{ id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  const adapter: ProviderAdapter = { ...base, run: (input) => (runs.push(input), base.run(input)) };
  const orch = new Orchestrator({
    watchCity: false, repoPath: repo, db: openDb(':memory:'), dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(), quotaPollMs: 0, prPollMs: 0, commitPollMs: 0, adapters: [adapter], ghProbe: gh.probe,
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  const task = orch.createTask('APP-101: Audit owner');
  const path = await ensureTaskWorktree(repo, task.id);
  const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
  const view = (): PublishView => {
    const e = events.filter((x) => x.t === 'publish.view').at(-1) as Extract<HubEvent, { t: 'publish.view' }> | undefined;
    if (!e?.view) throw new Error(`no card: ${JSON.stringify(e?.error)}`);
    return e.view;
  };
  const open = async (b?: string) => (await orch.handle({ c: 'publish.open', taskId: task.id, ...(b ? { base: b } : {}) }), view());
  const inputOf = (v: PublishView, patch: Partial<PublishInput> = {}): PublishInput => ({
    ...v.draft, base: v.base, include: v.uncommitted.filter((f) => f.include).map((f) => f.path), ...(v.existingPr ? { expectedPr: v.existingPr.number } : {}), ...patch,
  });
  const send = async (patch: Partial<PublishInput> = {}) => orch.handle({ c: 'publish.send', taskId: task.id, input: inputOf(view(), patch) });
  const hook = (body: string) => {
    const file = join(repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  return { repo, remote, gh, runs, orch, events, task, path, g, view, open, send, hook };
}

describe('PublishService', () => {
  it('builds the card without an agent: ticket, target, files and secrets left out', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    const v = await s.open();
    expect(v).toMatchObject({ base: 'main', defaultBranch: 'main', ticket: 'APP-101', phase: 'idle', committedTotal: 0, draft: { title: 'APP-101: Audit owner', branch: 'feature/APP-101-audit-owner' } });
    expect(v.uncommitted).toEqual([{ path: '.env', status: 'added', sensitive: true, include: false }, { path: 'a.txt', status: 'added', include: true }]);
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('commits, pushes and opens a draft PR linked to the task', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    await s.open();
    await s.send({ title: 'Audit owner', commitMessage: 'feat: audit owner' });
    expect(s.gh.prs).toEqual([{ number: 40, head: 'feature/APP-101-audit-owner', title: 'Audit owner', body: '', base: 'main', draft: true }]);
    expect(s.g(s.remote, 'log', '-1', '--format=%s', 'feature/APP-101-audit-owner')).toBe('feat: audit owner');
    expect(s.g(s.path, 'status', '--porcelain')).toBe('?? .env');
    expect(s.events).toContainEqual({ t: 'publish.done', taskId: s.task.id, number: 40, url: 'https://github.com/acme/app/pull/40' });
    expect(s.orch['repo'].prForTask(s.task.id)?.number).toBe(40);

    // Later work on the same task updates that PR.
    writeFileSync(join(s.path, 'b.txt'), 'x\n');
    expect((await s.open()).existingPr?.number).toBe(40);
    await s.send({ title: 'Audit owner v2' });
    expect(s.gh.prs).toHaveLength(1);
    expect(s.gh.prs[0]!.title).toBe('Audit owner v2');
    s.orch.close();
  });

  it('a red pre-commit pushes nothing, and its output goes to an agent', async () => {
    const s = await setup();
    s.hook('echo "lint: bad thing"; exit 1');
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send();
    expect(s.view().failure).toMatchObject({ phase: 'committing', fixable: true, msg: { code: 'publish.commitFailed' }, output: 'lint: bad thing' });
    expect(s.g(s.remote, 'branch', '--list', 'feature/*')).toBe('');
    await s.orch.handle({ c: 'publish.fix', taskId: s.task.id });
    await s.orch.idle();
    expect(s.runs[0]!.prompt).toContain('lint: bad thing');
    expect((await s.open()).failure).toBeUndefined();
    s.orch.close();
  });

  it('GitHub down keeps the draft, and the retry does not commit twice', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    s.gh.noDrafts = true;
    await s.send({ title: 'Mine' });
    expect(s.view().failure).toMatchObject({ phase: 'opening', fixable: false, msg: { code: 'publish.noDrafts' } });
    expect(s.view().draft.title).toBe('Mine');
    s.gh.noDrafts = false;
    s.gh.down = true;
    await s.send();
    expect(s.view().failure?.phase).toBe('checking');
    expect(s.view().githubError).toBeDefined();
    s.gh.down = false;
    await s.open();
    await s.send();
    expect(s.gh.prs).toHaveLength(1);
    expect(s.g(s.path, 'rev-list', '--count', 'origin/main..HEAD')).toBe('1');
    s.orch.close();
  });

  it('refuses the target, protected and malformed branches before touching anything', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    for (const [branch, code] of [['main', 'publish.isBase'], ['staging', 'publish.protected'], ['+x', 'publish.badBranch'], [' ', 'publish.emptyFields']] as const) {
      await s.send({ branch });
      expect(s.view().failure?.msg.code).toBe(code);
    }
    expect(s.g(s.path, 'rev-list', '--count', 'origin/main..HEAD')).toBe('0');
    s.orch.close();
  });

  it('a malformed target does not lose the card', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send({ base: '--x', title: 'Mine' });
    expect(s.view()).toMatchObject({ base: '--x', draft: { title: 'Mine' }, failure: { msg: { code: 'publish.badBranch' } } });
    s.orch.close();
  });

  it('stops when the branch has a PR the card did not show', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    s.gh.prs.push({ number: 9, head: 'feature/APP-101-audit-owner', title: 'Someone', body: '', base: 'main', draft: false });
    await s.send();
    expect(s.view()).toMatchObject({ failure: { msg: { code: 'publish.prChanged' } }, existingPr: { number: 9 } });
    expect(s.gh.prs[0]!.title).toBe('Someone');
    s.orch.close();
  });

  it('nothing chosen and nothing committed is not a publication', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send({ include: [] });
    expect(s.view().failure?.msg.code).toBe('publish.nothing');
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('while it publishes, a second click, an agent, a merge and a discard wait', async () => {
    const s = await setup();
    s.hook('sleep 1');
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    const first = s.send();
    await expect(s.orch.startRun(s.task.id)).rejects.toMatchObject({ msg: { code: 'publish.busy' } });
    for (const c of ['task.merge', 'task.discard'] as const) {
      await s.orch.handle({ c, taskId: s.task.id });
      expect(s.events.filter((e) => e.t === 'error').at(-1)).toMatchObject({ msg: { code: 'publish.busy' } });
    }
    await s.send();
    await first;
    expect(s.gh.prs).toHaveLength(1);
    s.orch.close();
  });

  it('has no card without a worktree', async () => {
    const s = await setup();
    const other = s.orch.createTask('No work yet');
    await s.orch.handle({ c: 'publish.open', taskId: other.id });
    expect(s.events.at(-1)).toMatchObject({ t: 'publish.view', taskId: other.id, error: { code: 'publish.noWorktree' } });
    s.orch.close();
  });
});
```

`repo` es privado en `Orchestrator`: los corchetes (`orch['repo']`) lo permiten en las pruebas. `handle` no relanza los errores: los emite como evento `error`.

- [ ] **Step 2: Run it** — `pnpm --filter @hub/core exec vitest run src/publish.test.ts` → FAIL (`publish.open` no se atiende: `no card: undefined`).

- [ ] **Step 3: Implement** — `packages/core/src/publish.ts`

```ts
import { existsSync } from 'node:fs';
import {
  HubError, branchProblem, msg, noticeEvent, suggestBranch, ticketIn, toErrorMsg,
  type HubEvent, type PublishFailure, type PublishInput, type PublishPhase, type PublishView,
} from '@hub/shared';
import { prBaseRef, taskWorktreePath } from './git';
import type { OpenPr, PrPanelService } from './pr-panel';
import { GitStepError, commitSelected, committedFiles, defaultBranch, hasOrigin, isRemoteProblem, pushBranch, uncommittedFiles, validBranch } from './publish-git';
import type { CoreRepo } from './repo';

const MAX_COMMITTED = 300;

export interface PublishHost {
  repoPath: string;
  repo: CoreRepo;
  gh: PrPanelService;
  emit(e: HubEvent): void;
  /** The repository works with worktrees. */
  worktrees(): boolean;
  /** An agent or an Arena is working on the task. */
  taskBusy(taskId: string): boolean;
  /** What the last handoff says was done, for a draft without an agent. */
  doneList(taskId: string): string[];
  /** 'waiting': its flow stopped at the publish card. 'other': its flow is somewhere else. */
  flowState(taskId: string): 'none' | 'waiting' | 'other';
  cancelFlow(taskId: string): Promise<void>;
  /** Starts an agent on the hook error; the card comes back when it ends. */
  startFix(taskId: string, output: string): Promise<void>;
  onPublished(taskId: string, pr: { number: number; url: string; title: string; head: string }): Promise<void>;
}

/**
 * Publishes a task's work: commit, push and draft pull request, only when the person sends the card. There is no state
 * machine: each step does only what is still missing, so a retry is the same call again.
 */
export class PublishService {
  private readonly phases = new Map<string, PublishPhase>();

  constructor(private readonly h: PublishHost) {}

  isBusy(taskId: string): boolean {
    return this.phases.has(taskId);
  }

  async open(taskId: string, base?: string): Promise<void> {
    try {
      this.h.emit({ t: 'publish.view', taskId, view: await this.build(taskId, base) });
    } catch (err) {
      this.h.emit({ t: 'publish.view', taskId, error: toErrorMsg(err) });
    }
  }

  async send(taskId: string, raw: PublishInput): Promise<void> {
    if (this.isBusy(taskId)) throw new HubError(msg('publish.busy'));
    const path = this.worktree(taskId);
    const input: PublishInput = { ...raw, title: raw.title.trim(), body: raw.body.trim(), commitMessage: raw.commitMessage.trim(), branch: raw.branch.trim(), base: raw.base.trim() };
    // From here on, nothing else may touch the worktree.
    this.phase(taskId, 'checking');
    let failure: PublishFailure | undefined;
    try {
      const included = new Set(input.include);
      const excluded = (await uncommittedFiles(path)).map((f) => f.path).filter((p) => !included.has(p));
      this.h.repo.savePublishDraft(taskId, { ...input, excluded });
      this.h.repo.setPublishFailure(taskId, null);
      const { existing, baseRef } = await this.check(input);

      this.phase(taskId, 'committing');
      await commitSelected(path, input.include, input.commitMessage);
      if (!(await committedFiles(path, baseRef)).length) throw new HubError(msg('publish.nothing'));

      this.phase(taskId, 'pushing');
      await pushBranch(path, input.branch);

      this.phase(taskId, 'opening');
      if (existing) await this.h.gh.update(existing.number, input);
      else await this.create(input);
      const pr = await this.h.gh.openPr(input.branch);
      if (!pr) throw new HubError(msg('publish.notVerified'));

      this.h.repo.deletePublishDraft(taskId);
      this.phases.delete(taskId);
      this.h.emit({ t: 'publish.done', taskId, number: pr.number, url: pr.url });
      this.h.emit(noticeEvent('info', msg(existing ? 'publish.updated' : 'publish.published', { number: pr.number })));
      await this.h.onPublished(taskId, { number: pr.number, url: pr.url, title: input.title, head: input.branch });
      return;
    } catch (err) {
      // Already on GitHub: what failed is what comes after, not the publication.
      if (!this.phases.has(taskId)) throw err;
      failure = this.failureOf(err, this.phases.get(taskId)!);
    }
    this.phases.delete(taskId);
    this.h.repo.setPublishFailure(taskId, failure);
    await this.open(taskId);
  }

  async discard(taskId: string): Promise<void> {
    if (this.isBusy(taskId)) throw new HubError(msg('publish.busy'));
    this.h.repo.deletePublishDraft(taskId);
    if (this.h.flowState(taskId) === 'waiting') await this.h.cancelFlow(taskId);
  }

  async fix(taskId: string): Promise<void> {
    this.worktree(taskId);
    if (this.isBusy(taskId)) throw new HubError(msg('publish.busy'));
    const failure = this.h.repo.publishDraft(taskId)?.failure;
    if (!failure?.fixable) throw new HubError(msg('publish.nothingToFix'));
    await this.h.startFix(taskId, failure.output ?? '');
    this.h.repo.setPublishFailure(taskId, null);
  }

  private phase(taskId: string, phase: PublishPhase): void {
    this.phases.set(taskId, phase);
    this.h.emit({ t: 'publish.phase', taskId, phase });
  }

  /** The task's worktree, when the task can be published now. */
  private worktree(taskId: string): string {
    if (!this.h.repo.taskRow(taskId)) throw new HubError(msg('flow.taskNotFound', { taskId }));
    const path = taskWorktreePath(this.h.repoPath, taskId);
    if (!this.h.worktrees() || !existsSync(path)) throw new HubError(msg('publish.noWorktree'));
    if (this.h.taskBusy(taskId)) throw new HubError(msg('publish.taskBusy'));
    if (this.h.flowState(taskId) === 'other') throw new HubError(msg('publish.flowOpen'));
    return path;
  }

  private async build(taskId: string, wantedBase?: string): Promise<PublishView> {
    const path = this.worktree(taskId);
    const { repoPath, repo, gh } = this.h;
    if (!(await hasOrigin(repoPath))) throw new HubError(msg('publish.noRemote'));
    const task = repo.taskRow(taskId)!;
    const main = await defaultBranch(repoPath);
    const ticket = ticketIn(task.title, task.description ?? undefined);
    let githubError: PublishView['githubError'];
    const ask = async <T>(call: () => Promise<T>): Promise<T | undefined> => {
      if (githubError) return undefined;
      try {
        return await call();
      } catch (err) {
        githubError = toErrorMsg(err);
        return undefined;
      }
    };

    let saved = repo.publishDraft(taskId);
    const linked = repo.prForTask(taskId);
    const head = linked && (await ask(() => gh.headOf(linked.number)));
    if (head?.open && head.fork) throw new HubError(msg('publish.forkPr'));
    let existing: OpenPr | undefined;
    if (!saved) {
      const branch = head?.open ? head.branch : suggestBranch(task.title, ticket);
      existing = await ask(() => gh.openPr(branch));
      repo.savePublishDraft(taskId, {
        title: existing?.title ?? task.title,
        body: existing?.body ?? this.h.doneList(taskId).map((line) => `- ${line}`).join('\n'),
        commitMessage: task.title,
        branch,
      });
      saved = repo.publishDraft(taskId)!;
    } else if (saved.draft.branch) {
      // Without a name, gh would list every open PR.
      const { branch } = saved.draft;
      existing = await ask(() => gh.openPr(branch));
    }

    const base = (wantedBase?.trim() || saved.base || existing?.base || task.base_branch || main || '').replace(/^origin\//, '');
    // An unknown or malformed target still shows the card: the person changes it there.
    const committed = base && (await validBranch(repoPath, base)) ? await prBaseRef(repoPath, base).then((ref) => committedFiles(path, ref)).catch(() => []) : [];
    const excluded = new Set(saved.excluded);
    return {
      taskId,
      phase: this.phases.get(taskId) ?? 'idle',
      draft: saved.draft,
      draftAt: saved.at,
      base,
      ...(main ? { defaultBranch: main } : {}),
      ...(ticket ? { ticket } : {}),
      committed: committed.slice(0, MAX_COMMITTED),
      committedTotal: committed.length,
      uncommitted: (await uncommittedFiles(path)).map((f) => ({ ...f, include: !f.sensitive && !excluded.has(f.path) })),
      ...(existing ? { existingPr: { number: existing.number, url: existing.url } } : {}),
      ...(githubError ? { githubError } : {}),
      ...(saved.failure ? { failure: saved.failure } : {}),
    };
  }

  /** Every rule that can stop a publication, before anything changes. */
  private async check(input: PublishInput): Promise<{ existing?: OpenPr; baseRef: string }> {
    const { repoPath, gh } = this.h;
    const { branch, base } = input;
    if (!input.title || !input.commitMessage || !branch || !base) throw new HubError(msg('publish.emptyFields'));
    for (const name of [branch, base]) if (!(await validBranch(repoPath, name))) throw new HubError(msg('publish.badBranch', { branch: name }));
    const problem = branchProblem(branch, { base, defaultBranch: await defaultBranch(repoPath) });
    if (problem) throw new HubError(msg(problem === 'base' ? 'publish.isBase' : 'publish.protected', { branch }));
    if (await gh.isProtected(branch)) throw new HubError(msg('publish.protected', { branch }));
    const baseRef = await prBaseRef(repoPath, base).catch(() => '');
    if (!baseRef.startsWith('origin/')) throw new HubError(msg('publish.baseMissing', { base }));
    const existing = await gh.openPr(branch);
    if (existing?.number !== input.expectedPr) throw new HubError(msg('publish.prChanged', { branch }));
    return { existing, baseRef };
  }

  private async create(input: PublishInput): Promise<void> {
    try {
      await this.h.gh.create({ title: input.title, body: input.body, head: input.branch, base: input.base, draft: true });
    } catch (err) {
      if (/draft pull requests are not supported/i.test(toErrorMsg(err).message)) throw new HubError(msg('publish.noDrafts'));
      throw err;
    }
  }

  private failureOf(err: unknown, phase: PublishPhase): PublishFailure {
    if (!(err instanceof GitStepError)) return { phase, msg: toErrorMsg(err), fixable: false };
    const pushing = phase === 'pushing';
    return {
      phase,
      msg: msg(pushing ? 'publish.pushFailed' : 'publish.commitFailed'),
      output: err.output,
      fixable: phase === 'committing' || (pushing && !isRemoteProblem(err.output)),
    };
  }
}
```

Un archivo sensible solo entra marcado a mano, cada vez: así uno que aparece después de guardar el borrador tampoco sale marcado.

En `agent-text.ts`:

```ts
  /** Outside a flow: a hook stopped the publication. */
  publishFixTask: (title: string, output: string): string =>
    [
      `Nexo tried to publish the task "${title}" and a git hook of the project rejected it. Nothing was pushed.`,
      '', 'Hook output:', '```', output.trim() || '(no output)', '```', '',
      'Instructions:',
      '- Reproduce the failure with the command the hook runs and fix its cause in this worktree.',
      '- Do not commit, push, skip or change the hooks: the person publishes again from Nexo.',
    ].join('\n'),
```

En `orchestrator.ts`:

```ts
    this.publish = new PublishService({
      repoPath: cfg.repoPath,
      repo: this.repo,
      gh: this.prPanel,
      emit: (e) => this.emit(e),
      worktrees: () => this.useWorktrees,
      taskBusy: (taskId) => !!this.runningFor(taskId) || !!this.arenas.openFor(taskId),
      doneList: (taskId) => this.store.getHandoff(taskId)?.payload.done ?? [],
      flowState: (taskId) => (this.repo.openWorkflowFor(taskId) ? 'other' : 'none'),
      cancelFlow: async () => undefined,
      startFix: async (taskId, output) => {
        await this.startRun(taskId, { prompt: AGENT.publishFixTask(this.repo.taskRow(taskId)!.title, output) });
      },
      onPublished: (taskId, pr) => this.onPublished(taskId, pr),
    });
```

```ts
  /** Links the PR to its task: CI and review fixes reuse this worktree, and no "new PR" flow starts for it. */
  private async onPublished(taskId: string, pr: { number: number; url: string; title: string }): Promise<void> {
    this.cfg.db
      .prepare('INSERT OR REPLACE INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(pr.number, pr.title, pr.url, null, taskId, null, now());
    this.track(this.refreshPrList('open', true).catch(() => undefined));
  }

  private refusePublishing(taskId: string): void {
    if (this.publish.isBusy(taskId)) throw new HubError(msg('publish.busy'));
  }
```

Casos en `handle`:

```ts
        case 'publish.open':
          await this.publish.open(cmd.taskId, cmd.base);
          break;
        case 'publish.send':
          await this.publish.send(cmd.taskId, cmd.input);
          break;
        case 'publish.discard':
          await this.publish.discard(cmd.taskId);
          break;
        case 'publish.fix':
          await this.publish.fix(cmd.taskId);
          break;
```

`this.refusePublishing(taskId)` va tras comprobar que la tarea existe en `startRun`, `merge`, `resolveConflicts` y `discard`; en `startRun`, además, justo antes de `this.active.set(runId, entry)`, porque crear el worktree puede tardar. `merge` y `discard` terminan con `this.repo.deletePublishDraft(taskId)` cuando salen bien.

- [ ] **Step 4: Run** — el mismo comando → PASS (10 tests). Después `pnpm --filter @hub/core test && pnpm typecheck`.

- [ ] **Step 5: Commit** — `git add packages/core && git commit -m "feat(core): publish a task as a draft pull request"`

---

### Task 6: El rol `publish` en los flujos

**Files:**
- Modify: `packages/shared/src/types.ts` (`Role`, `WorkflowView`), `packages/shared/src/messages.ts`, `packages/workflows/src/{schema,agent-text,plan,generate}.ts`, `packages/core/src/{agent-text,workflow-engine,orchestrator}.ts`; etiquetas de rol en `apps/desktop/src/state/roleLabels.ts`, `city/roleLabel.ts`, `components/WeeklyReport.tsx`, `i18n/{es,en}.ts`
- Test: `packages/workflows/src/workflows.test.ts`, `packages/core/src/workflow-engine.publish.test.ts` (nuevo)

**Interfaces:**
- Consumes: `PublishHost` (Task 5), `HUB_PUBLISH` (Task 4), `fakeGitHub` (`publish.test.ts`; moverla a `test-helpers.ts` al usarla aquí).
- Produces: rol `'publish'`; `WorkflowView.publish?: true`; en `WorkflowEngine`: `publishState(taskId): 'none'|'waiting'|'other'`, `published(taskId): Promise<void>`, `fixPublish(taskId, output): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

En `workflows.test.ts` (con la función de validación que ya usan sus vecinas; aquí `validateFlow`):

```ts
  it('publish is an agent step that cannot run in parallel', () => {
    const base = { name: 'P', trigger: { type: 'manual' } };
    const ok = { role: 'publish', model: 'claude-haiku-5-5' };
    expect(validateFlow({ ...base, steps: [ok] }).ok).toBe(true);
    expect(validateFlow({ ...base, steps: [{ role: 'publish' }] }).ok).toBe(false);
    expect(validateFlow({ ...base, steps: [{ parallel: [ok, { role: 'docs', model: 'claude-haiku-5-5' }] }] }).ok).toBe(false);
  });
```

`packages/core/src/workflow-engine.publish.test.ts`:

```ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, PublishView, RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fakeGitHub, fixture, repoWithRemote } from './test-helpers';

const MODEL = 'claude-haiku-5-5';
const FLOW = `name: Ship
steps:
  - { role: implementer, model: ${MODEL} }
  - { role: publish, model: ${MODEL} }
`;
const DRAFT = { title: 'Audit owner', body: 'Why', commitMessage: 'feat: audit owner', branch: 'feature/APP-101-owner' };

async function setup(yaml = FLOW, opts: { drafts?: boolean } = {}) {
  const { repo } = repoWithRemote();
  const gh = fakeGitHub();
  const runs: RunInput[] = [];
  const db = openDb(':memory:');
  const base = fakeAdapter('claude', [{ id: MODEL, label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  let orch!: Orchestrator;
  const isPublish = (input: RunInput) => JSON.parse(readFileSync(input.mcpConfigPath!, 'utf8')).mcpServers['context-hub'].env.HUB_PUBLISH === '1';
  const adapter: ProviderAdapter = {
    ...base,
    run(input) {
      runs.push(input);
      if (!isPublish(input)) writeFileSync(join(input.cwd, `work${runs.length}.txt`), 'x\n');
      else if (opts.drafts !== false) orch.store.writePublishDraft(orch.snapshot().tasks[0]!.id, DRAFT, input.model);
      return base.run(input);
    },
  };
  orch = new Orchestrator({
    watchCity: false, repoPath: repo, db, dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, commitPollMs: 0, adapters: [adapter], ghProbe: gh.probe,
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  await orch.handle({ c: 'flow.save', yaml });
  const task = orch.createTask('APP-101: Audit owner');
  const wf = () => orch.snapshot().workflows!.find((w) => w.taskId === task.id)!;
  const until = async (ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timeout: ${JSON.stringify(wf())}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const publish = async () => {
    await orch.handle({ c: 'publish.open', taskId: task.id });
    const v = (events.filter((e) => e.t === 'publish.view').at(-1) as { view?: PublishView }).view!;
    await orch.handle({ c: 'publish.send', taskId: task.id, input: { ...v.draft, base: v.base, include: v.uncommitted.filter((f) => f.include).map((f) => f.path) } });
    return v;
  };
  const status = () => orch.snapshot().tasks[0]!.status;
  return { orch, gh, runs, task, wf, until, publish, status };
}

describe('publish step', () => {
  it('a supervised flow stops once, at the card, and ends when the PR is on GitHub', async () => {
    const s = await setup();
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'ship' });
    await s.until(() => s.wf().publish === true);
    expect(s.runs).toHaveLength(2);
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', step: 1, noteMsg: { code: 'flow.publishWaiting' } });
    expect(s.wf().checkpoint).toBeUndefined();
    expect(s.status()).toBe('review');
    expect(s.gh.prs).toHaveLength(0);

    expect((await s.publish()).draft).toEqual(DRAFT);
    expect(s.gh.prs[0]).toMatchObject({ head: DRAFT.branch, draft: true });
    expect(s.wf().status).toBe('done');
    expect(s.status()).toBe('review');
    s.orch.close();
  });

  it('an automatic flow also waits for the person', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.workflows.resumeWaiting();
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('only the card gets past the step', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    const id = s.wf().id!;
    const first = { msg: { code: 'flow.publishFirst' } };
    await expect(s.orch.workflows.approve(id)).rejects.toMatchObject(first);
    await expect(s.orch.workflows.reject(id, 'x')).rejects.toMatchObject(first);
    await expect(s.orch.workflows.resume(s.task.id)).rejects.toMatchObject(first);
    s.orch.close();
  });

  it('goes on with the steps after it', async () => {
    const s = await setup(`${FLOW}  - { role: docs, model: ${MODEL} }\n`);
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.publish();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(3);
    s.orch.close();
  });

  it('without a draft from the agent, Nexo prepares a basic one', async () => {
    const s = await setup(FLOW, { drafts: false });
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    expect((await s.publish()).draft.branch).toBe('feature/APP-101-audit-owner');
    s.orch.close();
  });

  it('sends a hook error to the step agent and comes back to the card', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.workflows.fixPublish(s.task.id, 'lint: bad thing');
    await s.until(() => s.runs.length === 3 && s.wf().publish === true);
    expect(s.runs[2]!.prompt).toContain('lint: bad thing');
    s.orch.close();
  });

  it('paused while the draft was being written: resuming drafts again instead of skipping the step', async () => {
    const s = await setup();
    const real = s.orch.workflows.onRunFinished.bind(s.orch.workflows);
    s.orch.workflows.onRunFinished = (run, o) => {
      if (s.runs.length === 2) s.orch['repo'].updateWorkflowRun(s.wf().id!, { status: 'paused', noteMsg: { code: 'flow.pausedByUser', message: 'Paused by the user.' } });
      return real(run, o);
    };
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().status === 'paused' && s.status() !== 'running');
    expect(s.wf().step).toBe(1);
    s.orch.workflows.onRunFinished = real;
    await s.orch.workflows.resume(s.task.id);
    await s.until(() => s.wf().publish === true);
    s.orch.close();
  });

  it('discarding cancels the flow and keeps the work in review', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.handle({ c: 'publish.discard', taskId: s.task.id });
    expect(s.wf().status).toBe('cancelled');
    expect(s.status()).toBe('review');
    s.orch.close();
  });
});
```

- [ ] **Step 2: Run them** — `pnpm --filter @hub/workflows test; pnpm --filter @hub/core exec vitest run src/workflow-engine.publish.test.ts` → FAIL (rol desconocido).

- [ ] **Step 3: Implement**

`types.ts`: `| 'publish'` en `Role` (tras `'approval'`) y en `WorkflowView`:

```ts
  /** Set while a publish step waits for the person to review the card and publish. */
  publish?: true;
```

`schema.ts`: `'publish'` en `ROLES`, antes de `'custom'`; en `ParallelStepSchema`, `s.role === 'arena' || s.role === 'approval' || s.role === 'publish'`. `flow.issue.parallelRole` pasa a `a parallel step cannot be arena, approval or publish` y `un paso en paralelo no puede ser arena, aprobación ni publicar`. `plan.ts`: `publish: 25_000`. `generate.ts`: el rol queda en la lista que ofrece el esquema solo si el prompt lo explica; en `GENERATE_PROMPT_EN.roles` añadir `publish (last step: drafts the pull request, which the person reviews and publishes; only when the description asks for a PR)`.

`packages/workflows/src/agent-text.ts`: `publish: 'Publish'` en `ROLE_NAME_EN` y en `ROLE_GUIDE_EN`:

```ts
  publish: [
    "You prepare the publication of this task's work. You do not publish it: Nexo commits, pushes and opens the pull request after the person reviews your draft.",
    'Read all the changes, committed or not (git status, git diff, git log), and the previous handoffs.',
    'Look for the conventions of the project: CLAUDE.md, CONTRIBUTING, the pull request template and the latest commits and branch names.',
    "Then call write_publish_draft with the title, the description, the commit message and the branch name. The branch must contain the task's ticket when there is one. Write them in the language the project uses.",
    'Do not change code, commit, push, switch branches or use gh. If the work should not be published, call report_step_result with { ok: false, reason }.',
  ].join('\n'),
```

`packages/core/src/agent-text.ts`, en `stepNotes`:

```ts
    publishRejected: (output: string): string =>
      [
        'The person tried to publish and a git hook of the project rejected it. Nothing was pushed. This time you may change code: reproduce the failure with the command the hook runs and fix its cause.',
        `Hook output:\n\`\`\`\n${output.trim() || '(no output)'}\n\`\`\``,
        'Do not commit, push, skip or change the hooks. The person may have edited the draft: call write_publish_draft again only if your fix changes what it says.',
      ].join('\n\n'),
```

Mensajes (`MSG_EN` y `core.flow` en `es.ts`):

| Código | Inglés | Español |
|---|---|---|
| `flow.publishPending` | `Flow “{flow}” is ready to publish: review the card.` | `Flujo «{flow}» listo para publicar: revisa la tarjeta.` |
| `flow.publishWaiting` | `Review what will be published.` | `Revisa lo que se va a publicar.` |
| `flow.publishFirst` | `This step is waiting for you: publish or discard from its card.` | `Este paso te espera: publica o descarta desde su tarjeta.` |

`workflow-engine.ts`:

```ts
  /** Stopped at the publish card. */
  private isPublish(row: Record<string, any>): boolean {
    return row.status === 'paused' && row.note === 'publish';
  }

  private onPublishStep(row: Record<string, any>): boolean {
    const step = this.def(row).steps[row.step];
    return !!step && !isParallelStep(step) && step.role === 'publish';
  }

  // ── Publish step: the person reviews the card ──────────────────────────────

  private waitForPublish(wfId: string, i: number): void {
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'publish', waitUntil: null });
    const row = this.h.repo.workflowRun(wfId)!;
    this.h.emit(noticeEvent('warn', msg('flow.publishPending', { flow: this.def(row).name })));
    this.emitView(wfId);
  }

  publishState(taskId: string): 'none' | 'waiting' | 'other' {
    const row = this.h.repo.openWorkflowFor(taskId);
    return !row ? 'none' : this.isPublish(row) ? 'waiting' : 'other';
  }

  /** The PR is on GitHub: the flow goes on, or ends with the task in review. */
  async published(taskId: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || !this.isPublish(row)) return;
    const next = row.step + 1;
    const step = this.def(row).steps[next];
    if (!step) return this.finish(row.id, 'done');
    if (isParallelStep(step) || step.role !== 'approval') this.setTaskRunning(taskId);
    await this.startStep(row.id, next).catch((err) => {
      this.finish(row.id, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  /** A hook rejected the publication: the step's agent fixes it, and the card comes back. */
  async fixPublish(taskId: string, output: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || !this.isPublish(row)) throw new HubError(msg('flow.notWaitingApproval'));
    this.setTaskRunning(taskId);
    await this.startStep(row.id, row.step, { note: AGENT.stepNotes.publishRejected(output), keepBase: true }).catch((err) => {
      // The card must not be lost because an agent could not start (no quota, for example).
      this.h.repo.updateTask(taskId, { status: 'review' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
      this.waitForPublish(row.id, row.step);
      throw err;
    });
  }

  private setTaskRunning(taskId: string): void {
    this.h.repo.updateTask(taskId, { status: 'running' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
  }
```

Cambios en lo que ya existe:

| Dónde | Cambio |
|---|---|
| `view` | `const publish = this.isPublish(row)`; el paso actual y `status` son `waiting_approval` con `waitingApproval \|\| publish`; `noteMsg` = `msg('flow.publishWaiting')` si `publish`; `...(publish ? { publish: true as const } : {})` |
| `wantsCheckpoint` | Tras calcular `step` y `next`: si `step.role === 'publish'` → `false`; si `next.role === 'publish'` → `!isParallelStep(step) && step.pause === true` |
| `fillCheckpoint` | Sin cambio: las instrucciones de un paso `publish` sí se pueden editar |
| `onRunFinished`, rama «Paused … while the step was finishing well» | Antes de avanzar: `if (this.onPublishStep(row)) return false;` |
| `onRunFinished`, `if (outcome.ok)` | Primero: `if (this.onPublishStep(row)) { this.waitForPublish(wfId, i); return false; }` |
| `resume`, `approve`, `reject` | Junto a la comprobación de `isBrowserLogin`: `if (this.isPublish(row)) throw new HubError(msg('flow.publishFirst'));` |
| `contextFor` | `contextHub: !!step.browser \|\| step.role === 'publish' \|\| …`: sin esa herramienta el paso no sirve |

`orchestrator.ts`: `writeMcpConfig` recibe `publish = false` como último parámetro y pone `env.HUB_PUBLISH = '1'`; la llamada pasa `step?.role === 'publish'`. Sustituir en la construcción de `PublishService`:

```ts
      flowState: (taskId) => this.workflows.publishState(taskId),
      cancelFlow: async (taskId) => {
        await this.workflows.cancel(taskId);
        // Not publishing is not undoing: the work stays for review.
        this.repo.updateTask(taskId, { status: 'review' });
        this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
      },
      startFix: async (taskId, output) => {
        if (this.workflows.publishState(taskId) === 'waiting') return this.workflows.fixPublish(taskId, output);
        await this.startRun(taskId, { prompt: AGENT.publishFixTask(this.repo.taskRow(taskId)!.title, output) });
      },
```

y al final de `onPublished`, `await this.workflows.published(taskId);`.

Etiquetas de rol, que TypeScript exige en `roleLabels.ts` y no en los otros dos mapas: `publish` en `ROLE_SET`, `city/roleLabel.ts` (`city.rolePublish`), `WeeklyReport.tsx` (`roles.publish`); textos `roles.publish` y `city.rolePublish` = «Publicar» / "Publish"; `roles.guide.publish` = «Prepara el borrador del PR y se detiene para que lo revises. Nexo hace el commit, sube la rama y abre el PR cuando pulsas Publicar.» / "Prepares the PR draft and stops for your review. Nexo commits, pushes and opens the PR when you press Publish."

- [ ] **Step 4: Run** — los comandos del paso 2 → PASS; después `pnpm test && pnpm typecheck`. Las pruebas de otros roles no se modifican: si alguna cambia de resultado, el error está en el motor.

- [ ] **Step 5: Commit** — `git add packages apps/desktop/src && git commit -m "feat(workflows): publish step that stops at a review card"`

---

### Task 7: La tarjeta y dónde aparece

**Files:**
- Create: `apps/desktop/src/components/PublishCard.tsx`, `apps/desktop/src/components/PublishCard.test.tsx`
- Modify: `apps/desktop/src/state/{store,sendHold,flowDraft}.ts`, `apps/desktop/src/components/{TaskDrawer,RulesTab}.tsx`, `apps/desktop/src/screens/CanvasScreen.tsx`, `apps/desktop/src/i18n/{es,en}.ts`

**Interfaces:**
- Consumes: comandos y eventos de Task 1, `WorkflowView.publish`, `branchCarriesTicket`, `branchProblem`.
- Produces: `PublishCard({ taskId, live, onClose? })`; en el store `publish: Record<string, PublishEntry>` con `interface PublishEntry { view?: PublishView; phase?: PublishPhase; error?: Msg }`.

- [ ] **Step 1: Write the failing test** — `PublishCard.test.tsx`

```tsx
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { PublishView } from '@hub/shared';
import { PublishCard } from './PublishCard';
import { FlowSection } from './TaskDrawer';
import { useHub } from '../state/store';
import { setLocale } from '../i18n';

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };
const view = (patch: Partial<PublishView> = {}): PublishView => ({
  taskId: 't1', phase: 'idle', draftAt: '1', base: 'main', defaultBranch: 'main', ticket: 'APP-101',
  draft: { title: 'Audit owner', body: 'Why', commitMessage: 'feat: owner', branch: 'feature/APP-101-owner' },
  committed: [{ path: 'src/a.ts', status: 'modified' }], committedTotal: 1,
  uncommitted: [{ path: 'src/b.ts', status: 'added', include: true }, { path: '.env', status: 'added', sensitive: true, include: false }],
  ...patch,
});
const html = (v?: PublishView, live = true) => {
  Object.assign(initial, { publish: v ? { t1: { view: v, phase: v.phase } } : {} });
  return renderToString(<PublishCard taskId="t1" live={live} />);
};
/** The opening tag of the button whose content includes `label`. */
const button = (out: string, label: string) => (out.match(/<button[\s\S]*?<\/button>/g) ?? []).find((b) => b.includes(label))?.match(/^<button[^>]*>/)?.[0];

beforeEach(() => setLocale('es'));
afterEach(() => void Object.assign(initial, saved));

describe('<PublishCard>', () => {
  it('shows the draft, both file lists and leaves a secret unticked', () => {
    const out = html(view());
    for (const s of ['Audit owner', 'feature/APP-101-owner', 'feat: owner', 'src/a.ts', 'src/b.ts', '.env', 'Puede contener secretos']) expect(out).toContain(s);
    expect(out.match(/type="checkbox"[^>]*checked=""/g)).toHaveLength(1);
    expect(button(out, 'Publicar')).not.toContain('disabled=""');
  });
  it('warns when the branch lacks the ticket, and blocks a protected one', () => {
    const lacks = html(view({ draft: { ...view().draft, branch: 'feature/owner' } }));
    expect(lacks).toContain('no lleva el ticket APP-101');
    expect(button(lacks, 'Publicar')).not.toContain('disabled=""');
    expect(button(html(view({ draft: { ...view().draft, branch: 'staging' } })), 'Publicar')).toContain('disabled=""');
  });
  it('says that an open PR will be updated', () => {
    expect(html(view({ existingPr: { number: 7, url: 'https://github.com/acme/app/pull/7' } }))).toContain('Actualizar el PR #7');
  });
  it('shows a hook error with the way out, and no agent for a remote problem', () => {
    const msg = { code: 'publish.commitFailed', message: 'x' };
    const fixable = html(view({ failure: { phase: 'committing', msg, output: 'lint: <b>', fixable: true } }));
    expect(fixable).toContain('lint: &lt;b&gt;');
    expect(fixable).toContain('Enviar a un agente');
    expect(html(view({ failure: { phase: 'pushing', msg, fixable: false } }))).not.toContain('Enviar a un agente');
  });
  it('locks everything while it publishes or without a live core', () => {
    const busy = html(view({ phase: 'pushing' }));
    expect(busy).toContain('Subiendo la rama');
    expect(button(busy, 'Descartar')).toContain('disabled=""');
    expect(button(html(view(), false), 'Publicar')).toContain('disabled=""');
  });
  it('replaces the approval buttons of the flow', () => {
    Object.assign(initial, {
      publish: { t1: { view: view() } },
      workflows: [{ id: 'w', slug: 'f', name: 'F', module: 'm', taskId: 't1', step: 1, steps: [], status: 'waiting_approval', publish: true }],
    });
    const out = renderToString(<FlowSection taskId="t1" busy={false} />);
    expect(out).toContain('feature/APP-101-owner');
    expect(out).not.toContain('Aprobar');
  });
});
```

- [ ] **Step 2: Run it** — `pnpm --filter @hub/desktop exec vitest run src/components/PublishCard.test.tsx` → FAIL (`Failed to resolve import "./PublishCard"`).

- [ ] **Step 3: Implement**

`store.ts`: `publish: {}` en el estado inicial y donde se vacía `browserShots: {}` al cambiar de repositorio; eventos:

```ts
      case 'publish.view':
        set({ publish: { ...get().publish, [e.taskId]: { view: e.view, phase: e.view?.phase, error: e.error } } });
        break;
      case 'publish.phase':
        set({ publish: { ...get().publish, [e.taskId]: { ...get().publish[e.taskId], phase: e.phase } } });
        break;
      case 'publish.done': {
        const { [e.taskId]: _done, ...rest } = get().publish;
        set({ publish: rest });
        break;
      }
```

`sendHold.ts`: `flowHoldKey` acepta y añade `publish` (`${wf.publish ? 'publish' : ''}` al final), con su caso en `sendHold.test.ts`.

`PublishCard.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { ExternalLink, GitPullRequestCreate, Loader2, Wrench } from 'lucide-react';
import { branchCarriesTicket, branchProblem, type HubCommand, type PublishFile, type PublishView } from '@hub/shared';
import { describeMsg, useT } from '../i18n';
import { useSendHold } from '../state/sendHold';
import { useHub } from '../state/store';
import { Pill } from './primitives';

const FIELD = 'w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 text-[13px] text-text focus:border-line-strong focus:outline-none disabled:opacity-40';
const MARK: Record<PublishFile['status'], string> = { added: '+', modified: '~', deleted: '−' };

/**
 * Review before publishing. Its Publish button is the only sender of `publish.send`: no autofocus and no shortcut, so
 * nothing reaches GitHub by accident.
 */
export function PublishCard({ taskId, live, onClose }: { taskId: string; live: boolean; onClose?: () => void }) {
  const t = useT();
  const entry = useHub((s) => s.publish[taskId]);
  const send = useHub((s) => s.send);
  useEffect(() => {
    if (live) send({ c: 'publish.open', taskId });
  }, [taskId, live, send]);

  if (entry?.error) return <p role="alert" className="mt-2.5 text-[12.5px] text-warning">{describeMsg(entry.error, entry.error.message)}</p>;
  if (!entry?.view) {
    return (
      <p role="status" className="mt-2.5 flex items-center gap-2 text-[12.5px] text-text-muted">
        <Loader2 size={13} className="animate-spin" /> {t('tasks.publish.loading')}
      </p>
    );
  }
  // A draft written again by an agent starts the form over; anything else keeps what the person typed.
  return <PublishForm key={entry.view.draftAt} view={entry.view} busy={!!entry.phase && entry.phase !== 'idle'} phase={entry.phase ?? 'idle'} live={live} onClose={onClose} />;
}

function PublishForm({ view, busy, phase, live, onClose }: { view: PublishView; busy: boolean; phase: PublishView['phase']; live: boolean; onClose?: () => void }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const [draft, setDraft] = useState(view.draft);
  const [base, setBase] = useState(view.base);
  /** Only what the person changed: the rest follows the card, also for files that appear later. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const { held, hold } = useSendHold(`${view.draftAt}|${phase}|${view.failure?.msg.code ?? ''}`);
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };
  const locked = !live || held || busy;
  const edit = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const included = (f: PublishView['uncommitted'][number]) => ticks[f.path] ?? f.include;
  const include = view.uncommitted.filter(included).map((f) => f.path);
  const problem = branchProblem(draft.branch, { base, defaultBranch: view.defaultBranch });
  const ready = !problem && !!draft.title.trim() && !!draft.commitMessage.trim() && !!base.trim() && (view.committedTotal > 0 || include.length > 0);
  // The open PR belongs to the branch the card was built with.
  const pr = draft.branch.trim() === view.draft.branch ? view.existingPr : undefined;

  return (
    <section aria-label={t('tasks.publish.title')} className="mt-2.5 flex flex-col gap-2.5 text-[12.5px]">
      <p className="text-[13px] text-text">{t('tasks.publish.title')}</p>
      {view.failure && (
        <div role="alert" className="rounded-[12px] border border-danger/40 px-3 py-2 text-danger">
          <p>{describeMsg(view.failure.msg, view.failure.msg.message)}</p>
          {view.failure.output && <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-text-2">{view.failure.output}</pre>}
          {view.failure.fixable && (
            <Pill className="mt-2 h-9 text-[12.5px]" disabled={locked} onClick={() => act({ c: 'publish.fix', taskId: view.taskId })}>
              <Wrench size={13} /> {t('tasks.publish.fix')}
            </Pill>
          )}
        </div>
      )}
      {view.githubError && <p className="text-warning">{t('tasks.publish.githubDown', { reason: describeMsg(view.githubError, view.githubError.message) })}</p>}

      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.branch')}</span>
        <input className={`${FIELD} h-10 font-mono`} value={draft.branch} disabled={locked} spellCheck={false} onChange={(e) => edit({ branch: e.target.value })} />
      </label>
      {problem && problem !== 'empty' && <p className="text-danger">{t(problem === 'base' ? 'tasks.publish.isBase' : 'tasks.publish.protected')}</p>}
      {!problem && view.ticket && !branchCarriesTicket(draft.branch, view.ticket) && <p className="text-warning">{t('tasks.publish.noTicket', { ticket: view.ticket })}</p>}
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.base')}</span>
        <input
          className={`${FIELD} h-10 font-mono`}
          value={base}
          disabled={locked}
          spellCheck={false}
          onChange={(e) => setBase(e.target.value)}
          onBlur={() => base.trim() && base.trim() !== view.base && send({ c: 'publish.open', taskId: view.taskId, base: base.trim() })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.prTitle')}</span>
        <input className={`${FIELD} h-10`} value={draft.title} maxLength={250} disabled={locked} onChange={(e) => edit({ title: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.body')}</span>
        <textarea className={`${FIELD} resize-y py-2.5`} rows={6} value={draft.body} disabled={locked} onChange={(e) => edit({ body: e.target.value })} />
      </label>
      {view.uncommitted.length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="label-mono">{t('tasks.publish.commit')}</span>
          <textarea className={`${FIELD} resize-y py-2.5 font-mono`} rows={2} value={draft.commitMessage} disabled={locked} onChange={(e) => edit({ commitMessage: e.target.value })} />
        </label>
      )}

      {view.uncommitted.length > 0 && (
        <fieldset className="min-w-0">
          <legend className="label-mono">{t('tasks.publish.uncommitted', { n: include.length, total: view.uncommitted.length })}</legend>
          <ul className="mt-1 max-h-44 overflow-y-auto">
            {view.uncommitted.map((f) => (
              <li key={f.path}>
                <label className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={included(f)} disabled={locked} onChange={(e) => setTicks((x) => ({ ...x, [f.path]: e.target.checked }))} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-text-2" title={f.path}>{MARK[f.status]} {f.path}</span>
                  {f.sensitive && <span className="shrink-0 text-[11px] text-warning">{t('tasks.publish.sensitive')}</span>}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {view.committedTotal > 0 && (
        <div>
          <p className="label-mono">{t('tasks.publish.committed', { n: view.committedTotal })}</p>
          <ul className="mt-1 max-h-44 overflow-y-auto">
            {view.committed.map((f) => (
              <li key={f.path} className="truncate py-0.5 font-mono text-[11.5px] text-text-2" title={f.path}>
                {MARK[f.status]} {f.path}
                {f.sensitive && <span className="text-warning"> · {t('tasks.publish.sensitive')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pr && (
        <a href={pr.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-text-2 underline-offset-4 hover:underline">
          <ExternalLink size={12} /> {t('tasks.publish.existing', { number: pr.number })}
        </a>
      )}
      <Pill
        variant="cta"
        className="text-[13px]"
        disabled={locked || !ready}
        onClick={() => act({ c: 'publish.send', taskId: view.taskId, input: { ...draft, base, include, ...(pr ? { expectedPr: pr.number } : {}) } })}
      >
        {busy || held ? <Loader2 size={13} className="animate-spin" /> : <GitPullRequestCreate size={14} />}
        {phase !== 'idle' ? t(`tasks.publish.phase.${phase}`) : pr ? t('tasks.publish.update', { number: pr.number }) : t('tasks.publish.publish')}
      </Pill>
      <Pill
        className="text-[13px]"
        disabled={locked}
        onClick={() => {
          act({ c: 'publish.discard', taskId: view.taskId });
          onClose?.();
        }}
      >
        {t('tasks.publish.discard')}
      </Pill>
    </section>
  );
}
```

`tasks.publish` en `es.ts` / `en.ts`:

| Clave | Español | Inglés |
|---|---|---|
| `title` | Revisa y publica | Review and publish |
| `open` | Publicar… | Publish… |
| `loading` | Preparando la publicación… | Preparing the publication… |
| `branch` | Rama | Branch |
| `base` | Destino | Target |
| `prTitle` | Título del PR | PR title |
| `body` | Descripción | Description |
| `commit` | Mensaje de commit | Commit message |
| `uncommitted` | Sin commit · entran {n} de {total} | Not committed · {n} of {total} go in |
| `committed` | Ya en commits · {n} | Already committed · {n} |
| `sensitive` | Puede contener secretos | May contain secrets |
| `noTicket` | La rama no lleva el ticket {ticket}. | The branch does not carry ticket {ticket}. |
| `isBase` | Es la rama destino: elige otra. | This is the target branch: choose another one. |
| `protected` | Rama protegida: Nexo nunca sube a ella. | Protected branch: Nexo never pushes to it. |
| `existing` | Ya hay un PR abierto: #{number} | There is an open PR already: #{number} |
| `githubDown` | No se pudo consultar GitHub: {reason} | GitHub could not be reached: {reason} |
| `publish` | Publicar como borrador | Publish as a draft |
| `update` | Actualizar el PR #{number} | Update PR #{number} |
| `discard` | Descartar | Discard |
| `fix` | Enviar a un agente | Send to an agent |
| `inTask` | Abrir la tarea para publicar | Open the task to publish |
| `phase.checking` | Comprobando… | Checking… |
| `phase.committing` | Haciendo el commit… | Committing… |
| `phase.pushing` | Subiendo la rama… | Pushing the branch… |
| `phase.opening` | Abriendo el PR… | Opening the PR… |

`TaskDrawer.tsx`:
- En `FlowSection`, antes de la rama de `browserLogin`: `wf.status === 'waiting_approval' && wf.publish ? <PublishCard taskId={taskId} live={live} /> :`.
- Tras `<BrowserReportCard …/>`:

```tsx
        {latest && !running && <PublishSection key={task.id} taskId={task.id} live={live} />}
```

```tsx
/** The publish card outside a flow, from any task that already ran. */
function PublishSection({ taskId, live }: { taskId: string; live: boolean }) {
  const t = useT();
  const inFlow = useHub((s) => s.workflows.some((w) => w.taskId === taskId && (w.status === 'running' || w.status === 'paused' || w.status === 'waiting_approval')));
  const [open, setOpen] = useState(false);
  if (inFlow) return null;
  if (open) return <PublishCard taskId={taskId} live={live} onClose={() => setOpen(false)} />;
  return (
    <Pill disabled={!live} onClick={() => setOpen(true)}>
      <GitPullRequestCreate size={14} /> {t('tasks.publish.open')}
    </Pill>
  );
}
```

- El botón «Reanudar» se oculta también cuando el flujo espera la publicación, igual que con `waitingLogin`.

`CanvasScreen.tsx`: `'publish'` en `PALETTE`, antes de `'custom'`; en `ROLE_MODEL`, el mismo modelo que `docs`. En el panel vivo, antes de `browserLogin`:

```tsx
      {wf.publish ? (
        <Pill variant="cta" className="w-full" onClick={() => openTask(wf.taskId)}>
          {t('tasks.publish.inTask')}
        </Pill>
      ) : wf.browserLogin && wf.id ? (
```

`StepFields.tsx` y `RulesTab.tsx` no cambian: Publicar es un paso con modelo, instrucciones y reglas. `flowDraft.ts`: `roleChange` ya sirve; añadir a su prueba que pasar de `tester` con navegador a `publish` quita `browser`.

- [ ] **Step 4: Run** — `pnpm --filter @hub/desktop test && pnpm check:i18n && pnpm typecheck` → PASS y 0 textos sin traducir.

- [ ] **Step 5: Comprobar clases y presupuesto** — `pnpm --filter @hub/desktop build`. CSS inicial ≤ 90 kB e `index-*.js` ≤ 450 kB. Si el CSS sube, buscar la clase nueva con `git grep` y cambiarla por una existente.

- [ ] **Step 6: Commit** — `git add apps/desktop && git commit -m "feat(desktop): publish card in the task, the flow and the canvas"`

---

### Task 8: Prueba de extremo a extremo y documentación

**Files:**
- Modify: `README.md`, `README.es.md`, `docs/SPEC.md` §9.1 (roles) y §13 (tablas), `docs/STATUS.md`, `docs/ESTADO.md`

- [ ] **Step 1: Verlo funcionar, sin GitHub.** Con un repositorio temporal, un remoto *bare* local, un núcleo aislado (su propia base de datos y puerto) y un `gh` falso en el `PATH`, en el navegador:
  1. Publicar desde una tarea suelta: rama en el remoto y `publish.done`.
  2. Un hook `pre-commit` que falla: se ve su salida; «Enviar a un agente» arranca uno; la tarjeta vuelve.
  3. Escribir una descripción, cambiar el destino y comprobar que lo escrito no se pierde.
  4. Reiniciar el núcleo con la tarjeta abierta: el borrador y el fallo siguen.
  5. Un flujo con paso Publicar: se detiene una sola vez.
  6. Tarjeta en español e inglés, con el panel estrecho y a pantalla completa.

  El `gh` falso y el núcleo se detienen al acabar; la app de la persona no se toca.

- [ ] **Step 2: Documentar** el paso Publicar en los dos idiomas: qué hace, qué no hace nunca (forzar, saltarse hooks, subir a ramas protegidas) y sus límites (solo `origin`, no PRs de forks). Añadir la entrada de estado en `STATUS.md` y `ESTADO.md`.

- [ ] **Step 3: Checklist de `docs/PERFORMANCE.md`** completo:

```bash
pnpm test && pnpm typecheck && pnpm check:i18n && pnpm --filter @hub/desktop build
```

- [ ] **Step 4: Revisar que no hay datos de trabajo** — repasar `git diff origin/main` entero buscando nombres de empresa, tickets, correos y rutas personales.

- [ ] **Step 5: Commit** — `git add -A docs README* && git commit -m "docs: publish step"`

- [ ] **Step 6: Primera publicación real.** Solo con permiso de la persona, y en un repositorio que elija. Es lo único que prueba `gh` de verdad: crear, actualizar y detectar ramas protegidas.

---

## Después de esta rama

- **El flujo de trabajo de la persona:** cambiar su paso personalizado y la aprobación previa por un paso Publicar. Está en otro repositorio, así que se hace aparte y con permiso.
- **Unión con `feat/windows-essentials`:** las dos ramas tocan `pr-panel.ts`, `test-helpers.ts`, `orchestrator.ts`, `types.ts`, `messages.ts` y los textos. La segunda en entrar se rehace sobre `main`. En Windows, los hooks y `git` funcionan con lo que instala Git; las pruebas con hooks de shell se omiten allí si fallan.
- **Parte 2, el piloto:** la casilla «Que Nexo lleve este PR» se añade a esta tarjeta.
