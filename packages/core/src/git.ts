import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { HubError, msg, type FileDiff, type Msg, type TaskDiff } from '@hub/shared';
import { COMMIT } from './agent-text';

const exec = promisify(execFile);

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024 });
  return stdout;
}

export async function isGitRepo(path: string): Promise<boolean> {
  try {
    return (await git(path, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * Hub IA's local files never show up as untracked changes in the user's repo.
 * Uses `git rev-parse --git-path info/exclude` so linked worktrees, submodules
 * and subdirectories (where `.git` is a file or lives in a parent) all work.
 */
export async function excludeHubDirs(repo: string): Promise<void> {
  let raw: string;
  try {
    raw = (await git(repo, ['rev-parse', '--git-path', 'info/exclude'])).trim();
  } catch {
    return;
  }
  if (!raw) return;
  const file = resolve(repo, raw);
  const wanted = ['.hub/worktrees/', '.hub/runs/', '.hub/models/', '.hub/*.sqlite*'];
  const current = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const missing = wanted.filter((w) => !current.split('\n').includes(w));
  if (missing.length === 0) return;
  mkdirSync(dirname(file), { recursive: true });
  appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}# Hub IA\n${missing.join('\n')}\n`);
}

/**
 * One worktree per task (SPEC §5.4), reused when the task changes provider so
 * the next agent continues on the same files: .hub/worktrees/<taskId> on hub/<taskId>.
 */
/** startRef: where the task branch starts (a pull request's head); HEAD by default. */
export async function ensureTaskWorktree(repo: string, taskId: string, startRef?: string): Promise<string> {
  const path = join(repo, '.hub', 'worktrees', taskId);
  if (existsSync(path)) return path;
  mkdirSync(join(repo, '.hub', 'worktrees'), { recursive: true });
  await git(repo, ['worktree', 'add', path, '-b', `hub/${taskId}`, ...(startRef ? [startRef] : [])]);
  return path;
}

/**
 * Makes a pull request's head available locally (ADR-0015): GitHub's
 * pull/<n>/head ref from origin; a branch of the same name if that fails (a PR
 * from a branch already fetched). Also refreshes the base. Returns the head ref
 * and where the PR forks from its base, when known.
 */
export async function fetchPullRequest(repo: string, pr: { number: number; headRefName: string; baseRefName: string }): Promise<{ head: string; forkPoint?: string }> {
  const ref = `refs/hub/pr/${pr.number}`;
  let head: string;
  try {
    await git(repo, ['fetch', '--quiet', '--force', 'origin', `pull/${pr.number}/head:${ref}`]);
    head = ref;
  } catch {
    if (!(await branchExists(repo, pr.headRefName))) throw new HubError(msg('pr.fetchFailed', { number: pr.number, branch: pr.headRefName }));
    head = pr.headRefName;
  }
  let forkPoint: string | undefined;
  for (const base of [`origin/${pr.baseRefName}`, pr.baseRefName]) {
    try {
      if (base.startsWith('origin/')) await git(repo, ['fetch', '--quiet', 'origin', pr.baseRefName]).catch(() => undefined);
      forkPoint = (await git(repo, ['merge-base', head, base])).trim();
      break;
    } catch {
      // Try the next candidate.
    }
  }
  return { head, forkPoint };
}

/** Files tracked or untracked-but-not-ignored (respects .gitignore). */
export async function listRepoFiles(repo: string): Promise<string[]> {
  const out = await git(repo, ['ls-files', '--cached', '--others', '--exclude-standard']);
  return out.split('\n').filter(Boolean);
}

/** Number of commits touching each file in the last 30 days. */
export async function churn30d(repo: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  try {
    const out = await git(repo, ['log', '--since=30.days', '--name-only', '--pretty=format:']);
    for (const f of out.split('\n')) if (f) counts.set(f, (counts.get(f) ?? 0) + 1);
  } catch {
    // Repo without commits yet.
  }
  return counts;
}

// ── Diff, merge and discard of a task worktree (SPEC §5.4, Fase 3) ───────────


const PATCH_LIMIT = 120_000;

export function taskWorktreePath(repo: string, taskId: string): string {
  return join(repo, '.hub', 'worktrees', taskId);
}

async function currentBranch(repo: string): Promise<string | undefined> {
  const b = (await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
  return b && b !== 'HEAD' ? b : undefined;
}

const STATUS: Record<string, FileDiff['status']> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed' };

function stripRemotePrefix(branch: string): string {
  return branch.replace(/^origin\//, '');
}

async function refExists(repo: string, ref: string): Promise<boolean> {
  return git(repo, ['rev-parse', '--verify', '--quiet', ref]).then(
    () => true,
    () => false,
  );
}

/** Lists current branch + local and origin/* branches (most recently committed first, capped at 120). */
export async function listBranches(repo: string): Promise<{ current?: string; branches: string[] }> {
  const current = await currentBranch(repo).catch(() => undefined);
  try {
    const raw = await git(repo, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:short)',
      'refs/heads',
      'refs/remotes/origin',
    ]);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const line of raw.split('\n').map((s) => s.trim()).filter(Boolean)) {
      if (line === 'origin' || line === 'origin/HEAD' || line.startsWith('hub/')) continue;
      // If local branch already listed, skip its redundant origin/<name> duplicate.
      const clean = stripRemotePrefix(line);
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push(line);
      if (out.length >= 120) break;
    }
    return { current, branches: out };
  } catch {
    return { current, branches: current ? [current] : [] };
  }
}

/** Resolves a task's optional base branch into a concrete git ref usable by `git worktree add`. */
export async function resolveStartRef(repo: string, baseBranch?: string): Promise<string | undefined> {
  const clean = baseBranch?.trim();
  if (!clean) return undefined;
  if (await refExists(repo, `refs/heads/${clean}`)) return clean;
  if (await refExists(repo, clean)) return clean;
  const remoteRef = clean.startsWith('origin/') ? clean : `origin/${clean}`;
  if (await refExists(repo, remoteRef)) return remoteRef;
  // Last resort: try fetching that specific branch from origin.
  const short = stripRemotePrefix(clean);
  try {
    await git(repo, ['fetch', '--quiet', 'origin', short]);
    if (await refExists(repo, `origin/${short}`)) return `origin/${short}`;
  } catch {
    // Fall through to clear error.
  }
  throw new HubError(msg('git.baseBranchMissing', { branch: clean }));
}

function parseDiffOutput(names: string, nums: string, patch: string): FileDiff[] {
  const stats = new Map<string, { a: number; d: number; binary: boolean }>();
  for (const line of nums.split('\n').filter(Boolean)) {
    const [a, d, ...rest] = line.split('\t');
    const file = rest.at(-1)!;
    stats.set(file, { a: Number(a) || 0, d: Number(d) || 0, binary: a === '-' });
  }
  const patches = new Map<string, string>();
  for (const chunk of patch.split(/^(?=diff --git )/m).filter(Boolean)) {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(chunk);
    if (m) patches.set(m[2]!, chunk);
  }
  return names
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [code, ...paths] = line.split('\t');
      const file = paths.at(-1)!;
      const s = stats.get(file) ?? [...stats.entries()].find(([k]) => k.includes(file))?.[1];
      const p = patches.get(file) ?? '';
      return {
        path: file,
        status: STATUS[code![0]!] ?? 'modified',
        additions: s?.a ?? 0,
        deletions: s?.d ?? 0,
        patch: p.length > PATCH_LIMIT ? p.slice(0, PATCH_LIMIT) : p,
        ...(s?.binary ? { binary: true } : {}),
        ...(p.length > PATCH_LIMIT ? { truncated: true } : {}),
      };
    });
}

