import type { FlowIssueView } from '@hub/shared';
import { describeMsg } from '../i18n';

type PathLabel = (issue: Pick<FlowIssueView, 'path' | 'pathKeys'>, locale: 'es' | 'en') => string;

/**
 * Flow issues as one line in the UI language: `path: message`, joined by "; ".
 * The path labeller comes from `@hub/workflows` (passed in so this module stays free of zod).
 */
export function flowIssueList(issues: readonly FlowIssueView[], pathLabel: PathLabel, locale: 'es' | 'en'): string {
  return issues.map((i) => `${pathLabel(i, locale)}: ${describeMsg(i.msg, i.message)}`).join('; ');
}
