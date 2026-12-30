import { msg, type Msg } from '@hub/shared';
import { Cron } from 'croner';
import { agentStepLabel, BROWSER_GUIDE_EN, ROLE_GUIDE_EN, STEP_PROMPT_EN } from './agent-text';
import { isParallelStep, type Flow, type FlowRole, type FlowStep, type FlowStepItem, type FlowTrigger } from './schema';

/** Typical tokens a role spends on a level-3 task; scaled by the task level. */
const ROLE_TOKENS: Record<FlowRole, number> = {
  planner: 40_000,
  investigator: 50_000,
  implementer: 150_000,
  reviewer: 50_000,
  tester: 60_000,
  docs: 25_000,
  arena: 150_000,
  approval: 0,
  publish: 25_000,
  custom: 60_000,
};

const LEVEL_FACTOR = [0, 0.3, 0.6, 1, 1.8, 3];

export function estimateStep(step: FlowStepItem, level = 3): number {
  if (isParallelStep(step)) return step.parallel.reduce((sum, s) => sum + estimateStep(s, level), 0);
  if (step.role === 'approval') return 0;
  const base = ROLE_TOKENS[step.role] * (LEVEL_FACTOR[Math.max(1, Math.min(5, level))] ?? 1);
  const n = step.role === 'arena' ? (step.models?.length ?? 2) : 1;
  const est = Math.round((base * n) / 1000) * 1000;
  return step.maxTokens ? Math.min(est, step.maxTokens) : est;
}

export function estimateFlow(flow: Pick<Flow, 'steps'>, level = 3): { steps: number[]; total: number } {
  const steps = flow.steps.map((s) => estimateStep(s, level));
  return { steps, total: steps.reduce((a, b) => a + b, 0) };
}

/**
 * Step label in the engine's view rows: the person's name, else the English role name. The desktop does not
 * paint it for unnamed steps; it names the role in the UI language from `role` (state/roleLabels.ts).
 */
export const stepLabel = agentStepLabel;

/** System instructions for one step (or one branch of a parallel step) of a flow. */
export function stepSystemPrompt(flow: Pick<Flow, 'name' | 'steps'>, index: number, branchIndex?: number): string {
  const item = flow.steps[index]!;
  const step = isParallelStep(item) ? item.parallel[branchIndex ?? 0]! : item;
  const lines = [
    STEP_PROMPT_EN.header(flow.name, index + 1, flow.steps.length, agentStepLabel(step)),
    ...(step.browser && step.role === 'tester' ? [] : [ROLE_GUIDE_EN[step.role]]),
    ...(step.browser ? [BROWSER_GUIDE_EN] : []),
  ];
  if (isParallelStep(item)) {
    const others = item.parallel
      .filter((_, j) => j !== (branchIndex ?? 0))
      .map((s) => agentStepLabel(s))
      .join(', ');
    lines.push(STEP_PROMPT_EN.parallel(others));
  }
  if (step.instructions?.trim()) lines.push(STEP_PROMPT_EN.instructions(step.instructions.trim()));
  if (item.onFail) lines.push(STEP_PROMPT_EN.onFail);
  const next = flow.steps[index + 1];
  lines.push(next ? STEP_PROMPT_EN.next(agentStepLabel(next)) : STEP_PROMPT_EN.last);
  return lines.join('\n');
}

export type BudgetLevel = 'ok' | 'warn' | 'exceeded';

/** SPEC §8.5: alert at 80 %, act at 100 %. */
export function budgetLevel(used: number, limit?: number): BudgetLevel {
  if (!limit || limit <= 0) return 'ok';
  if (used >= limit) return 'exceeded';
  if (used >= limit * 0.8) return 'warn';
  return 'ok';
}

/** Trigger summary for the UI as a coded message (Fase 18): the desktop translates it, `message` is English. */
export function triggerMsg(t: FlowTrigger): Msg {
  switch (t.type) {
    case 'manual':
      return msg('flow.trigger.manual');
    case 'task_level_gte':
      return msg('flow.trigger.level', { level: t.level });
    case 'schedule':
      return msg('flow.trigger.schedule', { cron: t.cron });
    case 'pull_request':
      return t.base ? msg('flow.trigger.pullRequestBase', { base: t.base }) : msg('flow.trigger.pullRequest');
    case 'commit':
      return t.branch ? msg('flow.trigger.commitBranch', { branch: t.branch }) : msg('flow.trigger.commit');
    case 'ci_failed':
      return t.workflow
        ? msg('flow.trigger.ciFailedWorkflow', { workflow: t.workflow })
        : t.branch
          ? msg('flow.trigger.ciFailedBranch', { branch: t.branch })
          : msg('flow.trigger.ciFailed');
  }
}

/** Next time a schedule trigger fires, or undefined. */
export function nextScheduled(t: FlowTrigger, from = new Date()): Date | undefined {
  if (t.type !== 'schedule') return undefined;
  return new Cron(t.cron, { paused: true }).nextRun(from) ?? undefined;
}

/** Which flow a new task of this level triggers: the strictest matching threshold wins. */
export function flowForLevel<T extends { flow: Pick<Flow, 'trigger'> }>(flows: T[], level: number): T | undefined {
  return flows
    .filter((f) => f.flow.trigger.type === 'task_level_gte' && level >= f.flow.trigger.level)
    .sort((a, b) => (b.flow.trigger as { level: number }).level - (a.flow.trigger as { level: number }).level)[0];
}
