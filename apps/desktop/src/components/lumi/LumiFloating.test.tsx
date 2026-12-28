import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { LumiFloating, sendFixClick } from './LumiFloating';
import { useHub } from '../../state/store';
import { setLocale } from '../../i18n';
import type { Task } from '@hub/shared';

const running = (id: string, provider: 'claude' | 'codex'): Task =>
  ({ id, title: `T ${id}`, status: 'running', model: { provider, model: 'm', label: 'M' } }) as unknown as Task;

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);

describe('<LumiFloating>', () => {
  afterEach(() => Object.assign(initial, saved));
  beforeEach(() => {
    setLocale('es');
    setState({ settings: undefined, tasks: [], lumiBubbles: { queue: [] }, lumiFlash: undefined, lumiHistory: [], lumiDock: { corner: 'br', min: false }, section: 'map', mapView: 'plan', openTaskId: undefined });
  });
  it('lifts Lumi, her bubble and keeps the transition on the PRs screen (bottom corner only)', () => {
    const g = globalThis as { innerHeight?: number };
    g.innerHeight = 800;
    try {
      setState({ section: 'prs' });
      expect(renderToString(<LumiFloating />)).toContain('transform:translateY(-320px)');
      setState({ lumiDock: { corner: 'tr', min: false } });
      expect(renderToString(<LumiFloating />)).not.toContain('translateY(-');
    } finally {
      delete g.innerHeight;
    }
  });
  it('has the slow lift transition at rest, no drag styling and a hidden minimize button', () => {
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('transition:transform .5s');
    expect(out).toContain('opacity:0');
    expect(out).not.toContain('scale(1.06)');
    expect(out).not.toContain('grabbing');
  });
  it('renders nothing when the mascot is off', () => {
    setState({ settings: { mascot: false } as never });
    expect(renderToString(<LumiFloating />)).toBe('');
  });
  it('shows the working mood, the label and one lit tentacle per agent', () => {
    setState({ tasks: [running('a', 'claude'), running('b', 'codex')] });
    const out = renderToString(<LumiFloating />);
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
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('role="status"');
    expect(out).toContain('#7');
  });
  it('keeps the bubble above the z-50 modals and toasts', () => {
    setState({ lumiBubbles: { current: { id: 1, mood: 'success', kind: 'taskReady', at: 0, text: 'hi' } as never, shownAt: 0, queue: [] } });
    const out = renderToString(<LumiFloating />);
    expect(out).toMatch(/role="status"[^>]*style="position:fixed;z-index:55;bottom:92px;right:20px;transition:/);
    // A sibling of the z-40 wrapper, not a child (a child would be capped at z-40 by its stacking context).
    expect(out).toContain('</div><div role="status"');
  });
  it('puts the bubble beside the drawer-shifted Lumi', () => {
    setState({ openTaskId: 't1', lumiBubbles: { current: { id: 1, mood: 'success', kind: 'taskReady', at: 0, text: 'hi' } as never, shownAt: 0, queue: [] } } as never);
    expect(renderToString(<LumiFloating />)).toContain('bottom:92px;right:512px');
  });
  it('uses the singular for one agent and drops the quota part when there is none', () => {
    setState({ tasks: [running('a', 'claude')], quotas: [] });
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('Lumi: 1 agente trabajando');
    expect(out).toContain('title="1 agente trabajando"');
  });
  it('has no bubble region when there is none', () => {
    expect(renderToString(<LumiFloating />)).not.toContain('role="status"');
  });
  it('floats in the corner of the dock with a 20 px margin', () => {
    setState({ lumiDock: { corner: 'tl', min: false } });
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('top:20px');
    expect(out).toContain('left:20px');
    expect(out).toContain('width="64"');
  });
  it('renders the small SVG when minimized', () => {
    setState({ lumiDock: { corner: 'br', min: true } });
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('width="28"');
    expect(out).toContain('aria-label="Mostrar a Lumi"');
  });
  it('offers to minimize when expanded', () => {
    expect(renderToString(<LumiFloating />)).toContain('aria-label="Minimizar a Lumi"');
  });
  it('makes room for the task drawer on the right corners only', () => {
    setState({ openTaskId: 't1' });
    expect(renderToString(<LumiFloating />)).toContain('right:512px');
    setState({ lumiDock: { corner: 'bl', min: false } });
    expect(renderToString(<LumiFloating />)).not.toContain('right:512px');
  });
  it('shows only the bubble while the city is visible', () => {
    setState({
      section: 'map',
      mapView: 'city',
      lumiBubbles: { current: { id: 1, mood: 'success', kind: 'taskReady', at: 0, text: 'hi' } as never, shownAt: 0, queue: [] },
    });
    const out = renderToString(<LumiFloating />);
    expect(out).toContain('role="status"');
    expect(out).not.toContain('aria-haspopup');
  });
  it('renders nothing in the city when there is no bubble', () => {
    setState({ section: 'map', mapView: 'city' });
    expect(renderToString(<LumiFloating />)).toBe('');
  });
  it('an error bubble with a fix shows "send to an agent" inside the bubble', async () => {
    const action = { kind: 'fix', fix: { kind: 'ci', pr: 3 } };
    setState({ lumiBubbles: { current: { id: 1, mood: 'error', kind: 'prOrCi', at: 0, text: 'x', action } as never, shownAt: 0, queue: [] } });
    const out = renderToString(<LumiFloating />);
    const bubble = out.slice(out.indexOf('role="status"'));
    expect(bubble).toContain('Mandar a un agente');
    expect(bubble).not.toContain('disabled');
    setState({ lumiBubbles: { current: { id: 1, mood: 'error', kind: 'prOrCi', at: 0, text: 'x', action: { ...action, state: 'sending' } } as never, shownAt: 0, queue: [] } });
    const sending = renderToString(<LumiFloating />);
    expect(sending).toContain('Mandando');
    expect(sending).toContain('disabled');
    await setLocale('en', { persist: false });
    setState({ lumiBubbles: { current: { id: 1, mood: 'error', kind: 'prOrCi', at: 0, text: 'x', action } as never, shownAt: 0, queue: [] } });
    try {
      expect(renderToString(<LumiFloating />)).toContain('Send to an agent');
    } finally {
      await setLocale('es', { persist: false });
    }
  });
  it('a bubble without a fix has no button', () => {
    setState({ lumiBubbles: { current: { id: 1, mood: 'error', kind: 'prOrCi', at: 0, text: 'x' } as never, shownAt: 0, queue: [] } });
    expect(renderToString(<LumiFloating />)).not.toContain('Mandar a un agente');
  });
  it('the button click sends the fix and stops the bubble click (open target, dismiss)', () => {
    const stopPropagation = vi.fn();
    const sendFix = vi.fn();
    const b = { id: 1, mood: 'error', kind: 'prOrCi', at: 0, text: 'x', action: { kind: 'fix', fix: { kind: 'ci', pr: 3 } } } as never;
    sendFixClick({ stopPropagation }, b, sendFix);
    expect(stopPropagation).toHaveBeenCalled();
    expect(sendFix).toHaveBeenCalledWith(b);
  });
});
