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
    this.h.emit({ t: 'publish.view', taskId });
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
