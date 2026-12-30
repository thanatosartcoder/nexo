import { LIBRARY_SLUG_RE } from '@hub/shared';
import { Cron } from 'croner';
import { z } from 'zod';

/** SPEC §9.1 + Plan 2 Fase 6.2 (approval). */
export const ROLES = ['planner', 'investigator', 'implementer', 'reviewer', 'tester', 'docs', 'arena', 'approval', 'publish', 'custom'] as const;

/**
 * `onFail.goto` may name a role by its label. English labels are the role ids (ROLE_NAME_EN), and saved flows
 * may still use the old Spanish labels of the three roles whose label differed from the id.
 */
const LEGACY_GOTO_ROLE: Record<string, (typeof ROLES)[number]> = {
  investigador: 'investigator',
  aprobación: 'approval',
  aprobacion: 'approval',
  personalizado: 'custom',
};

/**
 * Validation messages below are `flow.issue.*` codes (Fase 18): parse.ts turns them into a coded `msg`
 * plus its English text, so the UI translates them.
 */

/** MCP servers a step may use. Only the Context Hub is wired today; filesystem is the CLI's own tools. */
export const MCP_SERVERS = ['context-hub', 'filesystem'] as const;

const tokens = z.number({ error: 'flow.issue.tokensNumber' }).int('flow.issue.integer').positive('flow.issue.positive');
const LibrarySlugSchema = z.string().regex(LIBRARY_SLUG_RE, 'flow.issue.slug');

export const OnFailSchema = z
  .object({
    /** Target step to jump back to: 1-based step number, role, or step name. */
    goto: z.union([z.number().int('flow.issue.stepNumber').min(1, 'flow.issue.stepNumberMin'), z.string().min(1, 'flow.issue.gotoMissing')]),
    /** Maximum number of retries (1–3). */
    max: z.number({ error: 'flow.issue.retriesMissing' }).int('flow.issue.integer').min(1, 'flow.issue.retriesMin').max(3, 'flow.issue.retriesMax').default(2),
  })
  .strict();

export const StepSchema = z
  .object({
    role: z.enum(ROLES, { error: 'flow.issue.unknownRole' }),
    /** Optional display name (useful for custom steps). */
    name: z.string().min(1).max(40).optional(),
    /** Optional only for approval steps (no agent runs). */
    model: z.string({ error: 'flow.issue.modelMissing' }).min(1, 'flow.issue.modelMissing').optional(),
    fallback: z.string().min(1).optional(),
    instructions: z.string().max(4000, 'flow.issue.maxChars').optional(),
    /** Optional reusable prompt slug from the prompt library. */
    prompt: LibrarySlugSchema.optional(),
    /** Optional reusable rule slugs from the rules library. */
    rules: z.array(LibrarySlugSchema).max(20, 'flow.issue.rulesPerStep').optional(),
    /** Approval only: prompt shown to the user before approving or asking for changes. */
    message: z.string().max(500, 'flow.issue.maxChars').optional(),
    mcp: z.array(z.enum(MCP_SERVERS, { error: 'flow.issue.unknownMcp' })).optional(),
    maxTokens: tokens.optional(),
    /** Arena only: 2–3 models in parallel (Fase 4). */
    models: z.array(z.string().min(1)).min(2, 'flow.issue.arenaModelsMin').max(3, 'flow.issue.arenaModelsMax').optional(),
    /** Retry loop on failure (Fase 6.3): jump back to an earlier step up to max times. */
    onFail: OnFailSchema.optional(),
    /** Supervised flows (Fase 26): always stop after this step for review. */
    pause: z.boolean({ error: 'flow.issue.pauseBoolean' }).optional(),
    /** Checks the app in a browser window the person logs in to first (Fase 27). */
    browser: z.boolean({ error: 'flow.issue.browserBoolean' }).optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.role !== 'approval' && !s.model?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['model'], message: 'flow.issue.modelMissing' });
    }
    if (s.role === 'custom' && !s.instructions?.trim() && !s.prompt?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'flow.issue.customNeedsInstructions' });
    }
    if (s.role === 'arena' && !s.models) {
      ctx.addIssue({ code: 'custom', path: ['models'], message: 'flow.issue.arenaModelsList' });
    }
    if (s.fallback && s.model && s.fallback === s.model) {
      ctx.addIssue({ code: 'custom', path: ['fallback'], message: 'flow.issue.fallbackSame' });
    }
    if (s.browser && s.role !== 'tester' && s.role !== 'custom') {
      ctx.addIssue({ code: 'custom', path: ['browser'], message: 'flow.issue.browserRole' });
    }
  });

export const ParallelStepSchema = z
  .object({
    parallel: z
      .array(StepSchema)
      .min(2, 'flow.issue.parallelMin')
      .max(3, 'flow.issue.parallelMax'),
    name: z.string().min(1).max(40).optional(),
    onFail: OnFailSchema.optional(),
  })
  .strict()
  .superRefine((g, ctx) => {
    g.parallel.forEach((s, j) => {
      if (s.role === 'arena' || s.role === 'approval' || s.role === 'publish') {
        ctx.addIssue({ code: 'custom', path: ['parallel', j, 'role'], message: 'flow.issue.parallelRole' });
      }
      if (s.onFail) {
        ctx.addIssue({ code: 'custom', path: ['parallel', j, 'onFail'], message: 'flow.issue.parallelOnFail' });
      }
      if (s.browser) {
        ctx.addIssue({ code: 'custom', path: ['parallel', j, 'browser'], message: 'flow.issue.parallelBrowser' });
      }
    });
  });

export const FlowStepItemSchema = z.union([StepSchema, ParallelStepSchema]);

