# Nexo en Windows, etapa 1 — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En Windows 10 u 11 (x64) se puede instalar Nexo, ejecutar un agente, cancelarlo, revisar el diff y fusionar, sin cambiar el comportamiento en macOS.

**Architecture:** Un adaptador de plataforma en `packages/adapters` decide cómo encontrar, lanzar y detener programas; la implementación `unix` hace lo mismo que hoy. En Windows los `.cmd` de npm se resuelven al programa real, la tarea de Claude va por la entrada estándar y un *Job Object* cierra núcleo y agentes con la app. Los permisos de Windows viven en su propio archivo.

**Tech Stack:** TypeScript, Node 22.13+, Rust (Tauri 2, `windows-sys` 0.61), React 19, Vitest, GitHub Actions, NSIS.

**Spec:** [`docs/superpowers/specs/2026-12-30-windows-essentials-design.md`](../specs/2026-12-30-windows-essentials-design.md)

## Global Constraints

- **macOS no cambia de comportamiento.** Los tests existentes no se modifican para que pasen en Windows; los que dependan de Unix se omiten allí con `it.skipIf(process.platform === 'win32')` y un comentario con el motivo.
- **Ningún CLI se lanza a través de `cmd.exe`.** `shell: true` solo se admite donde ya existe (`tests-runner.ts`, comando que escribe la persona) y en `scripts/package-core.mjs`, con argumentos fijos.
- Ante la duda, un comando **no** se aprueba solo.
- Solo Windows x64. Fuera de la etapa: terminal por tarea, pruebas en el navegador y monitor de cuota de Claude.
- Interfaz y `docs/` en español e inglés; código, comentarios y commits en inglés. Todo mensaje del core va en `messages.ts` y en `core.*` de `es.ts`. `check:i18n` = 0.
- `index-*.js` ≤ 450 kB y CSS inicial ≤ 90 kB (hoy 89,89 kB): **solo clases de Tailwind que ya existan**; comprobar con `git grep`.
- El repositorio es público: ni datos de trabajo ni rutas personales en código, tests, docs o commits.
- Cada commit termina con la línea de atribución vigente en la sesión que lo crea. No se hace push sin permiso de la persona.

## Datos comprobados que condicionan el plan

| Hecho | Consecuencia |
|---|---|
| `claude -p` lee la tarea de la entrada estándar y admite `--append-system-prompt-file` (Claude Code 2.1.358, 59 000 caracteres con `&`, `|`, `%`, `^`, comillas y `ñ`, intactos) | Ni la tarea ni las instrucciones extra van en la línea de comandos en Windows |
| Node rechaza lanzar un `.cmd` sin shell | Hay que leer el `.cmd` y ejecutar su destino |
| Al buscar un nombre sin ruta, Windows mira primero en la carpeta actual, que es el repo | Los CLIs se lanzan con ruta absoluta y se define `NoDefaultCurrentDirectoryInExePath` |
| `taskkill` deja código 1 y ninguna señal | Claude anota la cancelación antes de detenerse |
| La hoja CSS tiene 110 B libres | Ninguna clase nueva |
| `workflow_dispatch` exige que el workflow esté en `main` | Antes de fusionar, el instalador se pide con `[installer]` en el commit |
| GitHub Actions no asigna máquinas a la cuenta (2026-12-30) | Las tareas 1–8 se prueban en macOS con rutas y entornos simulados; la 9 y la prueba real esperan |

## Mapa de archivos

| Archivo | Responsabilidad |
|---|---|
| `packages/adapters/src/platform/windows.ts` (nuevo) | Buscar programas y leer `.cmd` de npm |
| `packages/adapters/src/platform/index.ts` (nuevo) | `launch`, `execProgram`, `stop`, `locate` y elección del sistema |
| `packages/adapters/src/{process.ts,acp/client.ts,claude-code/adapter.ts}` | Usar la plataforma; tarea por la entrada estándar |
| `packages/core/src/{pr-panel,cli-status,doctor,ticket-import,tests-runner,bin}.ts` | Usar la plataforma; cierre por la entrada estándar |
| `packages/adapters/src/{command-rules,commands-windows}.ts` (nuevos) | Reglas comunes y reglas de Windows |
| `packages/core/src/platform-features.ts` (nuevo) | Funciones que el sistema no admite |
| `apps/desktop/src-tauri/src/{job.rs (nuevo),shell_path.rs,core.rs,editor.rs,lib.rs}` | Carpeta de usuario, `Path`, *Job Object*, editores y terminal |
| `apps/desktop/src/state/diagnostic.ts` (nuevo), `components/DoctorModal.tsx` | «Copiar diagnóstico» |
| `apps/desktop/src/i18n/shortcuts.ts` (nuevo) | `Ctrl` en lugar de `⌘` |
| `apps/desktop/src-tauri/tauri.windows.conf.json` (nuevo), `scripts/package-core.mjs`, `.github/workflows/windows.yml` | Instalador |

---

### Task 1: Encontrar programas en Windows

**Files:**
- Create: `packages/adapters/src/platform/windows.ts`, `packages/adapters/src/platform/windows.test.ts`

**Interfaces:**
- Produces: `interface Program { file: string; args: string[]; error?: string }`; `interface WinFs { exists(p: string): boolean; read(p: string): string }`; `windowsDirs(env: NodeJS.ProcessEnv): string[]`; `resolveWindows(bin: string, env?: NodeJS.ProcessEnv, fs?: WinFs, node?: string): Program`.

- [ ] **Step 1: Test que falla**

```ts
import { describe, expect, it } from 'vitest';
import { resolveWindows, windowsDirs, type WinFs } from './windows';

const NODE = 'C:\\node\\node.exe';
const ENV = { Path: 'C:\\tools;"C:\\con espacio"', APPDATA: 'C:\\Users\\Ana Peña\\AppData\\Roaming', USERPROFILE: 'C:\\Users\\Ana Peña' };
const NPM = `${ENV.APPDATA}\\npm`;
const files = (f: Record<string, string>): WinFs => ({ exists: (p) => p in f, read: (p) => f[p]! });

/** What npm's cmd-shim writes for a script run by node. */
const NPM_NODE = (target: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
const NPM_EXE = (target: string) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\${target}"   %*\r\n`;

