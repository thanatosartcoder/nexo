import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { mergeReadiness, type PrSummary } from '@hub/shared';
import { canBackToDraft, holdEnds, mergeTitleKey, prSnapshotKey, readinessBadge, readinessCommand } from './mergeReadinessUi';
import { MergePopover, MergeReadinessBadge, PrListCard, ReadinessActionPopover, ReviewPopover } from '../../screens/PrsScreen';

const pr = (over: Partial<PrSummary> = {}): PrSummary =>
  ({
    number: 7,
    title: 'p',
    state: 'OPEN',
    isDraft: false,
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: '',
    headRefName: 'feat/x',
    baseRefName: 'staging',
    headRefOid: 'aaa',
    updatedAt: 'u1',
    author: 'ana',
    labels: [],
    checks: [],
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    reviewRequests: [],
    ...over,
  }) as PrSummary;

// One PR per readiness kind, with the Spanish label it must show.
const CASES: { name: string; over: Partial<PrSummary>; kind: string; label: string }[] = [
  { name: 'ready', over: {}, kind: 'ready', label: 'Listo para fusionar' },
  { name: 'behind', over: { mergeStateStatus: 'BEHIND' }, kind: 'behind', label: 'Desactualizado con staging' },
  { name: 'blocked review', over: { mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }, kind: 'blocked', label: 'Bloqueado: falta aprobación' },
  { name: 'blocked checks', over: { mergeStateStatus: 'BLOCKED' }, kind: 'blocked', label: 'Bloqueado: faltan checks obligatorios' },
  { name: 'draft status', over: { mergeStateStatus: 'DRAFT' }, kind: 'draft', label: 'Borrador' },
  { name: 'conflicts', over: { mergeStateStatus: 'DIRTY', mergeable: 'CONFLICTING' }, kind: 'conflicts', label: 'Conflictos con la base' },
  { name: 'unstable', over: { mergeStateStatus: 'UNSTABLE' }, kind: 'unstable', label: 'Checks no obligatorios fallando' },
  { name: 'checking', over: { mergeStateStatus: 'UNKNOWN' }, kind: 'checking', label: 'Comprobando…' },
];

const noop = () => {};
const isDisabled = (html: string, attr: string): boolean => {
  const tag = html.match(new RegExp(`<button[^>]*${attr}[^>]*>`))?.[0];
  if (!tag) throw new Error(`no button ${attr}`);
  return /\sdisabled=""/.test(tag);
};
const titleOf = (html: string, attr: string): string | undefined =>
  html.match(new RegExp(`<button[^>]*${attr}[^>]*>`))?.[0].match(/title="([^"]*)"/)?.[1];

describe('merge readiness badge', () => {
  for (const c of CASES) {
    it(`${c.name}: detail and list show «${c.label}»`, () => {
      const p = pr(c.over);
      const detail = renderToString(<MergeReadinessBadge pr={p} />);
      expect(detail).toContain(`data-merge-readiness="${c.kind}"`);
      expect(detail).toContain(c.label);
      const list = renderToString(<PrListCard pr={p} selected={false} onSelect={noop} />);
      expect(list).toContain(`data-merge-readiness="${c.kind}"`);
      expect(list).toContain(c.label);
    });
  }
  it('uses existing badge classes: green ready, red blocked and conflicts, amber behind and unstable', () => {
    const cls = (over: Partial<PrSummary>) => readinessBadge(mergeReadiness(pr(over))!).cls;
    expect(cls({})).toContain('text-gemini');
    expect(cls({ mergeStateStatus: 'BLOCKED' })).toContain('text-danger');
    expect(cls({ mergeStateStatus: 'DIRTY' })).toContain('text-danger');
    expect(cls({ mergeStateStatus: 'BEHIND' })).toContain('text-warning');
    expect(cls({ mergeStateStatus: 'UNSTABLE' })).toContain('text-warning');
    expect(cls({ mergeStateStatus: 'UNKNOWN' })).toContain('text-text-muted');
  });
  it('a real draft shows its state pill only, and a closed PR shows no badge', () => {
    expect(renderToString(<MergeReadinessBadge pr={pr({ isDraft: true })} />)).toBe('');
    expect(renderToString(<MergeReadinessBadge pr={pr({ state: 'CLOSED' })} />)).toBe('');
    const list = renderToString(<PrListCard pr={pr({ isDraft: true })} selected={false} onSelect={noop} />);
    expect(list).toContain('Borrador');
    expect(list).not.toContain('data-merge-readiness');
  });
});

