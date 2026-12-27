import { describe, expect, it } from 'vitest';
import type { ModelRef } from '@hub/shared';
import {
  DEFAULT_TABLE,
  chainFor,
  classifyPrompt,
  classifyHeuristic,
  forecast,
  hourlyRate,
  parseClassification,
  project,
  pick,
  providerOf,
  shortReason,
  type StepState,
} from './index';

const H = 3_600_000;
const ref = (model: string): ModelRef => ({ provider: model.startsWith('gemini') ? 'gemini' : 'claude', model, label: model });

describe('classifyHeuristic', () => {
  it('scores keywords, critical modules, files and size', () => {
    expect(classifyHeuristic({ title: 'Renombrar la variable usr a usuario' }).level).toBe(1);
    expect(classifyHeuristic({ title: 'Agregar tests al formateador de fechas' }).level).toBe(2);
    expect(classifyHeuristic({ title: 'Exportar reportes a CSV' })).toMatchObject({
      level: 3,
      reasons: ['regular feature'],
      reasonMsgs: [{ code: 'router.reason.regular', message: 'regular feature' }],
    });
    expect(classifyHeuristic({ title: 'Refactorizar el servicio de notificaciones' }).level).toBe(4);
    const pay = classifyHeuristic({ title: 'Migrar la autenticación a JWT en pagos' });
    expect(pay.level).toBe(5);
    expect(pay.reasons).toContain('touches critical modules (pagos)');
    expect(pay.reasonMsgs).toContainEqual({ code: 'router.reason.critical', params: { modules: 'pagos' }, message: 'touches critical modules (pagos)' });
    const many = classifyHeuristic({ title: 'Ajustar a.ts', description: 'src/a/b.ts src/a/c.ts src/a/d.ts src/a/e.ts src/a/f.ts src/a/g.ts' });
    expect(many.level).toBe(3);
    expect(many.reasons).toContain('mentions 6 files');
    expect(many.reasonMsgs?.map((m) => m.code)).toEqual(['router.reason.scoped', 'router.reason.files']);
  });

  it('ignores accents and respects configured critical modules', () => {
    expect(classifyHeuristic({ title: 'MIGRACIÓN de la base' }).level).toBe(4);
    expect(classifyHeuristic({ title: 'Ajustar estilos de facturas', criticalModules: ['facturas'] }).level).toBe(3);
  });

  it('caps the level at 5 and estimates tokens', () => {
    const c = classifyHeuristic({ title: 'Reescribir auth desde cero', description: 'x'.repeat(1300) });
    expect(c.level).toBe(5);
    expect(c.estimatedTokens).toBe(350_000);
  });
});

describe('parseClassification', () => {
  it('accepts objects and JSON inside prose (agy)', () => {
    expect(parseClassification({ level: 4, reasons: ['a', 'b', 'c', 'd'], estimatedTokens: 120000 })).toEqual({
      level: 4,
      reasons: ['a', 'b', 'c'],
      estimatedTokens: 120000,
      source: 'llm',
    });
    const prose = '```json\n{"complexity": 4}\n```\n{"estimatedTokens":100,"level":4.4,"reasons":["x"]}\n';
    expect(parseClassification(prose)).toEqual({ level: 4, reasons: ['x'], estimatedTokens: 180_000, source: 'llm' });
    expect(parseClassification('sin json')).toBeUndefined();
    expect(parseClassification({ level: 'alto' })).toBeUndefined();
  });
});

