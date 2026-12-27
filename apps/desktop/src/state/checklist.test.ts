import { describe, expect, it } from 'vitest';
import { CHECKLIST, CHECKLIST_KEY, checklistFrom, readChecklist, writeChecklist, type ChecklistItem } from './checklist';

const snap = (extra: Record<string, unknown> = {}) => ({ t: 'snapshot', snapshot: { repoPath: undefined, cliTools: [], tasks: [], ...extra } }) as never;
const ev = (e: Record<string, unknown>) => e as never;
const none = { rules: 0 };
const mem = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('CHECKLIST', () => {
  it('keeps the six items in order', () => {
    expect(CHECKLIST).toEqual(['ai', 'repo', 'task', 'merge', 'flow', 'rule']);
  });
});

describe('checklistFrom', () => {
  it('ai: a snapshot or cli.status with a ready CLI', () => {
    const tools = [{ id: 'claude-code', installed: true, authenticated: true }];
    expect(checklistFrom(snap({ cliTools: tools }), none, [])).toEqual(['ai']);
    expect(checklistFrom(ev({ t: 'cli.status', tools }), none, [])).toEqual(['ai']);
    expect(checklistFrom(ev({ t: 'cli.status', tools: [{ id: 'claude-code', installed: true, authenticated: false }] }), none, [])).toEqual([]);
  });
  it('repo: a snapshot with repoPath', () => {
    expect(checklistFrom(snap({ repoPath: '/r' }), none, [])).toEqual(['repo']);
  });
  it('task: task.created', () => {
    expect(checklistFrom(ev({ t: 'task.created', task: {} }), none, [])).toEqual(['task']);
  });
  it('merge: the task.merged notice', () => {
    expect(checklistFrom(ev({ t: 'notice', tone: 'info', msg: { code: 'task.merged' } }), none, [])).toEqual(['merge']);
    expect(checklistFrom(ev({ t: 'notice', tone: 'info', msg: { code: 'tests.failed' } }), none, [])).toEqual([]);
  });
  it('flow: a flow run starting (step 1) or finishing, not a bare workflow.updated or a later step', () => {
    expect(checklistFrom(ev({ t: 'workflow.step', step: 1 }), none, [])).toEqual(['flow']);
    expect(checklistFrom(ev({ t: 'workflow.finished' }), none, [])).toEqual(['flow']);
    expect(checklistFrom(ev({ t: 'workflow.updated' }), none, [])).toEqual([]);
    expect(checklistFrom(ev({ t: 'workflow.step', step: 2 }), none, [])).toEqual([]);
  });
  it('veteran install: the first snapshot also marks task, merge, flow and rule', () => {
    const e = snap({ tasks: [{ status: 'done' }], workflows: [{}], rules: [{}] });
    expect(checklistFrom(e, none, [], true)).toEqual(['task', 'merge', 'flow', 'rule']);
    expect(checklistFrom(e, none, [], false)).toEqual([]);
  });
  it('rule: library.updated with more rules than before', () => {
    expect(checklistFrom(ev({ t: 'library.updated', rules: [{}, {}], prompts: [] }), { rules: 1 }, [])).toEqual(['rule']);
    expect(checklistFrom(ev({ t: 'library.updated', rules: [{}], prompts: [] }), { rules: 1 }, [])).toEqual([]);
  });
  it('returns only the new items, in order, and never one already done', () => {
    const e = snap({ repoPath: '/r', cliTools: [{ id: 'opencode', installed: true }] });
    expect(checklistFrom(e, none, [])).toEqual(['ai', 'repo']);
    expect(checklistFrom(e, none, ['ai'])).toEqual(['repo']);
  });
  it('is monotone: a later event never takes items away', () => {
    const done: ChecklistItem[] = ['ai', 'repo'];
    expect(checklistFrom(snap(), none, done)).toEqual([]);
  });
  it('does not recompute once everything is done', () => {
    expect(checklistFrom(ev({ t: 'task.created', task: {} }), none, [...CHECKLIST])).toEqual([]);
  });
});

describe('read/write', () => {
  it('round-trips', () => {
    const s = mem();
    writeChecklist({ done: ['ai', 'task'], dismissed: true }, s);
    expect(s.m.has(CHECKLIST_KEY)).toBe(true);
    expect(readChecklist(s)).toEqual({ done: ['ai', 'task'], dismissed: true });
  });
  it('defaults on nothing, junk or unknown items', () => {
    expect(readChecklist(mem())).toEqual({ done: [], dismissed: false });
    expect(readChecklist({ getItem: () => 'not json' })).toEqual({ done: [], dismissed: false });
    // A string also has .includes: only a real array counts.
    expect(readChecklist({ getItem: () => JSON.stringify({ done: 'ai task' }) })).toEqual({ done: [], dismissed: false });
    expect(readChecklist({ getItem: () => JSON.stringify({ done: ['ai', 'nope', 3] }) })).toEqual({ done: ['ai'], dismissed: false });
  });
  it('survives a storage that throws', () => {
    const boom = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readChecklist(boom)).toEqual({ done: [], dismissed: false });
    expect(() => writeChecklist({ done: [], dismissed: false }, boom)).not.toThrow();
  });
});
