import type { AutomationSettings, AutomationSkipReason, FixRef, HubEvent, PrCheckRun, PrSummary, TaskStatus } from '@hub/shared';
import type { AutomationJob } from './repo';
import type { RunFixResult } from './orchestrator';

/** Per-repo setting key of the daily counter (Fase 22 §5). */
export const AUTOMATION_DAY_KEY = 'automation_day';

/** The daily counter: local date, launches that day, and whether `automation.capReached` was already sent. */
export interface AutomationDay {
  date: string;
  count: number;
  capNotified?: boolean;
}

/** What the automatic mode did with one error. */
export type AutomationOutcome = { launched: true; taskId: string } | { launched: false; reason?: AutomationSkipReason };

/** Facts about a PR error the scope check needs. */
export interface PrContext {
  author?: string;
  viewerLogin?: string;
}

export interface AutomationDeps {
  /** Clock; the daily counter uses its local date. */
  now: () => Date;
  /** The global `automation` settings, already merged with the defaults. */
  settings: () => AutomationSettings;
  /** The repo's settings and jobs. */
  store: {
    setting(key: string): string | undefined;
    setSetting(key: string, value: string): void;
    automationJobsForTask(taskId: string): AutomationJob[];
    taskStatus(taskId: string): TaskStatus | undefined;
  };
  /** Would `runFix` answer `duplicate` right now? Same rule as `runFix`; an unreadable key is not a duplicate. */
  isDuplicate: (fix: FixRef) => Promise<boolean>;
  /** The shared fix path; never throws, always emits `automation.result`. */
  runFix: (fix: FixRef, opts: { auto: boolean }) => Promise<RunFixResult>;
  /** Whether the provider of the model the fix would run on has quota for automatic work. */
  hasQuota: (fix: FixRef) => boolean;
  /** Open PRs and the gh user, with `error` when gh failed (the poll then changes nothing). */
  listPrs: () => Promise<{ prs: PrSummary[]; viewerLogin?: string; error?: unknown }>;
  emit: (e: HubEvent) => void;
  /** Open-PR poll interval in ms; 0 = never poll on a timer. */
  pollMs: () => number;
  /** Repo this service belongs to, carried on its events. */
  repoPath?: string;
  /** Registers background work (the orchestrator's `track`, so `idle()` waits for timer polls). */
  track?: <T>(p: Promise<T>) => Promise<T>;
}

/** Same failed-check rule as the PR panel and `fixPrCi`. */
export function isFailedCheck(c: PrCheckRun): boolean {
  return c.conclusion === 'failure' || c.conclusion === 'timed_out' || c.conclusion === 'action_required';
}

/** Local calendar date as YYYY-MM-DD. */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function kindOn(a: AutomationSettings, fix: FixRef): boolean {
  switch (fix.kind) {
    case 'ci':
      return a.kinds.ci;
    case 'taskFailed':
      return a.kinds.taskFailed;
    case 'testsFailed':
      return a.kinds.testsFailed;
    case 'conflict':
      return a.kinds.conflicts;
  }
}

/**
 * The automatic mode (Fase 22 §5). Sees errors (run failures, failed tests, task merge conflicts, and through an
 * open-PR poll newly failed checks and PRs that became CONFLICTING), checks them in the spec's order and sends the
 * allowed ones to the same path as `automation.fix` with `auto: true`. Every agent stops in review.
 *
 * Checks, in order: kind on, scope (`mine`: only PRs whose author is the gh user), duplicate, loop guard, daily cap,
 * quota. Only a launch that started a run counts toward the cap. Triggers are handled one at a time, so the cap
 * can't be overrun by two errors at once.
 */
export class AutomationService {
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setInterval>;
  private polling = false;
  /** Bumped whenever the poll stops: a poll that started under an older generation is discarded. */
  private gen = 0;
  /** Generation of the poll in flight, if any. */
  private inFlight?: number;
  /** Nothing was recorded yet since the poll started: the next poll records the baseline and triggers nothing. */
  private baselined = false;
  /** `pr:headSha` of PRs with a failed check in the last poll. */
  private failedCi = new Set<string>();
  /** PR numbers that were CONFLICTING in the last poll. */
  private conflicting = new Set<number>();

