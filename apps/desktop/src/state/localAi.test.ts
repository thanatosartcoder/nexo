import { describe, expect, it } from 'vitest';
import { LOCAL_PRESETS, agentLabelKey, fitLabelKey, internalModelOptions, isLoopbackUrl } from './localAi';

describe('localAi', () => {
  it('detects loopback URLs', () => {
    expect(isLoopbackUrl(LOCAL_PRESETS.ollama)).toBe(true);
    expect(isLoopbackUrl('http://127.0.0.1:8080/v1')).toBe(true);
    expect(isLoopbackUrl('http://[::1]:1234/v1')).toBe(true);
    expect(isLoopbackUrl('http://192.168.1.20:11434/v1')).toBe(false);
    expect(isLoopbackUrl('not a url')).toBe(false);
  });
  it('offers the cloud default and local models only', () => {
    const models = [
      { provider: 'local', model: 'local/llama3.2', label: 'llama3.2 · Local' },
      { provider: 'claude', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ] as const;
    const opts = internalModelOptions([...models]);
    expect(opts.map((o) => o.value)).toEqual(['', 'local/llama3.2']);
    expect(opts[0]?.label).toBe('');
    expect(opts[1]?.label).toBe('llama3.2 · Local');
  });
  it('maps fit and agent verdicts to typed message keys', () => {
    expect(fitLabelKey('good')).toBe('settings.local.fit.good');
    expect(fitLabelKey('tight')).toBe('settings.local.fit.tight');
    expect(fitLabelKey('no')).toBe('settings.local.fit.no');
    expect(fitLabelKey('unknown')).toBe('settings.local.fit.unknown');
    expect(agentLabelKey('yes')).toBe('settings.local.agent.yes');
    expect(agentLabelKey('internalOnly')).toBe('settings.local.agent.internalOnly');
    expect(agentLabelKey('unknown')).toBe('settings.local.agent.unknown');
  });
});
