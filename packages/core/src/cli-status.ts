import { execProgram, locate } from '@hub/adapters';
import { msg, type CliToolStatus, type ProviderAdapter } from '@hub/shared';

async function probeBin(bin: string, args: string[], timeout = 3_000): Promise<{ ok: boolean; out: string }> {
  try {
    const { stdout, stderr } = await execProgram(bin, args, { timeout, maxBuffer: 512 * 1024 });
    return { ok: true, out: `${stdout}\n${stderr}`.trim() };
  } catch (err: any) {
    const out = `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim();
    return { ok: false, out };
  }
}

function firstVersionLine(text: string): string | undefined {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return undefined;
  const ver = /\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?/.exec(line);
  return ver ? ver[0] : line.slice(0, 32);
}

const ADAPTER_META: Record<string, { label: string; bin: string }> = {
  'claude-code': { label: 'Claude Code', bin: 'claude' },
  antigravity: { label: 'Antigravity (Gemini)', bin: 'agy' },
  opencode: { label: 'OpenCode', bin: 'opencode' },
};

/**
 * Probes installed CLI tools and login state (SPEC §12.1 #7).
 * Never touches OAuth credentials — only calls official binaries (`--version`, `gh auth status`).
 * `noteMsg` is the coded note (Fase 18); `note` stays as a Spanish fallback for older desktops.
 */
export async function probeCliTools(
  adapters: readonly ProviderAdapter[],
  installed: ReadonlySet<ProviderAdapter>,
  modelCountByProvider: ReadonlyMap<string, number>,
  ghBin = 'gh',
): Promise<CliToolStatus[]> {
  // The local adapter is not a CLI: Doctor shows it under its own `local.*` checks.
  const adapterChecks = adapters.filter((a) => a.id !== 'local').map(async (a): Promise<CliToolStatus> => {
    const meta = ADAPTER_META[a.id] ?? { label: a.id, bin: a.id };
    const isInst = installed.has(a) || (await a.isInstalled().catch(() => false));
    if (!isInst) {
      return { id: a.id, label: meta.label, bin: meta.bin, installed: false, authenticated: false, noteMsg: msg('cli.notInstalled'), note: 'No instalado en PATH' };
    }
    const [verRes, auth] = await Promise.all([
      probeBin(meta.bin, ['--version']),
      a.isAuthenticated().catch(() => false),
    ]);
    const count = modelCountByProvider.get(a.provider) ?? 0;
    return {
      id: a.id,
      label: meta.label,
      bin: meta.bin,
      installed: true,
      version: verRes.ok ? firstVersionLine(verRes.out) : undefined,
      path: locate(meta.bin),
      authenticated: auth,
      noteMsg: auth ? msg('cli.modelsAvailable', { count }) : msg('cli.loginPending'),
      note: auth ? `${count} modelo${count === 1 ? '' : 's'} disponible${count === 1 ? '' : 's'}` : 'Sesión pendiente',
    };
  });

  const ghCheck = (async (): Promise<CliToolStatus> => {
    const ver = await probeBin(ghBin, ['--version']);
    if (!ver.ok) {
      return { id: 'gh', label: 'GitHub CLI', bin: ghBin, installed: false, authenticated: false, noteMsg: msg('cli.ghOptional'), note: 'Opcional (PRs y CI)' };
    }
    const auth = await probeBin(ghBin, ['auth', 'status'], 4_000);
    return {
      id: 'gh',
      label: 'GitHub CLI',
      bin: ghBin,
      installed: true,
      version: firstVersionLine(ver.out),
      path: locate(ghBin),
      authenticated: auth.ok,
      noteMsg: msg(auth.ok ? 'cli.sessionActive' : 'cli.runGhLogin'),
      note: auth.ok ? 'Sesión activa' : 'Ejecuta gh auth login',
    };
  })();

  const tokeiCheck = (async (): Promise<CliToolStatus> => {
    const ver = await probeBin('tokei', ['--version']);
    return {
      id: 'tokei',
      label: 'tokei (LOC)',
      bin: 'tokei',
      installed: ver.ok,
      version: ver.ok ? firstVersionLine(ver.out) : undefined,
      path: locate('tokei'),
      noteMsg: msg(ver.ok ? 'cli.tokeiActive' : 'cli.tokeiOptional'),
      note: ver.ok ? 'Conteo rápido activo' : 'Opcional (usa contador propio)',
    };
  })();

  return Promise.all([...adapterChecks, ghCheck, tokeiCheck]);
}
