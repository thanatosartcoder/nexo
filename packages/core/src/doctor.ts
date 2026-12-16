import { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { GlobalDb, HubDb } from '@hub/db';
import type { CliToolStatus, DoctorCheck, DoctorReport, WorktreeView } from '@hub/shared';
import { isGitRepo } from './git';

const run = promisify(execFile);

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
    const { stdout, stderr } = await run(bin, args, { timeout: 3_000, maxBuffer: 256 * 1024 });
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
      ? { ok: true, detail: 'Integridad OK' }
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
}

/** Runs full Nexo Doctor diagnostics across CLIs, Claude statusLine, folder permissions, SQLite & git worktrees. */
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
    if (!t.installed) {
      checks.push({
        id: `cli:${t.id}`,
        category: 'cli',
        title: t.label,
        status: isCoreAi && !anyAiReady ? 'error' : 'warn',
        detail: t.note ?? `Binario «${t.bin}» no encontrado en PATH.`,
      });
    } else if (t.authenticated === false) {
      checks.push({
        id: `cli:${t.id}`,
        category: 'cli',
        title: t.label,
        status: 'warn',
        detail: `${t.version ? `v${t.version} · ` : ''}${t.note ?? 'Sesión pendiente'}`,
        command: loginCmd,
        fixAction: 'refresh-cli',
        fixLabel: 'Comprobar',
      });
    } else {
      checks.push({
        id: `cli:${t.id}`,
        category: 'cli',
        title: t.label,
        status: 'ok',
        detail: `${t.version ? `v${t.version} · ` : ''}${t.note ?? 'Listo'}`,
      });
    }
  }

  const [gitProbe, jqProbe, gitRepo] = await Promise.all([
    probe('git', ['--version']),
    probe('jq', ['--version']),
    isGitRepo(opts.repoPath),
  ]);

  checks.push({
    id: 'cli:git',
    category: 'cli',
    title: 'Git',
    status: gitProbe.ok ? 'ok' : 'error',
    detail: gitProbe.ok ? `v${firstVersion(gitProbe.out) ?? 'instalado'} disponible` : 'Git no encontrado en PATH (requerido para worktrees y diffs).',
  });

  // 2. Claude statusLine quota monitor (ADR-0011)
  const claudeCli = opts.cliTools.find((t) => t.id === 'claude-code');
  const scriptPath = join(homeDir, '.hub', 'claude-statusline.sh');
  const claudeSettingsPath = join(homeDir, '.claude', 'settings.json');
  const usagePath = join(homeDir, '.hub', 'claude-usage.json');

  if (!claudeCli?.installed) {
    checks.push({
      id: 'quota:statusline',
      category: 'quota',
      title: 'Monitor de cuota Claude (statusLine)',
      status: 'ok',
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
        id: 'quota:statusline',
        category: 'quota',
        title: 'Monitor de cuota Claude (statusLine)',
        status: 'warn',
        detail: `Falta ${missing.join(' y ')}. Sin esto, Nexo solo ve la cuota de Claude dentro de sus propios runs.`,
        fixAction: 'install-statusline',
        fixLabel: 'Instalar statusLine',
      });
    } else if (!jqProbe.ok) {
      checks.push({
        id: 'quota:statusline',
        category: 'quota',
        title: 'Monitor de cuota Claude (statusLine)',
        status: 'warn',
        detail: 'El script está instalado, pero falta «jq» en PATH para procesar la cuota de Claude.',
        command: 'brew install jq',
      });
    } else {
      let extra = 'Configurado y listo.';
      if (existsSync(usagePath)) {
        try {
          const mins = Math.max(0, Math.round((Date.now() - statSync(usagePath).mtimeMs) / 60_000));
          extra = mins < 2 ? 'Activo · última lectura hace un momento.' : `Activo · última lectura hace ${mins} min.`;
        } catch {
          // Ignore stat error.
        }
      } else {
        extra = 'Configurado · esperando la próxima sesión de Claude Code.';
      }
      checks.push({
        id: 'quota:statusline',
        category: 'quota',
        title: 'Monitor de cuota Claude (statusLine)',
        status: 'ok',
        detail: extra,
      });
    }
  }

  // 3. Folder permissions (~/.hub-ia and <repo>/.hub)
  const repoHubDir = join(opts.repoPath, '.hub');
  const hubHomeWritable = existsSync(hubHome) ? isWritable(hubHome) : true;
  const repoHubWritable = existsSync(repoHubDir) ? isWritable(repoHubDir) : isWritable(opts.repoPath);
  checks.push({
    id: 'storage:dirs',
    category: 'storage',
    title: 'Permisos de carpetas locales',
    status: hubHomeWritable && repoHubWritable ? 'ok' : 'error',
    detail:
      hubHomeWritable && repoHubWritable
        ? 'Lectura y escritura OK en ~/.hub-ia y .hub/ del repositorio.'
        : `Sin permiso de escritura en ${!hubHomeWritable ? hubHome : repoHubDir}.`,
  });

  // 4. SQLite health (repo DB + global DB)
  const repoDbCheck = checkSqliteIntegrity(opts.db);
  let repoDbSize = '';
  if (opts.dbPath && existsSync(opts.dbPath)) {
    try {
      repoDbSize = ` · ${formatKb(statSync(opts.dbPath).size)}`;
    } catch {
      // Ignore stat error.
    }
  }
  const globalDbCheck = opts.globalDb ? checkSqliteIntegrity(opts.globalDb) : undefined;
  const sqliteOk = repoDbCheck.ok && (globalDbCheck?.ok ?? true);
  checks.push({
    id: 'storage:sqlite',
    category: 'storage',
    title: 'Bases de datos SQLite',
    status: sqliteOk ? 'ok' : 'error',
    detail: sqliteOk
      ? `hub.sqlite OK${repoDbSize}${globalDbCheck ? ' · global.sqlite OK' : ''}.`
      : [!repoDbCheck.ok ? `hub.sqlite: ${repoDbCheck.detail}` : '', globalDbCheck && !globalDbCheck.ok ? `global.sqlite: ${globalDbCheck.detail}` : '']
          .filter(Boolean)
          .join(' · '),
  });

  // 5. Git repository & orphan worktrees
  const orphans = opts.worktrees.filter((w) => w.kind === 'orphan');
  checks.push({
    id: 'git:repo',
    category: 'git',
    title: 'Repositorio Git y worktrees',
    status: !gitRepo ? 'warn' : orphans.length > 0 ? 'warn' : 'ok',
    detail: !gitRepo
      ? 'Esta carpeta no es un repositorio Git; los worktrees aislados y diffs están desactivados.'
      : orphans.length > 0
        ? `${orphans.length} worktree${orphans.length === 1 ? '' : 's'} huérfano${orphans.length === 1 ? '' : 's'} en .hub/worktrees ocupando espacio.`
        : `${opts.worktrees.length} worktree${opts.worktrees.length === 1 ? '' : 's'} activos · sin huérfanos.`,
    ...(orphans.length > 0 ? { fixAction: 'clean-orphans' as const, fixLabel: `Limpiar ${orphans.length} huérfano${orphans.length === 1 ? '' : 's'}` } : {}),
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
  };
}