describe('programs on Windows', () => {
  it('reads Path whatever its case and adds the usual folders', () => {
    const dirs = windowsDirs(ENV);
    expect(dirs.slice(0, 2)).toEqual(['C:\\tools', 'C:\\con espacio']);
    expect(dirs).toContain(NPM);
    expect(dirs).toContain('C:\\Users\\Ana Peña\\.local\\bin');
    // Relative entries would look inside the user's repository.
    expect(windowsDirs({ PATH: '.;bin;C:\\a' })).toEqual(['C:\\a']);
  });

  it('prefers the .exe and returns an absolute path', () => {
    const fs = files({ 'C:\\tools\\claude.exe': '', 'C:\\tools\\claude.cmd': '' });
    expect(resolveWindows('claude', ENV, fs, NODE)).toEqual({ file: 'C:\\tools\\claude.exe', args: [] });
  });

  it('runs what an npm shim points to, never the shim', () => {
    const js = files({ [`${NPM}\\claude.cmd`]: NPM_NODE('node_modules\\pkg\\cli.js') });
    expect(resolveWindows('claude', ENV, js, NODE)).toEqual({ file: NODE, args: [`${NPM}\\node_modules\\pkg\\cli.js`] });
    // OpenCode's script has no extension.
    const bare = files({ [`${NPM}\\opencode.cmd`]: NPM_NODE('node_modules\\opencode-ai\\bin\\opencode') });
    expect(resolveWindows('opencode', ENV, bare, NODE).args).toEqual([`${NPM}\\node_modules\\opencode-ai\\bin\\opencode`]);
    const exe = files({ [`${NPM}\\agy.cmd`]: NPM_EXE('node_modules\\agy\\agy.exe') });
    expect(resolveWindows('agy', ENV, exe, NODE)).toEqual({ file: `${NPM}\\node_modules\\agy\\agy.exe`, args: [] });
  });

  it('refuses an unknown .cmd and says which one', () => {
    const fs = files({ 'C:\\tools\\claude.cmd': '@echo off\r\ncall other.bat %*\r\n' });
    const p = resolveWindows('claude', ENV, fs, NODE);
    expect(p.error).toContain('C:\\tools\\claude.cmd');
  });

  it('says when a program is missing', () => {
    expect(resolveWindows('claude', ENV, files({}), NODE).error).toBe('claude was not found on this computer');
  });

  it('runs scripts given by path with node (the fake CLIs of the tests)', () => {
    const fs = files({ 'D:\\repo\\bin\\fake-cli.mjs': '' });
    expect(resolveWindows('D:\\repo\\bin\\fake-cli.mjs', ENV, fs, NODE)).toEqual({ file: NODE, args: ['D:\\repo\\bin\\fake-cli.mjs'] });
  });
});
```

- [ ] **Step 2: Ver que falla.** Run: `cd packages/adapters && npx vitest run src/platform` · Expected: FAIL, `Cannot find module './windows'`.

- [ ] **Step 3: Implementación**

```ts
import { existsSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';

/** What to launch for a CLI name; `error` when there is nothing safe to launch. */
export interface Program {
  file: string;
  /** Arguments that go before the caller's (the script, when node runs it). */
  args: string[];
  error?: string;
}

export interface WinFs {
  exists(p: string): boolean;
  read(p: string): string;
}

const realFs: WinFs = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') };

/** Environment names ignore case on Windows, but a copied `process.env` does not. */
function envVar(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

/** `Path` first, then the folders installers use. Relative entries are dropped: they would look inside the repo. */
export function windowsDirs(env: NodeJS.ProcessEnv): string[] {
  const under = (name: string, ...rest: string[]) => {
    const base = envVar(env, name);
    return base ? [win32.join(base, ...rest)] : [];
  };
  const own = (envVar(env, 'Path') ?? '').split(';').map((d) => d.trim().replace(/^"|"$/g, ''));
  const usual = [...under('APPDATA', 'npm'), ...under('LOCALAPPDATA', 'Programs'), ...under('USERPROFILE', '.local', 'bin'), ...under('ProgramFiles', 'nodejs')];
  return [...new Set([...own, ...usual].filter((d) => /^([a-z]:[\\/]|\\\\)/i.test(d)))];
}

const DP0 = String.raw`"%(?:~dp0|dp0%)\\?([^"%]+)"\s+%\*`;
/** The last line of npm's and pnpm's shims: node plus a script, or a program. */
const NODE_SHIM = new RegExp(String.raw`(?:"%_prog%"|"%(?:~dp0|dp0%)\\node\.exe"|\bnode(?:\.exe)?)\s+` + DP0, 'i');
const EXE_SHIM = new RegExp(String.raw`(?:^|[&@(])\s*"%(?:~dp0|dp0%)\\?([^"%]+\.exe)"\s+%\*`, 'im');

function program(path: string, fs: WinFs, node: string): Program {
  const ext = win32.extname(path).toLowerCase();
  if (/^\.[cm]?js$/.test(ext)) return { file: node, args: [path] };
  if (ext !== '.cmd') return { file: path, args: [] };
  // cmd.exe would interpret the text of a task (`&`, `|`, `%`), so the shim is read, never run.
  const text = fs.read(path);
  const script = NODE_SHIM.exec(text)?.[1];
  if (script) return { file: node, args: [win32.join(win32.dirname(path), script)] };
  const exe = EXE_SHIM.exec(text)?.[1];
  if (exe) return { file: win32.join(win32.dirname(path), exe), args: [] };
  return { file: '', args: [], error: `Nexo does not know how to start ${path}` };
}

export function resolveWindows(bin: string, env: NodeJS.ProcessEnv = process.env, fs: WinFs = realFs, node = process.execPath): Program {
  const byPath = /[\\/]/.test(bin);
  const names = win32.extname(bin) ? [bin] : [`${bin}.exe`, `${bin}.cmd`];
  for (const dir of byPath ? [''] : windowsDirs(env)) {
    for (const name of names) {
      const p = byPath ? name : win32.join(dir, name);
      if (fs.exists(p)) return program(p, fs, node);
    }
  }
  return { file: '', args: [], error: `${bin} was not found on this computer` };
}
```

- [ ] **Step 4: Ver que pasa.** Run: `npx vitest run src/platform && npx tsc -p .` · Expected: 6 passed, sin errores de tipos.
- [ ] **Step 5: Commit.** `git add packages/adapters/src/platform && git commit -m "feat(adapters): find programs on Windows without running .cmd files"`

---

### Task 2: Lanzar y detener a través de la plataforma

**Files:**
- Create: `packages/adapters/src/platform/index.ts`, `packages/adapters/src/platform/index.test.ts`
- Modify: `packages/adapters/src/process.ts`, `packages/adapters/src/acp/client.ts:28,62`, `packages/adapters/src/index.ts`, `packages/adapters/src/claude-code/adapter.ts` (`cancel`, `run`), `packages/core/src/pr-panel.ts:67`, `packages/core/src/cli-status.ts:7`, `packages/core/src/doctor.ts:39`, `packages/core/src/ticket-import.ts:158`, `packages/core/src/tests-runner.ts:51,66`, `packages/shared/src/types.ts` (`CliToolStatus`)

**Interfaces:**
- Consumes: `resolveWindows`, `Program`, `windowsDirs` (Task 1).
- Produces: `isWindows: boolean`; `launch(bin: string, args: string[], opts: SpawnOptions): ChildProcess`; `execProgram(bin: string, args: string[], opts?: ExecFileOptions): Promise<{ stdout: string; stderr: string }>`; `stop(child: ChildProcess, signal?: NodeJS.Signals): void`; `locate(bin: string): string | undefined`; `CliToolStatus.path?: string`.

- [ ] **Step 1: Test que falla**

```ts
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { execProgram, isWindows, launch, locate, stop } from './index';

const text = async (s: NodeJS.ReadableStream) => {
  let out = '';
  for await (const d of s) out += String(d);
  return out;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('launching programs', () => {
  it('passes hostile text untouched', async () => {
    const hostile = ['a & calc', 'x | y', '%PATH%', '^', '"quoted"', 'ñ', 'two\nlines', '$HOME'];
    const { stdout } = await execProgram('node', ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...hostile]);
    expect(JSON.parse(stdout)).toEqual(hostile);
  });

  it('locates a program and reports a missing one as a failed process', async () => {
    expect(locate('git')).toMatch(/git/);
    expect(locate('no-such-cli-nexo')).toBeUndefined();
    const child = launch('no-such-cli-nexo', [], { stdio: ['ignore', 'pipe', 'pipe'] });
    const failed = await Promise.race([once(child, 'error').then(() => true), once(child, 'close').then(([code]) => code !== 0)]);
    expect(failed).toBe(true);
  });

  it('stops a process', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    await once(child, 'spawn');
    stop(child);
    await once(child, 'close');
    expect(alive(child.pid!)).toBe(false);
  });

  // On Unix the desktop stops the whole process group; here each agent is stopped with its children.
  it.runIf(isWindows)('stops the children too', async () => {
    const script = `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); console.log(c.pid); setInterval(() => {}, 1000)`;
    const child = launch('node', ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [line] = await once(child.stdout!, 'data');
    const grandchild = Number(String(line));
    expect(alive(grandchild)).toBe(true);
    stop(child);
    await once(child, 'close');
    await expect.poll(() => alive(grandchild), { timeout: 5_000 }).toBe(false);
  });

  it.runIf(isWindows)('says why a program cannot start', async () => {
    const child = launch('no-such-cli-nexo', [], { stdio: ['ignore', 'pipe', 'pipe'] });
    expect(await text(child.stderr!)).toBe('no-such-cli-nexo was not found on this computer');
  });
});
```

- [ ] **Step 2: Ver que falla.** Run: `npx vitest run src/platform/index.test.ts` · Expected: FAIL, falta `./index`.

- [ ] **Step 3: Implementación de `platform/index.ts`**

```ts
import { execFile, spawn, type ChildProcess, type ExecFileOptions, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { resolveWindows, type Program } from './windows';

export const isWindows = process.platform === 'win32';

/** A bare name in a repo would otherwise run a program with that name placed inside it. */
if (isWindows) process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

/** On Unix the system looks the name up, as always; on Windows Nexo does. */
function resolve(bin: string): Program {
  if (!isWindows) return { file: bin, args: [] };
  const p = resolveWindows(bin);
  // A process that fails with the reason: callers already know how to report that.
  return p.error ? { file: process.execPath, args: ['-e', 'process.stderr.write(process.argv[1]); process.exit(127)', p.error] } : p;
}

/** Starts a CLI. Never goes through a shell. */
export function launch(bin: string, args: string[], opts: SpawnOptions): ChildProcess {
  const p = resolve(bin);
  return spawn(p.file, [...p.args, ...args], isWindows ? { ...opts, windowsHide: true } : opts);
}

/** Runs a CLI to the end; rejects like `execFile` when it fails. */
export async function execProgram(bin: string, args: string[], opts: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const p = resolve(bin);
  const { stdout, stderr } = await promisify(execFile)(p.file, [...p.args, ...args], { ...opts, encoding: 'utf8', ...(isWindows ? { windowsHide: true } : {}) });
  return { stdout, stderr };
}

/** Stops a process; on Windows, where signals don't exist, with everything it started. */
export function stop(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!isWindows) {
    child.kill(signal);
    return;
  }
  if (child.pid === undefined || child.exitCode !== null) return;
  const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
}

/** Where a program is, for Doctor. */
export function locate(bin: string): string | undefined {
  if (isWindows) {
    const p = resolveWindows(bin);
    return p.error ? undefined : (p.args[0] ?? p.file);
  }
  return (process.env.PATH ?? '')
    .split(delimiter)
    .filter((d) => d.startsWith('/'))
    .map((d) => join(d, bin))
    .find((p) => statSync(p, { throwIfNoEntry: false })?.isFile());
}
```

- [ ] **Step 4: Cambiar los puntos de lanzamiento.** Sin más cambios que estos:

```ts
// packages/adapters/src/process.ts — import { launch, stop } from './platform'; (keep the ChildProcess type import)
const child = launch(opts.bin, opts.args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdio: ['ignore', 'pipe', 'pipe'] });
// probe():
const child = launch(bin, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
//   and in its timeout: child.kill()  →  stop(child)

// packages/adapters/src/acp/client.ts
this.child = launch(bin, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdio: ['pipe', 'pipe', 'pipe'] });
kill(signal: NodeJS.Signals = 'SIGTERM'): void {
  if (this.child.exitCode === null && this.child.signalCode === null) stop(this.child, signal);
}

// packages/adapters/src/index.ts
export { execProgram, isWindows, launch, locate, stop } from './platform';

// packages/core/src/pr-panel.ts — spawn(bin, args, …) → launch(bin, args, …); child.kill() in the timeout → stop(child)
// packages/core/src/cli-status.ts, doctor.ts — drop execFile/promisify and use:
const { stdout, stderr } = await execProgram(bin, args, { timeout, maxBuffer: 512 * 1024 }); // doctor: timeout 3_000, 256 * 1024
// packages/core/src/ticket-import.ts
const { stdout } = await execProgram(opts.ghBin ?? 'gh', args, { cwd: opts.repoPath, timeout: 15_000 });
// packages/core/src/tests-runner.ts — spawn stays (the person's own command); only the timeout changes:
stop(child);
setTimeout(() => stop(child, 'SIGKILL'), 3000).unref?.();
```

`git` se sigue lanzando con `execFile('git')`: es un `.exe` y la variable del paso 3 evita el de la carpeta actual.

En `cli-status.ts`, cada herramienta instalada añade `path: locate(meta.bin)` (`locate(ghBin)` y `locate('tokei')` en las otras dos). En `types.ts`, dentro de `CliToolStatus`:

```ts
  /** Where the program was found; shown by Doctor's diagnostic. */
  path?: string;
```

- [ ] **Step 5: Cancelación de Claude sin señal.** En `claude-code/adapter.ts`:

```ts
  /** Runs the person stopped: Windows does not report the signal. */
  private cancelled = new Set<string>();

  // run(), at the exit item:
  this.running.delete(input.runId);
  const stopped = this.cancelled.delete(input.runId);
  if (!parser.done) {
    const cancelled = stopped || item.signal === 'SIGTERM';
    // … unchanged

  async cancel(runId: string): Promise<void> {
    const child = this.running.get(runId);
    if (!child) return;
    this.cancelled.add(runId);
    stop(child);
  }
```

- [ ] **Step 6: Comprobar.** Run, en paralelo: `(cd packages/adapters && npx vitest run)`, `(cd packages/core && npx vitest run)`, `pnpm typecheck` · Expected: todo pasa; 2 tests omitidos en macOS. `git grep -nE "\bspawn\(|execFile" -- packages/adapters/src packages/core/src ':!*.test.ts'` solo muestra `platform/`, `git.ts`, `triggers.ts`, `orchestrator.ts` (git), `machine.ts`, `shell.ts`, `browser-session.ts`, `tests-runner.ts` y `test-helpers.ts`.
- [ ] **Step 7: Commit.** `git commit -am "refactor: launch and stop every CLI through one platform module"` (añadir antes los archivos nuevos).

---

### Task 3: La tarea de Claude por la entrada estándar en Windows

**Files:**
- Modify: `packages/adapters/src/claude-code/adapter.ts`, `packages/adapters/src/process.ts`, `packages/adapters/bin/fake-cli.mjs`
- Test: `packages/adapters/src/claude-code/claude-code.test.ts`

**Interfaces:**
- Consumes: `isWindows`, `launch` (Task 2).
- Produces: `ClaudeCodeOptions.promptByStdin?: boolean` (por defecto `isWindows`); `SpawnLinesOptions.stdin?: string`; `probe(bin, args, timeoutMs?, cwd?, env?, stdin?)`; `buildArgs(input: RunInput, systemFile?: string): string[]`; variable `FAKE_CLI_STDIN_OUT` del CLI falso.

- [ ] **Step 1: Tests que fallan.** El primero fija macOS y debe pasar ya con el código actual.

```ts
describe('how Claude gets the task', () => {
  const input = { runId: 'r1', prompt: 'Fix "it" & go', model: 'claude-haiku-5-5', cwd: tmpdir(), systemAppend: 'Be brief', allowedCommands: ['pnpm test'], effort: 'low' } as RunInput;

  it('keeps the exact arguments on macOS and Linux', () => {
    expect(new ClaudeCodeAdapter({ usageFile: null, promptByStdin: false }).buildArgs(input)).toEqual([
      '-p', 'Fix "it" & go', '--model', 'claude-haiku-5-5', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
      '--allowedTools', 'Bash(pnpm test)', 'Bash(pnpm test *)', '--effort', 'low', '--append-system-prompt', 'Be brief',
    ]);
  });

  it('on Windows sends it through stdin and the extra instructions in a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-stdin-'));
    const prompt = `${'long & | % ^ "task" ñ\n'.repeat(3_000)}end`;
    const adapter = new ClaudeCodeAdapter({
      bin: FAKE, usageFile: null, promptByStdin: true,
      env: { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_ARGS_OUT: join(dir, 'args.json'), FAKE_CLI_STDIN_OUT: join(dir, 'stdin.txt') },
    });
    const events = await collect(adapter.run({ ...input, prompt }));
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
    expect(readFileSync(join(dir, 'stdin.txt'), 'utf8')).toBe(prompt);
    const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')) as string[];
    expect(args.slice(0, 2)).toEqual(['-p', '--model']);
    expect(args).not.toContain('--append-system-prompt');
    const file = args[args.indexOf('--append-system-prompt-file') + 1]!;
    // Read by the CLI at start; removed when the run ends.
    expect(existsSync(file)).toBe(false);
  });
});
```

Añadir `existsSync` y `RunInput` a los imports del test.

- [ ] **Step 2: Ver que falla.** Run: `npx vitest run src/claude-code -t "how Claude gets"` · Expected: el primero pasa, el segundo falla.

- [ ] **Step 3: CLI falso.** En `fake-cli.mjs`, documentar la variable en la cabecera y, tras escribir `FAKE_CLI_ARGS_OUT`:

```js
if (process.env.FAKE_CLI_STDIN_OUT) writeFileSync(process.env.FAKE_CLI_STDIN_OUT, readFileSync(0));
```

- [ ] **Step 4: Entrada estándar en `process.ts`**

```ts
/** Writes `text` and closes; a CLI that exits early must not crash the core with EPIPE. */
function feed(child: ChildProcess, text: string | undefined): void {
  if (text === undefined) return;
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(text);
}
```

`SpawnLinesOptions` gana `/** Text for the CLI's standard input. */ stdin?: string`. En `spawnLines` y `probe`, el primer elemento de `stdio` pasa a ser `stdin === undefined ? 'ignore' : 'pipe'` y se llama a `feed` tras `launch`. `probe` recibe `stdin?: string` como último parámetro.

- [ ] **Step 5: Adaptador de Claude**

```ts
// ClaudeCodeOptions
  /** Send the task through stdin: Windows limits the command line. Defaults to the system's way. */
  promptByStdin?: boolean;

