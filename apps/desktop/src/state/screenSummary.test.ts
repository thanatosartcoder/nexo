import { describe, expect, it } from 'vitest';
import type { CityImpact, PrSummary, QuotaWindow, Run, Task, WorkflowView } from '@hub/shared';
import { chatterAllows, quotaBucket, screenSummary, summaryEventFor, summarySnapshot } from './screenSummary';

const check = (conclusion: string, runId?: string) => ({ id: `c-${conclusion}`, name: 'ci', status: 'completed', conclusion, ...(runId ? { runId } : {}) });
const pr = (number: number, over: Partial<PrSummary> = {}): PrSummary =>
  ({ number, title: `PR ${number}`, state: 'OPEN', isDraft: false, author: 'me', mergeable: 'MERGEABLE', reviewDecision: '', checks: [check('success')], ...over }) as PrSummary;
const red = (n: number, runId = '77') => pr(n, { checks: [check('success'), check('failure', runId)] as never });
const ready = (n: number) => pr(n, { reviewDecision: 'APPROVED' });
const task = (id: string, status: Task['status']) => ({ id, title: `Task ${id}`, status }) as Task;
const run = (taskId: string, status: Run['status'], startedAt: string, over: Partial<Run> = {}) => ({ id: `r-${taskId}-${startedAt}`, taskId, status, startedAt, ...over }) as Run;
const quota = (provider: QuotaWindow['provider'], usedPct: number, over: Partial<QuotaWindow> = {}) =>
  ({ provider, model: 'm', window: '7d', usedPct, resetsAt: '', source: 'cli', ...over }) as QuotaWindow;
const flow = (id: string, status: WorkflowView['status'], step = 0) =>
  ({ id, slug: 's', name: `Flow ${id}`, module: 'm', taskId: `t-${id}`, status, step, steps: [{}, {}, {}, {}] }) as WorkflowView;

describe('screenSummary: prs', () => {
  it('nothing to say with no open PR in trouble or ready', () => {
    expect(screenSummary('prs', { prs: [] })).toBeUndefined();
    expect(screenSummary('prs', { prs: [pr(1)] })).toBeUndefined();
  });
  it('one red CI is an error with the ci fix and its run id', () => {
    expect(screenSummary('prs', { prs: [pr(1), red(1327)] })).toEqual({
      key: 'prs:ci:1327',
      text: { key: 'lumi.screen.ciFailed', params: { n: 1327 } },
      mood: 'error',
      target: { type: 'pr', number: 1327 },
      action: { kind: 'fix', fix: { kind: 'ci', pr: 1327, runId: '77' } },
      level: 'error',
    });
  });
  it('several red CIs give a plural with no action', () => {
    const s = screenSummary('prs', { prs: [red(1), red(2), red(3)] });
    expect(s).toMatchObject({ key: 'prs:ci:n3', text: { key: 'lumi.screen.ciFailedMany', params: { count: 3 } }, level: 'error' });
    expect(s?.action).toBeUndefined();
  });
  it('CI beats a conflict, a conflict beats ready', () => {
    expect(screenSummary('prs', { prs: [pr(5, { mergeable: 'CONFLICTING' }), red(6), ready(7)] })?.key).toBe('prs:ci:6');
    expect(screenSummary('prs', { prs: [pr(5, { mergeable: 'CONFLICTING' }), ready(7)] })).toMatchObject({
      key: 'prs:conflict:5',
      text: { key: 'lumi.screen.conflict', params: { n: 5 } },
      action: { kind: 'fix', fix: { kind: 'conflict', pr: 5 } },
      level: 'error',
    });
  });
  it('several conflicts give a plural with no action', () => {
    const s = screenSummary('prs', { prs: [pr(5, { mergeable: 'CONFLICTING' }), pr(6, { mergeable: 'CONFLICTING' })] });
    expect(s).toMatchObject({ key: 'prs:conflict:n2', level: 'error' });
    expect(s?.action).toBeUndefined();
  });
  it('ready needs approved, green checks, MERGEABLE, open and not a draft', () => {
    expect(screenSummary('prs', { prs: [ready(1330)] })).toEqual({
      key: 'prs:ready:1330',
      text: { key: 'lumi.screen.ready', params: { n: 1330 } },
      mood: 'success',
      target: { type: 'pr', number: 1330 },
      level: 'info',
    });
    expect(screenSummary('prs', { prs: [pr(1, { reviewDecision: 'REVIEW_REQUIRED' })] })).toBeUndefined();
    expect(screenSummary('prs', { prs: [ready(1), pr(2, { reviewDecision: 'APPROVED', mergeable: 'UNKNOWN' })] })?.key).toBe('prs:ready:1');
    expect(screenSummary('prs', { prs: [pr(1, { reviewDecision: 'APPROVED', isDraft: true })] })).toBeUndefined();
    expect(screenSummary('prs', { prs: [pr(1, { reviewDecision: 'APPROVED', state: 'MERGED' })] })).toBeUndefined();
    expect(screenSummary('prs', { prs: [pr(1, { reviewDecision: 'APPROVED', checks: [{ ...check('pending'), status: 'in_progress' }] as never })] })).toBeUndefined();
    expect(screenSummary('prs', { prs: [ready(1), ready(2)] })).toMatchObject({ key: 'prs:ready:n2', text: { key: 'lumi.screen.readyMany', params: { count: 2 } }, level: 'info' });
  });
  it('closed PRs with red CI or conflicts are ignored', () => {
    expect(screenSummary('prs', { prs: [red(1), pr(2, { mergeable: 'CONFLICTING' })].map((p) => ({ ...p, state: 'CLOSED' as const })) })).toBeUndefined();
  });
});

