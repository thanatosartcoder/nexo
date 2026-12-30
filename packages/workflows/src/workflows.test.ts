import { describe, expect, it } from 'vitest';
import {
  EXCLUSIVE_TEMPLATES,
  TEMPLATES,
  budgetLevel,
  resolveGoto,
  stepLabel,
  estimateFlow,
  extractFlowObject,
  flowForLevel,
  flowToYaml,
  nextCopyName,
  nextScheduled,
  parseFlowYaml,
  replaceFlowModel,
  slugify,
  stepSystemPrompt,
  validateFlow,
  validateImportYaml,
  type Flow,
} from './index';

const SPEC_EXAMPLE = `name: Feature completa
version: 1
trigger:
  type: task_level_gte      # manual | task_level_gte | pull_request | schedule
  level: 4
  # cron: "0 7 * * *"       # si type = schedule
budget:
  tokens: 400000
options:
  confirmProviderSwitch: true
  saveDecisionsToHub: true
  worktree: true
steps:
  - role: planner
    model: gemini-4-carbon
    fallback: claude-opus-5-5
    instructions: Lee el contexto y propone un plan por archivos.
    mcp: [context-hub, filesystem]
  - role: implementer
    model: gemini-4-neon
    fallback: claude-sonnet-5-5
    maxTokens: 200000
  - role: reviewer
    model: claude-sonnet-5-5   # revisa otro proveedor a propósito
  - role: tester
    model: gemini-4-hydrogen
`;

const KNOWN = new Set(['gemini-4-carbon', 'gemini-4-neon', 'gemini-4-hydrogen', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);

describe('parseFlowYaml', () => {
  it('accepts the SPEC §9.1 example verbatim', () => {
    const r = parseFlowYaml(SPEC_EXAMPLE, KNOWN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.flow.trigger).toEqual({ type: 'task_level_gte', level: 4 });
    expect(r.flow.budget).toEqual({ tokens: 400_000, onExceed: 'pause' });
    expect(r.flow.steps).toHaveLength(4);
    expect(r.warnings).toEqual([]);
  });

  it('reports readable errors with the YAML line', () => {
    const bad = SPEC_EXAMPLE.replace('role: reviewer', 'role: revisor').replace('maxTokens: 200000', 'maxTokens: -5');
    const r = parseFlowYaml(bad);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const role = r.issues.find((i) => i.path === 'pasos[3].rol');
    expect(role?.message).toMatch(/^unknown role; use one of: planner, investigator/);
    expect(role?.msg?.code).toBe('flow.issue.unknownRole');
    expect(role?.line).toBe(23);
    expect(r.issues.find((i) => i.path === 'pasos[2].maxTokens')?.msg?.code).toBe('flow.issue.positive');
  });

  it('reports YAML syntax errors with their line', () => {
    const r = parseFlowYaml('name: X\nsteps:\n  - role: planner\n   model: a\n');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues[0]!.line).toBeGreaterThan(0);
  });

  it('flags unknown fields, missing fields and bad cron', () => {
    const r = parseFlowYaml('name: X\ntrigger: { type: schedule, cron: "cada lunes" }\nfoo: 1\nsteps:\n  - role: custom\n    model: gemini-4-neon\n');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const msgs = r.issues.map((i) => `${i.path}: ${i.message}`).join('\n');
    expect(msgs).toMatch(/unknown field: foo/);
    expect(msgs).toMatch(/invalid cron expression/);
    expect(msgs).toMatch(/disparador.task/);
    expect(msgs).toMatch(/pasos\[1\]\.instrucciones: a custom step needs instructions/);
    expect(r.issues.map((i) => i.msg?.code)).toEqual(expect.arrayContaining(['flow.issue.unknownField', 'flow.issue.cronInvalid', 'flow.issue.customNeedsInstructions']));
    for (const i of r.issues) expect(i.message).not.toMatch(/[¿¡áéíóúñ]/);
  });

  it('warns (does not fail) on models missing from the catalog', () => {
    const r = parseFlowYaml(SPEC_EXAMPLE.replace('gemini-4-hydrogen', 'gemini-4-argon'), KNOWN);
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.warnings).toEqual([
        {
          path: 'pasos[4].modelo',
          pathKeys: ['steps', 3, 'model'],
          message: 'model not available: gemini-4-argon',
          msg: { code: 'flow.issue.modelUnavailable', params: { model: 'gemini-4-argon' }, message: 'model not available: gemini-4-argon' },
        },
      ]);
  });
});