// constructor
this.promptByStdin = opts.promptByStdin ?? isWindows;

// buildArgs(input: RunInput, systemFile?: string)
const args = ['-p', ...(this.promptByStdin ? [] : [input.prompt]), '--model', input.model, /* … unchanged */];
if (systemFile) args.push('--append-system-prompt-file', systemFile);
else if (input.systemAppend) args.push('--append-system-prompt', input.systemAppend);

// run(): wrap the current body
const dir = this.promptByStdin && input.systemAppend ? await mkdtemp(join(tmpdir(), 'nexo-claude-')) : undefined;
const systemFile = dir && join(dir, 'system.txt');
try {
  if (systemFile) await writeFile(systemFile, input.systemAppend!, { mode: 0o600 });
  for await (const item of spawnLines({
    bin: this.bin,
    args: this.buildArgs(input, systemFile),
    cwd: input.cwd,
    env: this.env,
    stdin: this.promptByStdin ? input.prompt : undefined,
    onSpawn: (child) => this.running.set(input.runId, child),
  })) {
    // … unchanged
  }
} finally {
  if (dir) await rm(dir, { recursive: true, force: true });
}

// structured()
const args = ['-p', ...(this.promptByStdin ? [] : [req.prompt]), '--model', /* … unchanged */];
const res = await probe(this.bin, args, 90_000, req.cwd, this.env, this.promptByStdin ? req.prompt : undefined);
```

- [ ] **Step 6: Comprobar.** Run: `(cd packages/adapters && npx vitest run && npx tsc -p .)` y `(cd packages/core && npx vitest run)` · Expected: todo pasa.
- [ ] **Step 7: Commit.** `git commit -am "feat(adapters): send Claude's task through stdin on Windows"`

---

### Task 4: Parte nativa: buscar, arrancar y cerrar

**Files:**
- Create: `apps/desktop/src-tauri/src/job.rs`
- Modify: `apps/desktop/src-tauri/Cargo.toml`, `src/shell_path.rs`, `src/core.rs`, `src/lib.rs`, `packages/core/src/bin.ts:86-95`

**Interfaces:**
- Produces: `shell_path::home() -> Option<PathBuf>`; `shell_path::plain(PathBuf) -> PathBuf`; `job::Job::{new, add, kill}` (solo Windows); variable `HUB_STOP_ON_STDIN_END=1`, que entiende el núcleo.

- [ ] **Step 1: Test que falla del núcleo.** En `packages/core/src/bin.test.ts` (nuevo):

```ts
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { gitRepo } from './test-helpers';

