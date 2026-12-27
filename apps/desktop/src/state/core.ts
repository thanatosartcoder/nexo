import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { t } from '../i18n';

/** Mirrors src-tauri/src/core.rs. */
export interface CoreStatus {
  state: 'no-repo' | 'starting' | 'running' | 'external' | 'error' | 'stopped';
  repo?: string | null;
  message?: string | null;
  logTail: string[];
  port: number;
}

export const inTauri = isTauri;

export function coreStatus(): Promise<CoreStatus> {
  return invoke<CoreStatus>('core_status');
}

export function onCoreStatus(cb: (s: CoreStatus) => void): Promise<() => void> {
  return listen<CoreStatus>('core://status', (e) => cb(e.payload));
}

/**
 * The core's connection token (ADR-0012): from the shell in the app, from the
 * vite dev server in the browser. Undefined if there is none yet.
 */
export async function coreToken(): Promise<string | undefined> {
  try {
    if (isTauri()) return await invoke<string>('core_token');
    const res = await fetch('/__hub/token', { cache: 'no-store' });
    return res.ok ? (await res.text()).trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

export function restartCore(): Promise<CoreStatus> {
  return invoke<CoreStatus>('core_restart');
}

/** Folder picker → saves the project and (re)starts the orchestrator on it. */
export async function chooseProject(): Promise<CoreStatus | undefined> {
  const dir = await open({ directory: true, multiple: false, title: t('coreDialog.chooseProject') });
  if (typeof dir !== 'string') return undefined;
  return invoke<CoreStatus>('core_set_repo', { repo: dir });
}

/** Folder picker for adding a repository to the live multi-repo Workspace without restarting core (Fase 9.4). */
export async function pickFolder(title = t('coreDialog.addRepo')): Promise<string | undefined> {
  const dir = await open({ directory: true, multiple: false, title });
  return typeof dir === 'string' ? dir : undefined;
}

/** Picks a folder and adds it to the Workspace; `before` runs with the path just ahead of the command. */
export async function pickAndAddRepo(send: (cmd: { c: 'workspace.addRepo'; path: string }) => void, before?: (dir: string) => void): Promise<string | undefined> {
  const dir = await pickFolder().catch(() => undefined);
  if (dir) {
    before?.(dir);
    send({ c: 'workspace.addRepo', path: dir });
  }
  return dir;
}
