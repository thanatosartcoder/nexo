import { t } from '../i18n';
import type { MessageKey } from '../i18n';

export function roleLabel(role: string): string {
  const map: Record<string, MessageKey> = {
    planner: 'city.rolePlanner',
    investigator: 'city.roleInvestigator',
    implementer: 'city.roleImplementer',
    reviewer: 'city.roleReviewer',
    tester: 'city.roleTester',
    docs: 'city.roleDocs',
    arena: 'city.roleArena',
    approval: 'city.roleApproval',
    publish: 'city.rolePublish',
    parallel: 'city.roleParallel',
    custom: 'city.roleCustom',
  };
  const key = map[role];
  return key ? t(key) : role;
}