const core = fileURLToPath(new URL('..', import.meta.url));

it('closes cleanly when the desktop closes its stdin', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nexo-home-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/bin.ts', '--repo', gitRepo(), '--port', '43917', '--global-db', join(home, 'g.sqlite')], {
    cwd: core,
    // An existing file stands in for the Context Hub bundle; nothing runs it here.
    env: { ...process.env, HOME: home, USERPROFILE: home, HUB_NO_EMBED: '1', HUB_STOP_ON_STDIN_END: '1', HUB_CONTEXT_HUB: join(core, 'package.json') },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let out = '';
  for await (const d of child.stdout) if ((out += String(d)).includes('hub core ·')) break;
  child.stdin.end();
  const [code] = await once(child, 'exit');
  expect(code).toBe(0);
}, 30_000);
```

Run: `npx vitest run src/bin.test.ts` · Expected: FAIL por tiempo agotado; comprobar que no queda el proceso (`pgrep -f "port 43917"`) y cerrarlo por su PID si queda.

- [ ] **Step 2: Cierre en `bin.ts`,** tras el bucle de señales:

```ts
// Windows has no SIGTERM: there the desktop shell closes our stdin instead.
if (process.env.HUB_STOP_ON_STDIN_END) process.stdin.on('end', shutdown).resume();
```

Run otra vez · Expected: PASS.

- [ ] **Step 3: `Cargo.toml`**

```toml
[target.'cfg(windows)'.dependencies]
windows-sys = { version = "0.61", features = ["Win32_Foundation", "Win32_Security", "Win32_System_JobObjects", "Win32_System_Threading"] }
```

- [ ] **Step 4: `job.rs`** y `#[cfg(windows)] mod job;` en `lib.rs`:

```rust
//! A Windows job object: everything the core starts belongs to it and ends with the app, even after a crash.

use std::{io, mem::size_of, os::windows::io::AsRawHandle, process::Child, ptr::null};

use windows_sys::Win32::{
  Foundation::{CloseHandle, HANDLE},
  System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JobObjectExtendedLimitInformation, SetInformationJobObject, TerminateJobObject,
  },
};

pub struct Job(HANDLE);

// SAFETY: a job handle may be used from any thread.
unsafe impl Send for Job {}

impl Job {
  pub fn new() -> io::Result<Self> {
    // SAFETY: null attributes and name are valid; `info` outlives the call that reads it.
    unsafe {
      let handle = CreateJobObjectW(null(), null());
      if handle.is_null() {
        return Err(io::Error::last_os_error());
      }
      let job = Job(handle);
      let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
      info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
      let size = size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32;
      if SetInformationJobObject(handle, JobObjectExtendedLimitInformation, (&raw const info).cast(), size) == 0 {
        return Err(io::Error::last_os_error());
      }
      Ok(job)
    }
  }

  pub fn add(&self, child: &Child) -> io::Result<()> {
    // SAFETY: both handles are open.
    let ok = unsafe { AssignProcessToJobObject(self.0, child.as_raw_handle() as HANDLE) };
    if ok == 0 { Err(io::Error::last_os_error()) } else { Ok(()) }
  }

  pub fn kill(&self) {
    // SAFETY: the handle is open.
    unsafe { TerminateJobObject(self.0, 1) };
  }
}

impl Drop for Job {
  fn drop(&mut self) {
    // SAFETY: closed once; closing it ends whatever is left inside.
    unsafe { CloseHandle(self.0) };
  }
}

#[cfg(test)]
mod tests {
  use super::*;
  use std::process::Command;

  #[test]
  fn closing_the_job_ends_its_processes() {
    let mut child = Command::new("ping").args(["-n", "60", "127.0.0.1"]).stdout(std::process::Stdio::null()).spawn().unwrap();
    let job = Job::new().unwrap();
    job.add(&child).unwrap();
    assert!(child.try_wait().unwrap().is_none());
    drop(job);
    assert!(!child.wait().unwrap().success());
  }
}
```

- [ ] **Step 5: `shell_path.rs`.** El `get()` actual queda bajo `#[cfg(unix)]`, igual que `ask`, `merge`, `MARK`, `TIMEOUT` y sus imports. Añadir:

```rust
/// The user's folder.
pub fn home() -> Option<PathBuf> {
  std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Node and the editors don't understand the `\\?\C:\…` form that `canonicalize` returns on Windows.
pub fn plain(p: PathBuf) -> PathBuf {
  let s = p.to_string_lossy();
  match s.strip_prefix(r"\\?\") {
    Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
    _ => p,
  }
}

/// PATH for every program Nexo launches: the app already gets the user's, plus the folders installers use.
#[cfg(windows)]
pub fn get() -> &'static str {
  static PATH: OnceLock<String> = OnceLock::new();
  PATH.get_or_init(|| {
    let own = std::env::var_os("PATH").unwrap_or_default();
    let under = |var: &str, rest: &str| std::env::var_os(var).map(|b| PathBuf::from(b).join(rest));
    let usual = [under("APPDATA", "npm"), under("USERPROFILE", r".local\bin"), under("ProgramFiles", "nodejs")];
    let dirs = std::env::split_paths(&own).filter(|d| d.is_absolute()).chain(usual.into_iter().flatten());
    std::env::join_paths(dirs).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
  })
}

fn find_in(path: &str, bin: &str) -> Option<PathBuf> {
  let names: Vec<String> = if cfg!(windows) && Path::new(bin).extension().is_none() {
    vec![format!("{bin}.exe"), format!("{bin}.cmd")]
  } else {
    vec![bin.to_string()]
  };
  std::env::split_paths(path).flat_map(|dir| names.iter().map(move |n| dir.join(n)).collect::<Vec<_>>()).find(|p| is_program(p))
}
```

