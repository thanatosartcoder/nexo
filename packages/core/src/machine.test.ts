import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formFactorFromChassis,
  formFactorFromMacName,
  makeIdentityCache,
  parseMemAvailable,
  parseSystemProfiler,
  parseVmStat,
  parseWindowsIdentity,
  readMachine,
  readMachineIdentity,
} from './machine';
const GB = 2 ** 30;
const os = (platform: string, arch: string) => ({
  totalmem: () => 24 * GB, freemem: () => 10 * GB, cpus: () => [{ model: 'Apple M4' }] as never,
  platform: () => platform as never, arch: () => arch as never, homedir: () => '/home/u',
});
const noRun = async () => { throw new Error('no probe'); };
const noFile = async () => { throw new Error('ENOENT'); };

const VM_STAT = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                   582056.
Pages active:                                 291426.
Pages inactive:                               290953.
Pages speculative:                              1629.
Pages throttled:                                   0.
Pages wired down:                             209081.
Pages purgeable:                               33841.
"Translation faults":                     2272178592.
`;
const SP = JSON.stringify({
  SPHardwareDataType: [{ _name: 'hardware_overview', chip_type: 'Apple M4', machine_model: 'Mac16,12', machine_name: 'MacBook Air', physical_memory: '24 GB' }],
});

describe('readMachine', () => {
  it('reads RAM, chip, unified memory and free and total disk of the models folder', async () => {
    const seen: string[] = [];
    const m = await readMachine({ os: os('darwin', 'arm64'), env: {}, run: noRun, readFile: noFile, statfs: async (p) => { seen.push(p); return { bavail: 84 * 2 ** 18, bsize: 4096, blocks: 460 * 2 ** 18 }; } });
    expect(m).toEqual({ totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84, diskTotalGb: 460, formFactor: 'unknown' });
    expect(seen[0]).toBe(join('/home/u', '.ollama', 'models'));
  });
  it('honours OLLAMA_MODELS, falls back to the parent and omits disk when unreadable', async () => {
    const seen: string[] = [];
    const m = await readMachine({ os: os('linux', 'x64'), env: { OLLAMA_MODELS: '/data/m' }, run: noRun, readFile: noFile, statfs: async (p) => { seen.push(p); throw new Error('ENOENT'); } });
    expect(seen).toEqual(['/data/m', '/data']);
    expect(m.unifiedMemory).toBe(false);
    expect(m.diskFreeGb).toBeUndefined();
    expect(m.diskTotalGb).toBeUndefined();
  });
  it('on macOS uses vm_stat for available memory and system_profiler for the identity', async () => {
    const calls: string[] = [];
    const run = async (cmd: string, args: string[], timeoutMs: number) => {
      calls.push(`${cmd} ${args.join(' ')}`);
      expect(timeoutMs).toBeLessThanOrEqual(3000);
      return cmd === 'vm_stat' ? VM_STAT : SP;
    };
    const m = await readMachine({ os: os('darwin', 'arm64'), env: {}, run, readFile: noFile, statfs: noFile });
    expect(m.freeRamGb).toBe(13.9); // (582056 + 290953 + 1629 + 33841) × 16 KiB
    expect(m).toMatchObject({ vendor: 'Apple', model: 'MacBook Air', chip: 'Apple M4', formFactor: 'laptop' });
    expect(calls).toEqual(['vm_stat ', 'system_profiler SPHardwareDataType -json']);
  });
  it('on Linux uses MemAvailable and DMI files', async () => {
    const files: Record<string, string> = {
      '/proc/meminfo': 'MemTotal:       16303740 kB\nMemFree:          812344 kB\nMemAvailable:    9437184 kB\n',
      '/sys/class/dmi/id/sys_vendor': 'LENOVO\n',
      '/sys/class/dmi/id/product_name': 'ThinkPad X1 Carbon\n',
      '/sys/class/dmi/id/chassis_type': '10\n',
    };
    const m = await readMachine({ os: os('linux', 'x64'), env: {}, run: noRun, readFile: async (p) => { if (p in files) return files[p]!; throw new Error('ENOENT'); }, statfs: noFile });
    expect(m).toMatchObject({ freeRamGb: 9, vendor: 'LENOVO', model: 'ThinkPad X1 Carbon', formFactor: 'laptop' });
  });
  it('falls back to os.freemem and an unknown identity when every probe fails', async () => {
    for (const p of ['darwin', 'linux', 'win32']) {
      const m = await readMachine({ os: os(p, 'x64'), env: {}, run: noRun, readFile: noFile, statfs: noFile });
      expect(m.freeRamGb).toBe(10);
      expect(m.formFactor).toBe('unknown');
      expect(m).not.toHaveProperty('vendor');
      expect(m).not.toHaveProperty('model');
    }
  });
  it('falls back when vm_stat output is garbage', async () => {
    const m = await readMachine({ os: os('darwin', 'arm64'), env: {}, run: async () => 'nonsense', readFile: noFile, statfs: noFile });
    expect(m.freeRamGb).toBe(10);
    expect(m.formFactor).toBe('unknown');
  });
});

describe('readMachineIdentity', () => {
  it('reads Windows maker, model and chassis through PowerShell', async () => {
    let seen = '';
    const id = await readMachineIdentity({
      platform: 'win32',
      run: async (cmd, args) => { seen = cmd; void args; return '{"m":"Dell Inc.","n":"OptiPlex 7090","t":[3]}'; },
      readFile: noFile,
    });
    expect(seen).toBe('powershell.exe');
    expect(id).toEqual({ vendor: 'Dell Inc.', model: 'OptiPlex 7090', formFactor: 'tower' });
  });
  it('never throws on an unknown platform', async () => {
    expect(await readMachineIdentity({ platform: 'aix', run: noRun, readFile: noFile })).toEqual({ formFactor: 'unknown' });
  });
});

describe('makeIdentityCache', () => {
  it('caches a real identity but retries after a failed or timed-out probe', async () => {
    const cache = makeIdentityCache();
    let calls = 0;
    const results = [{ formFactor: 'unknown' as const }, { vendor: 'Dell Inc.', formFactor: 'tower' as const }, { formFactor: 'laptop' as const }];
    const load = async () => results[calls++]!;
    expect(await cache(load)).toEqual({ formFactor: 'unknown' });
    expect(await cache(load)).toEqual({ vendor: 'Dell Inc.', formFactor: 'tower' });
    expect(await cache(load)).toEqual({ vendor: 'Dell Inc.', formFactor: 'tower' });
    expect(calls).toBe(2);
  });
});

describe('machine parsers', () => {
  it('maps Mac names to form factors', () => {
    expect(formFactorFromMacName('MacBook Air')).toBe('laptop');
    expect(formFactorFromMacName('MacBook Pro')).toBe('laptop');
    expect(formFactorFromMacName('Mac mini')).toBe('mini');
    expect(formFactorFromMacName('Mac Studio')).toBe('mini');
    expect(formFactorFromMacName('iMac')).toBe('desktop');
    expect(formFactorFromMacName('Mac Pro')).toBe('tower');
    expect(formFactorFromMacName('Something')).toBe('unknown');
  });
  it('maps SMBIOS chassis types to form factors', () => {
    for (const n of [8, 9, 10, 14, 31, 32]) expect(formFactorFromChassis(n)).toBe('laptop');
    for (const n of [35, 36]) expect(formFactorFromChassis(n)).toBe('mini');
    for (const n of [3, 4, 6, 7]) expect(formFactorFromChassis(n)).toBe('tower');
    expect(formFactorFromChassis(13)).toBe('desktop');
    expect(formFactorFromChassis(1)).toBe('unknown');
    expect(formFactorFromChassis(undefined)).toBe('unknown');
  });
  it('parses system_profiler JSON', () => {
    expect(parseSystemProfiler(SP)).toEqual({ vendor: 'Apple', model: 'MacBook Air', chip: 'Apple M4', formFactor: 'laptop' });
    expect(parseSystemProfiler('{}')).toBeUndefined();
    expect(parseSystemProfiler('not json')).toBeUndefined();
  });
  it('parses vm_stat with the page size from the header', () => {
    expect(parseVmStat(VM_STAT)).toBe((582056 + 290953 + 1629 + 33841) * 16384);
    expect(parseVmStat(VM_STAT.replace('16384', '4096'))).toBe((582056 + 290953 + 1629 + 33841) * 4096);
    expect(parseVmStat('Pages free: 10.')).toBeUndefined();
    expect(parseVmStat('')).toBeUndefined();
  });
  it('parses MemAvailable from /proc/meminfo', () => {
    expect(parseMemAvailable('MemTotal: 100 kB\nMemAvailable:    2048 kB\n')).toBe(2048 * 1024);
    expect(parseMemAvailable('MemTotal: 100 kB\n')).toBeUndefined();
  });
  it('parses the PowerShell identity and drops placeholder strings', () => {
    expect(parseWindowsIdentity('{"m":"LENOVO","n":"20XW","t":10}')).toEqual({ vendor: 'LENOVO', model: '20XW', formFactor: 'laptop' });
    expect(parseWindowsIdentity('{"m":"To Be Filled By O.E.M.","n":"System Product Name","t":[]}')).toEqual({ formFactor: 'unknown' });
    expect(parseWindowsIdentity('')).toBeUndefined();
  });
});
