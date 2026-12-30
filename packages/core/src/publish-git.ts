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
