import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHub } from './store';
import { t } from '../i18n';
import { CHECKLIST, CHECKLIST_KEY } from './checklist';

const mem = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const snap = (extra: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) =>
  ({
    t: 'snapshot',
    snapshot: { mode: 'live', models: [], runs: [], projectName: 'd', tasks: [], buildings: [], settings, quotas: [], player: { xp: 0, streakDays: 0 }, ...extra },
  }) as never;
const apply = (e: unknown) => useHub.getState().apply(e as never);
const texts = () => {
  const q = useHub.getState().lumiBubbles;
  return [q.current, ...q.queue].filter(Boolean).map((b) => ({ kind: b!.kind, mood: b!.mood, text: b!.text, ...(b!.celebrate ? { celebrate: true } : null) }));
};

describe('getting-started checklist in the store', () => {
  let store: ReturnType<typeof mem>;
  beforeEach(() => {
    store = mem();
    vi.stubGlobal('localStorage', store);
    useHub.setState({ checklist: { done: [], dismissed: false }, checklistSynced: false, cliSynced: false, lumiBubbles: { queue: [] }, rules: [], settings: undefined, repoPath: undefined, welcomeOpen: false });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('marks ai and repo silently on the first snapshot', () => {
    apply(snap({ repoPath: '/r', cliTools: [{ id: 'claude-code', installed: true }] }));
    expect(useHub.getState().checklist.done).toEqual(['ai', 'repo']);
    expect(texts().filter((b) => b.kind === 'explore' && JSON.stringify(b.text).includes('checklist'))).toEqual([]);
    expect(JSON.parse(store.m.get(CHECKLIST_KEY)!).done).toEqual(['ai', 'repo']);
  });

  it('celebrates a later item with an explore success bubble', () => {
    apply(snap());
    apply({ t: 'task.created', task: { id: 't' } });
    expect(useHub.getState().checklist.done).toEqual(['task']);
    expect(texts()).toEqual([{ kind: 'cheer', mood: 'success', celebrate: true, text: { key: 'lumi.bubble.cheer', params: { n: 1 } } }]);
  });

  it('celebrates a repo opened after the first snapshot', () => {
    apply(snap());
    apply(snap({ repoPath: '/r' }));
    expect(useHub.getState().checklist.done).toEqual(['repo']);
    expect(texts()).toHaveLength(1);
  });

  it('detects merge, flow and rule', () => {
    apply(snap());
    apply({ t: 'notice', tone: 'info', msg: { code: 'task.merged', message: '' } });
    apply({ t: 'workflow.updated', workflow: {} });
    expect(useHub.getState().checklist.done).toEqual(['merge']);
    apply({ t: 'workflow.step', taskId: 't', module: 'm', step: 1, total: 3, role: 'plan' });
    apply({ t: 'library.updated', rules: [{ id: 'r' }], prompts: [] });
    expect(useHub.getState().checklist.done).toEqual(['merge', 'flow', 'rule']);
  });

  it('marks ai silently when the first cli.status arrives after an empty snapshot', () => {
    apply(snap({ cliTools: [] }));
    apply({ t: 'cli.status', tools: [{ id: 'claude-code', installed: true, authenticated: true }] });
    expect(useHub.getState().checklist.done).toEqual(['ai']);
    expect(texts()).toEqual([]);
  });

  it('marks what a veteran install already did on the first snapshot, silently', () => {
    apply(snap({ tasks: [{ status: 'done' }], workflows: [{}], rules: [{ id: 'r' }] }));
    expect(useHub.getState().checklist.done).toEqual(['task', 'merge', 'flow', 'rule']);
    expect(texts()).toEqual([]);
  });

  it('says it is all done on the sixth', () => {
    useHub.setState({ checklist: { done: ['ai', 'repo', 'task', 'merge', 'flow'], dismissed: false }, checklistSynced: true, cliSynced: true });
    apply({ t: 'library.updated', rules: [{ id: 'r' }], prompts: [] });
    expect(useHub.getState().checklist.done).toEqual(CHECKLIST);
    expect(texts()[0]?.text).toEqual({ key: 'lumi.bubble.cheer', params: { n: 6 } });
    expect(t('lumi.bubble.cheer', { n: 6 })).toBe('¡Ya dominas Nexo!');
  });

  it('tracks but stays quiet with the mascot off', () => {
    apply(snap({}, { mascot: false }));
    apply({ t: 'task.created', task: { id: 't' } });
    expect(useHub.getState().checklist.done).toEqual(['task']);
    expect(texts()).toEqual([]);
  });

  it('keeps the same checklist object when an event adds nothing', () => {
    apply(snap());
    const before = useHub.getState().checklist;
    apply({ t: 'run.finished', runId: 'x', ok: true, underBudget: true });
    expect(useHub.getState().checklist).toBe(before);
  });

  it('dismissChecklist persists', () => {
    useHub.getState().dismissChecklist();
    expect(useHub.getState().checklist.dismissed).toBe(true);
    expect(JSON.parse(store.m.get(CHECKLIST_KEY)!).dismissed).toBe(true);
  });

  it('queues the explore narration before the cheer of the same snapshot', () => {
    store.setItem('nexo.lumi.seenRepos', '[]');
    useHub.setState({ checklistSynced: true, cliSynced: true, welcomeOpen: true });
    apply(snap({ repoPath: '/new', buildings: [{ module: 'a', baseHeight: 1, footprint: { w: 1, d: 1 }, position: { x: 0, y: 0 }, activeAgents: [] }] }));
    const kinds = texts().map((b) => b.kind);
    expect(kinds.length).toBeGreaterThan(1);
    expect(kinds.at(-1)).toBe('cheer');
    expect(kinds.slice(0, -1).every((k) => k === 'explore')).toBe(true);
  });

  it('a cheer is not an explore bubble: it does not hide the starter card', async () => {
    const { hasExploreBubble } = await import('./lumiBubbles');
    apply(snap());
    apply({ t: 'task.created', task: { id: 't' } });
    expect(texts()).toHaveLength(1);
    expect(hasExploreBubble(useHub.getState().lumiBubbles)).toBe(false);
  });
});
