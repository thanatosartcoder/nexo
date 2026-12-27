import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LumiCompanion } from './LumiCompanion';
import { useHub } from '../../state/store';
import { setLocale } from '../../i18n';
import type { Task } from '@hub/shared';

const running = (id: string, provider: 'claude' | 'codex'): Task =>
  ({ id, title: `T ${id}`, status: 'running', model: { provider, model: 'm', label: 'M' } }) as unknown as Task;

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);

describe('<LumiCompanion>', () => {
  afterEach(() => Object.assign(initial, saved));
  beforeEach(() => {
    setLocale('es');
    setState({ settings: undefined, tasks: [], lumiBubbles: { queue: [] }, lumiFlash: undefined, lumiHistory: [] });
  });
  it('renders nothing when the mascot is off', () => {
    setState({ settings: { mascot: false } as never });
    expect(renderToString(<LumiCompanion />)).toBe('');
  });
  it('shows the working mood, the label and one lit tentacle per agent', () => {
    setState({ tasks: [running('a', 'claude'), running('b', 'codex')] });
    const out = renderToString(<LumiCompanion />);
    expect(out).toContain('data-mood="working"');
    expect(out).toContain('Lumi: 2 agentes trabajando');
    expect((out.match(/data-tentacle="lit"/g) ?? []).length).toBe(2);
    expect(out).toContain('aria-haspopup="dialog"');
  });
  it('renders the current bubble as a status region', () => {
    setState({
      lumiBubbles: {
        current: { id: 1, mood: 'success', kind: 'taskReady', at: 0, text: { key: 'lumi.bubble.prMerged', params: { n: 7 } } } as never,
        shownAt: 0,
        queue: [],
      },
    });
    const out = renderToString(<LumiCompanion />);
    expect(out).toContain('role="status"');
    expect(out).toContain('#7');
  });
  it('keeps the bubble above the z-50 modals and toasts', () => {
    setState({ lumiBubbles: { current: { id: 1, mood: 'success', kind: 'taskReady', at: 0, text: 'hi' } as never, shownAt: 0, queue: [] } });
    expect(renderToString(<LumiCompanion />)).toMatch(/role="status"[^>]*style="z-index:55"/);
  });
  it('uses the singular for one agent and drops the quota part when there is none', () => {
    setState({ tasks: [running('a', 'claude')], quotas: [] });
    const out = renderToString(<LumiCompanion />);
    expect(out).toContain('Lumi: 1 agente trabajando');
    expect(out).toContain('title="1 agente trabajando"');
  });
  it('has no bubble region when there is none', () => {
    expect(renderToString(<LumiCompanion />)).not.toContain('role="status"');
  });
});
