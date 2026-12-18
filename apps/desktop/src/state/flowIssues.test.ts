import { afterAll, describe, expect, it } from 'vitest';
import { msg, type FlowIssueView } from '@hub/shared';
import { issuePathLabel } from '@hub/workflows';
import { setLocale } from '../i18n';
import { flowIssueList } from './flowIssues';

const issues: FlowIssueView[] = [
  { path: 'pasos[1].modelo', pathKeys: ['steps', 0, 'model'], message: 'Raw English', msg: msg('flow.invalidStep', { detail: 'x' }) },
  { path: 'nombre', message: 'YAML parser text' },
];

describe('flowIssueList', () => {
  afterAll(async () => setLocale('es', { persist: false }));

  it('words each issue and its path in Spanish, joined by "; "', async () => {
    await setLocale('es', { persist: false });
    const text = flowIssueList(issues, issuePathLabel, 'es');
    const [first, second] = text.split('; ');
    expect(first!.startsWith('pasos[1].modelo: ')).toBe(true);
    expect(first).not.toContain('Invalid step');
    expect(second).toBe('nombre: YAML parser text');
  });

  it('words them in English', async () => {
    await setLocale('en', { persist: false });
    expect(flowIssueList(issues, issuePathLabel, 'en')).toBe('steps[1].model: Invalid step: x.; nombre: YAML parser text');
  });
});
