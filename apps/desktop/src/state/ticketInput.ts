import type { Msg } from '@hub/shared';
/**
 * Single source of truth for detecting Jira, GitHub Issues and Linear links/keys
 * across TopBar, TasksScreen modal and QuickCaptureView.
 */
const TICKET_URL_RE =
  /^https?:\/\/(?:github\.com\/[^/\s]+\/[^/\s]+\/issues\/\d+|[^/\s]+\/(?:[^\s]*\/)?(?:browse|issues)\/[A-Z][A-Z0-9_]+-\d+|[^/\s]+\/[^\s]*[?&]selectedIssue=[A-Z][A-Z0-9_]+-\d+|linear\.app\/[^/\s]+\/issue\/[A-Z][A-Z0-9_]+-\d+)(?:[/?#&][^\s]*)?$/i;

const TICKET_SHORT_RE = /^(?:#\d+|[A-Z][A-Z0-9_]{1,12}-\d+)$/;

export function isTicketUrl(raw: string): boolean {
  return TICKET_URL_RE.test(raw.trim());
}

export function isTicketInput(raw: string): boolean {
  const s = raw.trim();
  return TICKET_URL_RE.test(s) || TICKET_SHORT_RE.test(s);
}

/** Import errors the person fixes in Settings · Integrations (missing Jira/Linear credentials). */
export function ticketNeedsSettings(m: Msg | undefined): boolean {
  return m?.code === 'ticket.needsSettings' || m?.code === 'ticket.needsSettingsBranch';
}