describe('hourlyRate / project', () => {
  const now = 10 * H;
  it('measures the slope of the last hour only', () => {
    const samples = [
      { at: now - 3 * H, usedPct: 0 },
      { at: now - H, usedPct: 40 },
      { at: now - 0.5 * H, usedPct: 50 },
      { at: now, usedPct: 60 },
    ];
    expect(hourlyRate(samples, now)).toBeCloseTo(20);
    expect(hourlyRate([{ at: now - 60_000, usedPct: 1 }, { at: now, usedPct: 9 }], now)).toBe(0);
  });

  it('measures after a reset inside the hour', () => {
    const samples = [
      { at: now - H, usedPct: 90 },
      { at: now - 0.5 * H, usedPct: 2 },
      { at: now, usedPct: 12 },
    ];
    expect(hourlyRate(samples, now)).toBeCloseTo(20);
  });

  it('finds when the window runs out and scales with effort', () => {
    const samples = [{ at: now - H, usedPct: 40 }, { at: now, usedPct: 60 }];
    const p = project({ usedPct: 60, resetsAt: now + 3 * H, now, samples });
    // 40 % left at 20 %/h → 2 h, reset in 3 h → 60 min before.
    expect(p.minutesBeforeReset).toBe(60);
    expect(p.pctAtReset).toBeCloseTo(120);
    const low = project({ usedPct: 60, resetsAt: now + 3 * H, now, samples, effort: 'low' });
    expect(low.ratePerHour).toBeCloseTo(12);
    expect(low.minutesBeforeReset).toBeUndefined();
  });

  it('checks whether the task fits', () => {
    expect(project({ usedPct: 80, now, samples: [], taskPct: 15 }).taskFits).toBe(true);
    expect(project({ usedPct: 80, now, samples: [], taskPct: 15, effort: 'high' }).taskFits).toBe(false);
  });
});

describe('forecast', () => {
  const now = 10 * H;
  it('writes the SPEC §8.4 messages', () => {
    const samples = [{ at: now - H, usedPct: 70 }, { at: now, usedPct: 82 }];
    const f = forecast('5h', { usedPct: 82, resetsAt: now + 2 * H, now, samples, effort: 'high' }, 'Opus');
    // 18 %/h at high effort → 100 % in 1 h; reset in 2 h.
    expect(f[0]).toEqual({
      text: 'Session · runs out 1 h before the reset',
      tone: 'warn',
      msg: { code: 'quota.forecast.runsOut', params: { window: '5h', duration: '1 h' }, message: 'Session · runs out 1 h before the reset' },
    });
    expect(f[1]).toMatchObject({ text: 'At low effort, Opus would last past the reset.', tone: 'ok', msg: { code: 'quota.forecast.lowerEffort', params: { effort: 'low', model: 'Opus' } } });
    expect(forecast('7d', { usedPct: 100, now, samples: [] }, 'x')[0]).toMatchObject({ tone: 'danger', text: 'Week · exhausted', msg: { code: 'quota.forecast.exhausted' } });
  });
});

describe('pick', () => {
  const ref = (model: string, provider: 'claude' | 'gemini' | 'local' = model.startsWith('claude') ? 'claude' : model.startsWith('local/') ? 'local' : 'gemini'): ModelRef => ({ model, provider, label: model });
  const states = (e: Record<string, StepState>) => new Map(Object.entries(e));
  const chain = ['gemini-4-hydrogen', 'claude-haiku-5-5', 'local/qwen'];

  it('takes the first available step', () => {
    const r = pick({ chain, switchAtPct: 95, states: states({ 'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen') }, 'claude-haiku-5-5': { model: ref('claude-haiku-5-5') } }) });
    expect(r.chosen?.model).toBe('gemini-4-hydrogen');
    expect(r.steps).toEqual([{ model: 'gemini-4-hydrogen' }]);
  });
  it('skips with a coded reason and records every skipped step', () => {
    const r = pick({
      chain,
      switchAtPct: 95,
      states: states({
        'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen'), used5h: 97 },
        'claude-haiku-5-5': { model: ref('claude-haiku-5-5'), used7d: 100 },
        'local/qwen': { model: ref('local/qwen'), offline: false },
      }),
    });
    expect(r.chosen?.model).toBe('local/qwen');
    expect(r.steps.map((s) => s.skipped?.code)).toEqual(['router.skip.session', 'router.skip.weekly', undefined]);
    expect(r.steps[0]!.skipped?.params).toEqual({ pct: 97 });
  });
  it.each([
    ['unknownModel', {}],
    ['offline', { model: ref('local/qwen'), offline: true }],
    ['notInstalled', { model: ref('gemini-4-hydrogen'), notInstalled: true }],
    ['notInstalled', { notInstalled: true }],
    ['noRoom', { model: ref('gemini-4-hydrogen'), projection: { ratePerHour: 0, taskFits: false } }],
  ] as const)('skips %s', (reason, st) => {
    const r = pick({ chain: ['x'], switchAtPct: 95, states: states({ x: st as StepState }) });
    expect(r.chosen).toBeUndefined();
    expect(r.steps[0]!.skipped?.code).toBe(`router.skip.${reason}`);
  });
  it('honours exclude and manual', () => {
    const st = states({ 'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen') }, 'claude-haiku-5-5': { model: ref('claude-haiku-5-5') } });
    expect(pick({ chain, switchAtPct: 95, states: st, exclude: ['gemini'] }).chosen?.model).toBe('claude-haiku-5-5');
    expect(pick({ chain, switchAtPct: 95, states: st, manual: 'claude-haiku-5-5' }).chosen?.model).toBe('claude-haiku-5-5');
  });
  it('returns no model when every step is unavailable', () => {
    expect(pick({ chain, switchAtPct: 95, states: states({}) }).chosen).toBeUndefined();
  });
  it('never honours a manual step that is not installed', () => {
    const st = states({ 'claude-opus-5-5': { notInstalled: true }, 'gemini-4-hydrogen': { model: ref('gemini-4-hydrogen') } });
    const r = pick({ chain: ['gemini-4-hydrogen'], switchAtPct: 95, states: st, manual: 'claude-opus-5-5' });
    expect(r.chosen?.model).toBe('gemini-4-hydrogen');
  });
});

