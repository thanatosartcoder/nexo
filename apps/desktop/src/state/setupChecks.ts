import { useMemo } from 'react';
import type { DoctorCheck } from '@hub/shared';
import { shortcutText } from '../i18n/shortcuts';
import { useHub } from './store';

/** Setup readiness shared by the Doctor's guide and the first-install welcome. */
export function useSetupChecks(): {
  aiReady: boolean;
  statusLineCheck: DoctorCheck | undefined;
  statusLineOk: boolean;
  quickShortcut: string | undefined;
  shortcutActive: boolean;
} {
  const cliTools = useHub((s) => s.cliTools);
  const report = useHub((s) => s.doctorReport);
  const quickShortcut = useHub((s) => s.settings?.quickCaptureShortcut);
  const aiReady = useMemo(
    () => cliTools.some((c) => (c.id === 'claude-code' || c.id === 'antigravity' || c.id === 'opencode') && c.installed && c.authenticated !== false),
    [cliTools],
  );
  const statusLineCheck = useMemo(() => report?.checks.find((c) => c.id === 'quota:statusline'), [report]);
  return { aiReady, statusLineCheck, statusLineOk: statusLineCheck?.status === 'ok', quickShortcut, shortcutActive: quickShortcut !== '' };
}

export function formatShortcutBadge(raw: string | undefined, off: string): string {
  const s = raw === undefined ? 'CommandOrControl+Alt+N' : raw;
  if (!s) return off;
  return shortcutText(s
    .replace(/CommandOrControl/gi, '⌘')
    .replace(/Shift/gi, '⇧')
    .replace(/Alt|Option/gi, '⌥')
    .replace(/Control/gi, '⌃')
    .replace(/\+/g, ''));
}
