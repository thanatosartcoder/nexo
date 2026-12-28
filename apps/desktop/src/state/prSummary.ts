import { mergeReadiness, type PrSummary } from '@hub/shared';
import { isFailedCheck } from './prChecks';
import { readKey, writeKey } from './safeStorage';
import type { MessageKey } from '../i18n';
import type { Summary } from './screenSummary';

const GREEN = new Set(['success', 'neutral', 'skipped']);
const isGreen = (pr: PrSummary): boolean => pr.checks.every((c) => c.status === 'completed' && GREEN.has(c.conclusion));

/**
 * What Lumi says about the PR you open on the PRs screen (Fase 22 §2): always one sentence. Closed or merged first; then
 * CI failed, a conflict, ready to merge, changes requested, behind its base, checks running, draft (all green or not),
 * blocked by the repo's rules, GitHub still checking mergeability and awaiting review. "Ready" only when the repo's
 * rules say so (`mergeReadiness` kind `ready`, Fase 24). Its `key` is the PR's state (`ci:<failing checks>`,
 * `conflict`, `ready`, `changes`, `behind`, `running`, `draftGreen`, `draft`, `blocked:review`, `blocked:checks`,
 * `checking`, `review`, `merged`, `closed`), so a change of readiness (behind → ready) speaks again.
 */
export function prOpenSummary(pr: PrSummary): Summary {
  const n = pr.number;
  const target = { type: 'pr' as const, number: n };
  const info = (key: string, mood: Summary['mood'], text: MessageKey): Summary => ({ key, text: { key: text, params: { n } }, mood, target, level: 'info' });
  if (pr.state === 'MERGED') return info('merged', 'idle', 'lumi.screen.merged');
  if (pr.state === 'CLOSED') return info('closed', 'idle', 'lumi.screen.closed');
  const failed = pr.checks.filter(isFailedCheck);
  if (failed.length > 0) {
    const runId = failed.find((c) => c.runId)?.runId;
    return {
      key: `ci:${failed.map((c) => c.id || c.name).sort().join(',')}`,
      text: { key: 'lumi.screen.ciFailed', params: { n } },
      mood: 'error',
      target,
      action: { kind: 'fix', fix: { kind: 'ci', pr: n, ...(runId ? { runId } : {}) } },
      level: 'error',
    };
  }
  const r = mergeReadiness(pr);
  // A draft with conflicts still offers the conflict fix (mergeReadiness puts the draft first).
  if (r?.kind === 'conflicts' || pr.mergeable === 'CONFLICTING') {
    return { key: 'conflict', text: { key: 'lumi.screen.conflict', params: { n } }, mood: 'error', target, action: { kind: 'fix', fix: { kind: 'conflict', pr: n } }, level: 'error' };
  }
  const green = isGreen(pr);
  if (r?.kind === 'ready' && green) return info('ready', 'success', 'lumi.screen.ready');
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return info('changes', 'idle', 'lumi.screen.changes');
  if (r?.kind === 'behind') return { ...info('behind', 'idle', 'lumi.screen.behind'), text: { key: 'lumi.screen.behind', params: { n, base: pr.baseRefName } } };
  if (pr.checks.some((c) => c.status !== 'completed')) return info('running', 'working', 'lumi.screen.running');
  if (r?.kind === 'draft') return pr.checks.length > 0 && green ? info('draftGreen', 'idle', 'lumi.screen.draftGreen') : info('draft', 'idle', 'lumi.screen.draft');
  if (r?.kind === 'blocked') {
    return r.blockedBy === 'review' ? info('blocked:review', 'idle', 'lumi.screen.blockedReview') : info('blocked:checks', 'idle', 'lumi.screen.blockedChecks');
  }
  if (r?.kind === 'checking' && pr.reviewDecision === 'APPROVED' && green) return info('checking', 'working', 'lumi.screen.checking');
  return info('review', 'idle', pr.checks.length === 0 ? 'lumi.screen.awaitingReview' : 'lumi.screen.awaitingGreen');
}

/** `repo|number|head|state`: a new commit or another state gives a new key. Falls back to `updatedAt` without a head SHA. */
export const prOpenKey = (repoPath: string, pr: PrSummary, summary: Summary): string =>
  `${repoPath}|${pr.number}|${pr.headRefOid || pr.updatedAt}|${summary.key}`;

export const PR_SAID_KEY = 'nexo.lumi.prSaid';
export const PR_SAID_MAX = 300;

/** The stored list (oldest first); anything unreadable is an empty list. */
export function parsePrSaid(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string').slice(-PR_SAID_MAX) : [];
  } catch {
    return [];
  }
}

/** Adds a key as the newest, dropping the oldest beyond PR_SAID_MAX. */
export const addPrSaid = (list: readonly string[], key: string): string[] => [...list.filter((k) => k !== key), key].slice(-PR_SAID_MAX);

export interface PrSaid {
  has: (key: string) => boolean;
  add: (key: string) => void;
}

/** PR states Lumi already spoke about, kept in localStorage across restarts; read lazily, once. */
export function prSaidCache(storage?: Pick<Storage, 'getItem' | 'setItem'>): PrSaid {
  let list: string[] | undefined;
  const load = (): string[] => (list ??= parsePrSaid(readKey(PR_SAID_KEY, storage)));
  return {
    has: (key) => load().includes(key),
    add: (key) => {
      list = addPrSaid(load(), key);
      writeKey(PR_SAID_KEY, JSON.stringify(list), storage);
    },
  };
}
