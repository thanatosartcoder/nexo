import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHub } from './store';
import { SEEN_REPOS_KEY } from './lumiExplore';

const mem = () => {
  const m = new Map<string, string>();
  return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const building = (module: string, baseHeight: number) => ({ module, baseHeight, footprint: { w: 1, d: 1 }, position: { x: 0, y: 0 }, activeAgents: [] });
const snap = (repoPath: string, extra: Record<string, unknown> = {}) =>
  ({
    t: 'snapshot',
    snapshot: {
      mode: 'live',
      models: [],
      runs: [],
      projectName: 'demo',
      repoPath,
      repos: [{ path: repoPath }, { path: '/other' }],
      tasks: [],
      buildings: [building('a', 1), building('b', 2)],
      repoLanguages: [{ name: 'Go', color: '', loc: 1, pct: 100 }],
      detectedTestCommand: 'go test',
      settings: {},
      quotas: [],
      player: { xp: 0, streakDays: 0 },
      ...extra,
    },
  }) as never;

describe('Lumi first-visit exploration', () => {
  let store: ReturnType<typeof mem>;
  beforeEach(() => {
    vi.useFakeTimers();
    store = mem();
    vi.stubGlobal('localStorage', store);
    useHub.setState({ lumiBubbles: { queue: [] }, exploring: undefined, exploreAfterWelcome: undefined, starterFor: undefined, pendingExplore: undefined, welcomeOpen: false, section: 'map', repoPath: undefined, tasks: [] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const seed = (paths: string[]) => store.setItem(SEEN_REPOS_KEY, JSON.stringify(paths));

  it('explores a new repo once: explore bubbles, exploring and starterFor', () => {
    seed(['/old']);
    useHub.getState().apply(snap('/new'));
    const q = useHub.getState().lumiBubbles.queue;
    expect(q.map((b) => b.kind)).toEqual(['explore', 'explore', 'explore', 'explore']);
    expect(q.at(-1)?.mood).toBe('success');
    expect(q[0]?.mood).toBe('working');
    expect(useHub.getState().exploring?.repo).toBe('/new');
    expect(useHub.getState().starterFor).toBe('/new');
    useHub.setState({ lumiBubbles: { queue: [] }, exploring: undefined, starterFor: undefined });
    useHub.getState().apply(snap('/new'));
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().starterFor).toBeUndefined();
  });
  it('with the welcome open, explores only once it closes', () => {
    seed([]);
    useHub.setState({ welcomeOpen: true });
    useHub.getState().apply(snap('/new'));
    expect(useHub.getState().exploring).toBeUndefined();
    expect(useHub.getState().lumiBubbles.queue.length).toBeGreaterThan(0);
    useHub.getState().setWelcomeOpen(false);
    expect(useHub.getState().exploring?.repo).toBe('/new');
    expect(useHub.getState().exploreAfterWelcome).toBeUndefined();
    vi.advanceTimersByTime(4500);
    expect(useHub.getState().exploring).toBeUndefined();
  });
  it('closing the welcome on another repo or section does not explore', () => {
    seed([]);
    useHub.setState({ welcomeOpen: true });
    useHub.getState().apply(snap('/new'));
    useHub.setState({ section: 'tasks' } as never);
    useHub.getState().setWelcomeOpen(false);
    expect(useHub.getState().exploring).toBeUndefined();
    expect(useHub.getState().exploreAfterWelcome).toBeUndefined();
  });
  it('clears exploring after the reveal', () => {
    seed([]);
    useHub.getState().apply(snap('/new'));
    expect(useHub.getState().exploring).toBeDefined();
    vi.advanceTimersByTime(4500);
    expect(useHub.getState().exploring).toBeUndefined();
  });
  it('seeds every known repo on the first run and does not explore', () => {
    useHub.getState().apply(snap('/first'));
    expect(JSON.parse(store.getItem(SEEN_REPOS_KEY)!)).toEqual(['/first', '/other']);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().exploring).toBeUndefined();
  });
  it('explores on the first run when the welcome added that repo', () => {
    useHub.setState({ pendingExplore: '/first' });
    useHub.getState().apply(snap('/first'));
    expect(useHub.getState().exploring?.repo).toBe('/first');
    expect(useHub.getState().pendingExplore).toBeUndefined();
    expect(JSON.parse(store.getItem(SEEN_REPOS_KEY)!)).toEqual(['/other', '/first']);
  });
  it('with the mascot off: no bubbles, no exploring, but the starter card', () => {
    seed([]);
    useHub.getState().apply(snap('/new', { settings: { mascot: false } }));
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().exploring).toBeUndefined();
    expect(useHub.getState().starterFor).toBe('/new');
  });
  it('no starter when the repo already has tasks; task.created clears it', () => {
    seed([]);
    useHub.getState().apply(snap('/new', { tasks: [{ id: 'x' }] }));
    expect(useHub.getState().starterFor).toBeUndefined();
    seed([]);
    useHub.getState().apply(snap('/new2'));
    expect(useHub.getState().starterFor).toBe('/new2');
    useHub.getState().apply({ t: 'task.created', task: { id: 'n' } } as never);
    expect(useHub.getState().starterFor).toBeUndefined();
  });
  it('dismissStarter clears it', () => {
    useHub.setState({ starterFor: '/r' });
    useHub.getState().dismissStarter();
    expect(useHub.getState().starterFor).toBeUndefined();
  });
  it('does nothing without buildings', () => {
    seed([]);
    useHub.getState().apply(snap('/new', { buildings: [] }));
    expect(useHub.getState().exploring).toBeUndefined();
    expect(useHub.getState().starterFor).toBeUndefined();
  });
  it('stops exploring when the repo changes, and keeps it for the explored repo', () => {
    seed(['/seen']);
    useHub.getState().apply(snap('/new'));
    expect(useHub.getState().exploring?.repo).toBe('/new');
    useHub.getState().apply(snap('/seen'));
    expect(useHub.getState().exploring).toBeUndefined();
  });
  it('setSection keeps exploring on the map and clears it elsewhere', () => {
    useHub.setState({ exploring: { repo: '/r', startedAt: 1 } });
    useHub.getState().setSection('map');
    expect(useHub.getState().exploring).toBeDefined();
    useHub.getState().setSection('tasks');
    expect(useHub.getState().exploring).toBeUndefined();
  });
  it('does not reveal off the map, but still narrates and offers the card', () => {
    seed([]);
    useHub.setState({ section: 'tasks' });
    useHub.getState().apply(snap('/new'));
    expect(useHub.getState().exploring).toBeUndefined();
    expect(useHub.getState().lumiBubbles.queue.length).toBeGreaterThan(0);
    expect(useHub.getState().starterFor).toBe('/new');
  });
  it('consumes pendingExplore on the first snapshot even when it never matches; trailing slash matches', () => {
    seed(['/x']);
    useHub.setState({ pendingExplore: '/other-missing' });
    useHub.getState().apply(snap('/x'));
    expect(useHub.getState().pendingExplore).toBeUndefined();
    seed([]);
    useHub.setState({ pendingExplore: '/slash/' });
    useHub.getState().apply(snap('/slash'));
    expect(useHub.getState().exploring?.repo).toBe('/slash');
  });
});
