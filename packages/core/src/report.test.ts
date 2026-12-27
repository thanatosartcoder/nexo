import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import type { ModelRef } from '@hub/shared';
import { tipsFor, weeklyReport } from './report';

const ref = (id: string): ModelRef => ({ provider: id.startsWith('claude') ? 'claude' : 'gemini', model: id, label: id });
const DAY = 86_400_000;

function seed() {
  const db = openDb(':memory:');
  const at = Date.parse('2026-12-14T12:00:00Z');
  let n = 0;
  const run = (model: string, role: string, status: string, tokens: number, daysAgo: number, usd?: number) => {
    const id = `run_${++n}`;
    const when = new Date(at - daysAgo * DAY).toISOString();
    db.prepare(`INSERT INTO runs (id, task_id, role, provider, model, status, started_at) VALUES (?, 't1', ?, ?, ?, ?, ?)`).run(id, role, ref(model).provider, model, status, when);
    db.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, equiv_cost_usd, at) VALUES (?, 't1', ?, ?, ?, 0, ?, ?)`).run(
      id, ref(model).provider, model, tokens, usd ?? null, when,
    );
  };
  // Tester: Sonnet (most used) vs Hydrogen (cheap, as reliable).
  for (let i = 0; i < 3; i++) run('claude-sonnet-5-5', 'tester', 'done', 40_000, 1, 0.3);
  run('gemini-4-hydrogen', 'tester', 'done', 30_000, 2, 0.03);
  run('gemini-4-hydrogen', 'tester', 'done', 30_000, 3, 0.03);
  // Implementer: Neon fails a lot; Carbon is pricier: no tip.
  run('gemini-4-neon', 'implementer', 'failed', 20_000, 1, 0.1);
  run('gemini-4-neon', 'implementer', 'cancelled', 5_000, 1, 0.02);
  run('gemini-4-neon', 'implementer', 'done', 30_000, 10, 0.15);
  db.prepare(`INSERT INTO tasks (id, project_id, title, status, created_at, updated_at) VALUES ('t1', 'p', 'Algo', 'done', ?, ?)`).run(
    new Date(at - DAY).toISOString(), new Date(at - DAY).toISOString(),
  );
  return { db, at };
}

describe('weekly report (Plan 2, Fase 5.4–5.5)', () => {
  it('sums the week against the one before, waste and role stats', () => {
    const { db, at } = seed();
    const r = weeklyReport(db, ref, at);
    expect(r.providers.find((p) => p.provider === 'claude')).toMatchObject({ tokens: 120_000, runs: 3, equivUsd: 0.9, prevTokens: 0 });
    expect(r.providers.find((p) => p.provider === 'gemini')).toMatchObject({ tokens: 85_000, prevTokens: 30_000 });
    expect(r.waste).toEqual({ tokens: 25_000, failed: 1, cancelled: 1 });
    expect(r.merged).toBe(1);
    expect(r.roles.filter((s) => s.role === 'tester').map((s) => [s.model.model, s.okPct, s.avgTokens, s.avgUsd])).toEqual([
      ['gemini-4-hydrogen', 100, 30_000, 0.03],
      ['claude-sonnet-5-5', 100, 40_000, 0.3],
    ]);
    expect(r.roles.find((s) => s.role === 'implementer')).toMatchObject({ runs: 2, okPct: 50 });
    expect(r.tips).toEqual([
      'Tester: gemini-4-hydrogen termina el 100 % de los pasos con menos de 1/5 del costo de claude-sonnet-5-5 (100 %). Pruébalo en tus flujos.',
    ]);
  });

  it('counts local runs in the daily series', () => {
    const db = openDb(':memory:');
    const at = Date.parse('2026-12-14T12:00:00Z');
    const when = new Date(at - DAY).toISOString();
    db.prepare(`INSERT INTO runs (id, task_id, role, provider, model, status, started_at) VALUES ('r1', 't1', 'tester', 'local', 'local/qwen', 'done', ?)`).run(when);
    db.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, at) VALUES ('r1', 't1', 'local', 'local/qwen', 700, 0, ?)`).run(when);
    const localRef = (id: string): ModelRef => ({ provider: 'local', model: id, label: id });
    const r = weeklyReport(db, localRef, at);
    expect((r.daily ?? []).reduce((s, d) => s + d.local, 0)).toBe(700);
    expect(r.providers.find((p) => p.provider === 'local')).toMatchObject({ tokens: 700, runs: 1 });
  });

  it('flags waste over 15 % and never suggests a model that fails more', () => {
    const tips = tipsFor({
      providers: [{ provider: 'gemini', tokens: 100_000, runs: 5, equivUsd: 0, prevTokens: 0 }],
      waste: { tokens: 20_000, failed: 2, cancelled: 0 },
      roles: [
        { role: 'tester', model: ref('claude-sonnet-5-5'), runs: 5, okPct: 100, avgTokens: 40_000, avgUsd: 0.3 },
        { role: 'tester', model: ref('gemini-4-hydrogen'), runs: 4, okPct: 75, avgTokens: 30_000, avgUsd: 0.03 },
      ],
    });
    expect(tips).toEqual([expect.stringMatching(/^El 20 % de los tokens de la semana fue a ejecuciones fallidas o detenidas/)]);
  });
});