Test nuevo, en un módulo que corre en los dos sistemas:

```rust
#[cfg(test)]
mod path_tests {
  use super::*;

  #[test]
  fn drops_only_the_verbatim_prefix_of_a_drive() {
    assert_eq!(plain(r"\\?\C:\repo".into()), PathBuf::from(r"C:\repo"));
    assert_eq!(plain(r"\\?\UNC\server\x".into()), PathBuf::from(r"\\?\UNC\server\x"));
    assert_eq!(plain("/repo".into()), PathBuf::from("/repo"));
  }
}
```

- [ ] **Step 6: `core.rs`.** `hub_home()` usa `crate::shell_path::home()`; `hub_root()` y `core_dir` pasan por `crate::shell_path::plain`. `Inner` gana `#[cfg(windows)] job: Option<crate::job::Job>` (`None` en `new`). Al lanzar:

```rust
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NO_WINDOW: u32 = 0x0800_0000;
      // The agents inherit this hidden console, so none of them opens a window.
      cmd.creation_flags(CREATE_NO_WINDOW).stdin(Stdio::piped()).env("HUB_STOP_ON_STDIN_END", "1").env("NoDefaultCurrentDirectoryInExePath", "1");
    }
```

Tras un `spawn` correcto:

```rust
    #[cfg(windows)]
    {
      let job = crate::job::Job::new().and_then(|j| j.add(&child).map(|()| j));
      match job {
        Ok(j) => self.inner.lock().unwrap().job = Some(j),
        Err(e) => log::warn!("no job object for the core: {e}"),
      }
    }
```

En `stop`, con `let job = i.job.take();` obtenido bajo el mismo bloqueo que `child`, y sin tocar el bloque Unix:

```rust
      #[cfg(windows)]
      {
        drop(child.stdin.take()); // Asks the core to close.
        for _ in 0..20 {
          if matches!(child.try_wait(), Ok(Some(_))) {
            break;
          }
          thread::sleep(Duration::from_millis(100));
        }
        if let Some(job) = &job {
          job.kill(); // Agents that are still running.
        }
      }
```

- [ ] **Step 7: `lib.rs`.** `find_cli`: la condición pasa a `bin.contains(['/', '\\'])`. `worktree_dir` y `worktree_file` siguen comparando rutas canónicas; `open_worktree_file` y `open_worktree` aplican `shell_path::plain` al resultado justo antes de abrirlo. En el test `only_files_inside_the_worktree_open`, `link.txt` se comprueba solo con `cfg!(unix)`: crear enlaces en Windows exige permisos.
- [ ] **Step 8: Comprobar.** Run: `cd apps/desktop/src-tauri && cargo test --locked` (tras un `cargo check` que actualice `Cargo.lock`) y `(cd packages/core && npx vitest run src/bin.test.ts)` · Expected: todo pasa en macOS. `rustup target add x86_64-pc-windows-msvc && cargo check --target x86_64-pc-windows-msvc` revisa los tipos de Windows desde el Mac; si el script de alguna dependencia exige herramientas de Microsoft, anotarlo y dejarlo para la tarea 9.
- [ ] **Step 9: Commit.** `git commit -am "feat(desktop): start and stop the core on Windows"`

---

### Task 5: Permisos de comandos en Windows

**Files:**
- Create: `packages/adapters/src/command-rules.ts`, `packages/adapters/src/commands-windows.ts`, `packages/adapters/src/commands-windows.test.ts`
- Modify: `packages/adapters/src/commands.ts`

**Interfaces:**
- Produces: `command-rules.ts` exporta, movidos sin cambios desde `commands.ts`, `CommandVerdict`, `deny`, `words`, `DANGEROUS_ARGS` y `DANGEROUS_ASSIGN`; `windowsVerdict(cmd, allowed, cwd, runCwd?): CommandVerdict`; `commandVerdict(cmd, allowed, cwd, runCwd?, os = process.platform)`.

- [ ] **Step 1: Test que falla**

```ts
import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWED_COMMANDS as A, commandVerdict } from './commands';

const WT = 'C:\\repo\\.hub\\worktrees\\task_1';
const on = (c: string, cwd?: string) => commandVerdict(c, A, WT, cwd, 'win32');
const code = (c: string) => on(c).reasonMsg?.code;

describe('command allowlist on Windows', () => {
  it('allows everyday commands, however the program is written', () => {
    for (const c of ['pnpm test', 'npm.cmd test', 'NPM test', 'npx tsc --noEmit', 'git diff --stat', 'git diff HEAD~1', 'git diff origin/main...HEAD', 'git show HEAD:src/a.ts', 'cat src\\a.ts', 'cat src/a.ts', 'cat "src\\my file.ts"', 'vendor\\bin\\pest tests\\Unit', `cat ${WT}\\src\\a.ts`, 'pnpm test --watch=false']) {
      expect(on(c), c).toEqual({ allow: true });
    }
    expect(on('pnpm test', `${WT}\\packages\\a`).allow).toBe(true);
  });

  it('asks for paths outside the worktree', () => {
    for (const c of ['cat C:\\Users\\a\\.ssh\\config', 'cat c:/Users/a/x', 'cat D:x', 'cat \\Windows\\x', 'cat \\\\server\\share\\x', 'cat \\\\.\\C:\\x', 'cat ..\\..\\x', 'cat ../x', 'cat "C:\\a b"', 'cat a,C:\\x', 'cat -Path:C:\\x', 'cat -LiteralPath C:\\x', 'npx tsc --project=C:\\x', 'git diff -OC:\\x']) {
      expect(code(c), c).toBe('permission.pathOutside');
    }
    expect(on('pnpm test', 'C:\\Windows').reasonMsg?.code).toBe('permission.outsideCwd');
  });

  it('asks when cmd, PowerShell or Git Bash could change the argument', () => {
    for (const c of ['cat %USERPROFILE%\\x', 'cat !X!', 'cat $env:USERPROFILE\\x', 'cat $HOME', 'cat ~\\x', 'cat ~', 'cat ^x', 'cat `x', 'cat (Get-Item x)', 'cat @x', 'cat {a}', "cat 'C:\\x'", 'cat “C:\\x”', 'cat –Path:C:\\x', 'cat .*\\x', 'cat ...\\x', 'cat "a\\" b\\""']) {
      expect(on(c).allow, c).toBe(false);
      expect(code(c), c).toBe('permission.expansion');
    }
  });

  it('keeps the common rules', () => {
    for (const c of ['dir & calc', 'cat a | b', 'cat a > b', 'cat "a', 'cat "a \\"b"']) expect(code(c), c).toBe('permission.compound');
    for (const c of ['git diff --output=x', 'git push --force', 'tail -f a']) expect(code(c), c).toBe('permission.dangerousArgs');
    for (const c of ['pnpm testx', 'del src', 'npm.ps2 test']) expect(code(c), c).toBe('permission.notAllowed');
  });
});
```

- [ ] **Step 2: Ver que falla.** Run: `npx vitest run src/commands-windows.test.ts` · Expected: FAIL.
- [ ] **Step 3: Mover las piezas comunes** a `command-rules.ts`, exportadas. `commands.ts` las importa y reexporta `CommandVerdict`. En `commandVerdict`, el nuevo parámetro y, como primera línea:

```ts
  if (os === 'win32') return windowsVerdict(cmd, allowed, cwd, runCwd);
```

- [ ] **Step 4: `commands-windows.ts`**

```ts
import { win32 } from 'node:path';
import { msg } from '@hub/shared';
import { DANGEROUS_ARGS, DANGEROUS_ASSIGN, deny, words, type CommandVerdict } from './command-rules';

const CHAINING = /[;&|<>\n\r]/;
/**
 * The agent's shell may be cmd, PowerShell or Git Bash, so anything one of them treats as special needs the person:
 * variables, escapes, subexpressions, single quotes (plain text for cmd), and the typographic quotes and dashes
 * PowerShell accepts as `"` and `-`.
 */
