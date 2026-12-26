import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { HubError, msg } from '@hub/shared';

/**
 * Tiny stdlib Python 3 PTY bridge: allocates a real POSIX PTY for the user's shell,
 * forwards raw output bytes to stdout and receives JSON control frames (`i` input,
 * `r` resize) on stdin — zero native addons, live TIOCSWINSZ resize, clean SIGHUP/SIGTERM.
 */
const PY_PTY_BRIDGE = `
import fcntl, json, os, pty, select, signal, struct, sys, termios

shell = sys.argv[1]
cols = int(sys.argv[2])
rows = int(sys.argv[3])
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    os.dup2(slave, 0)
    os.dup2(slave, 1)
    os.dup2(slave, 2)
    os.close(master)
    os.close(slave)
    os.execvp(shell, [shell, "-i"])

os.close(slave)
os.set_blocking(master, False)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
buf = b""

def cleanup(*_):
    try:
        os.killpg(pid, signal.SIGHUP)
    except Exception:
        pass
    sys.exit(0)

signal.signal(signal.SIGTERM, cleanup)
signal.signal(signal.SIGINT, cleanup)

while True:
    try:
        r, _, _ = select.select([master, stdin_fd], [], [], 0.25)
    except InterruptedError:
        continue
    if master in r:
        try:
            data = os.read(master, 8192)
        except OSError:
            data = b""
        if not data:
            break
        os.write(stdout_fd, data)
    if stdin_fd in r:
        try:
            chunk = os.read(stdin_fd, 4096)
        except OSError:
            chunk = b""
        if not chunk:
            break
        buf += chunk
        while b"\\n" in buf:
            line, buf = buf.split(b"\\n", 1)
            if not line:
                continue
            try:
                msg = json.loads(line.decode("utf-8"))
                t = msg.get("t")
                if t == "i":
                    os.write(master, msg.get("d", "").encode("utf-8"))
                elif t == "r":
                    c = max(20, int(msg.get("c", 80)))
                    rw = max(5, int(msg.get("r", 24)))
                    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rw, c, 0, 0))
                    try:
                        os.killpg(pid, signal.SIGWINCH)
                    except Exception:
                        pass
            except Exception:
                pass
    wpid, status = os.waitpid(pid, os.WNOHANG)
    if wpid == pid:
        break

try:
    os.killpg(pid, signal.SIGHUP)
except Exception:
    pass
try:
    os.close(master)
except Exception:
    pass
`.trim();

export interface ShellSessionInfo {
  taskId: string;
  cwd: string;
  shell: string;
}

interface ActiveShell {
  info: ShellSessionInfo;
  proc: ChildProcess;
  mode: 'python-pty' | 'script';
}

export interface ShellCallbacks {
  onOpened: (info: ShellSessionInfo) => void;
  onOutput: (taskId: string, data: string) => void;
  onClosed: (taskId: string, code?: number) => void;
}

/** Manages live interactive PTY shells bound to task worktrees (Plan 4, Fase 12.2). */
export class ShellManager {
  private readonly sessions = new Map<string, ActiveShell>();

  constructor(private readonly cb: ShellCallbacks) {}

  open(taskId: string, cwd: string, cols = 100, rows = 28): ShellSessionInfo {
    const existing = this.sessions.get(taskId);
    if (existing && !existing.proc.killed && existing.proc.exitCode === null) {
      if (existing.info.cwd === cwd) {
        this.resize(taskId, cols, rows);
        this.cb.onOpened(existing.info);
        return existing.info;
      }
      this.close(taskId);
    }

    if (!existsSync(cwd)) {
      throw new HubError(msg('shell.worktreeMissing', { path: cwd }));
    }

    const shellBin = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : '/bin/zsh';
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      COLUMNS: String(Math.max(20, cols)),
      LINES: String(Math.max(5, rows)),
    };

    const pythonBin = ['/usr/bin/python3', '/usr/local/bin/python3', '/opt/homebrew/bin/python3'].find((p) => existsSync(p));
    let proc: ChildProcess;
    let mode: ActiveShell['mode'];

    if (pythonBin) {
      mode = 'python-pty';
      proc = spawn(pythonBin, ['-u', '-c', PY_PTY_BRIDGE, shellBin, String(Math.max(20, cols)), String(Math.max(5, rows))], {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } else {
      mode = 'script';
      proc = spawn('/usr/bin/script', ['-q', '/dev/null', shellBin, '-i'], {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    }

    const info: ShellSessionInfo = { taskId, cwd, shell: basename(shellBin) };
    const entry: ActiveShell = { info, proc, mode };
    this.sessions.set(taskId, entry);
    this.cb.onOpened(info);

    const forward = (chunk: Buffer) => {
      if (this.sessions.get(taskId) !== entry) return;
      this.cb.onOutput(taskId, chunk.toString('utf8'));
    };
    proc.stdout?.on('data', forward);
    proc.stderr?.on('data', forward);
    proc.on('exit', (code) => {
      if (this.sessions.get(taskId) === entry) {
        this.sessions.delete(taskId);
        this.cb.onClosed(taskId, code ?? undefined);
      }
    });
    proc.on('error', () => {
      if (this.sessions.get(taskId) === entry) {
        this.sessions.delete(taskId);
        this.cb.onClosed(taskId, 1);
      }
    });
    return info;
  }

  write(taskId: string, data: string): void {
    const s = this.sessions.get(taskId);
    if (!s || !s.proc.stdin?.writable) return;
    if (s.mode === 'python-pty') {
      s.proc.stdin.write(`${JSON.stringify({ t: 'i', d: data })}\n`);
    } else {
      s.proc.stdin.write(data);
    }
  }

  resize(taskId: string, cols: number, rows: number): void {
    const s = this.sessions.get(taskId);
    if (!s || s.mode !== 'python-pty' || !s.proc.stdin?.writable) return;
    s.proc.stdin.write(`${JSON.stringify({ t: 'r', c: Math.max(20, Math.round(cols)), r: Math.max(5, Math.round(rows)) })}\n`);
  }

  close(taskId: string): void {
    const s = this.sessions.get(taskId);
    if (!s) return;
    this.sessions.delete(taskId);
    try {
      s.proc.stdin?.end();
    } catch {
      // ignore
    }
    try {
      s.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    this.cb.onClosed(taskId);
  }

  closeAll(): void {
    for (const id of [...this.sessions.keys()]) this.close(id);
  }

  has(taskId: string): boolean {
    return this.sessions.has(taskId);
  }
}
