import { describe, expect, it } from 'vitest';
import { SETTINGS_SECTIONS, SETTINGS_SECTION_KEY, readSettingsSection, writeSettingsSection } from './sections';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('settings sections', () => {
  it('lists the eight sections in order', () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(['general', 'routing', 'local', 'providers', 'code', 'workspaces', 'integrations', 'lumi']);
  });
  it('defaults to general and remembers the last one', () => {
    const s = mem();
    expect(readSettingsSection(s)).toBe('general');
    writeSettingsSection('local', s);
    expect(s.getItem(SETTINGS_SECTION_KEY)).toBe('local');
    expect(readSettingsSection(s)).toBe('local');
  });
  it('ignores unknown stored values and storage errors', () => {
    const s = mem();
    s.setItem(SETTINGS_SECTION_KEY, 'nope');
    expect(readSettingsSection(s)).toBe('general');
    expect(readSettingsSection({ getItem: () => { throw new Error('denied'); } })).toBe('general');
  });
  it('survives a localStorage getter that throws', () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(readSettingsSection()).toBe('general');
      expect(() => writeSettingsSection('local')).not.toThrow();
    } finally {
      if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