/** Working tree of the task (committed or not, new files included) against where it branched off. */
export async function taskDiff(repo: string, taskId: string, baseCommit?: string, baseBranch?: string): Promise<TaskDiff> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) return { taskId, available: false, ...diffReason(msg('diff.noWorktree')), files: [] };
  const branch = `hub/${taskId}`;
  const targetRef = baseBranch ? await resolveStartRef(repo, baseBranch) : await currentBranch(repo);
  if (!targetRef) return { taskId, available: false, ...diffReason(msg('diff.detachedHead')), files: [] };
  const target = stripRemotePrefix(targetRef);
  // Arena contenders compare against where they started, not against the user's branch.
  const base = baseCommit ?? (await git(repo, ['merge-base', targetRef, branch])).trim();
  // Intent-to-add makes new files show up in the diff without staging their content.
  await git(path, ['add', '--all', '--intent-to-add']);
  const [names, nums, patch] = await Promise.all([
    git(path, ['diff', '-M', '--name-status', base]),
    git(path, ['diff', '-M', '--numstat', base]),
    git(path, ['diff', '-M', base]),
  ]);
  const files = parseDiffOutput(names, nums, patch);
  return { taskId, available: true, branch, target, files };
}

/**
 * Lists files changed by a task (committed + uncommitted + untracked in its worktree)
 * relative to its base branch, for Impact X-Ray (Plan 4, Fase 10.2).
 */
