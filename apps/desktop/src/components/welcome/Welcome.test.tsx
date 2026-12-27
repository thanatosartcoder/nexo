import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { CliToolStatus } from '@hub/shared';
import { Welcome, WelcomeStep } from './Welcome';
import { useHub } from '../../state/store';
import { loadNamespace, setLocale } from '../../i18n';

const initial = useHub.getInitialState();
const saved = { ...initial };
const setState = (p: Partial<typeof initial>) => Object.assign(initial, p);
const cli = (id: string): CliToolStatus => ({ id, label: id, bin: id, installed: true, authenticated: true }) as CliToolStatus;
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;

describe('<Welcome>', () => {
  // Effects do not run under renderToString: the namespace must be in the dictionary before rendering.
  beforeAll(() => loadNamespace('welcome'));
  afterEach(() => Object.assign(initial, saved));
  beforeEach(async () => {
    await setLocale('es', { persist: false });
    setState({ settings: undefined, cliTools: [], repos: [], doctorReport: undefined, lumiDock: { corner: 'br', min: false }, theme: 'espresso' });
  });

  it('step 1 is a labelled modal dialog with the greeting, Lumi and its own stylesheet', () => {
    const out = renderToString(<Welcome />);
    expect(out).toContain('role="dialog"');
    expect(out).toContain('aria-modal="true"');
    expect(out).toContain('aria-labelledby="welcome-title"');
    expect(out).toContain('id="welcome-title"');
    expect(out).toContain('Hola, soy Lumi.');
    expect(out).toContain('Nexo · primera vez');
    expect(out).toContain('<svg');
    expect(out).toContain('nx-wl-wave');
    expect(out).toContain('@keyframes nx-wl-rise');
    expect(out).toContain('Saltar');
    expect(out).not.toContain('Atrás');
  });

  it('paints the active theme gradient and follows the theme in the store', () => {
    expect(renderToString(<Welcome />)).toContain('#3A2B20');
    setState({ theme: 'ocean' });
    expect(renderToString(<Welcome />)).toContain('#1D2F42');
  });

  it('the footer has 6 segments, aria-current on the first, the counter and a Next button', () => {
    const out = renderToString(<Welcome />);
    expect(count(out, /class="nx-wl-seg"/g)).toBe(6);
    expect(count(out, /aria-current="step"/g)).toBe(1);
    // The current segment is the first one: filled and marked; the rest are empty.
    expect(out).toMatch(/<ol[^>]*><li class="nx-wl-seg" data-on="true" aria-current="step">/);
    expect(count(out, /data-on="false"><i>/g)).toBe(5);
    expect(out).toContain('Paso 1 de 6');
    expect(out).toMatch(/1<!-- -->\/<!-- -->6/);
    expect(out).toContain('aria-label="Siguiente"');
  });

  it('renders in English after a language switch', async () => {
    await setLocale('en', { persist: false });
    const out = renderToString(<Welcome />);
    expect(out).toContain('Hi, I’m Lumi.');
    expect(out).toContain('Skip');
  });

  it('step 2 presents the six features', () => {
    const out = renderToString(<WelcomeStep step={1} />);
    expect(count(out, /data-feature=/g)).toBe(6);
    expect(out).toContain('Tu código como una ciudad');
    expect(out).toContain('Diff estilo IDE');
  });

  it('step 3 without any AI says so and offers to connect one', () => {
    const out = renderToString(<WelcomeStep step={2} />);
    expect(out).toContain('Aún no encuentro ninguna');
    expect(out).toContain('data-ready="false"');
    expect(out).toContain('Conectar una IA');
  });

  it('step 3 marks a ready CLI', () => {
    setState({ cliTools: [cli('claude-code')] });
    const out = renderToString(<WelcomeStep step={2} />);
    expect(out).toContain('Encontré estas en tu equipo');
    expect(out).toContain('data-ready="true"');
    expect(out).not.toContain('Conectar una IA');
  });

  it('step 4 asks for a folder, or confirms the repo it already has', () => {
    expect(renderToString(<WelcomeStep step={3} />)).toContain('Elige la carpeta');
    setState({ repos: [{ path: '/x/nexo', name: 'nexo', active: true }] });
    expect(renderToString(<WelcomeStep step={3} />)).toContain('Ya tengo nexo. Seguimos.');
  });

  it('step 5 shows the 6 theme swatches with the active one pressed, both languages, notices and the two extras', () => {
    const out = renderToString(<WelcomeStep step={4} />);
    expect(count(out, /data-theme-swatch=/g)).toBe(6);
    expect(out).toMatch(/data-theme-swatch="espresso" aria-pressed="true"/);
    expect(count(out, /data-lang=/g)).toBe(2);
    expect(out).toMatch(/data-lang="es" aria-pressed="true"/);
    expect(out).toContain('English');
    expect(out).toContain('Se agota una cuota');
    expect(count(out, /data-done=/g)).toBe(2);
  });

  it('step 5 reflects saved notification prefs', () => {
    setState({ settings: { notifications: { quotaExhausted: false } } as never });
    const out = renderToString(<WelcomeStep step={4} />);
    expect(count(out, /aria-pressed="false"[^>]*>Se agota una cuota/g)).toBe(1);
  });

  it('step 6 closes with Lumi’s invitation, Lumi kept out of the set that fades while she flies', () => {
    const out = renderToString(<WelcomeStep step={5} lumi={<i data-lumi />} />);
    expect(out).toContain('Todo listo para empezar');
    expect(out).toMatch(/<div class="nx-wl-keep"[^>]*><i data-lumi="true"><\/i><p class="nx-wl-bubble">/);
  });
});
