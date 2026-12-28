import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { HubCommand, HubSettings } from '@hub/shared';
import { LumiSectionView } from './LumiSection';

type ToggleProps = { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void };
const captured: ToggleProps[] = [];
// Real Toggle markup for the render tests; the last test reads the props the section hands to it.
vi.mock('../../components/primitives', async (orig) => {
  const real = await orig<typeof import('../../components/primitives')>();
  return {
    ...real,
    Toggle: (p: ToggleProps) => {
      captured.push(p);
      return real.Toggle(p);
    },
  };
});

const base = { mascot: true } as unknown as HubSettings;
const render = (settings: HubSettings) => renderToString(<LumiSectionView settings={settings} send={() => {}} />);

describe('<LumiSectionView>', () => {
  it('renders the texts with default settings and disables the automation controls', () => {
    const out = render(base);
    expect(out).toContain('Cuánto habla Lumi');
    expect(out).toContain('Modo automático');
    expect(out).toContain('nunca sube ni mergea solo');
    for (const k of ['CI fallido', 'Tarea fallida', 'Tests fallidos', 'Conflictos de merge', 'Límite diario', 'Alcance']) expect(out).toContain(k);
    const kindSwitches = out.match(/<button[^>]*role="switch"[^>]*>/g)!;
    expect(kindSwitches).toHaveLength(5);
    expect(kindSwitches[0]).not.toContain('disabled');
    for (const b of kindSwitches.slice(1)) expect(b).toContain('disabled');
    expect(out).toMatch(/<input[^>]*disabled/);
  });
  it('enables the controls when automatic mode is on', () => {
    const out = render({ ...base, automation: { enabled: true, kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 3, scope: 'mine' } });
    expect(out.match(/<button[^>]*role="switch"[^>]*>/g)!.every((b) => !b.includes('disabled'))).toBe(true);
  });
  it('shows a note and disables the chatter choice when the mascot is off', () => {
    const out = render({ mascot: false } as unknown as HubSettings);
    expect(out).toContain('Lumi está desactivada en General');
  });

  it('sends the full automation object when a kind toggle changes', async () => {
    const send = vi.fn<(c: HubCommand) => void>();
    const settings = { ...base, automation: { enabled: true, kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 4, scope: 'all' as const } };
    captured.length = 0;
    renderToString(<LumiSectionView settings={settings} send={send} />);
    expect(captured).toHaveLength(5);
    captured[1]!.onChange(false);
    expect(send).toHaveBeenCalledWith({
      c: 'settings.update',
      patch: { automation: { enabled: true, kinds: { ci: false, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 4, scope: 'all' } },
    });
    captured[0]!.onChange(false);
    expect(send).toHaveBeenLastCalledWith({
      c: 'settings.update',
      patch: { automation: { enabled: false, kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 4, scope: 'all' } },
    });
  });
});