export function isValidCron(expr: string): boolean {
  try {
    new Cron(expr, { paused: true }).stop();
    return true;
  } catch {
    return false;
  }
}

export const TriggerSchema = z.discriminatedUnion(
  'type',
  [
    z.object({ type: z.literal('manual') }).strict(),
    z
      .object({
        type: z.literal('task_level_gte'),
        level: z.number({ error: 'flow.issue.levelMissing' }).int().min(1, 'flow.issue.levelRange').max(5, 'flow.issue.levelRange'),
      })
      .strict(),
    z
      .object({
        type: z.literal('schedule'),
        cron: z.string({ error: 'flow.issue.cronMissing' }).refine(isValidCron, 'flow.issue.cronInvalid'),
        /** Title of the task the schedule creates. */
        task: z.string({ error: 'flow.issue.scheduleTaskMissing' }).min(3, 'flow.issue.scheduleTaskShort'),
      })
      .strict(),
    z
      .object({
        type: z.literal('pull_request'),
        /** Only PRs into this branch (e.g. main); any branch when missing. */
        base: z.string().min(1).optional(),
        /** Also draft PRs. Default false. */
        drafts: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('commit'),
        /** Branch to watch (defaults to current HEAD branch). */
        branch: z.string().min(1).optional(),
        /** Only commits touching at least one path matching these globs. */
        paths: z.array(z.string().min(1)).optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal('ci_failed'),
        /** Only failures of this workflow name (optional). */
        workflow: z.string().min(1).optional(),
        /** Only failures on this branch (optional). */
        branch: z.string().min(1).optional(),
      })
      .strict(),
  ],
  { error: 'flow.issue.unknownTrigger' },
);

export const FlowSchema = z
  .object({
    name: z.string({ error: 'flow.issue.nameMissing' }).min(2, 'flow.issue.nameShort').max(60, 'flow.issue.maxChars'),
    description: z.string().max(500).optional(),
    version: z.literal(1, { error: 'flow.issue.version' }).default(1),
    trigger: TriggerSchema.default({ type: 'manual' }),
    /** Optional reusable rule slugs applied to all steps in the flow. */
    rules: z.array(LibrarySlugSchema).max(20, 'flow.issue.rulesPerFlow').optional(),
    budget: z
      .object({
        tokens: tokens,
        /** At 100 %: pause, or switch the step to its fallback (SPEC §8.5). */
        onExceed: z.enum(['pause', 'fallback'], { error: 'flow.issue.onExceed' }).default('pause'),
      })
      .strict()
      .optional(),
    options: z
      .object({
        confirmProviderSwitch: z.boolean().default(true),
        saveDecisionsToHub: z.boolean().default(true),
        worktree: z.boolean().default(true),
        runTests: z.boolean().default(false),
      })
      .strict()
      .default({ confirmProviderSwitch: true, saveDecisionsToHub: true, worktree: true, runTests: false }),
    steps: z.array(FlowStepItemSchema).min(1, 'flow.issue.stepsMin').max(12, 'flow.issue.stepsMax'),
  })
  .strict()
  .superRefine((flow, ctx) => {
    flow.steps.forEach((step, i) => {
      if (!step.onFail) return;
      const target = resolveGoto(flow.steps, i, step.onFail.goto);
      if (target !== undefined) return;
      const ahead = resolveGoto(flow.steps, flow.steps.length, step.onFail.goto);
      ctx.addIssue({
        code: 'custom',
        path: ['steps', i, 'onFail', 'goto'],
        ...(ahead !== undefined || (typeof step.onFail.goto === 'number' && step.onFail.goto >= i + 1 && step.onFail.goto <= flow.steps.length)
          ? { message: 'flow.issue.gotoForward' }
          : { message: 'flow.issue.gotoUnknown', params: { target: String(step.onFail.goto) } }),
      });
    });
  });

export function isParallelStep(step: FlowStepItem | Record<string, any>): step is ParallelFlowStep {
  return !!step && typeof step === 'object' && Array.isArray((step as ParallelFlowStep).parallel);
}

/** Resolves an onFail.goto (1-based index, role, or step name) strictly to a step index < fromIndex. */
export function resolveGoto(steps: readonly ({ role?: string; name?: string; parallel?: readonly { role: string; name?: string }[] })[], fromIndex: number, goto: number | string): number | undefined {
  if (typeof goto === 'number') {
    const idx = goto - 1;
    return idx >= 0 && idx < fromIndex && idx < steps.length ? idx : undefined;
  }
  const needle = goto.trim().toLowerCase();
  if (!needle) return undefined;
  for (let j = Math.min(fromIndex, steps.length) - 1; j >= 0; j--) {
    const s = steps[j]!;
    if (s.name?.toLowerCase() === needle) return j;
    if (s.role) {
      const legacy = Object.hasOwn(LEGACY_GOTO_ROLE, needle) ? LEGACY_GOTO_ROLE[needle] : undefined;
      if (s.role.toLowerCase() === needle || s.role === legacy) return j;
    } else if (s.parallel && (needle === 'parallel' || needle === 'paralelo')) {
      return j;
    }
  }
  return undefined;
}

export type Flow = z.infer<typeof FlowSchema>;
export type FlowInput = z.input<typeof FlowSchema>;
export type FlowStep = z.infer<typeof StepSchema>;
export type ParallelFlowStep = z.infer<typeof ParallelStepSchema>;
export type FlowStepItem = z.infer<typeof FlowStepItemSchema>;
export type FlowStepOnFail = z.infer<typeof OnFailSchema>;
export type FlowRole = (typeof ROLES)[number];
export type FlowTrigger = z.infer<typeof TriggerSchema>;