const SPECIAL = /[%!$^`(){}@'\u2018-\u201F\u2013-\u2015]|\\"/;
/** Home, a glob that can match `..`, and names made of dots and spaces, which Windows shortens. */
const SPECIAL_PATH = /(^|[=,:])~|(^|[\\/=,:])(\.{1,2}[*?[]|(?!\.{1,2}([\\/]|$))[. ]{2,}([\\/]|$))/;

/** `npm`, `NPM.cmd` and `vendor\bin\pest` as the allowlist writes them. */
function programName(w: string): string {
  return w.toLowerCase().replace(/\\/g, '/').replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** Everything in an argument that may be a path: PowerShell lists (`a,b`) and values of `-Name:value`, `--name=value`, `-Xvalue`. */
function pathParts(arg: string): string[] {
  const value = arg.startsWith('-') ? arg.replace(/^-+[\w-]*[:=]?/, '') : arg;
  return [value, ...value.split(/[,;=]/)].filter(Boolean);
}

function inside(root: string, p: string): boolean {
  const rel = win32.relative(root, win32.resolve(root, p));
  return rel === '' || (!rel.startsWith('..') && !win32.isAbsolute(rel));
}

export function windowsVerdict(cmd: string, allowed: readonly string[], cwd: string, runCwd?: string): CommandVerdict {
  const c = cmd.trim();
  if (!c) return deny(msg('permission.emptyCommand'), false);
  if (CHAINING.test(c) || (c.split('"').length - 1) % 2) return deny(msg('permission.compound'), false);
  const parsed = (c.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((w) => w.replaceAll('"', ''));
  if (DANGEROUS_ARGS.test(` ${c} `) || parsed.some((p) => DANGEROUS_ARGS.test(p) || DANGEROUS_ASSIGN.test(p))) {
    return deny(msg('permission.dangerousArgs'), false);
  }
  const root = win32.resolve(cwd);
  if (runCwd && !inside(root, runCwd)) return deny(msg('permission.outsideCwd'), false);
  const special = SPECIAL.test(c) ? c : parsed.slice(1).find((p) => SPECIAL_PATH.test(p));
  if (special) return deny(msg('permission.expansion', { arg: special }), false);
  // A drive (`D:x`) needs no slash, so every argument is checked.
  for (const part of parsed.slice(1).flatMap(pathParts)) {
    if (!inside(root, part)) return deny(msg('permission.pathOutside', { path: part }), false);
  }
  const typed = words(c);
  const match = allowed.some((entry) => {
    const e = words(entry);
    return e.length > 0 && e.every((part, i) => (i ? typed[i] === part : programName(typed[0]!) === programName(part)));
  });
  return match ? { allow: true } : deny(msg('permission.notAllowed', { command: typed.slice(0, 3).join(' ') }), true);
}
```

- [ ] **Step 5: Comprobar.** Run: `npx vitest run && npx tsc -p .` · Expected: pasan los nuevos y `commands.test.ts` sin cambios.
- [ ] **Step 6: Commit.** `git commit -am "feat(adapters): judge commands with Windows shell rules"`

**Por comprobar en un Windows real (tarea 9):** qué consola usa cada CLI y cómo escribe Claude sus reglas para PowerShell. Hasta entonces `claudeBashRules` no cambia.

---

### Task 6: Funciones de la etapa 2 y atajos

**Files:**
- Create: `packages/core/src/platform-features.ts`, `packages/core/src/platform-features.test.ts`, `apps/desktop/src/i18n/shortcuts.ts`, `apps/desktop/src/i18n/shortcuts.test.ts`
- Modify: `packages/shared/src/{types,messages}.ts`, `packages/core/src/{orchestrator,workflow-engine,doctor}.ts`, `apps/desktop/src/i18n/{es,en,dict}.ts`, `apps/desktop/src/state/{store,setupChecks}.ts`, `apps/desktop/src/screens/settings/GeneralSection.tsx`, `apps/desktop/src/components/TaskDrawer.tsx:1058`

**Interfaces:**
- Produces: `type PlatformFeature = 'terminal' | 'browser' | 'claudeQuota'` (shared); `Snapshot.unsupported?: PlatformFeature[]`; `unsupportedFeatures(os?: NodeJS.Platform): PlatformFeature[]`; mensajes `platform.unavailable`; `shortcutText(s: string, mac: boolean): string`; `EngineHost.browserUnsupported?: boolean`.

- [ ] **Step 1: Tests que fallan**

```ts
// platform-features.test.ts
import { expect, it } from 'vitest';
import { unsupportedFeatures } from './platform-features';

it('only Windows lacks the stage 2 features', () => {
  expect(unsupportedFeatures('win32')).toEqual(['terminal', 'browser', 'claudeQuota']);
  expect(unsupportedFeatures('darwin')).toEqual([]);
  expect(unsupportedFeatures('linux')).toEqual([]);
});
```

```ts
// shortcuts.test.ts
import { expect, it } from 'vitest';
import { shortcutText } from './shortcuts';

it('writes shortcuts the way each system does', () => {
  expect(shortcutText('Open (⌘K)', true)).toBe('Open (⌘K)');
  expect(shortcutText('Open (⌘K)', false)).toBe('Open (Ctrl+K)');
  expect(shortcutText('⌘⌥N (default)', false)).toBe('Ctrl+Alt+N (default)');
  expect(shortcutText('⌘⇧Space', false)).toBe('Ctrl+Shift+Space');
  expect(shortcutText('⌘↵ create', false)).toBe('Ctrl+↵ create');
  expect(shortcutText('no shortcut', false)).toBe('no shortcut');
});
```

En el test del motor de flujos existente, un caso con `browserUnsupported: true` y un flujo que tenga un paso `browser: true`: `apply` rechaza con `platform.unavailable` y `repo.openWorkflowFor(taskId)` sigue vacío.

- [ ] **Step 2: Ver que fallan** con `npx vitest run` en cada paquete.
- [ ] **Step 3: Implementación**

```ts
// platform-features.ts
import type { PlatformFeature } from '@hub/shared';

/** What this version cannot do on the system yet (docs/PACKAGING.md). */
export function unsupportedFeatures(os: NodeJS.Platform = process.platform): PlatformFeature[] {
  return os === 'win32' ? ['terminal', 'browser', 'claudeQuota'] : [];
}

// shortcuts.ts
const NAMES: Record<string, string> = { '⌘': 'Ctrl', '⇧': 'Shift', '⌥': 'Alt', '⌃': 'Ctrl' };

/** Tests run in Node, without a system in the user agent: they keep the Mac texts. */
export const isMac = !/windows|linux/i.test(globalThis.navigator?.userAgent ?? '');

/** `⌘⇧N` on a Mac, `Ctrl+Shift+N` elsewhere. */
export function shortcutText(s: string, mac = isMac): string {
  return mac ? s : s.replace(/[⌘⇧⌥⌃]/g, (k) => `${NAMES[k]}+`);
}

// messages.ts
  'platform.unavailable': 'Not available on Windows yet.',
// es.ts, core.platform
    platform: { unavailable: 'Todavía no disponible en Windows.' },

// workflow-engine.ts, apply(), right after `const { flow } = loaded;`
    if (this.h.browserUnsupported && flow.steps.some((s) => !isParallelStep(s) && s.browser)) throw new HubError(msg('platform.unavailable'));

// orchestrator.ts
//   field:            private readonly unsupported = unsupportedFeatures();
//   snapshot():       unsupported: this.unsupported,
//   engine options:   browserUnsupported: this.unsupported.includes('browser'),
//   'shell.open':     if (this.unsupported.includes('terminal')) throw new HubError(msg('platform.unavailable'));
//   doctor fix 'install-statusline': same guard with 'claudeQuota'

// doctor.ts, first branch of the quota check
  if (unsupportedFeatures().includes('claudeQuota')) {
    checks.push({ ...quota, status: 'ok', detailMsg: msg('platform.unavailable'), detail: 'Todavía no disponible en Windows.' });
  } else if (!claudeCli?.installed) {
```

En el escritorio:
- `dict.ts`: `flatten` guarda cada texto con `shortcutText(texto)`.
- `formatShortcutBadge` devuelve `shortcutText(…)` de su resultado, y `GeneralSection` envuelve `'⌥⇧N'` y `'⌘⇧Space'`.
- `store.ts`: campo `unsupported: PlatformFeature[]`, inicial `[]`, leído del snapshot junto a `cliTools`.
- `TaskDrawer.tsx`: `consoleTab === 'shell' && live` muestra `<p className="py-8 text-center text-sm text-text-muted">` con `t('core.platform.unavailable')` cuando `unsupported` incluye `'terminal'`, en lugar de `WorktreeTerminal`.

Los atajos ya responden a `Ctrl` en todos los puntos (`metaKey || ctrlKey`): no hay que cambiarlos.

- [ ] **Step 4: Comprobar.** Run, en paralelo: `pnpm test`, `pnpm typecheck`, `pnpm --filter @hub/desktop build` · Expected: todo pasa, `check:i18n` 0, CSS ≤ 90 kB.
- [ ] **Step 5: Commit.** `git commit -am "feat: say what is not available on Windows yet and show Ctrl shortcuts"`

---

### Task 7: Editor y terminal externa

**Files:**
- Modify: `apps/desktop/src-tauri/src/editor.rs`, `apps/desktop/src-tauri/src/lib.rs:186-207`

**Interfaces:**
- Consumes: `shell_path::find`, `shell_path::plain` (Task 4).
- Produces: `Editor.win: &'static [&'static str]`; `find_exe(relative: &[&str], bases: &[PathBuf]) -> Option<PathBuf>`.

- [ ] **Step 1: Test que falla**

```rust
  #[test]
  fn finds_a_windows_editor_in_its_install_folder() {
    let base = std::env::temp_dir().join(format!("nexo-winapps-{}", std::process::id()));
    let exe = base.join("Microsoft VS Code").join("Code.exe");
    std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
    std::fs::write(&exe, "").unwrap();
    assert_eq!(find_exe(&["Microsoft VS Code/Code.exe"], &[PathBuf::from("/nope"), base.clone()]), Some(exe));
    assert_eq!(find_exe(&["Zed/Zed.exe"], &[base.clone()]), None);
    std::fs::remove_dir_all(base).unwrap();
  }
```

- [ ] **Step 2: Ver que falla.** Run: `cargo test editor` · Expected: `cannot find function find_exe`.
- [ ] **Step 3: Implementación.** `Editor` gana el campo `win`, con rutas relativas a las carpetas de programas:

| `bin` | `win` |
|---|---|
| `cursor` | `["cursor/Cursor.exe"]` |
| `code` | `["Microsoft VS Code/Code.exe"]` |
| `antigravity-ide` | `["Antigravity IDE/Antigravity IDE.exe"]` |
| `windsurf` | `["Windsurf/Windsurf.exe"]` |
| `zed` | `["Zed/Zed.exe"]` |
| `phpstorm` | `[]` (carpeta con versión: se usa el comando `phpstorm` del `Path`) |
| `subl` | `["Sublime Text/sublime_text.exe"]` |

```rust
/// Folders where Windows installers put programs, per user first.
fn exe_dirs() -> Vec<PathBuf> {
  if !cfg!(windows) {
    return Vec::new();
  }
  let var = |n: &str| std::env::var_os(n).map(PathBuf::from);
  [var("LOCALAPPDATA").map(|d| d.join("Programs")), var("ProgramFiles"), var("ProgramFiles(x86)")].into_iter().flatten().collect()
}

fn find_exe(relative: &[&str], bases: &[PathBuf]) -> Option<PathBuf> {
  bases.iter().flat_map(|b| relative.iter().map(move |r| b.join(r))).find(|p| p.is_file())
}
```

`open` pasa a `resolve` un buscador que prueba primero la instalación y después el comando; `resolve` no cambia:

```rust
  let find = |bin: &str| {
    let known = EDITORS.iter().find(|e| e.bin == bin);
    known.and_then(|e| find_exe(e.win, &exe_dirs())).or_else(|| crate::find_cli(bin))
  };
```

En `open_worktree`, el bloque `not(target_os = "macos")` se divide; el de Linux queda como `#[cfg(not(any(target_os = "macos", windows)))]` y se añade:

```rust
    #[cfg(windows)]
    {
      use std::os::windows::process::CommandExt;
      const CREATE_NEW_CONSOLE: u32 = 0x10;
      if let Some(wt) = find_cli("wt") {
        if Command::new(wt).arg("-d").arg(&target).spawn().is_ok() {
          return Ok(());
        }
      }
      let shell = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| r"C:\Windows".into()).join(r"System32\WindowsPowerShell\v1.0\powershell.exe");
      Command::new(shell)
        .current_dir(&target)
        .creation_flags(CREATE_NEW_CONSOLE)
        .spawn()
        .map_err(|e| i18n::fill(i18n::tr().open_terminal_failed, &[&e.to_string()]))?;
      return Ok(());
    }
```

- [ ] **Step 4: Comprobar.** Run: `cargo test --locked` · Expected: todo pasa en macOS.
- [ ] **Step 5: Commit.** `git commit -am "feat(desktop): open editors and a terminal on Windows"`

---

### Task 8: Copiar diagnóstico

**Files:**
- Create: `apps/desktop/src/state/diagnostic.ts`, `apps/desktop/src/state/diagnostic.test.ts`
- Modify: `packages/shared/src/types.ts` (`DoctorReport`), `packages/core/src/doctor.ts`, `apps/desktop/src/components/DoctorModal.tsx`, `apps/desktop/src/i18n/{es,en}.ts`

**Interfaces:**
- Consumes: `CliToolStatus.path` (Task 2).
- Produces: `DoctorReport.system?: { os: string; release: string; arch: string; node: string }`; `redact(text: string, repos: { path: string; name: string }[]): string`; `buildDiagnostic(d: DiagnosticInput): string`.

- [ ] **Step 1: Test que falla**

```ts
import { expect, it } from 'vitest';
import { buildDiagnostic, redact } from './diagnostic';

const repos = [{ path: '/Users/ana/dev/tienda', name: 'tienda' }];

it('hides people, projects, addresses and secrets', () => {
  const out = redact(
    [
      'repo /Users/ana/dev/tienda/src/a.ts',
      'repos [tienda]',
      'C:\\Users\\Ana Peña\\AppData\\npm\\claude.cmd',
      '"C:\\\\Users\\\\Ana Peña\\\\x"',
      '/home/ana/.local/bin/agy',
      'logged in as ana@example.com',
      'https://jira.example.com/browse/AB-1?token=x',
      'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'key sk-ant-abc123def456ghi789',
      'Bearer abc.def.ghi',
      'id 0123456789abcdef0123456789abcdef01',
    ].join('\n'),
    repos,
  );
  for (const secret of ['ana', 'Ana', 'Peña', 'tienda', 'AB-1', 'ghp_', 'sk-ant', 'abc.def', '0123456789abcdef']) expect(out, secret).not.toContain(secret);
  expect(out).toContain('<repo 1>/src/a.ts');
  expect(out).toContain('AppData\\npm\\claude.cmd');
  expect(out).toContain('https://jira.example.com/…');
});

it('lists the system, the CLIs and the last lines of the log', () => {
  const out = buildDiagnostic({
    version: '0.0.1',
    report: { checkedAt: 'x', repoPath: repos[0]!.path, summary: { ok: 1, warn: 0, error: 0 }, system: { os: 'win32', release: '10.0.26100', arch: 'x64', node: 'v24.1.0' }, checks: [{ id: 'cli:git', category: 'cli', code: 'git', status: 'ok', detailMsg: { code: 'doctor.git.installed', message: 'Git installed' } }] },
    cliTools: [{ id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, version: '2.1.358', path: 'C:\\Users\\ana\\claude.exe' }],
    log: Array.from({ length: 80 }, (_, i) => `line ${i}`),
    repos,
  });
  expect(out).toContain('Nexo 0.0.1');
  expect(out).toContain('win32 10.0.26100 x64 · Node v24.1.0');
  expect(out).toContain('Claude Code 2.1.358 · C:\\Users\\<user>\\claude.exe');
  expect(out).toContain('[ok] git: Git installed');
  expect(out).not.toContain('line 29\n');
  expect(out).toContain('line 79');
});
```

- [ ] **Step 2: Ver que falla.** Run: `cd apps/desktop && npx vitest run src/state/diagnostic.test.ts` · Expected: FAIL.
- [ ] **Step 3: Implementación**

```ts
import type { CliToolStatus, DoctorReport } from '@hub/shared';

export interface DiagnosticInput {
  version: string;
  report: DoctorReport;
  cliTools: CliToolStatus[];
  log: string[];
  repos: { path: string; name: string }[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Removes what identifies the person or their projects. The text is shown before it is copied. */
export function redact(text: string, repos: { path: string; name: string }[]): string {
  let out = text;
  const users = new Set<string>();
  // The longest path first, so a repo inside another is not cut in half.
  const byLength = repos.map((r, i) => ({ ...r, tag: `<repo ${i + 1}>` })).sort((a, b) => b.path.length - a.path.length);
  for (const r of byLength) if (r.path) out = out.replace(new RegExp(escape(r.path).replace(/\\\\|\//g, '[\\\\/]+'), 'gi'), r.tag);
  out = out.replace(/((?:\/Users|\/home|[a-z]:[\\/]+Users)[\\/]+)([^\\/\n"':]+)/gi, (_, base: string, user: string) => {
    users.add(user);
    return `${base}<user>`;
  });
  out = out
    .replace(/\b(https?:\/\/[^/\s"'<>]+)\/[^\s"'<>]+/gi, '$1/…')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 <secret>')
    .replace(/\b(gh[pousr]_|github_pat_|sk-|xox[a-z]-|AIza)[\w-]{8,}/g, '<secret>')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, (m) => (/\d/.test(m) && !m.includes('/') ? '<secret>' : m));
  for (const name of [...users, ...repos.map((r) => r.name)]) {
    if (name.length < 3) continue;
    const i = repos.findIndex((r) => r.name === name);
    out = out.replace(new RegExp(`(?<![\\p{L}\\d])${escape(name)}(?![\\p{L}\\d])`, 'giu'), i >= 0 ? `<repo ${i + 1}>` : '<user>');
  }
  return out;
}

/** Plain text, in English so whoever helps can read it. */
export function buildDiagnostic({ version, report, cliTools, log, repos }: DiagnosticInput): string {
  const s = report.system;
  const text = [
    `Nexo ${version}`,
    s ? `${s.os} ${s.release} ${s.arch} · Node ${s.node}` : 'unknown system',
    '',
    ...cliTools.map((c) => (c.installed ? `${c.label} ${c.version ?? '?'} · ${c.path ?? '?'}` : `${c.label}: not found`)),
    '',
    ...report.checks.map((c) => `[${c.status}] ${c.code}: ${c.detailMsg.message}`),
    '',
    ...log.slice(-50),
  ].join('\n');
  return redact(text, repos);
}
```

En `doctor.ts`, el informe devuelto añade `system: { os: process.platform, release: release(), arch: process.arch, node: process.version }` (`release` de `node:os`) y el tipo lo declara opcional.

- [ ] **Step 4: Interfaz.** En `DoctorModal`, estado `const [diagnostic, setDiagnostic] = useState<string>()`. El pie muestra, solo en la pestaña Doctor y con informe, un `Pill` con `t('doctor.diagnostic.open')` que lee el registro y prepara el texto:

```tsx
const prepareDiagnostic = async () => {
  if (!report) return;
  const status = inTauri() ? await invoke<{ logTail: string[] }>('core_status').catch(() => undefined) : undefined;
  const { cliTools, repos } = useHub.getState();
  setDiagnostic(buildDiagnostic({ version, report, cliTools, log: status?.logTail ?? [], repos }));
};
```

`version` sale de donde ya la lee `screens/settings/SettingsScreen.tsx`. Con `diagnostic` definido, el cuerpo muestra el texto en un `<textarea readOnly>` con las clases de los `textarea` de `CodeSection`, la nota `t('doctor.diagnostic.hint')`, un botón que llama a `copyCommand('diagnostic', diagnostic)` y otro para volver.

| Clave | es | en |
|---|---|---|
| `doctor.diagnostic.open` | Copiar diagnóstico | Copy diagnostics |
| `doctor.diagnostic.hint` | Ocultamos tu usuario, tus proyectos y los tokens que reconocemos. Revísalo antes de compartirlo: Nexo no lo envía a ningún sitio. | We hide your user name, your projects and the tokens we recognize. Check it before sharing: Nexo does not send it anywhere. |
| `doctor.diagnostic.copy` | Copiar | Copy |
| `doctor.diagnostic.back` | Volver | Back |

- [ ] **Step 5: Comprobar.** Run, en paralelo: `pnpm --filter @hub/desktop test`, `pnpm typecheck`, `pnpm --filter @hub/desktop build` · Expected: todo pasa, CSS ≤ 90 kB. Abrir la app, Doctor → «Copiar diagnóstico», y leer el texto entero buscando datos personales.
- [ ] **Step 6: Commit.** `git commit -am "feat(desktop): copy a diagnostic from Doctor without personal data"`

---

### Task 9: Instalador, documentación y prueba real

**Files:**
- Create: `apps/desktop/src-tauri/tauri.windows.conf.json`
- Modify: `scripts/package-core.mjs:33,55`, `.github/workflows/windows.yml`, `docs/PACKAGING.md`, `docs/EMPAQUETAR.md`, `README.md:299`, `README.es.md:299`, `docs/STATUS.md`, `docs/ESTADO.md`

**Bloqueada** mientras GitHub Actions no asigne máquinas (los pasos 1, 2 y 5 se pueden hacer antes).

- [ ] **Step 1: Configuración.** Tauri combina este archivo solo en Windows:

```json
{
  "$schema": "../node_modules/@tauri-apps/cli/config.schema.json",
  "bundle": {
    "targets": ["nsis"],
    "windows": { "nsis": { "installMode": "currentUser" } }
  }
}
```

- [ ] **Step 2: `package-core.mjs`.** Las dos llamadas usan:

```js
/** npm and pnpm are .cmd files on Windows, which only a shell runs. The arguments are fixed: nothing from the user gets here. */
const pm = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
pm('pnpm', ['--filter', '@hub/context-hub', 'build'], root);
pm('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], out);
```

Comprobar en macOS: `node scripts/package-core.mjs` termina en `listo:`.

- [ ] **Step 3: Workflow.** El trabajo `js` pasa a una matriz `node-version: ['22.13', '24']` y se añade:

```yaml
  installer:
    name: Installer
    needs: [js, rust]
    if: github.event_name == 'workflow_dispatch' || github.ref == 'refs/heads/main' || contains(github.event.head_commit.message, '[installer]')
    runs-on: windows-latest
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - uses: pnpm/action-setup@v6
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: pnpm
      - uses: Swatinem/rust-cache@v2
        with:
          workspaces: apps/desktop/src-tauri
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter @hub/desktop tauri build
      - uses: actions/upload-artifact@v7
        with:
          name: nexo-windows-x64
          path: apps/desktop/src-tauri/target/release/bundle/nsis/*.exe
          if-no-files-found: error
```

- [ ] **Step 4: Dejar los tests en verde en Windows.** Con permiso de la persona, subir la rama y leer `gh run view <id> --log-failed`. Clasificar cada fallo: si es de la app, se corrige con su test; si el test depende de Unix (scripts `sh`, permisos 0755, enlaces simbólicos, terminal, navegador), se omite allí con su motivo. Repetir hasta que `js` y `rust` pasen.
- [ ] **Step 5: Documentación.** En las guías de empaquetado, Windows pasa a **Experimental**, formato `.exe`, con: requisitos (Git, Node 22.13+, un CLI con sesión), cómo generar el instalador (`pnpm --filter @hub/desktop tauri build`), el aviso de SmartScreen por no estar firmado y las tres funciones pendientes. La sección «Windows (no soportado todavía)» se sustituye por esa información. README y ESTADO/STATUS dicen «experimental, etapa 1».
- [ ] **Step 6: Commit.** `git commit -m "feat(desktop): Windows installer [installer]"`
- [ ] **Step 7: Prueba real.** La persona descarga el artefacto y se lo pasa a quien prueba:
  1. Instalar y abrir Nexo.
  2. Doctor encuentra los CLIs (enviar «Copiar diagnóstico»).
  3. Crear una tarea y ejecutarla.
  4. Cancelar otra a medias.
  5. Revisar el diff y fusionar.
  6. Cerrar Nexo y comprobar en el Administrador de tareas que no quedan `node.exe`, `claude.exe`, `agy.exe` ni `opencode.exe` suyos.

  También: qué consola usa cada CLI al ejecutar un comando. La etapa termina cuando pasan los seis pasos.

---

## Verificación final

- [ ] `pnpm test`, `pnpm typecheck`, `pnpm --filter @hub/desktop build` y `cargo test --locked` pasan en macOS.
- [ ] Checklist de `docs/PERFORMANCE.md`: `index-*.js` y CSS dentro del presupuesto; medir de nuevo el arranque (1,3 s).
- [ ] La app empaquetada en macOS, abierta desde Finder, encuentra los CLIs y ejecuta una tarea con Claude.
- [ ] `git diff origin/main` revisado buscando datos de trabajo o rutas personales.