describe('providerOf', () => {
  it('infers the provider from the id shape', () => {
    expect(providerOf('local/llama3.2')).toBe('local');
    expect(providerOf('claude-opus-5-5')).toBe('claude');
    expect(providerOf('gemini-4-neon')).toBe('gemini');
    expect(providerOf('openrouter/qwen3')).toBe('opencode');
    expect(providerOf('mystery')).toBeUndefined();
  });
});

describe('shortReason', () => {
  it('keeps short tags as they are (lowercased first letter)', () => {
    expect(shortReason('Toca autenticación')).toBe('toca autenticación');
  });
  it('cuts sentences to their first clause and to 40 chars on a word', () => {
    expect(shortReason('Crea un archivo nuevo con una función simple, sin dependencias externas.')).toBe('crea un archivo nuevo con una función…');
    expect(shortReason('Requiere entender el flujo completo de pagos y conciliación bancaria del sistema').length).toBeLessThanOrEqual(41);
  });
  it('applies to LLM classifications', () => {
    const c = parseClassification({ level: 2, reasons: ['Es una tarea sencilla que solo requiere crear un archivo con una función.'], estimatedTokens: 20000 });
    expect(c?.reasons[0]).toBe('es una tarea sencilla que solo requiere…');
  });
});

describe('classifyPrompt', () => {
  const h = classifyHeuristic({ title: 'Cambiar login' });
  const input = { title: 'Corregir validación del año', description: 'Añade tests' };

  it('asks for the reasons in Spanish by default and in English on request', () => {
    expect(classifyPrompt(input, h)).toContain('in Spanish');
    expect(classifyPrompt(input, h, 'en')).toContain('in English');
    expect(classifyPrompt(input, h, 'en')).not.toContain('in Spanish');
  });

  it('writes the instructions in English and passes the task text untouched', () => {
    const p = classifyPrompt(input, h);
    // The heuristic reasons inside the prompt are English too, whatever the UI language.
    expect(p).toContain('The heuristics suggest level 3 (regular feature).');
    expect(p).toContain('Classify the complexity');
    expect(p).toContain('Task: Corregir validación del año');
    expect(p).toContain('Detail: Añade tests');
  });
});

describe('classifyPrompt examples', () => {
  it('shows Spanish examples with accents when replying in Spanish', () => {
    expect(classifyPrompt({ title: 't' }, classifyHeuristic({ title: 't' }))).toContain('"toca autenticación"');
  });
});
