import * as nodeOs from 'node:os';
import { execFile } from 'node:child_process';
import { readFile as fsReadFile, statfs as fsStatfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { MachineFormFactor, MachineInfo } from '@hub/shared';

const GB = 2 ** 30;
const round1 = (n: number) => Math.round(n * 10) / 10;
/** Every external probe gives up after this long. */
export const PROBE_TIMEOUT_MS = 3000;

/** Runs a program and resolves with its stdout. Rejects on error or timeout. */
export type RunProbe = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
export type ReadProbe = (path: string) => Promise<string>;

const defaultRun: RunProbe = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(String(stdout))));
  });
const defaultRead: ReadProbe = (p) => fsReadFile(p, 'utf8');

export interface MachineIdentity {
  vendor?: string;
  model?: string;
  chip?: string;
  formFactor: MachineFormFactor;
}

export function formFactorFromMacName(name: string): MachineFormFactor {
  if (name.startsWith('MacBook')) return 'laptop';
  if (name.startsWith('Mac mini') || name.startsWith('Mac Studio')) return 'mini';
  if (name.startsWith('iMac')) return 'desktop';
  if (name.startsWith('Mac Pro')) return 'tower';
  return 'unknown';
}

/** SMBIOS chassis type (Linux `chassis_type`, Windows `ChassisTypes`) to a form factor. */
export function formFactorFromChassis(n: number | undefined): MachineFormFactor {
  if (n === undefined) return 'unknown';
  if ([8, 9, 10, 14, 31, 32].includes(n)) return 'laptop';
  if ([35, 36].includes(n)) return 'mini';
  if ([3, 4, 6, 7].includes(n)) return 'tower';
  if (n === 13) return 'desktop';
  return 'unknown';
}

/** Firmware placeholders that are not a real maker or model. */
const PLACEHOLDER = /^(to be filled|system (manufacturer|product name)|default string|not applicable|o\.e\.m\.|none|unknown)/i;
const clean = (s: unknown): string | undefined => {
  if (typeof s !== 'string') return undefined;
  const t = s.trim();
  return t && !PLACEHOLDER.test(t) ? t : undefined;
};
const identity = (vendor: unknown, model: unknown, formFactor: MachineFormFactor, chip?: unknown): MachineIdentity => {
  const v = clean(vendor);
  const m = clean(model);
  const c = clean(chip);
  return { ...(v ? { vendor: v } : {}), ...(m ? { model: m } : {}), ...(c ? { chip: c } : {}), formFactor };
};

export function parseSystemProfiler(json: string): MachineIdentity | undefined {
  try {
    const hw = (JSON.parse(json) as { SPHardwareDataType?: { machine_name?: unknown; chip_type?: unknown }[] }).SPHardwareDataType?.[0];
    if (!hw || typeof hw.machine_name !== 'string') return undefined;
    return identity('Apple', hw.machine_name, formFactorFromMacName(hw.machine_name), hw.chip_type);
  } catch {
    return undefined;
  }
}

/** Available bytes from `vm_stat`: (free + inactive + speculative + purgeable) × the page size in its header. */
export function parseVmStat(text: string): number | undefined {
  const page = /page size of (\d+) bytes/.exec(text);
  if (!page) return undefined;
  const pages = (label: string) => {
    const m = new RegExp(`^Pages ${label}:\\s+(\\d+)\\.?\\s*$`, 'm').exec(text);
    return m ? Number(m[1]) : undefined;
  };
  const free = pages('free');
  if (free === undefined) return undefined;
  return (free + (pages('inactive') ?? 0) + (pages('speculative') ?? 0) + (pages('purgeable') ?? 0)) * Number(page[1]);
}

/** `MemAvailable` from `/proc/meminfo`, in bytes. */
export function parseMemAvailable(text: string): number | undefined {
  const m = /^MemAvailable:\s+(\d+)\s*kB/m.exec(text);
  return m ? Number(m[1]) * 1024 : undefined;
}

/** The compact JSON printed by the PowerShell probe: `{ m: Manufacturer, n: Model, t: ChassisTypes }`. */
export function parseWindowsIdentity(json: string): MachineIdentity | undefined {
  try {
    const o = JSON.parse(json) as { m?: unknown; n?: unknown; t?: unknown };
    const t = Array.isArray(o.t) ? o.t[0] : o.t;
    return identity(o.m, o.n, formFactorFromChassis(typeof t === 'number' ? t : undefined));
  } catch {
    return undefined;
  }
}

const WIN_PROBE =
  '$c=Get-CimInstance Win32_ComputerSystem;$e=Get-CimInstance Win32_SystemEnclosure;' +
  '@{m=$c.Manufacturer;n=$c.Model;t=@($e.ChassisTypes)}|ConvertTo-Json -Compress';

