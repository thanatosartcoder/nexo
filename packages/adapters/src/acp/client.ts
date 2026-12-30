import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { launch, stop } from '../platform';

type Json = Record<string, unknown>;

export interface AcpRequestHandler {
  (method: string, params: Json): Promise<unknown>;
}

/**
 * Minimal Agent Client Protocol client: JSON-RPC 2.0, one JSON message per
 * line over the child's stdio (see antigravity/NOTES.md).
 */
export class AcpClient {
  readonly child: ChildProcess;
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private stderr = '';
  readonly closed: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;

  constructor(
    bin: string,
    args: string[],
    opts: { cwd: string; env?: NodeJS.ProcessEnv },
    private readonly onNotification: (method: string, params: Json) => void,
    private readonly onRequest: AcpRequestHandler,
  ) {
    this.child = launch(bin, args, { cwd: opts.cwd, env: { ...process.env, ...opts.env }, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stderr?.on('data', (d: Buffer) => {
      this.stderr = (this.stderr + d.toString()).slice(-8_000);
    });
    this.closed = new Promise((resolve) => {
      this.child.on('close', (code, signal) => {
        const err = new Error(this.stderrTail() || `agy exited with code ${code}`);
        for (const p of this.pending.values()) p.reject(err);
        this.pending.clear();
        resolve({ code, signal });
      });
      this.child.on('error', (err) => {
        this.stderr += String(err);
      });
    });
    createInterface({ input: this.child.stdout!, crlfDelay: Infinity }).on('line', (line) => this.onLine(line));
  }

  stderrTail(): string {
    return this.stderr.trim();
  }

  request<T = Json>(method: string, params: Json): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Json): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): void {
    if (this.child.exitCode === null && this.child.signalCode === null) stop(this.child, signal);
  }

  private write(msg: Json): void {
    if (this.child.stdin?.writable) this.child.stdin.write(JSON.stringify(msg) + '\n');
  }

  private onLine(line: string): void {
    let msg: Json;
    try {
      msg = JSON.parse(line) as Json;
    } catch {
      return; // non-protocol noise
    }
    const id = msg.id as number | string | undefined;
    const method = msg.method as string | undefined;

    if (method && id !== undefined) {
      // Agent → client request (e.g. session/request_permission).
      this.onRequest(method, (msg.params ?? {}) as Json).then(
        (result) => this.write({ jsonrpc: '2.0', id, result }),
        (err: unknown) => this.write({ jsonrpc: '2.0', id, error: { code: -32603, message: String(err) } }),
      );
      return;
    }
    if (method) {
      this.onNotification(method, (msg.params ?? {}) as Json);
      return;
    }
    const p = typeof id === 'number' ? this.pending.get(id) : undefined;
    if (!p) return;
    this.pending.delete(id as number);
    if (msg.error) {
      const e = msg.error as { message?: string; code?: number };
      p.reject(Object.assign(new Error(e.message ?? 'error ACP'), { code: e.code }));
    } else {
      p.resolve(msg.result);
    }
  }
}
