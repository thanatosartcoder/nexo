import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { CliToolStatus } from '@hub/shared';
import { Welcome, WelcomeStep } from './Welcome';
import { useHub } from '../../state/store';
import { setLocale } from '../../i18n';

const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);
const cli = (id: string): CliToolStatus => ({ id, label: id, bin: id, installed: true, authenticated: true }) as CliToolStatus;

describe('<Welcome>', () => {
  afterEach(() => Object.assign(initial, saved));
  beforeEach(() => {
    setLocale('es');
    setState({ settings: undefined, cliTools: [], repos: [], doctorReport: undefined, lumiDock: { corner: 'br', min: false } });
  });
  it('step 1 is a labelled modal dialog with the greeting and Lumi', () => {
    const out = renderToString(<Welcome />);
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    expect(out).toContain('aria-labelledby="welcome-title"');
    expect(out).toContain('¡Hola! Soy Lumi');
    expect(out).toContain('<svg');
    expect(out).toContain('Empezar');
    expect(out).toContain('Saltar');
    expect(out).not.toContain('Atrás');
    expect((out.match(/aria-current="step"/g) ?? []).length).toBe(1);
  });
  it('step 2 without any AI says so and offers to connect one', () => {
    const out = renderToString(<WelcomeStep step={2} />);
    expect(out).toContain('Aún no encuentro ninguna');
    expect(out).toContain('data-ready="false"');
  });
  it('step 2 marks a ready CLI', () => {
    setState({ cliTools: [cli('claude-code')] });
    const out = renderToString(<WelcomeStep step={2} />);
    expect(out).toContain('Encontré estas en tu equipo');
    expect(out).toContain('data-ready="true"');
  });
  it('step 3 asks for a folder, or confirms the repo it already has', () => {
    expect(renderToString(<WelcomeStep step={3} />)).toContain('Elige la carpeta');
    setState({ repos: [{ path: '/x/nexo', name: 'nexo', active: true }] });
    expect(renderToString(<WelcomeStep step={3} />)).toContain('Ya tengo nexo. Seguimos.');
  });
  it('step 4 lists the two extras', () => {
    const out = renderToString(<WelcomeStep step={4} />);
    expect(out).toContain('Dos extras');
    expect((out.match(/data-done=/g) ?? []).length).toBe(2);
  });
});
