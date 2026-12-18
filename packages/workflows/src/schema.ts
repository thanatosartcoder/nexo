import { LIBRARY_SLUG_RE } from '@hub/shared';
import { Cron } from 'croner';
import { z } from 'zod';

/** SPEC §9.1 + Plan 2 Fase 6.2 (approval). */
export const ROLES = ['planner', 'investigator', 'implementer', 'reviewer', 'tester', 'docs', 'arena', 'approval', 'custom'] as const;

export const ROLE_LABEL: Record<(typeof ROLES)[number], string> = {
  planner: 'Planner',
  investigator: 'Investigador',
  implementer: 'Implementer',
  reviewer: 'Reviewer',
  tester: 'Tester',
  docs: 'Docs',
  arena: 'Arena',
  approval: 'Aprobación',
  custom: 'Personalizado',
};

/** MCP servers a step may use. Only the Context Hub is wired today; filesystem is the CLI's own tools. */
export const MCP_SERVERS = ['context-hub', 'filesystem'] as const;

const tokens = z.number({ error: 'debe ser un número de tokens' }).int('debe ser un número entero').positive('debe ser mayor que 0');
const LibrarySlugSchema = z.string().regex(LIBRARY_SLUG_RE, 'usa minúsculas, números y guiones (ej. estilo-php)');

export const OnFailSchema = z
  .object({
    /** Target step to jump back to: 1-based step number, role, or step name. */
    goto: z.union([z.number().int('debe ser un número de paso').min(1, 'el número de paso empieza en 1'), z.string().min(1, 'falta el paso destino')]),
    /** Maximum number of retries (1–3). */
    max: z.number({ error: 'falta el máximo de reintentos (1–3)' }).int('debe ser un entero').min(1, 'mínimo 1 reintento').max(3, 'máximo 3 reintentos').default(2),
  })
  .strict();

export const StepSchema = z
  .object({
    role: z.enum(ROLES, { error: `rol desconocido; usa uno de: ${ROLES.join(', ')}` }),
    /** Optional display name (useful for custom steps). */
    name: z.string().min(1).max(40).optional(),
    /** Optional only for approval steps (no agent runs). */
    model: z.string({ error: 'falta el modelo' }).min(1, 'falta el modelo').optional(),
    fallback: z.string().min(1).optional(),
    instructions: z.string().max(4000, 'máximo 4000 caracteres').optional(),
    /** Optional reusable prompt slug from the prompt library. */
    prompt: LibrarySlugSchema.optional(),
    /** Optional reusable rule slugs from the rules library. */
    rules: z.array(LibrarySlugSchema).max(20, 'máximo 20 reglas por paso').optional(),
    /** Approval only: prompt shown to the user before approving or asking for changes. */
    message: z.string().max(500, 'máximo 500 caracteres').optional(),
    mcp: z.array(z.enum(MCP_SERVERS, { error: `servidor MCP desconocido; usa: ${MCP_SERVERS.join(', ')}` })).optional(),
    maxTokens: tokens.optional(),
    /** Arena only: 2–3 models in parallel (Fase 4). */
    models: z.array(z.string().min(1)).min(2, 'Arena necesita 2 o 3 modelos').max(3, 'Arena admite como máximo 3 modelos').optional(),
    /** Retry loop on failure (Fase 6.3): jump back to an earlier step up to max times. */
    onFail: OnFailSchema.optional(),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.role !== 'approval' && !s.model?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['model'], message: 'falta el modelo' });
    }
    if (s.role === 'custom' && !s.instructions?.trim() && !s.prompt?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['instructions'], message: 'un paso personalizado necesita instrucciones o un prompt' });
    }
    if (s.role === 'arena' && !s.models) {
      ctx.addIssue({ code: 'custom', path: ['models'], message: 'Arena necesita la lista de 2 o 3 modelos' });
    }
    if (s.fallback && s.model && s.fallback === s.model) {
      ctx.addIssue({ code: 'custom', path: ['fallback'], message: 'el respaldo es el mismo modelo del paso' });
    }
  });

export const ParallelStepSchema = z
  .object({
    parallel: z
      .array(StepSchema)
      .min(2, 'un grupo en paralelo necesita 2 o 3 pasos')
      .max(3, 'un grupo en paralelo admite como máximo 3 pasos'),
    name: z.string().min(1).max(40).optional(),
    onFail: OnFailSchema.optional(),
  })
  .strict()
  .superRefine((g, ctx) => {
    g.parallel.forEach((s, j) => {
      if (s.role === 'arena' || s.role === 'approval') {
        ctx.addIssue({ code: 'custom', path: ['parallel', j, 'role'], message: 'un paso en paralelo no puede ser arena ni aprobación' });
      }
      if (s.onFail) {
        ctx.addIssue({ code: 'custom', path: ['parallel', j, 'onFail'], message: 'pon onFail en el grupo paralelo, no en un subpaso' });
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
        level: z.number({ error: 'falta el nivel (1–5)' }).int().min(1, 'el nivel va de 1 a 5').max(5, 'el nivel va de 1 a 5'),
      })
      .strict(),
    z
      .object({
        type: z.literal('schedule'),
        cron: z.string({ error: 'falta la expresión cron' }).refine(isValidCron, 'expresión cron no válida (ej.: "0 7 * * 1-5")'),
        /** Title of the task the schedule creates. */
        task: z.string({ error: 'falta la tarea que se crea en cada ejecución' }).min(3, 'describe la tarea que se crea'),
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
  { error: 'disparador desconocido; usa manual, task_level_gte, schedule, pull_request, commit o ci_failed' },
);

export const FlowSchema = z
  .object({
    name: z.string({ error: 'falta el nombre' }).min(2, 'el nombre es muy corto').max(60, 'máximo 60 caracteres'),
    description: z.string().max(500).optional(),
    version: z.literal(1, { error: 'versión no soportada (usa 1)' }).default(1),
    trigger: TriggerSchema.default({ type: 'manual' }),
    /** Optional reusable rule slugs applied to all steps in the flow. */
    rules: z.array(LibrarySlugSchema).max(20, 'máximo 20 reglas por flujo').optional(),
    budget: z
      .object({
        tokens: tokens,
        /** At 100 %: pause, or switch the step to its fallback (SPEC §8.5). */
        onExceed: z.enum(['pause', 'fallback'], { error: 'usa pause o fallback' }).default('pause'),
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
    steps: z.array(FlowStepItemSchema).min(1, 'un flujo necesita al menos un paso').max(12, 'máximo 12 pasos'),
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
        message:
          ahead !== undefined || (typeof step.onFail.goto === 'number' && step.onFail.goto >= i + 1 && step.onFail.goto <= flow.steps.length)
            ? 'goto tiene que apuntar a un paso anterior'
            : `no existe un paso anterior llamado «${step.onFail.goto}»`,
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
      const label = ROLE_LABEL[s.role as (typeof ROLES)[number]]?.toLowerCase();
      if (s.role.toLowerCase() === needle || label === needle) return j;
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
