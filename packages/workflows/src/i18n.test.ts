import { MSG_EN, formatMessage } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { EXCLUSIVE_TEMPLATES, issuePathLabel, TEMPLATES, exclusiveTemplates, generatePrompt, parseFlowYaml, templates, triggerMsg, validateFlow } from './index';

const SPANISH = /[¿¡áéíóúñÁÉÍÓÚÑ]/;

describe('templates in the active language (Fase 18 §4.3)', () => {
  it('Spanish keeps today’s templates exactly', () => {
    expect(templates('es')).toBe(TEMPLATES);
    expect(templates()).toBe(TEMPLATES);
    expect(exclusiveTemplates('es')).toBe(EXCLUSIVE_TEMPLATES);
    expect(TEMPLATES['bugfix-rapido']!.name).toBe('Bugfix rápido');
  });

  it('English has the same slugs, steps and models with no Spanish text', () => {
    const en = { ...templates('en'), ...exclusiveTemplates('en') };
    const es = { ...TEMPLATES, ...EXCLUSIVE_TEMPLATES };
    expect(Object.keys(en)).toEqual(Object.keys(es));
    for (const [slug, t] of Object.entries(en)) {
      expect(JSON.stringify(t)).not.toMatch(SPANISH);
      expect(JSON.stringify(t)).not.toMatch(/Revisión|Feature completa|Refactor seguro/);
      const steps = (t as { steps: Record<string, unknown>[] }).steps;
      const esSteps = (es[slug] as { steps: Record<string, unknown>[] }).steps;
      expect(steps.map((s) => [s.role, s.model, s.fallback])).toEqual(esSteps.map((s) => [s.role, s.model, s.fallback]));
      expect(validateFlow(t).ok).toBe(true);
    }
    expect(templates('en')['revision-cruzada-pr']!.name).toBe('Cross-provider PR review');
  });
});

describe('flow generator prompt (agent text in English)', () => {
  const models = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon' }];

  it('is English and asks for names in the UI language', () => {
    const es = generatePrompt('Arreglar el login', models, 'es');
    const en = generatePrompt('Fix the login', models, 'en');
    // Only the person's description (and the Spanish example template) may carry Spanish.
    expect(es.replace('Arreglar el login', '').split('Example of a valid flow:')[0]).not.toMatch(SPANISH);
    expect(es).toMatch(/Short name in Spanish\. Write the description, the schedule task title and the brief step instructions in Spanish\./);
    expect(en).toMatch(/Short name in English\. Write the description, the schedule task title and the brief step instructions in English\./);
    expect(en).toMatch(/name: Full feature/);
    expect(en).not.toMatch(SPANISH);
    expect(es).toMatch(/User description: Arreglar el login$/);
  });
});

describe('coded validation and trigger messages', () => {
  it('trigger summaries carry a code and the English text', () => {
    const m = triggerMsg({ type: 'task_level_gte', level: 4 });
    expect(m).toEqual({ code: 'flow.trigger.level', params: { level: 4 }, message: 'Level 4+ tasks' });
    expect(triggerMsg({ type: 'ci_failed', branch: 'main' }).code).toBe('flow.trigger.ciFailedBranch');
    expect(triggerMsg({ type: 'manual' }).message).toBe('Manual');
  });

  it('issues carry flow.issue.* codes whose message is the formatted English template', () => {
    const r = parseFlowYaml(`name: X\nsteps:\n  - role: planner\n    model: a\n  - role: implementer\n    model: b\n    instructions: "${'x'.repeat(4001)}"\n    onFail: { goto: nadie, max: 2 }\n`);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const byCode = new Map(r.issues.map((i) => [i.msg?.code, i]));
    const tooLong = byCode.get('flow.issue.maxChars');
    expect(tooLong?.msg?.params?.max).toBe(4000);
    expect(tooLong?.message).toBe('at most 4000 characters');
    for (const i of r.issues) {
      if (!i.msg) continue;
      expect(i.message).toBe(formatMessage(MSG_EN[i.msg.code], i.msg.params));
    }
  });

  it('an unknown goto target is a coded issue with the target as data', () => {
    const r = validateFlow({
      name: 'Reintentos',
      steps: [
        { role: 'planner', model: 'a' },
        { role: 'implementer', model: 'b', onFail: { goto: 'nadie', max: 2 } },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues[0]!.msg).toEqual({
      code: 'flow.issue.gotoUnknown',
      params: expect.objectContaining({ target: 'nadie' }),
      message: 'there is no earlier step called “nadie”',
    });
  });
});

describe('issue path labels (Fase 18)', () => {
  it('keeps the Spanish path for matching and adds keys to label it in either language', () => {
    const r = parseFlowYaml('name: Flujo\nsteps:\n  - role: implementer\n    model: gemini-4-neon\n  - role: nope\n    model: gemini-4-neon\n');
    expect(r.ok).toBe(false);
    const issue = (r as { issues: import('./parse').FlowIssue[] }).issues[0]!;
    expect(issue.path).toBe('pasos[2].rol');
    expect(issue.pathKeys).toEqual(['steps', 1, 'role']);
    expect(issuePathLabel(issue, 'es')).toBe('pasos[2].rol');
    expect(issuePathLabel(issue, 'en')).toBe('steps[2].role');
    expect(issuePathLabel({ path: 'yaml' }, 'en')).toBe('yaml');
    expect(issuePathLabel({ path: 'flujo', pathKeys: [] }, 'en')).toBe('flow');
  });
});
