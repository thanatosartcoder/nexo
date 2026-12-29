import { invoke } from '@tauri-apps/api/core';
import { useHub } from './store';
import type { UiText } from './uiText';

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function toast(kind: 'info' | 'error', text: UiText) {
  useHub.setState((s) => ({
    toasts: [...s.toasts.slice(-3), { id: Date.now() + Math.random(), kind, text }],
  }));
}

/**
 * Opens a worktree path in the configured editor or Terminal (Fase 7.2).
 * In browser dev mode (without Tauri), copies the path to the clipboard.
 */
export async function openWorktree(path: string, target: 'editor' | 'terminal'): Promise<void> {
  if (!isTauri()) {
    try {
      await navigator.clipboard.writeText(path);
      toast('info', { key: 'toasts.pathCopied', params: { path } });
    } catch {
      toast('info', { key: 'toasts.worktreeAt', params: { path } });
    }
    return;
  }
  const app = target === 'terminal' ? 'terminal' : useHub.getState().settings?.editor?.trim() || 'editor';
  try {
    await invoke('open_path', { path, app });
  } catch (err) {
    toast('error', String(err instanceof Error ? err.message : err));
  }
}

/** Opens one file of a worktree in the configured editor. Rust refuses anything outside the worktree. */
export async function openWorktreeFile(worktree: string, file: string): Promise<void> {
  if (!isTauri()) return openWorktree(`${worktree}/${file}`, 'editor');
  try {
    await invoke('open_worktree_file', { worktree, file, app: useHub.getState().settings?.editor?.trim() ?? '' });
  } catch (err) {
    toast('error', String(err instanceof Error ? err.message : err));
  }
}
