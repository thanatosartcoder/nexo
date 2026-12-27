import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { ChecklistSection } from './ChecklistSection';
import { LumiFloating } from './LumiFloating';
import { useHub } from '../../state/store';
import { loadNamespace, setLocale } from '../../i18n';
import type { ChecklistItem } from '../../state/checklist';

const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);
const render = () => renderToString(<ChecklistSection onClose={() => undefined} />);
const items = (n: number): ChecklistItem[] => (['ai', 'repo', 'task', 'merge', 'flow', 'rule'] as const).slice(0, n) as ChecklistItem[];

describe('<ChecklistSection>', () => {
  beforeAll(async () => {
    await loadNamespace('checklist');
  });
  beforeEach(() => {
    setLocale('es');
    setState({ settings: undefined, checklist: { done: [], dismissed: false } });
  });
  afterEach(() => Object.assign(initial, saved));

  it('shows 0/6 with every action pending', () => {
    const out = render();
    expect(out).toContain('0/6');
    expect(out).toContain('Primeros pasos');
    expect(out).toContain('Panel de Lumi');
    expect(out.match(/data-done="false"/g)).toHaveLength(6);
    expect(out).not.toContain('Ocultar');
  });
  it('shows 3/6 with the first three crossed out and no action on them', () => {
    setState({ checklist: { done: items(3), dismissed: false } });
    const out = render();
    expect(out).toContain('3/6');
    expect(out.match(/data-done="true"/g)).toHaveLength(3);
    expect(out.match(/line-through/g)).toHaveLength(3);
    expect(out).toContain('Prueba un flujo');
    expect(out.match(/ ›/g)).toHaveLength(3);
  });
  it('shows the mastery message and Ocultar at 6/6', () => {
    setState({ checklist: { done: items(6), dismissed: false } });
    const out = render();
    expect(out).toContain('6/6');
    expect(out).toContain('¡Ya dominas Nexo!');
    expect(out).toContain('Ocultar');
  });
  it('renders nothing once dismissed', () => {
    setState({ checklist: { done: items(6), dismissed: true } });
    expect(render()).toBe('');
  });
  it('renders nothing with the mascot off', () => {
    setState({ settings: { mascot: false } as never });
    expect(render()).toBe('');
  });
  it('speaks English', async () => {
    await setLocale('en', { persist: false });
    expect(render()).toContain('Getting started');
  });
});

describe('Lumi floating checklist arc', () => {
  afterEach(() => Object.assign(initial, saved));
  beforeEach(() => {
    setLocale('es');
    setState({ settings: undefined, lumiBubbles: { queue: [] }, section: 'tasks', openTaskId: undefined, lumiDock: { corner: 'br', min: false } });
  });
  it('shows a quiet arc only while steps remain and some are done', () => {
    setState({ checklist: { done: [], dismissed: false } });
    expect(renderToString(<LumiFloating />)).not.toContain('data-checklist-arc');
    setState({ checklist: { done: items(2), dismissed: false } });
    expect(renderToString(<LumiFloating />)).toContain('data-checklist-arc="2"');
    setState({ checklist: { done: items(6), dismissed: false } });
    expect(renderToString(<LumiFloating />)).not.toContain('data-checklist-arc');
    setState({ checklist: { done: items(2), dismissed: true } });
    expect(renderToString(<LumiFloating />)).not.toContain('data-checklist-arc');
  });
});
