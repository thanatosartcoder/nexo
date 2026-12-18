import type { FlowRole } from '@hub/workflows';
import { t } from '../i18n';

/**
 * Light module on purpose: it must not import `@hub/workflows` values, `yaml` or the store,
 * otherwise every lazy chunk that shows a role name drags zod into the entry chunk.
 * `satisfies` makes a role added to ROLES fail typecheck until it is listed here.
 */
const ROLE_SET = {
  planner: true,
  investigator: true,
  implementer: true,
  reviewer: true,
  tester: true,
  docs: true,
  arena: true,
  approval: true,
  custom: true,
} satisfies Record<FlowRole, true>;

/** Roles a rule can be limited to; approval steps never run an agent. */
export const RULE_ROLES = (Object.keys(ROLE_SET) as FlowRole[]).filter((r) => r !== 'approval');

const isRole = (role: string): role is FlowRole => Object.hasOwn(ROLE_SET, role);

/** Role name in the UI language (unknown roles show as written). */
export function roleName(role: string): string {
  return isRole(role) ? t(`roles.${role}`) : role;
}

/** What each role does, in the UI language. */
export function roleGuide(role: FlowRole): string {
  return t(`roles.guide.${role}`);
}

interface StepLike {
  role?: string;
  name?: string;
  parallel?: StepLike[];
  branches?: StepLike[];
}

/**
 * `step.name`, else the role in the UI language; an unnamed parallel group joins its branches with " + ".
 * Use it instead of the engine's `label` (English) for draft steps and live workflow steps alike.
 */
export function stepLabel(step: StepLike): string {
  if (step.name) return step.name;
  const group = step.parallel ?? step.branches;
  if (group) return group.map(stepLabel).join(' + ');
  if (step.role === 'parallel') return t('canvas.parallel');
  return roleName(String(step.role ?? ''));
}