export async function changedFilesForTask(
  repo: string,
  taskId: string,
  baseBranch?: string,
): Promise<{ baseBranch: string; files: string[] }> {
  const path = taskWorktreePath(repo, taskId);
  const branch = `hub/${taskId}`;
  const targetRef = baseBranch ? await resolveStartRef(repo, baseBranch) : await currentBranch(repo);
  if (!targetRef) throw new HubError(msg('git.detachedImpact'));
  const baseLabel = stripRemotePrefix(targetRef);

  if (existsSync(path)) {
    const base = (await git(repo, ['merge-base', targetRef, branch])).trim();
    const [diffOut, untrackedOut] = await Promise.all([
      git(path, ['diff', '--name-only', base]),
      git(path, ['ls-files', '--others', '--exclude-standard']),
    ]);
    const files = [...new Set([...diffOut.split('\n'), ...untrackedOut.split('\n')].map((s) => s.trim()).filter(Boolean))];
    return { baseBranch: baseLabel, files };
  }

  if (await branchExists(repo, branch)) {
    const out = await git(repo, ['diff', '--name-only', `${targetRef}...${branch}`]);
    return { baseBranch: baseLabel, files: out.split('\n').map((s) => s.trim()).filter(Boolean) };
  }

  return { baseBranch: baseLabel, files: [] };
}

/**
 * Lists files changed by a git branch relative to the current branch (or staging/main/master
 * when inspecting the checked-out branch itself), for Impact X-Ray (Plan 4, Fase 10.2).
 */
export async function changedFilesForBranch(
  repo: string,
  branch: string,
): Promise<{ baseBranch: string; files: string[] }> {
  const targetRef = await resolveStartRef(repo, branch);
  if (!targetRef) throw new HubError(msg('git.branchMissing', { branch }));
  const cur = await currentBranch(repo).catch(() => undefined);
  const cleanTarget = stripRemotePrefix(targetRef);

  let baseRef: string | undefined;
  if (cur && cleanTarget !== cur) {
    baseRef = cur;
  } else {
    for (const candidate of ['staging', 'origin/staging', 'main', 'origin/main', 'master', 'origin/master']) {
      if (stripRemotePrefix(candidate) === cleanTarget) continue;
      if (await refExists(repo, candidate)) {
        baseRef = candidate;
        break;
      }
    }
  }
  if (!baseRef) {
    baseRef = (await refExists(repo, `${targetRef}~1`)) ? `${targetRef}~1` : targetRef;
  }

  const out = baseRef === targetRef ? '' : await git(repo, ['diff', '--name-only', `${baseRef}...${targetRef}`]);
  const set = new Set(out.split('\n').map((s) => s.trim()).filter(Boolean));
  if (cur && cleanTarget === cur) {
    const [wtDiff, untracked] = await Promise.all([
      git(repo, ['diff', '--name-only', 'HEAD']).catch(() => ''),
      git(repo, ['ls-files', '--others', '--exclude-standard']).catch(() => ''),
    ]);
    for (const f of [...wtDiff.split('\n'), ...untracked.split('\n')]) {
      const t = f.trim();
      if (t) set.add(t);
    }
  }
  return { baseBranch: stripRemotePrefix(baseRef), files: [...set] };
}

/** Commit author when the user has no git identity configured. */
async function identityArgs(cwd: string): Promise<string[]> {
  try {
    if ((await git(cwd, ['config', 'user.email'])).trim()) return [];
  } catch {
    // Not configured.
  }
  return ['-c', 'user.name=Hub IA', '-c', 'user.email=hub-ia@localhost'];
}

export class MergeConflictError extends HubError {
  constructor(
    public readonly target: string,
    public readonly files: string[],
  ) {
    super(msg('git.mergeConflicts', { target, files: files.join(', ') }));
  }
}

/** A merge that failed without conflicts: git's first stderr line stays raw in `detail`; no output → generic. */
export function mergeFailure(err: unknown, target: string): HubError {
  const detail = String(err instanceof Error ? err.message : (err ?? '')).split('\n')[0]!.trim();
  return new HubError(detail ? msg('git.mergeFailed', { detail, target }) : msg('git.mergeFailedGeneric', { target }));
}