describe('Merge button follows the repo rules', () => {
  const merge = (over: Partial<PrSummary>) => renderToString(<MergePopover pr={pr(over)} hasFailedCi={false} busy={false} onSubmit={noop} />);
  it.each([
    ['draft', { isDraft: true }],
    ['behind', { mergeStateStatus: 'BEHIND' }],
    ['blocked', { mergeStateStatus: 'BLOCKED' }],
    ['conflicts', { mergeStateStatus: 'DIRTY' }],
    ['checking', { mergeStateStatus: 'UNKNOWN' }],
    ['no status', { mergeStateStatus: undefined }],
  ] as [string, Partial<PrSummary>][])('%s: disabled with a reason', (_n, over) => {
    const html = merge(over);
    expect(isDisabled(html, 'data-pr-merge')).toBe(true);
    expect(titleOf(html, 'data-pr-merge')).toBeTruthy();
  });
  it('behind explains it against the base branch', () => {
    expect(titleOf(merge({ mergeStateStatus: 'BEHIND' }), 'data-pr-merge')).toContain('staging');
  });
  it('ready: enabled, no title', () => {
    const html = merge({});
    expect(isDisabled(html, 'data-pr-merge')).toBe(false);
    expect(titleOf(html, 'data-pr-merge')).toBeUndefined();
  });
  it('unstable: enabled with a warning title', () => {
    const html = merge({ mergeStateStatus: 'UNSTABLE' });
    expect(isDisabled(html, 'data-pr-merge')).toBe(false);
    expect(titleOf(html, 'data-pr-merge')).toContain('no obligatorios');
    expect(mergeTitleKey(mergeReadiness(pr({ mergeStateStatus: 'UNSTABLE' }))!)).toBe('prs.mergeReason.unstable');
  });
});

describe('header readiness action', () => {
  const action = (over: Partial<PrSummary>, busyAction?: string) =>
    renderToString(<ReadinessActionPopover pr={pr(over)} busy={Boolean(busyAction)} busyAction={busyAction} onSubmit={noop} />);
  it('draft: «Marcar como listo»', () => {
    const html = action({ isDraft: true });
    expect(html).toContain('data-pr-ready-action="markReady"');
    expect(html).toContain('Marcar como listo');
  });
  it('behind: «Actualizar rama»', () => {
    const html = action({ mergeStateStatus: 'BEHIND' });
    expect(html).toContain('data-pr-ready-action="updateBranch"');
    expect(html).toContain('Actualizar rama');
  });
  it('nothing for the other kinds', () => {
    for (const over of [{}, { mergeStateStatus: 'BLOCKED' }, { mergeStateStatus: 'DIRTY' }, { mergeStateStatus: 'UNSTABLE' }, { mergeStateStatus: 'UNKNOWN' }, { state: 'MERGED' as const }]) {
      expect(action(over)).toBe('');
    }
  });
  it('spins and is disabled while its command runs', () => {
    const html = action({ mergeStateStatus: 'BEHIND' }, 'updateBranch');
    expect(isDisabled(html, 'data-pr-ready-action')).toBe(true);
    expect(html).toContain('animate-spin');
    expect(action({ mergeStateStatus: 'BEHIND' }, 'review')).not.toContain('animate-spin');
  });
  it('sends the right command', () => {
    expect(readinessCommand(7, 'markReady')).toEqual({ c: 'pr.ready', number: 7 });
    expect(readinessCommand(7, 'backToDraft')).toEqual({ c: 'pr.ready', number: 7, undo: true });
    expect(readinessCommand(7, 'updateBranch')).toEqual({ c: 'pr.updateBranch', number: 7 });
    expect(readinessCommand(7, 'updateBranch', false)).toEqual({ c: 'pr.updateBranch', number: 7 });
    expect(readinessCommand(7, 'updateBranch', true)).toEqual({ c: 'pr.updateBranch', number: 7, rebase: true });
  });
});

