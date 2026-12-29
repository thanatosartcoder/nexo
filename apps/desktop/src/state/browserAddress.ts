import type { BrowserSettings } from '@hub/shared';

/** Text match rather than `new URL`, so half-written and scheme-less addresses are caught too. */
export function hasCredentials(raw: string): boolean {
  const rest = raw.replace(/[\t\n\r]/g, '').trim().replace(/^([a-z][a-z0-9+.-]*:)?[/\\]*/i, '');
  return /^[^/\\?#]*@/.test(rest);
}

/** New `testUrl` for `task.update`; `undefined` = send nothing. */
export function testUrlPatch(current: string | undefined, raw: string): string | null | undefined {
  if (hasCredentials(raw)) return undefined;
  const next = raw.trim() || null;
  return next === (current ?? null) ? undefined : next;
}

/** The sites field's text. A string on purpose: the core rebuilds the array on every settings event. */
export function hostsText(saved: BrowserSettings | undefined): string {
  return (saved?.hosts ?? []).join('\n');
}

/** Browser settings to save from the card's fields; `undefined` = nothing changed. Nexo never stores credentials. */
export function browserPatch(form: { url: string; hints: string; hosts: string }, saved: BrowserSettings | undefined): BrowserSettings | undefined {
  const url = hasCredentials(form.url) ? saved?.url : form.url.trim();
  const hints = form.hints.trim();
  const lines = form.hosts.split('\n').map((h) => h.trim()).filter(Boolean);
  const hosts = lines.some(hasCredentials) ? (saved?.hosts ?? []) : lines;
  const next: BrowserSettings = { ...(url ? { url } : {}), ...(hints ? { hints } : {}), ...(hosts.length ? { hosts } : {}) };
  return JSON.stringify(next) === JSON.stringify(saved ?? {}) ? undefined : next;
}
