import type { PrSummary } from '@hub/shared';
import { isFailedCheck } from './prChecks';
import { readKey, writeKey } from './safeStorage';
import type { Summary } from './screenSummary';

const GREEN = new Set(['success', 'neutral', 'skipped']);
const isGreen = (pr: PrSummary): boolean => pr.checks.every((c) => c.status === 'completed' && GREEN.has(c.conclusion));

/**
 * What Lumi says about the PR you open on the PRs screen (Fase 22 §2): CI failed, then a conflict, then ready to merge;
 * with chatty, checks still running. Its `key` is the PR's state (`ci:<failing checks>`, `conflict`, `ready`,
 * `running`). Nothing for a closed or merged PR, or when nothing is notable.
 */
export function prOpenSummary(pr: PrSummary): Summary | undefined {
  if (pr.state !== 'OPEN') return undefined;
  const n = pr.number;
  const target = { type: 'pr' as const, number: n };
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
  if (pr.mergeable === 'CONFLICTING') {
    return { key: 'conflict', text: { key: 'lumi.screen.conflict', params: { n } }, mood: 'error', target, action: { kind: 'fix', fix: { kind: 'conflict', pr: n } }, level: 'error' };
  }
  if (!pr.isDraft && pr.reviewDecision === 'APPROVED' && pr.mergeable === 'MERGEABLE' && isGreen(pr)) {
    return { key: 'ready', text: { key: 'lumi.screen.ready', params: { n } }, mood: 'success', target, level: 'info' };
  }
  if (pr.checks.some((c) => c.status !== 'completed')) {
    return { key: 'running', text: { key: 'lumi.screen.running', params: { n } }, mood: 'working', target, level: 'detail' };
  }
  return undefined;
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
