import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { now, type HubDb } from '@hub/db';
import type { HubEvent } from '@hub/shared';
import { probe } from '@hub/adapters';
import type { LoadedFlow } from './flow-library';
import { ensureTaskWorktree } from './git';

const execFileAsync = promisify(execFile);

/** What `gh run list --status failure --json …` returns for each failed CI run. */
export interface GhCiRun {
  databaseId: number;
  name: string;
  headBranch: string;
  headSha: string;
  url: string;
  createdAt: string;
}

const CI_FIELDS = 'databaseId,name,headBranch,headSha,url,createdAt';
const CI_BASELINE = 'ci_baseline_done';

export interface TriggerHost {
  db: HubDb;
  repoPath: string;
  gh: string;
  emit(e: HubEvent): void;
  flows(): LoadedFlow[];
  createTask(title: string, description: string): { id: string };
  apply(taskId: string, slug: string): Promise<void>;
  setting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
}

async function gitOut(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd, maxBuffer: 4 * 1024 * 1024 });
  return stdout;
}

/** Simple glob matching supporting `*`, `**`, and `?` over POSIX paths. */
export function globMatch(filePath: string, pattern: string): boolean {
  const norm = filePath.replaceAll('\\', '/');
  const pat = pattern.trim().replaceAll('\\', '/').replace(/^\.\//, '');
  if (!pat) return false;
  let re = '^';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i]!;
    if (ch === '*') {
      if (pat[i + 1] === '*') {
        if (pat[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  re += '$';
  return new RegExp(re).test(norm);
}

/** First flow whose commit trigger matches this branch and touched files. */
export function flowForCommit(flows: LoadedFlow[], branch: string, files: string[]): LoadedFlow | undefined {
  return flows
    .filter((f) => f.flow.trigger.type === 'commit')
    .sort((a, b) => a.flow.name.localeCompare(b.flow.name))
    .find((f) => {
      const t = f.flow.trigger as { branch?: string; paths?: string[] };
      if (t.branch && t.branch !== branch) return false;
      if (t.paths?.length && !files.some((file) => t.paths!.some((p) => globMatch(file, p)))) return false;
      return true;
    });
}

/** First flow whose ci_failed trigger accepts this failed workflow run. */
export function flowForCiRun(flows: LoadedFlow[], run: Pick<GhCiRun, 'name' | 'headBranch'>): LoadedFlow | undefined {
  return flows
    .filter((f) => f.flow.trigger.type === 'ci_failed')
    .sort((a, b) => a.flow.name.localeCompare(b.flow.name))
    .find((f) => {
      const t = f.flow.trigger as { workflow?: string; branch?: string };
      return (!t.workflow || t.workflow === run.name) && (!t.branch || t.branch === run.headBranch);
    });
}

function isHubCommit(subject: string, body: string): boolean {
  return /^Hub IA:\s/.test(subject) || /Hecho con Hub IA \(tarea /.test(body);
}

/**
 * Watches new commits on local branches and failed GitHub Actions runs (Plan 2, Fase 6.6).
 * Uses the `trigger_seen` table (migration 10) and never installs git hooks or posts to GitHub.
 */
export class TriggerWatcher {
  private commitBusy = false;
  private ciBusy = false;
  private ciWarned = false;

  constructor(private readonly h: TriggerHost) {}

  private seen(kind: 'commit' | 'ci_failed', ref: string): boolean {
    return !!this.h.db.prepare('SELECT 1 FROM trigger_seen WHERE kind = ? AND ref = ?').get(kind, ref);
  }

  private remember(kind: 'commit' | 'ci_failed', ref: string): void {
    this.h.db.prepare('INSERT OR REPLACE INTO trigger_seen (kind, ref, seen_at) VALUES (?, ?, ?)').run(kind, ref, now());
  }

  // ── commit trigger ─────────────────────────────────────────────────────────

  async pollCommits(): Promise<void> {
    if (this.commitBusy) return;
    const flows = this.h.flows().filter((f) => f.flow.trigger.type === 'commit');
    if (!flows.length) return;
    this.commitBusy = true;
    try {
      const headBranch = (await gitOut(this.h.repoPath, ['symbolic-ref', '--short', 'HEAD']).catch(() => '')).trim() || undefined;
      const branches = new Set<string>();
      for (const f of flows) {
        const b = (f.flow.trigger as { branch?: string }).branch ?? headBranch;
        if (b) branches.add(b);
      }
      for (const branch of branches) {
        await this.pollBranch(branch, flows);
      }
    } finally {
      this.commitBusy = false;
    }
  }

  private async pollBranch(branch: string, flows: LoadedFlow[]): Promise<void> {
    let tip: string;
    try {
      tip = (await gitOut(this.h.repoPath, ['rev-parse', '--verify', `refs/heads/${branch}`])).trim();
    } catch {
      return;
    }
    const key = `commit_baseline:${branch}`;
    const last = this.h.setting(key);
    if (!last) {
      this.remember('commit', tip);
      this.h.setSetting(key, tip);
      return;
    }
    if (last === tip) return;

    let shas: string[];
    try {
      shas = (await gitOut(this.h.repoPath, ['rev-list', '--first-parent', '--reverse', `${last}..${tip}`]))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      // Force-pushed or rewritten branch: reset baseline to tip.
      this.remember('commit', tip);
      this.h.setSetting(key, tip);
      return;
    }

    for (const sha of shas) {
      if (this.seen('commit', sha)) continue;
      this.remember('commit', sha);
      const raw = await gitOut(this.h.repoPath, ['show', '-s', '--format=%s%n---HUB-BODY---%n%b', sha]).catch(() => '');
      const [subject = '', body = ''] = raw.split('\n---HUB-BODY---\n');
      const cleanSubject = subject.trim();
      if (isHubCommit(cleanSubject, body)) continue;

      const files = (await gitOut(this.h.repoPath, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-m', '--first-parent', sha]).catch(() => ''))
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const match = flowForCommit(flows, branch, files);
      if (!match) continue;

      const short = sha.slice(0, 7);
      const desc = [
        `Commit \`${short}\` en \`${branch}\`: ${cleanSubject}`,
        body.trim(),
        files.length ? `Archivos modificados:\n${files.slice(0, 30).map((f) => `- ${f}`).join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
      try {
        const task = this.h.createTask(`Commit ${short}: ${cleanSubject || 'sin mensaje'}`, desc);
        this.h.emit({ t: 'notice', tone: 'info', message: `Commit ${short} en ${branch}: se aplica el flujo «${match.flow.name}».` });
        await this.h.apply(task.id, match.slug);
      } catch (err) {
        this.h.emit({ t: 'notice', tone: 'warn', message: String(err instanceof Error ? err.message : err) });
      }
    }
    this.h.setSetting(key, tip);
  }

  // ── ci_failed trigger ──────────────────────────────────────────────────────

  private async listFailedCi(): Promise<GhCiRun[] | undefined> {
    const res = await probe(this.h.gh, ['run', 'list', '--status', 'failure', '--limit', '20', '--json', CI_FIELDS], 30_000, this.h.repoPath);
    if (!res.ok) return undefined;
    try {
      return JSON.parse(res.stdout) as GhCiRun[];
    } catch {
      return undefined;
    }
  }

  private async failedLogTail(databaseId: number): Promise<string> {
    const res = await probe(this.h.gh, ['run', 'view', String(databaseId), '--log-failed'], 30_000, this.h.repoPath);
    if (!res.ok || !res.stdout.trim()) return '';
    return res.stdout.trim().split('\n').slice(-80).join('\n');
  }

  private async resolveCommit(sha: string): Promise<string | undefined> {
    try {
      return (await gitOut(this.h.repoPath, ['rev-parse', '--verify', `${sha}^{commit}`])).trim();
    } catch {
      try {
        await gitOut(this.h.repoPath, ['fetch', '--quiet', 'origin', sha]);
        return (await gitOut(this.h.repoPath, ['rev-parse', '--verify', 'FETCH_HEAD^{commit}'])).trim();
      } catch {
        return undefined;
      }
    }
  }

  async pollCi(): Promise<void> {
    if (this.ciBusy) return;
    const flows = this.h.flows().filter((f) => f.flow.trigger.type === 'ci_failed');
    if (!flows.length) return;
    this.ciBusy = true;
    try {
      const runs = await this.listFailedCi();
      if (!runs) {
        if (!this.ciWarned) {
          this.ciWarned = true;
          this.h.emit({
            t: 'notice',
            tone: 'warn',
            message: 'Hay flujos con disparador de fallo de CI, pero no puedo leer GitHub Actions: revisa que `gh` esté instalado y con sesión (`gh auth login`).',
          });
        }
        return;
      }
      this.ciWarned = false;
      if (!this.h.setting(CI_BASELINE)) {
        for (const r of runs) this.remember('ci_failed', String(r.databaseId));
        this.h.setSetting(CI_BASELINE, now());
        return;
      }
      for (const run of runs) {
        const ref = String(run.databaseId);
        if (this.seen('ci_failed', ref)) continue;
        this.remember('ci_failed', ref);
        const match = flowForCiRun(flows, run);
        if (!match) continue;

        try {
          const tail = await this.failedLogTail(run.databaseId);
          const desc = [
            `CI falló en \`${run.headBranch}\` (commit \`${run.headSha.slice(0, 7)}\`).`,
            run.url,
            tail ? `Últimas líneas del fallo:\n\`\`\`\n${tail}\n\`\`\`` : '',
          ]
            .filter(Boolean)
            .join('\n\n');
          const task = this.h.createTask(`CI falló: ${run.name} en ${run.headBranch}`, desc);
          const startPoint = await this.resolveCommit(run.headSha);
          await ensureTaskWorktree(this.h.repoPath, task.id, startPoint);
          this.h.emit({ t: 'notice', tone: 'info', message: `CI falló (${run.name}): se aplica el flujo «${match.flow.name}».` });
          await this.h.apply(task.id, match.slug);
        } catch (err) {
          this.h.emit({ t: 'notice', tone: 'warn', message: String(err instanceof Error ? err.message : err) });
        }
      }
    } finally {
      this.ciBusy = false;
    }
  }
}