/**
 * Commits whatever the agents left in the worktree, merges it into the task's
 * target branch (its explicit `baseBranch` when set, otherwise the repo's
 * checked-out branch) and removes the worktree.
 * When `baseBranch` differs from the repo's checked-out branch, performs the
 * merge inside the task worktree and fast-forwards `refs/heads/<target>`
 * atomically so the user's working tree is never disturbed.
 */
export async function mergeTask(repo: string, taskId: string, title: string, baseBranch?: string): Promise<{ target: string; files: number }> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) throw new HubError(msg('git.noWorktreeToMerge'));
  const branch = `hub/${taskId}`;
  const current = await currentBranch(repo);
  const explicit = baseBranch?.trim();
  const target = explicit ? stripRemotePrefix(explicit) : current;
  if (!target) throw new HubError(msg('git.detachedMerge'));

  const id = await identityArgs(repo);
  await git(path, ['add', '--all']);
  if ((await git(path, ['status', '--porcelain'])).trim()) {
    await git(path, [...id, 'commit', '-q', '-m', COMMIT.taskCommit(title, taskId)]);
  }

  // Merge into a branch that is NOT currently checked out in the main repo (without touching user's HEAD).
  if (explicit && target !== current) {
    if (!(await branchExists(repo, target))) {
      const start = await resolveStartRef(repo, explicit);
      if (!start) throw new HubError(msg('git.targetBranchMissing', { branch: target }));
      await git(repo, ['branch', target, start]);
    }
    const targetRef = `refs/heads/${target}`;
    const oldTargetSha = (await git(repo, ['rev-parse', targetRef])).trim();
    const ahead = Number((await git(repo, ['rev-list', '--count', `${target}..${branch}`])).trim());
    if (!ahead) throw new HubError(msg('git.nothingToMerge'));
    const files = (await git(repo, ['diff', '--name-only', `${target}...${branch}`])).split('\n').filter(Boolean).length;

    // Ensure target is an ancestor of hub/<taskId> (merging target into the worktree if target moved ahead).
    const isAncestor = await git(repo, ['merge-base', '--is-ancestor', target, branch]).then(
      () => true,
      () => false,
    );
    if (!isAncestor) {
      try {
        await git(path, [...id, 'merge', '--no-ff', '-q', '-m', COMMIT.integrateBeforeMerge(target), target]);
      } catch (err) {
        const conflicts = (await git(path, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
        await git(path, ['merge', '--abort']).catch(() => undefined);
        if (conflicts.length) throw new MergeConflictError(target, conflicts);
        throw mergeFailure(err, target);
      }
    }
    const newSha = (await git(path, ['rev-parse', 'HEAD'])).trim();
    await git(repo, ['update-ref', '-m', COMMIT.merge(title), targetRef, newSha, oldTargetSha]);
    await removeTaskWorktree(repo, taskId);
    return { target, files };
  }

  const ahead = Number((await git(repo, ['rev-list', '--count', `${target}..${branch}`])).trim());
  if (!ahead) throw new HubError(msg('git.nothingToMerge'));

  if ((await git(repo, ['status', '--porcelain', '--untracked-files=no'])).trim()) {
    throw new HubError(msg('git.dirtyTarget', { target }));
  }
  const files = (await git(repo, ['diff', '--name-only', `${target}...${branch}`])).split('\n').filter(Boolean).length;
  try {
    await git(repo, [...id, 'merge', '--no-ff', '-q', '-m', COMMIT.merge(title), branch]);
  } catch (err) {
    const conflicts = (await git(repo, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
    await git(repo, ['merge', '--abort']).catch(() => undefined);
    if (conflicts.length) throw new MergeConflictError(target, conflicts);
    throw mergeFailure(err, target);
  }
  await removeTaskWorktree(repo, taskId);
  return { target, files };
}

/**
 * Reverse-merges the target branch into the task's worktree leaving conflict markers
 * in place for an agent to resolve (Fase 7.4).
 */
export async function prepareConflictWorktree(
  repo: string,
  taskId: string,
  baseBranch?: string,
  /** `ref`: exact ref to merge (wins over baseBranch). `undoClean`: a clean merge is undone instead of committed (Fase 22, PR conflicts). */
  opts: { ref?: string; undoClean?: boolean } = {},
): Promise<{ target: string; conflicts: string[]; path: string }> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) throw new HubError(msg('git.noWorktree'));
  const targetRef = opts.ref ?? (baseBranch ? await resolveStartRef(repo, baseBranch) : await currentBranch(repo));
  if (!targetRef) throw new HubError(msg('git.detachedMerge'));
  const target = stripRemotePrefix(targetRef);
  const id = await identityArgs(repo);
  // If a previous reverse merge is already open in the worktree, report its current conflicts.
  const existing = (await git(path, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
  if (existing.length) return { target, conflicts: existing, path };

  await git(path, ['add', '--all']);
  if ((await git(path, ['status', '--porcelain'])).trim()) {
    await git(path, [...id, 'commit', '-q', '-m', COMMIT.beforeConflicts(taskId)]);
  }
  try {
    if (opts.undoClean) {
      await git(path, [...id, 'merge', '--no-ff', '--no-commit', '-q', targetRef]);
      // Nothing conflicts: leave the worktree as it was ("Already up to date" leaves no merge to abort).
      await git(path, ['merge', '--abort']).catch(() => undefined);
      return { target, conflicts: [], path };
    }
    await git(path, [...id, 'merge', '--no-ff', '-q', '-m', COMMIT.bringTarget(target), targetRef]);
    return { target, conflicts: [], path };
  } catch (err) {
    const conflicts = (await git(path, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).split('\n').filter(Boolean);
    // A failure that left no conflicts is not "clean" when the caller undoes clean merges.
    if (!conflicts.length && opts.undoClean) throw err;
    return { target, conflicts, path };
  }
}

/**
 * Brings a task worktree up to a freshly fetched PR head (Fase 22). Only a clean worktree that is behind is
 * fast-forwarded; local commits or uncommitted changes are left alone (`local`).
 */
export async function syncWorktreeToHead(repo: string, taskId: string, head: string): Promise<'current' | 'updated' | 'local'> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) throw new HubError(msg('git.noWorktree'));
  const target = (await git(repo, ['rev-parse', '--verify', `${head}^{commit}`])).trim();
  const current = (await git(path, ['rev-parse', 'HEAD'])).trim();
  if (current === target) return 'current';
  if ((await git(path, ['status', '--porcelain'])).trim()) return 'local';
  const behind = await git(path, ['merge-base', '--is-ancestor', current, target]).then(
    () => true,
    () => false,
  );
  if (!behind) return 'local';
  await git(path, ['merge', '--ff-only', '-q', target]);
  return 'updated';
}

/** The ref a PR's base is compared against: `origin/<base>` when the remote branch is known, else the base as given. */
export async function prBaseRef(repo: string, base: string): Promise<string> {
  const short = stripRemotePrefix(base);
  // Best effort: compare with the base GitHub sees (fetching never pushes anything).
  await git(repo, ['fetch', '--quiet', 'origin', short]).catch(() => undefined);
  if (await refExists(repo, `refs/remotes/origin/${short}`)) return `origin/${short}`;
  return (await resolveStartRef(repo, short)) ?? short;
}

/** Lists files that still have conflict markers or unmerged markers in the worktree. */
export async function remainingConflicts(repo: string, taskId: string, candidateFiles: string[]): Promise<string[]> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) return [];
  const still = new Set<string>();
  for (const rel of candidateFiles) {
    const full = join(path, rel);
    if (!existsSync(full)) continue;
    try {
      const text = readFileSync(full, 'utf8');
      if (/^<{7}\s|^={7}$|^>{7}\s/m.test(text)) still.add(rel);
    } catch {
      // Binary or unreadable file: rely on git check below.
    }
  }
  const check = await git(path, ['diff', '--check']).catch((e: { stdout?: string }) => e.stdout ?? '');
  for (const line of check.split('\n')) {
    const m = /^([^:]+):\d+: leftover conflict marker/.exec(line);
    if (m) still.add(m[1]!);
  }
  return [...still].sort();
}

