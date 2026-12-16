import { Cron } from 'croner';
import { ROLE_LABEL, isParallelStep, type Flow, type FlowRole, type FlowStep, type FlowStepItem, type FlowTrigger } from './schema';

/** What each role does; prepended to the step's own instructions. */
export const ROLE_GUIDE: Record<FlowRole, string> = {
  planner:
    'Eres el planner. No escribas código de producción. Lee el contexto del proyecto y entrega un plan concreto por archivos: qué cambia, en qué orden y cómo se verifica. Guarda las decisiones importantes con save_decision.',
  investigator:
    'Eres el investigador. No cambies código todavía. Reproduce el problema, localiza la causa raíz y explica la evidencia (archivos, líneas, comandos).',
  implementer:
    'Eres el implementer. Implementa el plan o la corrección con cambios mínimos y coherentes con el estilo del proyecto. No dejes trabajo a medias.',
  reviewer:
    'Eres el reviewer. Revisa los cambios del worktree (git diff) buscando errores, casos borde y problemas de seguridad. Corrige lo que esté claramente mal y explica el resto.',
  tester:
    'Eres el tester. Escribe o ajusta los tests que cubren el cambio, ejecútalos y corrige lo necesario hasta que pasen. Informa qué quedó cubierto.',
  docs: 'Eres el documentador. Actualiza la documentación afectada (README, comentarios, CONTEXT.md) de forma breve y precisa.',
  arena: 'Varios modelos resuelven el mismo paso en paralelo; el usuario elige el mejor resultado.',
  approval: 'Pausa el flujo hasta que el usuario apruebe o pida cambios. No consume tokens.',
  custom: 'Sigue las instrucciones de este paso.',
};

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

export function stepLabel(step: Pick<FlowStep, 'role' | 'name'> | FlowStepItem): string {
  if (isParallelStep(step)) return step.name ?? step.parallel.map((s) => stepLabel(s)).join(' + ');
  return step.name ?? ROLE_LABEL[step.role];
}

/** System instructions for one step (or one branch of a parallel step) of a flow. */
export function stepSystemPrompt(flow: Pick<Flow, 'name' | 'steps'>, index: number, branchIndex?: number): string {
  const item = flow.steps[index]!;
  const step = isParallelStep(item) ? item.parallel[branchIndex ?? 0]! : item;
  const lines = [
    `Flujo «${flow.name}» · paso ${index + 1}/${flow.steps.length} · ${stepLabel(step)}.`,
    ROLE_GUIDE[step.role],
  ];
  if (isParallelStep(item)) {
    const others = item.parallel
      .filter((_, j) => j !== (branchIndex ?? 0))
      .map((s) => stepLabel(s))
      .join(', ');
    lines.push(`Trabajas en paralelo con ${others} en un worktree aparte. Evita tocar archivos que no correspondan a tu rol para que la fusión sea limpia.`);
  }
  if (step.instructions?.trim()) lines.push(`Instrucciones del paso: ${step.instructions.trim()}`);
  if (item.onFail) {
    lines.push('Si este paso falla o no cumple los criterios, llama a report_step_result con { ok: false, reason } y guarda el detalle con write_handoff para que el flujo reintente.');
  }
  const next = flow.steps[index + 1];
  lines.push(
    next
      ? `Después sigue ${stepLabel(next)}: antes de terminar llama a write_handoff para que continúe sin perder contexto.`
      : 'Es el último paso: antes de terminar llama a write_handoff con el resumen final.',
  );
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

export function triggerLabel(t: FlowTrigger): string {
  switch (t.type) {
    case 'manual':
      return 'Manual';
    case 'task_level_gte':
      return `Tareas de nivel ${t.level}+`;
    case 'schedule':
      return `Programado · ${t.cron}`;
    case 'pull_request':
      return `Pull request${t.base ? ` hacia ${t.base}` : ''}`;
    case 'commit':
      return `Commit${t.branch ? ` en ${t.branch}` : ''}`;
    case 'ci_failed':
      return `CI falló${t.workflow ? ` · ${t.workflow}` : t.branch ? ` en ${t.branch}` : ''}`;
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
