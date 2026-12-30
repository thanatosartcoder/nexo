import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, release } from 'node:os';
import { join } from 'node:path';
import { execProgram } from '@hub/adapters';
import type { GlobalDb, HubDb } from '@hub/db';
import { msg, type CliToolStatus, type DoctorCheck, type DoctorReport, type PlatformFeature, type WorktreeView } from '@hub/shared';
import { AGENT_MIN_CONTEXT } from '@hub/router';
import { isGitRepo } from './git';

/** Exact ADR-0011 Claude Code statusLine helper script (mirrors scripts/claude-statusline.sh). */
export const CLAUDE_STATUSLINE_SCRIPT = `#!/bin/sh
# Hub IA · Claude Code status line (ADR-0011).
# Claude Code passes the session JSON on stdin; since it carries the account's
# rate limits (5-hour and 7-day windows), this script saves them to
# ~/.hub/claude-usage.json for Hub IA and prints a short status line.
# It never reads or touches credentials.
input=$(cat)
dir="$HOME/.hub"
usage=$(printf '%s' "$input" | jq -c --argjson now "$(date +%s)" '
  if (.rate_limits.five_hour // .rate_limits.seven_day) then
    {five_hour: .rate_limits.five_hour, seven_day: .rate_limits.seven_day, updated_at: $now}
  else empty end' 2>/dev/null)
if [ -n "$usage" ]; then
  mkdir -p "$dir"
  printf '%s\\n' "$usage" > "$dir/claude-usage.json.tmp" && mv "$dir/claude-usage.json.tmp" "$dir/claude-usage.json"
fi
printf '%s' "$input" | jq -r '
  def pct(w): if w then "\\(w.used_percentage | floor)%" else "—" end;
  [ (.model.display_name // "Claude"),
    (if .rate_limits then "5h \\(pct(.rate_limits.five_hour)) · 7d \\(pct(.rate_limits.seven_day))" else empty end)
  ] | join(" · ")' 2>/dev/null
`;

export type ProbeFn = (bin: string, args: string[]) => Promise<{ ok: boolean; out: string }>;

async function defaultProbe(bin: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  try {
    const { stdout, stderr } = await execProgram(bin, args, { timeout: 3_000, maxBuffer: 256 * 1024 });
    return { ok: true, out: `${stdout}\n${stderr}`.trim() };
  } catch (err: any) {
    return { ok: false, out: `${err?.stdout ?? ''}\n${err?.stderr ?? ''}`.trim() };
  }
}

function firstVersion(text: string): string | undefined {
  const m = /\d+\.\d+(?:\.\d+)?/.exec(text);
  return m?.[0];
}

