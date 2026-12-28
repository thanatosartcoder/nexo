import type { AutomationKinds, AutomationSettings, HubSettings, LumiChatter } from '@hub/shared';

export const DAILY_CAP_MIN = 1;
export const DAILY_CAP_MAX = 20;
export const AUTOMATION_KINDS: readonly (keyof AutomationKinds)[] = ['ci', 'taskFailed', 'testsFailed', 'conflicts'];
export const CHATTER_LEVELS: readonly LumiChatter[] = ['quiet', 'normal', 'chatty'];

export const clampDailyCap = (n: number): number => (Number.isFinite(n) ? Math.min(DAILY_CAP_MAX, Math.max(DAILY_CAP_MIN, Math.round(n))) : 3);

/** The effective automation settings: what is stored, with the core's defaults filling the gaps. */
export function automationOf(current: Pick<HubSettings, 'automation'> | undefined): AutomationSettings {
  const a = current?.automation;
  return {
    enabled: a?.enabled ?? false,
    kinds: {
      ci: a?.kinds?.ci ?? true,
      taskFailed: a?.kinds?.taskFailed ?? true,
      testsFailed: a?.kinds?.testsFailed ?? true,
      conflicts: a?.kinds?.conflicts ?? true,
    },
    dailyCap: clampDailyCap(a?.dailyCap ?? 3),
    scope: a?.scope === 'all' ? 'all' : 'mine',
  };
}

/** The full `automation` object to send with `settings.update`: current values plus the patch. */
export function withAutomation(
  current: Pick<HubSettings, 'automation'> | undefined,
  patch: Partial<Omit<AutomationSettings, 'kinds'>> & { kinds?: Partial<AutomationKinds> },
): AutomationSettings {
  const base = automationOf(current);
  return automationOf({ automation: { ...base, ...patch, kinds: { ...base.kinds, ...patch.kinds } } });
}

/** What to do when the daily-limit field is committed: the text to show, and the value to send (if it changed). */
export function commitDailyCap(draft: string, current: number): { draft: string; send?: number } {
  const n = draft.trim() === '' ? NaN : Number(draft);
  if (!Number.isFinite(n)) return { draft: String(current) };
  const cap = clampDailyCap(n);
  return cap === current ? { draft: String(cap) } : { draft: String(cap), send: cap };
}