/** Commits the resolved reverse merge inside the task's worktree before retrying the normal merge. */
export async function finalizeConflictWorktree(repo: string, taskId: string, target: string): Promise<void> {
  const path = taskWorktreePath(repo, taskId);
  if (!existsSync(path)) return;
  const id = await identityArgs(repo);
  await git(path, ['add', '--all']);
  if ((await git(path, ['status', '--porcelain'])).trim()) {
    await git(path, [...id, 'commit', '-q', '-m', COMMIT.conflictsResolved(target)]);
  }
}

/** Throws the task's work away: worktree and hub/<task> branch. */
export async function removeTaskWorktree(repo: string, taskId: string): Promise<void> {
  const path = taskWorktreePath(repo, taskId);
  if (existsSync(path)) await git(repo, ['worktree', 'remove', '--force', path]);
  await git(repo, ['branch', '-D', `hub/${taskId}`]).catch(() => undefined);
}

// ── Arena (SPEC §9.1 role arena, Fase 4) ─────────────────────────────────────

async function branchExists(repo: string, branch: string): Promise<boolean> {
  return git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(
    () => true,
    () => false,
  );
}

/**
 * A worktree for one Arena contender, branched from the task's work so far: the
 * task worktree's pending changes are committed first, so every contender starts
 * from the same point (inside a flow, from what the previous steps did).
 */