function formatKb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isWritable(dir: string): boolean {
  try {
    accessSync(dir, constants.R_OK | constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function checkSqliteIntegrity(db: HubDb | GlobalDb): { ok: boolean; detail: string } {
  try {
    const row = db.prepare('PRAGMA integrity_check').get() as Record<string, unknown> | undefined;
    const val = row ? String(Object.values(row)[0] ?? '') : '';
    return val.toLowerCase() === 'ok'
      ? { ok: true, detail: 'ok' }
      : { ok: false, detail: `integrity_check: ${val || 'error'}` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Installs `~/.hub/claude-statusline.sh` (chmod 755) and safely configures `statusLine`
 * in `~/.claude/settings.json`, preserving all other settings and backing up if overwritten.
 */
export function installClaudeStatusLine(homeDir = homedir()): { scriptPath: string; settingsPath: string; backedUp: boolean } {
  const hubDir = join(homeDir, '.hub');
  mkdirSync(hubDir, { recursive: true });
  const scriptPath = join(hubDir, 'claude-statusline.sh');
  writeFileSync(scriptPath, CLAUDE_STATUSLINE_SCRIPT, { mode: 0o755 });
  try {
    chmodSync(scriptPath, 0o755);
  } catch {
    // Best effort on non-POSIX filesystems.
  }

  const claudeDir = join(homeDir, '.claude');
  mkdirSync(claudeDir, { recursive: true });
  const settingsPath = join(claudeDir, 'settings.json');

  let settings: Record<string, unknown> = {};
  let backedUp = false;
  if (existsSync(settingsPath)) {
    const raw = readFileSync(settingsPath, 'utf8').trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          settings = parsed as Record<string, unknown>;
        }
      } catch {
        copyFileSync(settingsPath, `${settingsPath}.bak`);
        backedUp = true;
      }
    }
    const prevCmd = (settings.statusLine as { command?: unknown } | undefined)?.command;
    if (typeof prevCmd === 'string' && prevCmd.trim() && !prevCmd.includes('claude-statusline.sh')) {
      copyFileSync(settingsPath, `${settingsPath}.bak`);
      backedUp = true;
    }
  }

  settings.statusLine = { type: 'command', command: scriptPath };
  const tmpPath = `${settingsPath}.tmp`;
  writeFileSync(tmpPath, `${JSON.stringify(settings, null, 2)}\n`, 'utf8');
  renameSync(tmpPath, settingsPath);
  return { scriptPath, settingsPath, backedUp };
}

/** Codes of the fixed Doctor checks; CLI checks use `cli.<toolId>` (Fase 18 §4.2). */
export const DOCTOR_CHECK_CODES = ['git', 'claudeQuotaMonitor', 'folderPermissions', 'sqlite', 'repoWorktrees', 'local.server', 'local.opencode', 'local.context', 'routing.staleModels', 'browser'] as const;

export interface DoctorOptions {
  repoPath: string;
  db: HubDb;
  dbPath?: string;
  globalDb?: GlobalDb;
  cliTools: CliToolStatus[];
  worktrees: WorktreeView[];
  homeDir?: string;
  hubHome?: string;
  probe?: ProbeFn;
  /** Local model server state (Fase 19). Without `configured`, no `local.*` check is shown. */
  local?: { configured: boolean; ok: boolean; models: number; url: string; loadedContext?: number };
  /** Features the system lacks. */
  unsupported?: PlatformFeature[];
  /** OpenCode is on the PATH (it runs agent tasks on local models). */
  opencodeInstalled?: boolean;
  /** Priority table steps whose model is no longer in the catalog; `row` is `default` or the row key. */
  staleSteps?: { row: string; model: string }[];
  /** Browser for browser test steps (Fase 27); absent when the repository does not use them. */
  browser?: { path?: string };
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * Runs full Nexo Doctor diagnostics across CLIs, Claude statusLine, folder permissions, SQLite & git worktrees.
 * Each check carries a stable `code` and a coded `detailMsg` (Fase 18 §4.2); `title`/`detail`/`fixLabel`
 * are Spanish fallbacks for older desktops.
 */
export async function runDoctor(opts: DoctorOptions): Promise<DoctorReport> {
  const homeDir = opts.homeDir ?? homedir();
  const hubHome = opts.hubHome ?? join(homeDir, '.hub-ia');
  const probe = opts.probe ?? defaultProbe;
  const checks: DoctorCheck[] = [];

  // 1. Installed AI CLIs & helper binaries
  const aiTools = opts.cliTools.filter((t) => t.id === 'claude-code' || t.id === 'antigravity' || t.id === 'opencode');
  const anyAiReady = aiTools.some((t) => t.installed && t.authenticated !== false);

  for (const t of opts.cliTools) {
    const isCoreAi = t.id === 'claude-code' || t.id === 'antigravity';
    const loginCmd =
      t.id === 'claude-code'
        ? 'claude'
        : t.id === 'antigravity'
          ? 'agy login'
          : t.id === 'gh'
            ? 'gh auth login'
            : undefined;
    const base = { id: `cli:${t.id}`, category: 'cli' as const, code: `cli.${t.id}` as const, name: t.label, title: t.label };
    const version = t.version ? { version: t.version } : {};
    if (!t.installed) {
      checks.push({
        ...base,
        status: isCoreAi && !anyAiReady ? 'error' : 'warn',
        detailMsg: t.noteMsg ?? msg('doctor.cli.binaryMissing', { bin: t.bin }),
        detail: t.note ?? `Binario «${t.bin}» no encontrado en PATH.`,
      });
    } else if (t.authenticated === false) {
      checks.push({
        ...base,
        ...version,
        status: 'warn',
        detailMsg: t.noteMsg ?? msg('cli.loginPending'),
        detail: `${t.version ? `v${t.version} · ` : ''}${t.note ?? 'Sesión pendiente'}`,
        command: loginCmd,
        fixAction: 'refresh-cli',
        fixLabel: 'Comprobar',
      });
    } else {
      checks.push({
        ...base,
        ...version,
        status: 'ok',
        detailMsg: t.noteMsg ?? msg('cli.ready'),
        detail: `${t.version ? `v${t.version} · ` : ''}${t.note ?? 'Listo'}`,
      });
    }
  }

  // 1b. Local AI and the priority table (Fase 19). Category `ai` is titled by the desktop.
  const local = opts.local;
  if (local?.configured) {
    const ai = { category: 'ai' as const };
    checks.push({
      ...ai,
      id: 'local:server',
      code: 'local.server',
      status: local.ok ? 'ok' : 'warn',
      detailMsg: local.ok ? msg('doctor.local.serverOk', { models: local.models, url: local.url }) : msg('doctor.local.serverDown', { url: local.url }),
    });
    const hasOpencode = opts.opencodeInstalled ?? false;
    checks.push({
      ...ai,
      id: 'local:opencode',
      code: 'local.opencode',
      status: hasOpencode ? 'ok' : 'warn',
      detailMsg: hasOpencode ? msg('doctor.local.opencodeOk') : msg('doctor.local.needsOpencode'),
    });
    if (local.loadedContext !== undefined) {
      const small = local.loadedContext < AGENT_MIN_CONTEXT;
      checks.push({
        ...ai,
        id: 'local:context',
        code: 'local.context',
        status: small ? 'warn' : 'ok',
        detailMsg: small ? msg('local.smallContext', { context: local.loadedContext }) : msg('doctor.local.contextOk', { context: local.loadedContext }),
      });
    }
  }
  if (opts.staleSteps) {
    const stale = opts.staleSteps;
    checks.push({
      id: 'routing:stale',
      category: 'ai',
      code: 'routing.staleModels',
      status: stale.length ? 'warn' : 'ok',
      detailMsg: stale.length
        ? msg('doctor.routing.stale', { count: stale.length, models: [...new Set(stale.map((s) => s.model))].join(', ') })
        : msg('doctor.routing.ok'),
    });
  }

  // 1c. A browser for browser test steps (Fase 27).
  if (opts.browser) {
    const { path } = opts.browser;
    checks.push({
      id: 'browser',
      category: 'cli',
      code: 'browser',
      status: path ? 'ok' : 'warn',
      detailMsg: path ? msg('doctor.browser.ready', { path }) : msg('doctor.browser.missing'),
      ...(path ? {} : { fixAction: 'install-browser' as const }),
    });
  }

  const [gitProbe, jqProbe, gitRepo] = await Promise.all([
    probe('git', ['--version']),
    probe('jq', ['--version']),
    isGitRepo(opts.repoPath),
  ]);

  const gitVersion = gitProbe.ok ? firstVersion(gitProbe.out) : undefined;
  checks.push({
    id: 'cli:git',
    category: 'cli',
    code: 'git',
    status: gitProbe.ok ? 'ok' : 'error',
    detailMsg: !gitProbe.ok ? msg('doctor.git.missing') : gitVersion ? msg('doctor.git.available', { version: gitVersion }) : msg('doctor.git.installed'),
    title: 'Git',
    detail: gitProbe.ok ? `v${gitVersion ?? 'instalado'} disponible` : 'Git no encontrado en PATH (requerido para worktrees y diffs).',
  });

  // 2. Claude statusLine quota monitor (ADR-0011)
  const claudeCli = opts.cliTools.find((t) => t.id === 'claude-code');
  const scriptPath = join(homeDir, '.hub', 'claude-statusline.sh');
  const claudeSettingsPath = join(homeDir, '.claude', 'settings.json');
  const usagePath = join(homeDir, '.hub', 'claude-usage.json');
  const quota = { id: 'quota:statusline', category: 'quota' as const, code: 'claudeQuotaMonitor' as const, title: 'Monitor de cuota Claude (statusLine)' };

  if (opts.unsupported?.includes('claudeQuota')) {
    checks.push({ ...quota, status: 'ok', detailMsg: msg('platform.unavailable'), detail: 'Todavía no disponible en Windows.' });
  } else if (!claudeCli?.installed) {
    checks.push({
      ...quota,
      status: 'ok',
      detailMsg: msg('doctor.quota.noClaude'),
      detail: 'Claude Code no está instalado; no se requiere configurar statusLine.',
    });
  } else {
    const scriptOk = existsSync(scriptPath) && isExecutable(scriptPath);
    let settingsOk = false;
    if (existsSync(claudeSettingsPath)) {
      try {
        const parsed = JSON.parse(readFileSync(claudeSettingsPath, 'utf8'));
        const cmd = parsed?.statusLine?.command;
        settingsOk = typeof cmd === 'string' && cmd.includes('claude-statusline.sh');
      } catch {
        settingsOk = false;
      }
    }

    if (!scriptOk || !settingsOk) {
      const missing: string[] = [];
      if (!scriptOk) missing.push('script ~/.hub/claude-statusline.sh');
      if (!settingsOk) missing.push('entrada statusLine en ~/.claude/settings.json');
      checks.push({
        ...quota,
        status: 'warn',
        detailMsg: msg(!scriptOk && !settingsOk ? 'doctor.quota.missingBoth' : !scriptOk ? 'doctor.quota.missingScript' : 'doctor.quota.missingSettings'),
        detail: `Falta ${missing.join(' y ')}. Sin esto, Nexo solo ve la cuota de Claude dentro de sus propios runs.`,
        fixAction: 'install-statusline',
        fixLabel: 'Instalar statusLine',
      });
    } else if (!jqProbe.ok) {
      checks.push({
        ...quota,
        status: 'warn',
        detailMsg: msg('doctor.quota.jqMissing'),
        detail: 'El script está instalado, pero falta «jq» en PATH para procesar la cuota de Claude.',
        command: 'brew install jq',
      });
    } else {
      let detailMsg = msg('doctor.quota.ready');
      let extra = 'Configurado y listo.';
      if (existsSync(usagePath)) {
        try {
          const mins = Math.max(0, Math.round((Date.now() - statSync(usagePath).mtimeMs) / 60_000));
          detailMsg = mins < 2 ? msg('doctor.quota.activeNow') : msg('doctor.quota.activeMinutes', { minutes: mins });
          extra = mins < 2 ? 'Activo · última lectura hace un momento.' : `Activo · última lectura hace ${mins} min.`;
        } catch {
          // Ignore stat error.
        }
      } else {
        detailMsg = msg('doctor.quota.waiting');
        extra = 'Configurado · esperando la próxima sesión de Claude Code.';
      }
      checks.push({ ...quota, status: 'ok', detailMsg, detail: extra });
    }
  }

  // 3. Folder permissions (~/.hub-ia and <repo>/.hub)
  const repoHubDir = join(opts.repoPath, '.hub');
  const hubHomeWritable = existsSync(hubHome) ? isWritable(hubHome) : true;
  const repoHubWritable = existsSync(repoHubDir) ? isWritable(repoHubDir) : isWritable(opts.repoPath);
  const foldersOk = hubHomeWritable && repoHubWritable;
  const blockedDir = !hubHomeWritable ? hubHome : repoHubDir;
  checks.push({
    id: 'storage:dirs',
    category: 'storage',
    code: 'folderPermissions',
    status: foldersOk ? 'ok' : 'error',
    detailMsg: foldersOk ? msg('doctor.folders.ok') : msg('doctor.folders.notWritable', { path: blockedDir }),
    title: 'Permisos de carpetas locales',
    detail: foldersOk ? 'Lectura y escritura OK en ~/.hub-ia y .hub/ del repositorio.' : `Sin permiso de escritura en ${blockedDir}.`,
  });

  // 4. SQLite health (repo DB + global DB)
  const repoDbCheck = checkSqliteIntegrity(opts.db);
  let repoDbSize = '';
  if (opts.dbPath && existsSync(opts.dbPath)) {
    try {
      repoDbSize = formatKb(statSync(opts.dbPath).size);
    } catch {
      // Ignore stat error.
    }
  }
  const globalDbCheck = opts.globalDb ? checkSqliteIntegrity(opts.globalDb) : undefined;
  const sqliteOk = repoDbCheck.ok && (globalDbCheck?.ok ?? true);
  // File names, sizes and integrity_check output are data, shown as-is.
  const okFiles = [`hub.sqlite${repoDbSize ? ` (${repoDbSize})` : ''}`, ...(globalDbCheck ? ['global.sqlite'] : [])].join(', ');
  const failures = [!repoDbCheck.ok ? `hub.sqlite: ${repoDbCheck.detail}` : '', globalDbCheck && !globalDbCheck.ok ? `global.sqlite: ${globalDbCheck.detail}` : '']
    .filter(Boolean)
    .join(' · ');
  checks.push({
    id: 'storage:sqlite',
    category: 'storage',
    code: 'sqlite',
    status: sqliteOk ? 'ok' : 'error',
    detailMsg: sqliteOk ? msg('doctor.sqlite.ok', { files: okFiles }) : msg('doctor.sqlite.failed', { detail: failures }),
    title: 'Bases de datos SQLite',
    detail: sqliteOk ? `hub.sqlite OK${repoDbSize ? ` · ${repoDbSize}` : ''}${globalDbCheck ? ' · global.sqlite OK' : ''}.` : failures,
  });

  // 5. Git repository & orphan worktrees
  const orphans = opts.worktrees.filter((w) => w.kind === 'orphan');
  const nOrphans = orphans.length;
  const nWorktrees = opts.worktrees.length;
  checks.push({
    id: 'git:repo',
    category: 'git',
    code: 'repoWorktrees',
    status: !gitRepo ? 'warn' : nOrphans > 0 ? 'warn' : 'ok',
    detailMsg: !gitRepo
      ? msg('doctor.repo.notGit')
      : nOrphans > 0
        ? msg('doctor.repo.orphans', { count: nOrphans })
        : msg('doctor.repo.ok', { count: nWorktrees }),
    title: 'Repositorio Git y worktrees',
    detail: !gitRepo
      ? 'Esta carpeta no es un repositorio Git; los worktrees aislados y diffs están desactivados.'
      : nOrphans > 0
        ? `${nOrphans} ${plural(nOrphans, 'worktree huérfano', 'worktrees huérfanos')} en .hub/worktrees ocupando espacio.`
        : `${nWorktrees} ${plural(nWorktrees, 'worktree', 'worktrees')} activos · sin huérfanos.`,
    ...(nOrphans > 0
      ? { fixAction: 'clean-orphans' as const, fixParams: { count: nOrphans }, fixLabel: `Limpiar ${nOrphans} ${plural(nOrphans, 'huérfano', 'huérfanos')}` }
      : {}),
  });

  const summary = {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    error: checks.filter((c) => c.status === 'error').length,
  };

  return {
    checkedAt: new Date().toISOString(),
    repoPath: opts.repoPath,
    checks,
    summary,
    system: { os: process.platform, release: release(), arch: process.arch, node: process.version },
  };
}