describe('after a send the action button holds until the PR changes', () => {
  const key = prSnapshotKey(pr({ mergeStateStatus: 'BEHIND' }));
  const hold = { key, seq: 4 };
  it('the snapshot is number, head, draft flag and merge state', () => {
    expect(key).toBe('7|aaa|false|BEHIND');
    expect(prSnapshotKey(pr({ isDraft: true, mergeStateStatus: undefined }))).toBe('7|aaa|true|');
  });
  it('keeps holding while the PR is unchanged, even after a success', () => {
    expect(holdEnds(hold, key)).toBe(false);
    expect(holdEnds(hold, key, { seq: 5, action: 'updateBranch', number: 7, ok: true })).toBe(false);
  });
  it('ends when the refreshed PR differs', () => {
    expect(holdEnds(hold, prSnapshotKey(pr({ mergeStateStatus: 'BEHIND', headRefOid: 'bbb' })))).toBe(true);
    expect(holdEnds(hold, prSnapshotKey(pr({ mergeStateStatus: 'CLEAN' })))).toBe(true);
    expect(holdEnds(hold, prSnapshotKey(pr({ mergeStateStatus: 'BEHIND', number: 8 })))).toBe(true);
  });
  it('ends on a later failed ready/updateBranch for this PR only', () => {
    expect(holdEnds(hold, key, { seq: 5, action: 'updateBranch', number: 7, ok: false })).toBe(true);
    expect(holdEnds(hold, key, { seq: 5, action: 'ready', number: 7, ok: false })).toBe(true);
    expect(holdEnds(hold, key, { seq: 4, action: 'updateBranch', number: 7, ok: false })).toBe(false);
    expect(holdEnds(hold, key, { seq: 5, action: 'updateBranch', number: 70, ok: false })).toBe(false);
    expect(holdEnds(hold, key, { seq: 5, action: 'merge', number: 7, ok: false })).toBe(false);
  });
});

describe('«Volver a borrador» in the Review menu', () => {
  it('is disabled while it runs', () => {
    const html = renderToString(
      <ReviewPopover prNumber={7} busy submitting={false} onSubmit={noop} onBackToDraft={noop} backToDraftRunning initialOpen />,
    );
    expect(isDisabled(html, 'data-pr-back-to-draft')).toBe(true);
  });
  const review = (onBackToDraft?: () => void) =>
    renderToString(<ReviewPopover prNumber={7} busy={false} submitting={false} onSubmit={noop} onBackToDraft={onBackToDraft} initialOpen />);
  it('shows when the screen passes it (open, not draft)', () => {
    const html = review(noop);
    expect(html).toContain('data-pr-back-to-draft');
    expect(html).toContain('Volver a borrador');
  });
  it('is absent otherwise', () => {
    expect(review()).not.toContain('data-pr-back-to-draft');
  });
  it('is offered only for open PRs that are not drafts', () => {
    for (const s of ['CLEAN', 'BEHIND', 'BLOCKED', 'DIRTY', 'UNSTABLE', 'UNKNOWN']) expect(canBackToDraft(pr({ mergeStateStatus: s }))).toBe(true);
    expect(canBackToDraft(pr({ isDraft: true }))).toBe(false);
    expect(canBackToDraft(pr({ mergeStateStatus: 'DRAFT' }))).toBe(false);
    expect(canBackToDraft(pr({ state: 'MERGED' }))).toBe(false);
    expect(canBackToDraft(pr({ state: 'CLOSED' }))).toBe(false);
  });
});
