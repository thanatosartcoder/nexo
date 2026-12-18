import { invoke } from '@tauri-apps/api/core';
import { t } from '../i18n';
import { useHub } from './store';

const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

function toast(kind: 'info' | 'error', text: string) {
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
      toast('info', t('toasts.pathCopied', { path }));
    } catch {
      toast('info', t('toasts.worktreeAt', { path }));
    }
    return;
  }
  const editor = useHub.getState().settings?.editor?.trim();
  const app = target === 'terminal' ? 'terminal' : editor || 'editor';
  try {
    await invoke('open_path', { path, app });
  } catch (err) {
    toast('error', String(err instanceof Error ? err.message : err));
  }
}
