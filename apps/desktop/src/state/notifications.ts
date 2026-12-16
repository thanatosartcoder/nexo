import { invoke } from '@tauri-apps/api/core';
import type { NotificationPrefs } from '@hub/shared';
import { inTauri } from './core';
import { playSound, type SoundCue } from './sounds';
import { useHub } from './store';

export type NotificationKind = Exclude<keyof NotificationPrefs, 'sounds'>;

export interface NotificationAction {
  type: 'diff' | 'task' | 'permission' | 'quotas';
  taskId?: string;
}

const SOUND_BY_KIND: Partial<Record<NotificationKind, SoundCue>> = {
  workflowFinished: 'workflowFinished',
  approvalPending: 'approvalPending',
};

let notifSeq = 1000;
const pendingActions = new Map<number, NotificationAction>();
let actionListenerReady = false;

export function executeNotificationAction(action?: NotificationAction): void {
  if (inTauri()) {
    void invoke('focus_main').catch(() => undefined);
  } else if (typeof window !== 'undefined') {
    window.focus();
  }
  if (!action) return;
  const s = useHub.getState();
  if (action.type === 'diff' && action.taskId) {
    s.openDiff(action.taskId);
  } else if (action.type === 'task' && action.taskId) {
    s.openTask(action.taskId);
  } else if (action.type === 'permission') {
    // PermissionPrompt is always rendered globally; focusing main surfaces it immediately.
    if (action.taskId) s.openTask(action.taskId);
  } else if (action.type === 'quotas') {
    s.setSection('quotas');
  }
}

/** Registers the single desktop notification click listener (Plan 4, Fase 14.2). */
export function initNotificationActions(): void {
  if (!inTauri() || actionListenerReady) return;
  actionListenerReady = true;
  void import('@tauri-apps/plugin-notification')
    .then(async (mod) => {
      await mod.onAction((event) => {
        const extraAction = event.notification?.extra?.action as NotificationAction | undefined;
        const id = event.notification?.id;
        const mapped = typeof id === 'number' ? pendingActions.get(id) : undefined;
        if (typeof id === 'number') pendingActions.delete(id);
        executeNotificationAction(extraAction ?? mapped);
      });
    })
    .catch(() => {
      actionListenerReady = false;
    });
}

export async function notificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (inTauri()) {
    try {
      const mod = await import('@tauri-apps/plugin-notification');
      return (await mod.isPermissionGranted()) ? 'granted' : 'default';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission;
}

/** Explicit user-triggered permission request (never auto-approved). */
export async function askNotificationPermission(): Promise<'granted' | 'denied' | 'default' | 'unsupported'> {
  if (inTauri()) {
    try {
      const mod = await import('@tauri-apps/plugin-notification');
      if (await mod.isPermissionGranted()) return 'granted';
      return (await mod.requestPermission()) === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'unsupported';
    }
  }
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.requestPermission();
}

/**
 * Plays an optional subtle Web Audio cue and sends an actionable native system
 * notification when the window is unfocused and the user hasn't disabled the event.
 */
export function notifySystem(
  kind: NotificationKind,
  title: string,
  body: string,
  opts?: { action?: NotificationAction; sound?: SoundCue },
): void {
  const prefs = useHub.getState().settings?.notifications;
  const enabled = !prefs || prefs[kind] !== false;
  if (!enabled) return;

  const cue = opts?.sound ?? SOUND_BY_KIND[kind];
  if (cue) playSound(cue);

  if (typeof document !== 'undefined' && document.hasFocus()) return;

  const action = opts?.action;
  if (inTauri()) {
    const id = ++notifSeq;
    if (action) {
      pendingActions.set(id, action);
      // Cap map size to avoid leaks if notifications are dismissed without clicking.
      if (pendingActions.size > 40) {
        const firstKey = pendingActions.keys().next().value;
        if (firstKey !== undefined) pendingActions.delete(firstKey);
      }
    }
    void import('@tauri-apps/plugin-notification')
      .then(async (mod) => {
        if (await mod.isPermissionGranted()) {
          mod.sendNotification({
            id,
            title,
            body,
            autoCancel: true,
            ...(action ? { extra: { action } } : {}),
          });
        }
      })
      .catch(() => undefined);
    return;
  }

  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    try {
      const n = new Notification(title, { body });
      if (action) {
        n.onclick = () => {
          executeNotificationAction(action);
          n.close();
        };
      }
    } catch {
      // Ignore browser notification errors.
    }
  }
}
