import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import StarterCard from './StarterCard';
import { useHub } from '../../state/store';
import { setLocale } from '../../i18n';

const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);

describe('<StarterCard>', () => {
  afterEach(() => Object.assign(initial, saved));
  beforeEach(() => {
    setLocale('es');
    setState({ repoPath: '/r', starterFor: '/r', settings: undefined, lumiDock: { corner: 'br', min: false } });
  });
  it('offers the three actions and a labelled close button', () => {
    const out = renderToString(<StarterCard />);
    expect(out).toContain('Primera tarea');
    expect(out).toContain('Flujo a medida');
    expect(out).toContain('Importar un ticket');
    expect(out).toContain('aria-label="Cerrar sugerencias"');
    expect((out.match(/<button/g) ?? []).length).toBe(4);
  });
  it('renders nothing for another repo', () => {
    setState({ starterFor: '/other' });
    expect(renderToString(<StarterCard />)).toBe('');
  });
  it('sits at the bottom right when the mascot is off', () => {
    setState({ settings: { mascot: false } as never, lumiDock: { corner: 'tl', min: false } });
    expect(renderToString(<StarterCard />)).toContain('bottom:92px');
  });
  it('follows the dock corner and clears the drawer when the mascot is on', () => {
    setState({ lumiDock: { corner: 'tl', min: false } });
    expect(renderToString(<StarterCard />)).toContain('top:92px');
    setState({ lumiDock: { corner: 'br', min: false }, openTaskId: 't1' } as never);
    expect(renderToString(<StarterCard />)).toContain('right:512px');
  });
  it('waits while an explore bubble is showing or queued', () => {
    const bubble = { id: 1, at: 0, mood: 'working', text: 'x', kind: 'explore' } as never;
    setState({ lumiBubbles: { queue: [bubble] } });
    expect(renderToString(<StarterCard />)).toBe('');
    setState({ lumiBubbles: { current: bubble, queue: [] } });
    expect(renderToString(<StarterCard />)).toBe('');
  });
});