describe('screenSummary: tasks', () => {
  it('a task back in todo whose newest run failed is an error with the taskFailed fix', () => {
    const s = screenSummary('tasks', { tasks: [task('a', 'todo'), task('b', 'review')], runs: [run('a', 'failed', '2')] });
    expect(s).toEqual({
      key: 'tasks:failed:a',
      text: { key: 'lumi.screen.taskFailed', params: { title: 'Task a' } },
      mood: 'error',
      target: { type: 'task', taskId: 'a' },
      action: { kind: 'fix', fix: { kind: 'taskFailed', taskId: 'a' } },
      level: 'error',
    });
  });
  it('only the newest run counts, and cancelled or Arena runs are not failures', () => {
    const tasks = [task('a', 'todo')];
    expect(screenSummary('tasks', { tasks, runs: [run('a', 'cancelled', '3'), run('a', 'failed', '2')] })).toBeUndefined();
    expect(screenSummary('tasks', { tasks, runs: [run('a', 'failed', '2', { arenaId: 'x' })] })).toBeUndefined();
    expect(screenSummary('tasks', { tasks: [task('a', 'running')], runs: [run('a', 'failed', '2')] })).toBeUndefined();
  });
  it('several failed tasks give a plural with no action', () => {
    const s = screenSummary('tasks', { tasks: [task('a', 'todo'), task('b', 'todo')], runs: [run('b', 'failed', '3'), run('a', 'failed', '2')] });
    expect(s).toMatchObject({ key: 'tasks:failed:n2', text: { key: 'lumi.screen.taskFailedMany', params: { count: 2 } }, level: 'error' });
    expect(s?.action).toBeUndefined();
  });
  it('tasks in review are info keyed by their count', () => {
    expect(screenSummary('tasks', { tasks: [task('a', 'review'), task('b', 'review'), task('c', 'todo')], runs: [] })).toEqual({
      key: 'tasks:review:2',
      text: { key: 'lumi.screen.review', params: { count: 2 } },
      mood: 'success',
      level: 'info',
    });
    expect(screenSummary('tasks', { tasks: [task('a', 'review')], runs: [] })?.target).toEqual({ type: 'task', taskId: 'a' });
    expect(screenSummary('tasks', { tasks: [task('a', 'done')], runs: [] })).toBeUndefined();
  });
  it('a failure beats tasks in review', () => {
    expect(screenSummary('tasks', { tasks: [task('a', 'todo'), task('b', 'review')], runs: [run('a', 'failed', '1')] })?.level).toBe('error');
  });
});

