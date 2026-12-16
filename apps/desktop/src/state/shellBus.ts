export type ShellBusEvent =
  | { t: 'shell.opened'; taskId: string; cwd: string; shell: string }
  | { t: 'shell.output'; taskId: string; data: string }
  | { t: 'shell.closed'; taskId: string; code?: number };

type Listener = (e: ShellBusEvent) => void;

const listeners = new Map<string, Set<Listener>>();

/** Zero-rerender event bus for interactive worktree PTY streams (Plan 4, Fase 12.2). */
export function emitShellEvent(e: ShellBusEvent): void {
  const set = listeners.get(e.taskId);
  if (!set) return;
  for (const fn of set) fn(e);
}

export function subscribeShell(taskId: string, fn: Listener): () => void {
  let set = listeners.get(taskId);
  if (!set) {
    set = new Set();
    listeners.set(taskId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) listeners.delete(taskId);
  };
}