  constructor(private readonly d: AutomationDeps) {}

  /** Whether the open-PR poll timer is running. */
  get pollActive(): boolean {
    return this.polling;
  }

  private wantsPoll(a = this.d.settings()): boolean {
    return a.enabled && (a.kinds.ci || a.kinds.conflicts);
  }

  /** Starts or stops the open-PR poll after a settings change. No timer while disabled or with `pollMs` 0. */
  sync(): void {
    const ms = this.d.pollMs();
    const want = ms > 0 && this.wantsPoll();
    if (want === this.polling) return;
    if (!want) {
      this.stopPoll();
      return;
    }
    this.polling = true;
    this.timer = setInterval(() => this.trackPoll(), ms);
    this.timer.unref?.();
    // The first poll records the baseline right away.
    this.trackPoll();
  }

  private trackPoll(): void {
    const p = this.pollOnce();
    if (this.d.track) void this.d.track(p);
  }

  private stopPoll(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.polling = false;
    this.gen++;
    this.inFlight = undefined;
    this.baselined = false;
    this.failedCi.clear();
    this.conflicting.clear();
  }

  close(): void {
    this.stopPoll();
  }

  /**
   * One look at the open PRs. The first successful poll after enabling records what already failed or conflicted and
   * triggers nothing; later polls trigger checks that newly failed (per PR and head commit) and PRs that newly became
   * CONFLICTING. `UNKNOWN` (GitHub still computing) keeps the PR's previous state.
   */
  async pollOnce(): Promise<void> {
    if (!this.wantsPoll() || this.inFlight === this.gen) return;
    const gen = this.gen;
    this.inFlight = gen;
    try {
      const res = await this.d.listPrs();
      // Stopped (disabled or closed) while gh answered: this snapshot belongs to the old poll.
      if (gen !== this.gen || res.error) return;
      const open = res.prs.filter((p) => p.state === 'OPEN');
      const failedCi = new Set<string>();
      const conflicting = new Set<number>();
      for (const pr of open) {
        if (pr.checks.some(isFailedCheck)) failedCi.add(`${pr.number}:${pr.headRefOid}`);
        if (pr.mergeable === 'CONFLICTING' || (pr.mergeable === 'UNKNOWN' && this.conflicting.has(pr.number))) conflicting.add(pr.number);
      }
      const prevCi = this.failedCi;
      const prevConflicting = this.conflicting;
      const first = !this.baselined;
      this.failedCi = failedCi;
      this.conflicting = conflicting;
      this.baselined = true;
      if (first) return;
      const pending: Promise<AutomationOutcome>[] = [];
      for (const pr of open) {
        const ctx: PrContext = { author: pr.author, viewerLogin: res.viewerLogin };
        const ciKey = `${pr.number}:${pr.headRefOid}`;
        if (failedCi.has(ciKey) && !prevCi.has(ciKey)) {
          const runId = pr.checks.find((c) => isFailedCheck(c) && c.runId)?.runId;
          pending.push(this.trigger({ kind: 'ci', pr: pr.number, ...(runId ? { runId } : {}) }, ctx));
        }
        if (conflicting.has(pr.number) && !prevConflicting.has(pr.number)) {
          pending.push(this.trigger({ kind: 'conflict', pr: pr.number }, ctx));
        }
      }
      await Promise.all(pending);
    } catch (err) {
      console.warn(`[automation] poll: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (this.inFlight === gen) this.inFlight = undefined;
    }
  }

  /** A task's run failed (not cancelled, not a test failure). */
  onRunFailed(taskId: string): Promise<AutomationOutcome> {
    return this.trigger({ kind: 'taskFailed', taskId });
  }

  /** The project tests failed after a task's run (the `tests.failed` notice). */
  onTestsFailed(taskId: string): Promise<AutomationOutcome> {
    return this.trigger({ kind: 'testsFailed', taskId });
  }

  /** Merging a task hit conflicts. */
  onTaskConflict(taskId: string): Promise<AutomationOutcome> {
    return this.trigger({ kind: 'conflict', taskId });
  }

  /** Runs the checks for one error and launches it when they pass. Queued: one error at a time. Never rejects. */
  trigger(fix: FixRef, pr: PrContext = {}): Promise<AutomationOutcome> {
    const next = this.queue.then(() => this.handle(fix, pr));
    this.queue = next.catch(() => undefined);
    return next.catch((err: unknown) => {
      console.warn(`[automation] ${err instanceof Error ? err.message : String(err)}`);
      return this.skip(fix, 'error');
    });
  }

  private async handle(fix: FixRef, pr: PrContext): Promise<AutomationOutcome> {
    const a = this.d.settings();
    // Disabled: the automatic mode does not exist, so it says nothing.
    if (!a.enabled) return { launched: false };
    // 1. Kind.
    if (!kindOn(a, fix)) return this.skip(fix, 'kind');
    // 2. Scope: with `mine`, only PRs by the gh user. Tasks always count.
    if ('pr' in fix && a.scope === 'mine' && (!pr.viewerLogin || pr.author !== pr.viewerLogin)) return this.skip(fix, 'scope');
    // 3. Duplicate, with runFix's own rule (runFix checks again when launching).
    if (await this.d.isDuplicate(fix)) return this.skip(fix, 'duplicate');
    // 4. Loop guard (task kinds only).
    if ('taskId' in fix && this.looping(fix.taskId)) return this.skip(fix, 'loop');
    // 5. Daily cap.
    const day = this.day();
    if (day.count >= a.dailyCap) {
      if (!day.capNotified) {
        this.saveDay({ ...day, capNotified: true });
        this.d.emit({ t: 'automation.capReached', cap: a.dailyCap, ...this.repoField() });
      }
      return this.skip(fix, 'cap');
    }
    // 6. Quota for automatic work.
    if (!this.d.hasQuota(fix)) return this.skip(fix, 'quota');

    const res = await this.d.runFix(fix, { auto: true });
    if (res.ok && res.runId && res.taskId) {
      // Re-read: only this service writes the counter, but the day may have turned during the launch.
      const now = this.day();
      this.saveDay({ ...now, count: now.count + 1 });
      this.d.emit({ t: 'automation.launched', fix, taskId: res.taskId, ...this.repoField() });
      return { launched: true, taskId: res.taskId };
    }
    // ok without a run: nothing to fix (a clean merge). runFix already said so in automation.result.
    if (res.ok) return { launched: false };
    return this.skip(fix, res.reason === 'duplicate' ? 'duplicate' : 'error');
  }

  /**
   * Loop guard (automatic launches of task kinds only): the task already has an automatic job of any kind and is
   * not done. So an agent sent by the automation whose own work fails again is never relaunched on its own, even when
   * its failure shows up as another kind (an auto CI fix whose run fails fires `taskFailed`); the person decides.
   * A merged (done) task starts over.
   *
   * PR kinds are never loop-guarded: automatic fixes are never pushed, so a new head commit always comes from a
   * person, and the same head is already a duplicate (the key carries the head commit).
   */
  private looping(taskId: string): boolean {
    const status = this.d.store.taskStatus(taskId);
    if (!status || status === 'done') return false;
    return this.d.store.automationJobsForTask(taskId).some((j) => j.auto);
  }

  /** Today's counter; a stored counter from another day counts as zero. */
  day(): AutomationDay {
    const today = localDate(this.d.now());
    const raw = this.d.store.setting(AUTOMATION_DAY_KEY);
    if (raw) {
      try {
        const v = JSON.parse(raw) as Partial<AutomationDay>;
        if (v.date === today && typeof v.count === 'number') return { date: today, count: v.count, ...(v.capNotified ? { capNotified: true } : {}) };
      } catch {
        // A broken value starts the day over.
      }
    }
    return { date: today, count: 0 };
  }

  private saveDay(day: AutomationDay): void {
    this.d.store.setSetting(AUTOMATION_DAY_KEY, JSON.stringify(day));
  }

  private skip(fix: FixRef, reason: AutomationSkipReason): AutomationOutcome {
    this.d.emit({ t: 'automation.skipped', fix, reason, ...this.repoField() });
    return { launched: false, reason };
  }

  private repoField(): { repoPath?: string } {
    return this.d.repoPath ? { repoPath: this.d.repoPath } : {};
  }
}
