import type { FlowRole } from '@hub/workflows';
import { t } from '../i18n';

/**
 * Light module on purpose: it must not import `@hub/workflows` values, `yaml` or the store,
 * otherwise every lazy chunk that shows a role name drags zod into the entry chunk.
 */
const ROLE_NAMES: readonly FlowRole[] = ['planner', 'investigator', 'implementer', 'reviewer', 'tester', 'docs', 'arena', 'approval', 'custom'];

const isRole = (role: string): role is FlowRole => (ROLE_NAMES as readonly string[]).includes(role);

/** Role name in the UI language (unknown roles show as written). */
export function roleName(role: string): string {
  return isRole(role) ? t(`roles.${role}`) : role;
}

/** What each role does, in the UI language. */
export function roleGuide(role: FlowRole): string {
  return t(`roles.guide.${role}`);
}