describe('flowToYaml', () => {
  it('templates leave room for their own level-3 estimate', () => {
    for (const t of [...Object.values(TEMPLATES), ...Object.values(EXCLUSIVE_TEMPLATES)]) {
      const r = validateFlow(t);
      if (r.ok && r.flow.budget) expect(estimateFlow(r.flow).total, r.flow.name).toBeLessThanOrEqual(r.flow.budget.tokens * 0.8);
    }
  });

  it('round-trips every template and drops defaults', () => {
    for (const t of Object.values(TEMPLATES)) {
      const yaml = flowToYaml(t);
      expect(yaml).not.toMatch(/options:|onExceed/);
      const r = parseFlowYaml(yaml, KNOWN);
      expect(r.ok && r.warnings).toEqual([]);
      if (r.ok) expect(flowToYaml(r.flow)).toBe(yaml);
    }
  });

  it('accepts pause on a step and keeps it through YAML', () => {
    const yaml = `name: Pausa\nversion: 1\ntrigger: { type: manual }\nsteps:\n  - role: planner\n    model: claude-opus-5-5\n    pause: true\n  - role: implementer\n    model: claude-sonnet-5-5\n`;
    const r = parseFlowYaml(yaml, KNOWN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.flow.steps[0] as { pause?: boolean }).pause).toBe(true);
    expect(flowToYaml(r.flow)).toContain('pause: true');
  });

  it('does not write pause: false', () => {
    const r = parseFlowYaml(`name: Pausa\nversion: 1\ntrigger: { type: manual }\nsteps:\n  - role: planner\n    model: claude-opus-5-5\n    pause: false\n`, KNOWN);
    expect(r.ok).toBe(true);
    if (r.ok) expect(flowToYaml(r.flow)).not.toContain('pause');
  });

  it('rejects a non-boolean pause', () => {
    const r = parseFlowYaml(`name: Pausa\nversion: 1\ntrigger: { type: manual }\nsteps:\n  - role: planner\n    model: claude-opus-5-5\n    pause: "yes"\n`, KNOWN);
    expect(r.ok).toBe(false);
  });

  it('keeps non-default options and fallback budgets', () => {
    const yaml = flowToYaml({ ...TEMPLATES['bugfix-rapido']!, budget: { tokens: 1000, onExceed: 'fallback' }, options: { worktree: false } });
    expect(yaml).toMatch(/onExceed: fallback/);
    expect(yaml).toMatch(/worktree: false/);
  });
});

describe('planning helpers', () => {
  const flow = validateFlow(TEMPLATES['feature-completa']).ok ? (validateFlow(TEMPLATES['feature-completa']) as { flow: Flow }).flow : undefined!;

  it('estimates tokens per step, scaled by level and capped by maxTokens', () => {
    const l3 = estimateFlow(flow, 3);
    expect(l3.steps).toEqual([40_000, 150_000, 50_000, 60_000]);
    const l5 = estimateFlow(flow, 5);
    expect(l5.steps[1]).toBe(200_000); // 450k capped by maxTokens
    expect(estimateFlow(flow, 1).total).toBeLessThan(l3.total);
  });

  it('builds step instructions that ask for a handoff', () => {
    const p = stepSystemPrompt(flow, 1);
    expect(p).toMatch(/step 2\/4 · Implementer/);
    expect(p).toMatch(/Next comes Reviewer/);
    expect(stepSystemPrompt(flow, 3)).toMatch(/last step/);
  });

  it('budget levels: alert at 80 %, act at 100 %', () => {
    expect(budgetLevel(79, 100)).toBe('ok');
    expect(budgetLevel(80, 100)).toBe('warn');
    expect(budgetLevel(100, 100)).toBe('exceeded');
    expect(budgetLevel(1e9, undefined)).toBe('ok');
  });

  it('level trigger: the strictest matching threshold wins', () => {
    const mk = (level: number) => ({ slug: `n${level}`, flow: { trigger: { type: 'task_level_gte' as const, level } } });
    const flows = [mk(3), mk(4), { slug: 'm', flow: { trigger: { type: 'manual' as const } } }];
    expect(flowForLevel(flows, 2)).toBeUndefined();
    expect(flowForLevel(flows, 3)?.slug).toBe('n3');
    expect(flowForLevel(flows, 5)?.slug).toBe('n4');
  });

  it('schedule: next run from cron', () => {
    const next = nextScheduled({ type: 'schedule', cron: '0 7 * * *', task: 'Revisar dependencias' }, new Date('2026-12-14T08:00:00'));
    expect(next?.getDate()).toBe(15);
    expect(next?.getHours()).toBe(7);
  });

  it('slugify and generation output extraction', () => {
    expect(slugify('Revisión cruzada de PR')).toBe('revision-cruzada-de-pr');
    expect(extractFlowObject('Aquí tienes:\n{"name":"X","steps":[]}\nlisto')).toEqual({ name: 'X', steps: [] });
    expect(extractFlowObject('nada')).toBeUndefined();
  });

  it('6.5: import validation flags unknown models as errors and nextCopyName creates slug-2', () => {
    const bad = SPEC_EXAMPLE.replace('gemini-4-hydrogen', 'modelo-inexistente');
    const r = validateImportYaml(bad, KNOWN);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.unknownModels).toEqual(['modelo-inexistente']);
    expect(r.issues[0]!.message).toMatch(/model not available: modelo-inexistente/);

    const fixed = replaceFlowModel(r.flow!, 'modelo-inexistente', 'gemini-4-hydrogen');
    const ok = validateImportYaml(flowToYaml(fixed), KNOWN);
    expect(ok.ok).toBe(true);

    const existing = new Set(['feature-completa']);
    expect(nextCopyName('Feature completa', existing)).toEqual({ name: 'Feature completa 2', slug: 'feature-completa-2' });
    existing.add('feature-completa-2');
    expect(nextCopyName('Feature completa', existing)).toEqual({ name: 'Feature completa 3', slug: 'feature-completa-3' });
  });

  it('6.3: validates onFail.goto strictly points to an earlier step', () => {
    const valid = parseFlowYaml(
      `name: Con reintento
steps:
  - role: implementer
    model: gemini-4-neon
  - role: tester
    model: gemini-4-hydrogen
    onFail:
      goto: implementer
      max: 2
`,
      KNOWN,
    );
    expect(valid.ok).toBe(true);

    const forward = parseFlowYaml(
      `name: Salto adelante
steps:
  - role: implementer
    model: gemini-4-neon
    onFail:
      goto: tester
      max: 2
  - role: tester
    model: gemini-4-hydrogen
`,
      KNOWN,
    );
    expect(forward.ok).toBe(false);
    if (!forward.ok) expect(forward.issues.some((i) => i.msg?.code === 'flow.issue.gotoForward')).toBe(true);
  });

  it('6.4: validates parallel step groups (2–3 branches) and sums their token estimate', () => {
    const r = parseFlowYaml(
      `name: Paralelo
steps:
  - role: implementer
    model: gemini-4-neon
  - parallel:
      - role: docs
        model: gemini-4-hydrogen
      - role: tester
        model: claude-haiku-5-5
`,
      KNOWN,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.flow.steps).toHaveLength(2);
    expect(estimateFlow(r.flow, 3).steps[1]).toBe(85_000); // 25k docs + 60k tester

    const single = parseFlowYaml(
      `name: Uno solo
steps:
  - parallel:
      - role: docs
        model: gemini-4-hydrogen
`,
      KNOWN,
    );
    expect(single.ok).toBe(false);
  });
});

