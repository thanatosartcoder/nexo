import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { EmptyState } from './EmptyState';
import { useHub } from '../state/store';
import { setLocale } from '../i18n';

// renderToString reads zustand's server snapshot, which is the (shared, mutable) initial state object.
const initial = useHub.getInitialState();
const saved = { ...initial };

describe('<EmptyState>', () => {
  beforeEach(() => {
    setLocale('es');
    Object.assign(initial, { settings: undefined });
  });
  afterEach(() => Object.assign(initial, saved));

  it('shows Lumi, the title, the hint and the action', () => {
    const out = renderToString(<EmptyState pose="fishing" title="Ningún PR" hint="Pista" action={{ label: 'Crear', onClick: () => {} }} />);
    expect(out).toContain('<svg');
    expect(out).toContain('Ningún PR');
    expect(out).toContain('Pista');
    expect(out).toContain('<button');
    expect(out).toContain('Crear');
  });
  it('has no button without an action', () => {
    expect(renderToString(<EmptyState pose="fishing" title="Ningún PR" />)).not.toContain('<button');
  });
  it('drops Lumi but keeps the text when the mascot is off', () => {
    Object.assign(initial, { settings: { mascot: false } as never });
    const out = renderToString(<EmptyState pose="fishing" title="Ningún PR" action={{ label: 'Crear', onClick: () => {} }} />);
    expect(out).not.toContain('<svg');
    expect(out).toContain('Ningún PR');
    expect(out).toContain('<button');
  });
});
