import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import { RunMetricsTracker, classifyTool, codeGraphStats, writeRunMetrics } from './run-metrics';

describe('classifyTool', () => {
  it('maps CLI tool names to categories', () => {
    expect(classifyTool('Read', {})).toBe('explore');
    expect(classifyTool('glob', {})).toBe('explore');
    expect(classifyTool('Bash', { command: 'rg -n foo src' })).toBe('explore');
    expect(classifyTool('shell', { command: ['ls', '-la'] })).toBe('explore');
    expect(classifyTool('Bash', { command: 'pnpm test' })).toBe('other');
    expect(classifyTool('MultiEdit', {})).toBe('edit');
    expect(classifyTool('apply_patch', {})).toBe('edit');
    expect(classifyTool('mcp__context-hub__find_files', {})).toBe('graph');
    expect(classifyTool('WebFetch', {})).toBe('other');
  });
});

describe('RunMetricsTracker + stats', () => {
  it('counts exploration before the first edit and aggregates by graph group', () => {
    const db = openDb(':memory:');
    const a = new RunMetricsTracker({ graphInjected: true, graphFiles: 12 });
    for (const n of ['Read', 'mcp__context-hub__key_files', 'Grep']) a.onTool(n, {});
    a.onTool('Edit', {});
    a.onTool('Read', {});
    expect(a.row()).toEqual({ graphInjected: true, graphFiles: 12, exploreBeforeEdit: 2, exploreTotal: 3, toolTotal: 5, graphToolCalls: 1 });
    const b = new RunMetricsTracker({ graphInjected: false, graphFiles: 0 });
    b.onTool('Read', {});
    b.onEdit();
    b.onTool('Read', {});
    writeRunMetrics(db, { id: 'r1', taskId: 't1', module: 'core', status: 'done' }, a);
    writeRunMetrics(db, { id: 'r2', taskId: 't2', module: 'core', status: 'done' }, b);
    writeRunMetrics(db, { id: 'r3', taskId: 't3', module: 'core', status: 'failed' }, b);
    db.prepare(`INSERT INTO usage_events (run_id, task_id, input_tokens, output_tokens, at) VALUES ('r1', 't1', 1000, 5, 'now'), ('r2', 't2', 3000, 5, 'now')`).run();
    expect(codeGraphStats(db)).toEqual({
      withGraph: { runs: 1, exploreBeforeEdit: 2, toolTotal: 5, graphToolCalls: 1, inputTokens: 1000 },
      withoutGraph: { runs: 1, exploreBeforeEdit: 1, toolTotal: 2, graphToolCalls: 0, inputTokens: 3000 },
    });
  });
});
