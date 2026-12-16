import { now, type HubDb } from '@hub/db';
import type { HubEvent } from '@hub/shared';
import { probe } from '@hub/adapters';
import type { LoadedFlow } from './flow-library';
import { ensureTaskWorktree, fetchPullRequest } from './git';

/** What `gh pr list --json …` returns for each PR. */
export interface GhPullRequest {
  number: number;
  title: string;
  url: string;
  headRefName: string;
  headRefOid: string;
  baseRefName: string;
  isDraft: boolean;
  author?: { login?: string };
}

const FIELDS = 'number,title,url,headRefName,headRefOid,baseRefName,isDraft,author';
const BASELINE = 'pr_baseline_done';

export interface PrHost {
  db: HubDb;
  repoPath: string;
  /** The official GitHub CLI; Hub IA never touches its token. */
  gh: string;
  emit(e: HubEvent): void;
  flows(): LoadedFlow[];
  createTask(title: string, description: string): { id: string };
  apply(taskId: string, slug: string): Promise<void>;
  setting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
}

/** The first flow whose pull_request trigger accepts this PR. */
export function flowForPr(flows: LoadedFlow[], pr: Pick<GhPullRequest, 'baseRefName' | 'isDraft'>): LoadedFlow | undefined {
  return flows
    .filter((f) => f.flow.trigger.type === 'pull_request')
    .sort((a, b) => a.flow.name.localeCompare(b.flow.name))
    .find((f) => {
      const t = f.flow.trigger as { base?: string; drafts?: boolean };
      return (!t.base || t.base === pr.baseRefName) && (!pr.isDraft || t.drafts);
    });
}

export function prTaskDescription(pr: GhPullRequest, forkPoint?: string): string {
  return [
    `Pull request #${pr.number}${pr.author?.login ? ` de @${pr.author.login}` : ''}: ${pr.baseRefName} ← ${pr.headRefName}.`,
    pr.url,
    '',
    'El worktree de esta tarea es el código del PR.',
    forkPoint
      ? `Sus cambios: \`git diff ${forkPoint.slice(0, 12)}\` (y \`git log ${forkPoint.slice(0, 12)}..HEAD\` para los commits).`
      : `Compara con la rama ${pr.baseRefName} para ver sus cambios.`,
  ].join('\n');
}

/**
 * pull_request trigger (SPEC §9.3, ADR-0015): polls the open PRs with
 * `gh pr list`; each new one that a flow accepts becomes a task whose worktree
 * is the PR's code, and the flow runs on it. The first poll only records the
 * PRs already open, so turning the trigger on doesn't start a burst of runs.
 * Results stay in Hub IA: nothing is posted to GitHub.
 */
export class PullRequestWatcher {
  private warned = false;
  private busy = false;

  constructor(private readonly h: PrHost) {}

  private seen(number: number): boolean {
    return !!this.h.db.prepare('SELECT 1 FROM pull_requests WHERE number = ?').get(number);
  }

  private remember(pr: GhPullRequest, taskId?: string, flow?: string): void {
    this.h.db
      .prepare('INSERT OR REPLACE INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(pr.number, pr.title, pr.url, pr.headRefOid, taskId ?? null, flow ?? null, now());
  }

  async list(): Promise<GhPullRequest[] | undefined> {
    const res = await probe(this.h.gh, ['pr', 'list', '--state', 'open', '--limit', '50', '--json', FIELDS], 30_000, this.h.repoPath);
    if (!res.ok) return undefined;
    try {
      return JSON.parse(res.stdout) as GhPullRequest[];
    } catch {
      return undefined;
    }
  }

  async poll(): Promise<void> {
    if (this.busy) return;
    const flows = this.h.flows().filter((f) => f.flow.trigger.type === 'pull_request');
    if (!flows.length) return;
    this.busy = true;
    try {
      const prs = await this.list();
      if (!prs) {
        if (!this.warned) {
          this.warned = true;
          this.h.emit({
            t: 'notice',
            tone: 'warn',
            message: 'Hay flujos con disparador de pull request, pero no puedo leer los PR: revisa que `gh` esté instalado, con sesión (`gh auth login`) y que el repo tenga un remoto en GitHub.',
          });
        }
        return;
      }
      this.warned = false;
      if (!this.h.setting(BASELINE)) {
        for (const pr of prs) this.remember(pr);
        this.h.setSetting(BASELINE, now());
        return;
      }
      for (const pr of prs) {
        if (this.seen(pr.number)) continue;
        const match = flowForPr(flows, pr);
        if (!match) {
          // A draft may become ready later: look at it again then.
          if (!pr.isDraft) this.remember(pr);
          continue;
        }
        await this.start(pr, match);
      }
    } finally {
      this.busy = false;
    }
  }

  private async start(pr: GhPullRequest, entry: LoadedFlow): Promise<void> {
    try {
      const { head, forkPoint } = await fetchPullRequest(this.h.repoPath, pr);
      const task = this.h.createTask(`PR #${pr.number}: ${pr.title}`, prTaskDescription(pr, forkPoint));
      await ensureTaskWorktree(this.h.repoPath, task.id, head);
      this.remember(pr, task.id, entry.slug);
      this.h.emit({ t: 'notice', tone: 'info', message: `PR #${pr.number}: se aplica el flujo «${entry.flow.name}».` });
      await this.h.apply(task.id, entry.slug);
    } catch (err) {
      this.remember(pr);
      this.h.emit({ t: 'notice', tone: 'warn', message: String(err instanceof Error ? err.message : err) });
    }
  }
}
