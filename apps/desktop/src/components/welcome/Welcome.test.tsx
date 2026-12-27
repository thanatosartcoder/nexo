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
    setState({ settings: undefined, cliTools: [], repos: [], buildings: [], repoLanguages: [], detectedTestCommand: undefined, projectName: '', doctorReport: undefined, lumiDock: { corner: 'br', min: false }, theme: 'espresso' });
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

  it('step 1 carries the opening: a knot drawn with pathLength 100 and the intro class', () => {
    const out = renderToString(<Welcome />);
    expect(out).toContain('pathLength="100"');
    expect(out).toContain('nx-wl-intro');
    expect(out).toContain('@keyframes nx-wl-draw');
    // The greeting is in the DOM under the opening, so skipping only has to stop the animations.
    expect(out).toContain('Hola, soy Lumi.');
  });

  it('the footer has the travelling spark, on the first segment at step 1', () => {
    const out = renderToString(<Welcome />);
    expect(out).toContain('nx-wl-spark');
    expect(out).toContain('translateX(4px)');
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

  it('step 2 opens on story 1 of 6: six progress segments, the city scene and its text', () => {
    const out = renderToString(<WelcomeStep step={1} />);
    expect(out).toMatch(/<div class="nx-wl-stories" aria-hidden="true">/);
    expect(count(out, /<i data-s=/g)).toBe(6);
    expect(count(out, /data-s="cur"/g)).toBe(1);
    expect(count(out, /data-s="todo"/g)).toBe(5);
    expect(out).toContain('data-vignette="city"');
    expect(count(out, /class="nx-wl-iso"/g)).toBe(6);
    expect(out).toContain('01 / 06');
    expect(out).toMatch(/aria-live="off"><span[^>]*>Tu código como una ciudad/);
    expect(out).toContain('Capas del mapa');
    // Both halves of the scene are buttons, like the arrow keys.
    expect(out).toContain('aria-label="Función anterior"');
    expect(out).toContain('aria-label="Función siguiente"');
    expect(out).toContain('id="welcome-title"');
  });

  it('step 3 without any AI says so, every pill dashed with its action, and hides the preset', () => {
    setState({ cliTools: [{ ...cli('opencode'), installed: false }, { ...cli('claude-code'), authenticated: false }] });
    const out = renderToString(<WelcomeStep step={2} lumi={(a) => <i data-agents={a.join(',')} />} />);
    expect(out).toContain('Aún no encuentro ninguna');
    expect(count(out, /data-ready="false"/g)).toBe(4);
    expect(out).toContain('claude-code · Iniciar sesión →');
    expect(out).toContain('opencode · Instalar →');
    expect(out).toContain('IA local · Configurar →');
    // Nothing has appeared yet (the reveal runs in an effect), so no tentacle is lit.
    expect(out).toContain('data-agents=""');
    expect(out).not.toContain('data-preset=');
  });

  it('step 3 marks a ready CLI and offers the priority presets, pressing the one the table matches', () => {
    const table = {
      version: 2,
      defaultChain: ['gemini-4-neon', 'claude-sonnet-5-5'],
      rows: [{ levels: [3], label: 'x', chain: ['gemini-4-neon', 'claude-sonnet-5-5'] }],
    };
    setState({ cliTools: [cli('claude-code'), cli('antigravity')], settings: { table } as never });
    const out = renderToString(<WelcomeStep step={2} />);
    expect(out).toContain('Encontré estas en tu equipo');
    expect(out).toContain('claude-code · lista');
    expect(count(out, /data-ready="true"/g)).toBe(2);
    expect(count(out, /data-preset=/g)).toBe(3);
    expect(out).toMatch(/data-preset="balanced" aria-pressed="true"/);
    expect(out).toContain('Cuando elijo el modelo, prefieres');
  });

  it('step 4 asks for a folder without a repo', () => {
    const out = renderToString(<WelcomeStep step={3} />);
    expect(out).toContain('Elige la carpeta');
    expect(out).toContain('Elegir carpeta…');
    expect(out).not.toContain('nx-wl-iso');
  });

  it('step 4 raises one building per module (at most 10) with counters and the test command', () => {
    const bs = Array.from({ length: 12 }, (_, i) => ({ module: `m${i}`, baseHeight: i + 1 }));
    setState({
      repos: [{ path: '/x/nexo', name: 'nexo', active: true }],
      buildings: bs as never,
      repoLanguages: [{ name: 'TypeScript', color: '#000', loc: 9, pct: 72.4 }],
      detectedTestCommand: 'pnpm test',
    });
    const out = renderToString(<WelcomeStep step={3} />);
    expect(count(out, /data-building=/g)).toBe(10);
    expect(out).not.toContain('data-building="m0"');
    expect(out).toContain('aria-label="Mini ciudad de nexo"');
    expect(out).toContain('Tests: pnpm test');
    expect(out).toContain('Cambiar carpeta…');
    expect(out).toContain('TypeScript');
    // Counters start at 0 (they climb on requestAnimationFrame); the real value is there for screen readers.
    expect(out).toMatch(/<b aria-hidden="true">0<\/b><span class="sr-only">12<\/span>/);
    expect(out).toContain('<span class="sr-only">72%</span>');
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

  it('step 6 shows 3 first-task ideas for the repo and the two secondary pills', () => {
    setState({ projectName: 'shop', buildings: [{ module: 'checkout', baseHeight: 5 }, { module: 'ui', baseHeight: 2 }] as never });
    const out = renderToString(<WelcomeStep step={5} />);
    expect(count(out, /data-idea=/g)).toBe(3);
    expect(out).toContain('Explícame la arquitectura de shop');
    expect(out).toContain('Añade tests a checkout');
    expect(out).toContain('Mejora el README');
    expect(out).toContain('Generar un flujo a medida');
    expect(out).toContain('Ir a la ciudad');
  });

  it('step 6 ideas follow the language', async () => {
    await setLocale('en', { persist: false });
    setState({ projectName: 'shop' });
    expect(renderToString(<WelcomeStep step={5} />)).toContain('Explain the architecture of shop');
  });
});
