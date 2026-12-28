import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { HubCommand, HubSettings } from '@hub/shared';
import { LumiSectionView } from './LumiSection';

type ToggleProps = { label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void };
type PillProps = { children?: string; disabled?: boolean; onClick?: () => void };
type InputProps = { disabled?: boolean; onBlur: (e: unknown) => void; onKeyDown: (e: unknown) => void };
const captured: ToggleProps[] = [];
const pills: PillProps[] = [];
const inputs: InputProps[] = [];
// Real Toggle markup for the render tests; the last test reads the props the section hands to it.
vi.mock('../../components/primitives', async (orig) => {
  const real = await orig<typeof import('../../components/primitives')>();
  return {
    ...real,
    Pill: (p: PillProps) => {
      pills.push(p);
      return (real.Pill as (p: PillProps) => unknown)(p);
    },
    Toggle: (p: ToggleProps) => {
      captured.push(p);
      return real.Toggle(p);
    },
  };
});

vi.mock('../../components/fields', async (orig) => {
  const real = await orig<typeof import('../../components/fields')>();
  return {
    ...real,
    TextInput: (p: InputProps) => {
      inputs.push(p);
      return (real.TextInput as (p: InputProps) => unknown)(p);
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
    const chatter = out.match(/<button[^>]*aria-pressed[^>]*>/g)!.slice(0, 3);
    expect(chatter).toHaveLength(3);
    for (const b of chatter) expect(b).toContain('disabled');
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

  const on = { enabled: true, kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 4, scope: 'mine' as const };
  const mount = (settings: HubSettings) => {
    const send = vi.fn<(c: HubCommand) => void>();
    pills.length = 0;
    inputs.length = 0;
    renderToString(<LumiSectionView settings={settings} send={send} />);
    return send;
  };

  it('sends the chatter level', () => {
    const send = mount({ ...base, automation: on });
    pills.find((p) => p.children === 'Mucho')!.onClick!();
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { lumiChatter: 'chatty' } });
  });

  it('sends the full automation object when the scope changes', () => {
    const send = mount({ ...base, automation: on });
    pills.find((p) => p.children === 'Todos')!.onClick!();
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { automation: { ...on, scope: 'all' } } });
  });

  it('commits the daily limit on Enter and on blur, clamped', () => {
    const send = mount({ ...base, automation: on });
    const preventDefault = vi.fn();
    inputs[0]!.onKeyDown({ key: 'Enter', preventDefault, currentTarget: { value: '25' } });
    expect(preventDefault).toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { automation: { ...on, dailyCap: 20 } } });
    send.mockClear();
    inputs[0]!.onKeyDown({ key: 'a', preventDefault, currentTarget: { value: '9' } });
    inputs[0]!.onBlur({ currentTarget: { value: '' } });
    inputs[0]!.onBlur({ currentTarget: { value: '4' } });
    expect(send).not.toHaveBeenCalled();
    inputs[0]!.onBlur({ currentTarget: { value: '7' } });
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { automation: { ...on, dailyCap: 7 } } });
  });
});
