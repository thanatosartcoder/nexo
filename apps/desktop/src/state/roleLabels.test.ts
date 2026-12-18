import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { stepLabel } from './roleLabels';

describe('stepLabel', () => {
  beforeEach(async () => setLocale('es', { persist: false }));

  it("names an unnamed live step from its role id, not the engine's English label", async () => {
    const live = { role: 'investigator', label: 'Investigator' };
    expect(stepLabel(live)).toBe('Investigador'); // i18n-ignore: expected Spanish dictionary text
    await setLocale('en', { persist: false });
    expect(stepLabel(live)).toBe('Investigator');
  });

  it('keeps a named step as written and joins unnamed parallel branches', () => {
    expect(stepLabel({ role: 'reviewer', name: 'Revisión final' })).toBe('Revisión final'); // i18n-ignore: user data
    expect(stepLabel({ role: 'parallel', branches: [{ role: 'tester' }, { role: 'approval' }] })).toBe('Tester + Aprobación'); // i18n-ignore: expected Spanish dictionary text
  });
});