describe('screenSummary: quotas', () => {
  it('buckets at 80, 90 and 100', () => {
    expect([80, 85, 89.9, 90, 99, 100, 120].map(quotaBucket)).toEqual([80, 80, 80, 90, 90, 100, 100]);
  });
  it('the weekly window at 80 % or more with the highest use; the key only moves per bucket', () => {
    expect(screenSummary('quotas', { quotas: [quota('claude', 85), quota('gemini', 82)] })).toEqual({
      key: 'quotas:claude:80',
      text: { key: 'lumi.screen.quota', params: { provider: 'Claude', pct: 85 } },
      mood: 'working',
      target: { type: 'quotas' },
      level: 'info',
    });
    expect(screenSummary('quotas', { quotas: [quota('claude', 87)] })?.key).toBe('quotas:claude:80');
    expect(screenSummary('quotas', { quotas: [quota('claude', 93)] })?.key).toBe('quotas:claude:90');
    expect(screenSummary('quotas', { quotas: [quota('claude', 100)] })).toMatchObject({ key: 'quotas:claude:100', mood: 'sleeping' });
  });
  it('ignores the 5h window, stale windows and use under 80 %', () => {
    expect(screenSummary('quotas', { quotas: [quota('claude', 95, { window: '5h' }), quota('gemini', 95, { stale: true }), quota('claude', 79)] })).toBeUndefined();
  });
});

describe('screenSummary: workflows', () => {
  it('a running flow is a detail with its 1-based step', () => {
    expect(screenSummary('workflows', { workflows: [flow('w1', 'done'), flow('w2', 'running', 2)] })).toEqual({
      key: 'workflows:w2:step:3',
      text: { key: 'lumi.screen.flowStep', params: { name: 'Flow w2', n: 3, m: 4 } },
      mood: 'working',
      target: { type: 'task', taskId: 't-w2' },
      level: 'detail',
    });
  });
  it('a flow waiting for approval is info and beats a running one; several give a plural', () => {
    expect(screenSummary('workflows', { workflows: [flow('w2', 'running', 2), flow('w3', 'waiting_approval', 1)] })).toMatchObject({
      key: 'workflows:w3:approval:2',
      text: { key: 'lumi.screen.flowApproval', params: { name: 'Flow w3' } },
      level: 'info',
    });
    expect(screenSummary('workflows', { workflows: [flow('a', 'waiting_approval'), flow('b', 'waiting_approval')] })).toMatchObject({ key: 'workflows:approval:n2', level: 'info' });
    expect(screenSummary('workflows', { workflows: [flow('a', 'paused')] })).toBeUndefined();
  });
});

describe('screenSummary: map and others', () => {
  it('an active impact is a detail counting its modules', () => {
    const impact: CityImpact = { kind: 'task', id: 't1', label: 'x', baseBranch: 'main', files: [], modules: [{ module: 'a', files: 1 }, { module: 'b', files: 2 }], totalFiles: 3 };
    expect(screenSummary('map', { impact })).toEqual({
      key: 'map:impact:task:t1:2',
      text: { key: 'lumi.screen.impact', params: { n: 2 } },
      mood: 'idle',
      level: 'detail',
    });
    expect(screenSummary('map', {})).toBeUndefined();
    expect(screenSummary('map', { impact: { ...impact, modules: [] } })).toBeUndefined();
  });
  it('sections without sentences say nothing and get no snapshot', () => {
    const state = { prs: [red(1)], tasks: [], runs: [], quotas: [], workflows: [] };
    expect(summarySnapshot('settings', state)).toBeUndefined();
    expect(screenSummary('canvas', { prs: [red(1)] })).toBeUndefined();
    expect(summarySnapshot('prs', state)).toEqual({ prs: state.prs });
  });
  it('only the current section events recompute', () => {
    expect(summaryEventFor('prs', 'pr.listed')).toBe(true);
    expect(summaryEventFor('prs', 'quota.updated')).toBe(false);
    expect(summaryEventFor('quotas', 'quota.updated')).toBe(true);
    expect(summaryEventFor('settings', 'snapshot')).toBe(false);
    expect(summaryEventFor('tasks', 'run.output')).toBe(false);
  });
});

describe('chatterAllows', () => {
  it('quiet: errors; normal (default): errors and info; chatty: all', () => {
    const levels = ['error', 'info', 'detail'] as const;
    expect(levels.map((l) => chatterAllows('quiet', l))).toEqual([true, false, false]);
    expect(levels.map((l) => chatterAllows('normal', l))).toEqual([true, true, false]);
    expect(levels.map((l) => chatterAllows(undefined, l))).toEqual([true, true, false]);
    expect(levels.map((l) => chatterAllows('chatty', l))).toEqual([true, true, true]);
  });
});