describe('prompts and rules references', () => {
  it('parses and round-trips flow rules, step prompt, and step rules', () => {
    const yaml = `name: Flujo con librería
rules:
  - estilo-php
  - convenciones-git
steps:
  - role: custom
    name: Revisor de estilo
    model: claude-sonnet-5-5
    prompt: revisar-estilo-php
    rules:
      - sin-any
  - role: implementer
    model: gemini-4-neon
    instructions: Aplica los cambios mínimos.
`;
    const r = parseFlowYaml(yaml, KNOWN);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.flow.rules).toEqual(['estilo-php', 'convenciones-git']);
    expect(r.flow.steps[0]).toMatchObject({
      role: 'custom',
      prompt: 'revisar-estilo-php',
      rules: ['sin-any'],
    });

    const exported = flowToYaml(r.flow);
    expect(exported).toMatch(/^rules:\n  - estilo-php\n  - convenciones-git/m);
    expect(exported).toMatch(/prompt: revisar-estilo-php/);

    const roundTripped = parseFlowYaml(exported, KNOWN);
    expect(roundTripped.ok).toBe(true);
    if (!roundTripped.ok) return;
    expect(flowToYaml(roundTripped.flow)).toBe(exported);
  });

  it('omits empty top-level rules when serializing to YAML', () => {
    const yaml = flowToYaml({
      name: 'Sin reglas',
      rules: [],
      steps: [{ role: 'implementer', model: 'gemini-4-neon', instructions: 'Hazlo.' }],
    });
    expect(yaml).not.toMatch(/^rules:/m);
  });

  it('rejects a custom step when both instructions and prompt are missing', () => {
    const r = parseFlowYaml(
      `name: Custom vacío
steps:
  - role: custom
    model: gemini-4-neon
    rules:
      - estilo-php
`,
      KNOWN,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toContainEqual(
      expect.objectContaining({
        path: 'pasos[1].instrucciones',
        message: 'a custom step needs instructions or a prompt',
      }),
    );
  });

  it('rejects invalid slugs in flow.rules, step.prompt, and step.rules with Spanish paths', () => {
    const r = parseFlowYaml(
      `name: Slugs inválidos
rules:
  - Slug_Malo
steps:
  - role: custom
    model: gemini-4-neon
    prompt: Mayusculas
    rules:
      - con espacios
`,
      KNOWN,
    );
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.issues.map((i) => i.path);
    expect(paths).toContain('reglas[1]');
    expect(paths).toContain('pasos[1].prompt');
    expect(paths).toContain('pasos[1].reglas[1]');
    for (const issue of r.issues) {
      expect(issue.msg?.code).toBe('flow.issue.slug');
    }
  });

  it('rejects more than 20 rules on a flow or step', () => {
    const twentyOne = Array.from({ length: 21 }, (_, idx) => `regla-${idx + 1}`);
    const r = validateFlow({
      name: 'Demasiadas reglas',
      rules: twentyOne,
      steps: [
        {
          role: 'implementer',
          model: 'gemini-4-neon',
          rules: twentyOne,
        },
      ],
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toContainEqual(
      expect.objectContaining({
        path: 'reglas',
        message: 'at most 20 rules per flow',
      }),
    );
    expect(r.issues).toContainEqual(
      expect.objectContaining({
        path: 'pasos[1].reglas',
        message: 'at most 20 rules per step',
      }),
    );
  });
});

describe('onFail goto by role name', () => {
  const steps = [{ role: 'investigator' }, { role: 'approval' }, { role: 'custom' }, { role: 'implementer' }];
  it.each([
    ['investigator', 0],
    ['Investigator', 0],
    ['Investigador', 0], // i18n-ignore: legacy Spanish label kept in saved flows
    ['Approval', 1],
    ['Aprobación', 1], // i18n-ignore: legacy Spanish label kept in saved flows
    ['Personalizado', 2], // i18n-ignore: legacy Spanish label kept in saved flows
    ['Custom', 2],
  ])('resolves %s', (goto, index) => {
    expect(resolveGoto(steps, 3, goto)).toBe(index);
  });
  it('labels unnamed steps with the English role name', () => {
    expect(stepLabel({ role: 'investigator' })).toBe('Investigator');
    expect(stepLabel({ role: 'approval' })).toBe('Approval');
  });
});

describe('browser steps (Fase 27)', () => {
  const yaml = (steps: string) => `name: Web\nversion: 1\ntrigger: { type: manual }\nsteps:\n${steps}`;
  const issues = (steps: string) => {
    const r = parseFlowYaml(yaml(steps));
    return r.ok ? [] : r.issues.map((i) => i.msg?.code);
  };
  it('keeps browser: true through YAML and drops false', () => {
    const on = parseFlowYaml(yaml('  - { role: tester, model: m, browser: true }\n'));
    expect(on.ok && flowToYaml(on.flow)).toContain('browser: true');
    const off = parseFlowYaml(yaml('  - { role: tester, model: m, browser: false }\n'));
    expect(off.ok && flowToYaml(off.flow)).not.toContain('browser');
  });
  it('accepts it in tester and custom steps only, never in parallel', () => {
    expect(issues('  - { role: custom, model: m, instructions: Check it, browser: true }\n')).toEqual([]);
    expect(issues('  - { role: implementer, model: m, browser: true }\n')).toContain('flow.issue.browserRole');
    expect(issues('  - parallel:\n      - { role: tester, model: m, browser: true }\n      - { role: docs, model: m }\n')).toContain('flow.issue.parallelBrowser');
  });
  it('tells the tester to report instead of writing tests', () => {
    const r = parseFlowYaml(yaml('  - { role: tester, model: m, browser: true }\n'));
    const prompt = r.ok ? stepSystemPrompt(r.flow, 0) : '';
    expect(prompt).toContain('write_browser_report');
    expect(prompt).toContain('browser_snapshot');
    // A site missing from the allowed list is not a fault of the change.
    expect(prompt).toMatch(/another site did not load[^\n]*blocked[^\n]*name/);
    expect(prompt).not.toContain('Write or adjust the tests');
  });
  it('adds the browser guide to a custom step’s own guide', () => {
    const r = parseFlowYaml(yaml('  - { role: custom, model: m, instructions: Check it, browser: true }\n'));
    const prompt = r.ok ? stepSystemPrompt(r.flow, 0) : '';
    expect(prompt).toContain('Follow the instructions of this step.');
    expect(prompt).toContain('write_browser_report');
  });
});

describe('publish step', () => {
  it('publish is an agent step that cannot run in parallel', () => {
    const base = { name: 'Ship', trigger: { type: 'manual' } };
    const ok = { role: 'publish', model: 'claude-haiku-5-5' };
    expect(validateFlow({ ...base, steps: [ok] }).ok).toBe(true);
    expect(validateFlow({ ...base, steps: [{ role: 'publish' }] }).ok).toBe(false);
    expect(validateFlow({ ...base, steps: [{ parallel: [ok, { role: 'docs', model: 'claude-haiku-5-5' }] }] }).ok).toBe(false);
  });
});