export async function ensureArenaWorktree(repo: string, taskId: string, key: string): Promise<string> {
  const path = taskWorktreePath(repo, key);
  if (existsSync(path)) return path;
  const taskPath = taskWorktreePath(repo, taskId);
  if (existsSync(taskPath)) {
    await git(taskPath, ['add', '--all']);
    if ((await git(taskPath, ['status', '--porcelain'])).trim()) {
      await git(taskPath, [...(await identityArgs(repo)), 'commit', '-q', '-m', COMMIT.arenaStart]);
    }
  }
  const base = (await branchExists(repo, `hub/${taskId}`)) ? `hub/${taskId}` : 'HEAD';
  mkdirSync(join(repo, '.hub', 'worktrees'), { recursive: true });
  await git(repo, ['worktree', 'add', path, '-b', `hub/${key}`, base]);
  return path;
}

export async function headOf(repo: string, ref: string): Promise<string> {
  return (await git(repo, ['rev-parse', ref])).trim();
}

/** The Arena winner becomes the task's worktree and branch. */
export async function adoptArenaWorktree(repo: string, taskId: string, key: string): Promise<void> {
  const from = taskWorktreePath(repo, key);
  if (!existsSync(from)) throw new HubError(msg('git.proposalGone'));
  await removeTaskWorktree(repo, taskId);
  await git(repo, ['worktree', 'move', from, taskWorktreePath(repo, taskId)]);
  await git(repo, ['branch', '-m', `hub/${key}`, `hub/${taskId}`]);
}

/**
 * Merges the branches of a parallel step back into the task's worktree one by
 * one (Fase 6.4). On conflict, aborts the merge, cleans up the temporary branch
 * worktrees, and returns the conflicting file paths.
 */
