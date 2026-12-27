import { describe, expect, it } from 'vitest';
import { readMachine } from './machine';
const os = (platform: string, arch: string) => ({
  totalmem: () => 24 * 2 ** 30, freemem: () => 10 * 2 ** 30, cpus: () => [{ model: 'Apple M4' }] as never,
  platform: () => platform as never, arch: () => arch as never, homedir: () => '/home/u',
});
describe('readMachine', () => {
  it('reads RAM, chip, unified memory and free disk of the models folder', async () => {
    const seen: string[] = [];
    const m = await readMachine({ os: os('darwin', 'arm64'), env: {}, statfs: async (p) => { seen.push(p); return { bavail: 84 * 2 ** 18, bsize: 4096 }; } });
    expect(m).toEqual({ totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84 });
    expect(seen[0]).toBe('/home/u/.ollama/models');
  });
  it('honours OLLAMA_MODELS, falls back to the parent and omits disk when unreadable', async () => {
    const seen: string[] = [];
    const m = await readMachine({ os: os('linux', 'x64'), env: { OLLAMA_MODELS: '/data/m' }, statfs: async (p) => { seen.push(p); throw new Error('ENOENT'); } });
    expect(seen).toEqual(['/data/m', '/data']);
    expect(m.unifiedMemory).toBe(false);
    expect(m.diskFreeGb).toBeUndefined();
  });
});
