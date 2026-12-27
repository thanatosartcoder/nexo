import * as nodeOs from 'node:os';
import { statfs as fsStatfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { MachineInfo } from '@hub/shared';

const GB = 2 ** 30;
const round1 = (n: number) => Math.round(n * 10) / 10;

/** RAM, chip and free disk of the Ollama models folder. All inputs are injectable for tests. */
export async function readMachine(
  deps: {
    os?: Pick<typeof nodeOs, 'totalmem' | 'freemem' | 'cpus' | 'platform' | 'arch' | 'homedir'>;
    statfs?: (p: string) => Promise<{ bavail: number; bsize: number }>;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<MachineInfo> {
  const os = deps.os ?? nodeOs;
  const statfs = deps.statfs ?? ((p: string) => fsStatfs(p));
  const env = deps.env ?? process.env;
  const dir = env.OLLAMA_MODELS || join(os.homedir(), '.ollama', 'models');
  let diskFreeGb: number | undefined;
  for (const p of [dir, dirname(dir)]) {
    try {
      const s = await statfs(p);
      diskFreeGb = round1((s.bavail * s.bsize) / GB);
      break;
    } catch {
      /* try the parent */
    }
  }
  return {
    totalRamGb: round1(os.totalmem() / GB),
    freeRamGb: round1(os.freemem() / GB),
    chip: os.cpus()[0]?.model?.trim() || 'unknown',
    unifiedMemory: os.platform() === 'darwin' && os.arch() === 'arm64',
    ...(diskFreeGb !== undefined ? { diskFreeGb } : {}),
  };
}