export async function mergeParallelWorktrees(
  repo: string,
  taskId: string,
  keys: string[],
): Promise<{ ok: true } | { ok: false; conflicts: string[]; key: string }> {
  const taskPath = await ensureTaskWorktree(repo, taskId);
  const id = await identityArgs(repo);
  // Make sure the task worktree itself has a clean working tree before merging branches in.
  await git(taskPath, ['add', '--all']);
  if ((await git(taskPath, ['status', '--porcelain'])).trim()) {
    await git(taskPath, [...id, 'commit', '-q', '-m', COMMIT.beforeParallel]);
  }

  for (const key of keys) {
    const branchPath = taskWorktreePath(repo, key);
    if (!existsSync(branchPath)) continue;
    await git(branchPath, ['add', '--all']);
    if ((await git(branchPath, ['status', '--porcelain'])).trim()) {
      await git(branchPath, [...id, 'commit', '-q', '-m', COMMIT.parallelStep(key)]);
    }
    const ahead = Number((await git(repo, ['rev-list', '--count', `hub/${taskId}..hub/${key}`])).trim()) || 0;
    if (!ahead) continue;
    try {
      await git(taskPath, [...id, 'merge', '--no-ff', '-q', '-m', COMMIT.mergeParallel(key), `hub/${key}`]);
    } catch {
      const conflicts = (await git(taskPath, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await git(taskPath, ['merge', '--abort']).catch(() => undefined);
      for (const k of keys) await removeTaskWorktree(repo, k).catch(() => undefined);
      return { ok: false, conflicts: conflicts.length ? conflicts : [key], key };
    }
  }
  for (const key of keys) await removeTaskWorktree(repo, key).catch(() => undefined);
  return { ok: true };
}

// ── Worktree overview (ADR-0016) ─────────────────────────────────────────────

export interface WorktreeFacts {
  key: string;
  path: string;
  branch?: string;
  head?: string;
  /** Commits on the worktree branch that its base (the task's base branch, else the repo's HEAD) doesn't have. */
  ahead: number;
  /** Changes against where the branch forked from its base, uncommitted work included. */
  files: number;
  additions: number;
  deletions: number;
  untracked: number;
  /** Uncommitted changes in the worktree. */
  dirty: boolean;
  sizeKb?: number;
  modifiedAt: string;
}

/**
 * Hub IA's worktrees (`.hub/worktrees/*`), with what each one holds. `baseBranchOf` gives the base branch of a
 * worktree's task, so its numbers match `taskDiff` whatever branch the main repo has checked out.
 */
export async function listHubWorktrees(repo: string, baseBranchOf: (key: string) => string | undefined = () => undefined): Promise<WorktreeFacts[]> {
  const root = join(repo, '.hub', 'worktrees');
  const porcelain = await git(repo, ['worktree', 'list', '--porcelain']);
  const entries: { path: string; branch?: string; head?: string }[] = [];
  for (const block of porcelain.split('\n\n')) {
    const path = /^worktree (.+)$/m.exec(block)?.[1];
    if (!path) continue;
    entries.push({ path: resolve(path), head: /^HEAD (\w+)$/m.exec(block)?.[1], branch: /^branch refs\/heads\/(.+)$/m.exec(block)?.[1] });
  }
  const real = (p: string) => {
    try {
      return realpathSync.native(p); // The native one also expands Windows short names (RUNNER~1).
    } catch {
      return p;
    }
  };
  const rootReal = real(root);
  const ours = entries.filter((e) => real(e.path).startsWith(rootReal + sep));
  return Promise.all(
    ours.map(async (e) => {
      const key = basename(e.path);
      const facts: WorktreeFacts = { key, path: e.path, branch: e.branch, head: e.head, ahead: 0, files: 0, additions: 0, deletions: 0, untracked: 0, dirty: false, modifiedAt: '' };
      try {
        facts.modifiedAt = statSync(e.path).mtime.toISOString();
        // A base branch that no longer exists falls back to the repo's HEAD.
        const baseRef = (await resolveStartRef(repo, baseBranchOf(key)).catch(() => undefined)) ?? (await mainHead(repo));
        const base = (await git(e.path, ['merge-base', 'HEAD', baseRef])).trim();
        facts.ahead = Number((await git(e.path, ['rev-list', '--count', `${base}..HEAD`])).trim()) || 0;
        const stat = await git(e.path, ['diff', '--numstat', base]);
        for (const line of stat.split('\n').filter(Boolean)) {
          const [a, d] = line.split('\t');
          facts.files++;
          facts.additions += Number(a) || 0;
          facts.deletions += Number(d) || 0;
        }
        facts.untracked = (await git(e.path, ['ls-files', '--others', '--exclude-standard'])).split('\n').filter(Boolean).length;
        facts.dirty = (await git(e.path, ['status', '--porcelain'])).trim().length > 0;
        facts.sizeKb = Number((await exec('du', ['-sk', e.path])).stdout.split('\t')[0]) || undefined;
      } catch {
        // A broken or half-removed worktree still shows up, with what we know.
      }
      return facts;
    }),
  );
}

/** The commit checked out in the main repo (what tasks without a base branch start from). */
async function mainHead(repo: string): Promise<string> {
  return (await git(repo, ['rev-parse', 'HEAD'])).trim();
}

/** A diff that is not available: English `reason` plus its code for the UI (Fase 18). */
export function diffReason(m: Msg): { reason: string; reasonMsg: Msg } {
  return { reason: m.message, reasonMsg: m };
}

async function gitEnv(cwd: string, args: string[], env: Record<string, string>): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, ...env } });
  return stdout;
}

/** Tree id of the worktree as it is now (tracked + untracked, respecting .gitignore), via a throwaway index. */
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

/** Files changed between two tree ids, parsed like taskDiff. */
export async function treeDiff(path: string, from: string, to: string): Promise<FileDiff[]> {
  const [names, nums, patch] = await Promise.all([
    git(path, ['diff', '-M', '--name-status', from, to]),
    git(path, ['diff', '-M', '--numstat', from, to]),
    git(path, ['diff', '-M', from, to]),
  ]);
  return parseDiffOutput(names, nums, patch);
}