/** Maker, model and form factor. Never throws: any failure is `{ formFactor: 'unknown' }`. */
export async function readMachineIdentity(deps: { platform: string; run: RunProbe; readFile: ReadProbe }): Promise<MachineIdentity> {
  const unknown: MachineIdentity = { formFactor: 'unknown' };
  try {
    if (deps.platform === 'darwin') {
      return parseSystemProfiler(await deps.run('system_profiler', ['SPHardwareDataType', '-json'], PROBE_TIMEOUT_MS)) ?? unknown;
    }
    if (deps.platform === 'linux') {
      const dmi = (f: string) => deps.readFile(`/sys/class/dmi/id/${f}`).catch(() => undefined);
      const [vendor, product, chassis] = await Promise.all([dmi('sys_vendor'), dmi('product_name'), dmi('chassis_type')]);
      const n = chassis !== undefined ? Number.parseInt(chassis.trim(), 10) : NaN;
      return identity(vendor, product, formFactorFromChassis(Number.isFinite(n) ? n : undefined));
    }
    if (deps.platform === 'win32') {
      const out = await deps.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_PROBE], PROBE_TIMEOUT_MS);
      return parseWindowsIdentity(out) ?? unknown;
    }
  } catch {
    /* fall through */
  }
  return unknown;
}

/** Bytes the OS can hand out now, reclaimable cache included; `undefined` when the probe fails. */
async function availableBytes(platform: string, run: RunProbe, readFile: ReadProbe): Promise<number | undefined> {
  try {
    if (platform === 'darwin') return parseVmStat(await run('vm_stat', [], PROBE_TIMEOUT_MS));
    if (platform === 'linux') return parseMemAvailable(await readFile('/proc/meminfo'));
  } catch {
    /* fall back */
  }
  return undefined;
}

/**
 * The identity does not change while the process lives, so a real answer is kept. An 'unknown' one usually
 * means a probe failed or timed out (a cold PowerShell can take over 3 s): it is not kept, the next read retries.
 */
export function makeIdentityCache(): (load: () => Promise<MachineIdentity>) => Promise<MachineIdentity> {
  let cached: Promise<MachineIdentity> | undefined;
  return (load) => {
    if (cached) return cached;
    const p = load();
    cached = p;
    void p.then((id) => {
      if (id.formFactor === 'unknown' && cached === p) cached = undefined;
    });
    return p;
  };
}
/** Only the default probes are cached; injected ones (tests) always run. */
const identityCache = makeIdentityCache();

/** RAM, chip, identity and disk of the Ollama models folder. All inputs are injectable for tests. */
export async function readMachine(
  deps: {
    os?: Pick<typeof nodeOs, 'totalmem' | 'freemem' | 'cpus' | 'platform' | 'arch' | 'homedir'>;
    statfs?: (p: string) => Promise<{ bavail: number; bsize: number; blocks?: number }>;
    env?: NodeJS.ProcessEnv;
    run?: RunProbe;
    readFile?: ReadProbe;
  } = {},
): Promise<MachineInfo> {
  const os = deps.os ?? nodeOs;
  const statfs = deps.statfs ?? ((p: string) => fsStatfs(p));
  const env = deps.env ?? process.env;
  const run = deps.run ?? defaultRun;
  const readFile = deps.readFile ?? defaultRead;
  const platform = os.platform();
  const injected = deps.run !== undefined || deps.readFile !== undefined;
  const avail = availableBytes(platform, run, readFile);
  const idPromise = injected ? readMachineIdentity({ platform, run, readFile }) : identityCache(() => readMachineIdentity({ platform, run, readFile }));
  const dir = env.OLLAMA_MODELS || join(os.homedir(), '.ollama', 'models');
  let diskFreeGb: number | undefined;
  let diskTotalGb: number | undefined;
  for (const p of [dir, dirname(dir)]) {
    try {
      const s = await statfs(p);
      diskFreeGb = round1((s.bavail * s.bsize) / GB);
      if (typeof s.blocks === 'number' && s.blocks > 0) diskTotalGb = round1((s.blocks * s.bsize) / GB);
      break;
    } catch {
      /* try the parent */
    }
  }
  const [freeBytes, id] = await Promise.all([avail, idPromise]);
  return {
    totalRamGb: round1(os.totalmem() / GB),
    freeRamGb: round1((freeBytes ?? os.freemem()) / GB),
    chip: id.chip || os.cpus()[0]?.model?.trim() || 'unknown',
    unifiedMemory: platform === 'darwin' && os.arch() === 'arm64',
    ...(diskFreeGb !== undefined ? { diskFreeGb } : {}),
    ...(diskTotalGb !== undefined ? { diskTotalGb } : {}),
    ...(id.vendor ? { vendor: id.vendor } : {}),
    ...(id.model ? { model: id.model } : {}),
    formFactor: id.formFactor,
  };
}
