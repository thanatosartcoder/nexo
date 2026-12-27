import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { Lumi } from './Lumi';
import { PoseAccessory } from './poses';
import type { LumiPose } from './types';
import { providerColor } from '@hub/ui';

const html = (p: Parameters<typeof Lumi>[0]) => renderToString(<Lumi {...p} />);

describe('<Lumi>', () => {
  it('is an accessible image with the given label', () => {
    const out = html({ mood: 'idle', size: 'md', label: 'Lumi: idle' });
    expect(out).toContain('role="img"');
    expect(out).toContain('aria-label="Lumi: idle"');
  });
  it('renders every mood and size', () => {
    for (const mood of ['idle', 'working', 'success', 'error', 'sleeping'] as const)
      for (const size of ['sm', 'md', 'lg'] as const)
        expect(html({ mood, size, label: 'x' })).toContain(`data-mood="${mood}"`);
  });
  it('lights one tentacle per agent in its provider colour, at most eight', () => {
    const out = html({ mood: 'working', size: 'md', label: 'x', agents: ['local', 'opencode'] });
    expect(out).toContain(providerColor.local);
    expect(out).toContain(providerColor.opencode);
    const many = html({ mood: 'working', size: 'md', label: 'x', agents: Array(12).fill('claude') });
    expect((many.match(/data-tentacle="lit"/g) ?? []).length).toBe(8);
  });
  it('draws suckers only above sm and a pose accessory only at lg', () => {
    expect(html({ mood: 'idle', size: 'sm', label: 'x' })).not.toContain('data-sucker');
    expect(html({ mood: 'idle', size: 'md', label: 'x' })).toContain('data-sucker');
    expect(html({ mood: 'idle', size: 'md', label: 'x', pose: 'fishing' })).not.toContain('data-pose="fishing"');
    // The accessory is lazy, so renderToString only shows its Suspense fallback; lg must not crash.
    expect(html({ mood: 'idle', size: 'lg', label: 'x', pose: 'fishing' })).toContain('data-mood="idle"');
    expect(html({ mood: 'idle', size: 'sm', label: 'x', pose: 'trophy' })).not.toContain('data-pose');
  });
  it('draws every pose accessory', () => {
    for (const pose of ['notebook', 'fishing', 'sandcastle', 'drawing', 'reading', 'trophy'] as LumiPose[])
      expect(renderToString(<PoseAccessory pose={pose} />)).toContain(`data-pose="${pose}"`);
  });
});
