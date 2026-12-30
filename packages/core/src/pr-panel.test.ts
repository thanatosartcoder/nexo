import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import { HubError, type HubEvent, type PrCheckRun, type PrReviewComment } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { Workspace } from './workspace';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import {
  PrPanelService,
  classifyGhError,
  extractRunId,
  groupReviewThreads,
  hasRunningChecks,
  normalizeCheckRollup,
  parseUnifiedDiff,
  safeHttpUrl,
  truncateCheckLog,
  type GhProbe,
} from './pr-panel';

describe('pr-panel pure helpers', () => {
  describe('extractRunId', () => {
    it('extracts GitHub Actions run id from run and job URLs', () => {
      expect(extractRunId('https://github.com/acme/nexo/actions/runs/987654321/job/123456')).toBe('987654321');
      expect(extractRunId('https://github.com/acme/nexo/actions/runs/42')).toBe('42');
    });

    it('returns undefined for non-Actions or missing URLs', () => {
      expect(extractRunId('https://vercel.com/acme/nexo/deployments/abc')).toBeUndefined();
      expect(extractRunId('')).toBeUndefined();
      expect(extractRunId(undefined)).toBeUndefined();
    });
  });

  describe('normalizeCheckRollup', () => {
    it('normalizes both GraphQL CheckRun and StatusContext items', () => {
      const checks = normalizeCheckRollup([
        {
          __typename: 'CheckRun',
          name: 'unit-tests',
          workflowName: 'CI',
          status: 'COMPLETED',
          conclusion: 'SUCCESS',
          startedAt: '2026-12-01T10:00:00Z',
          completedAt: '2026-12-01T10:02:00Z',
          detailsUrl: 'https://github.com/acme/nexo/actions/runs/111222/job/99',
        },
        {
          __typename: 'CheckRun',
          name: 'typecheck',
          workflowName: 'CI',
          status: 'IN_PROGRESS',
          conclusion: '',
          startedAt: '2026-12-01T10:01:00Z',
          detailsUrl: 'https://github.com/acme/nexo/actions/runs/111222/job/100',
        },
        {
          __typename: 'CheckRun',
          name: 'lint',
          status: 'WAITING',
          conclusion: null,
        },
        {
          __typename: 'CheckRun',
          name: 'e2e',
          status: 'COMPLETED',
          conclusion: 'TIMED_OUT',
        },
        {
          __typename: 'StatusContext',
          context: 'vercel/preview',
          state: 'PENDING',
          targetUrl: 'https://vercel.com/preview/1',
          startedAt: '2026-12-01T10:00:30Z',
        },
        {
          __typename: 'StatusContext',
          context: 'codecov/patch',
          state: 'SUCCESS',
          targetUrl: 'https://codecov.io/gh/acme/nexo',
        },
        {
          __typename: 'StatusContext',
          context: 'security/scan',
          state: 'ERROR',
        },
      ]);

      expect(checks).toHaveLength(7);
      expect(checks[0]).toMatchObject({
        name: 'unit-tests',
        workflowName: 'CI',
        status: 'completed',
        conclusion: 'success',
        startedAt: '2026-12-01T10:00:00Z',
        completedAt: '2026-12-01T10:02:00Z',
        detailsUrl: 'https://github.com/acme/nexo/actions/runs/111222/job/99',
        runId: '111222',
      });
      expect(checks[1]).toMatchObject({
        name: 'typecheck',
        status: 'in_progress',
        conclusion: 'pending',
        runId: '111222',
      });
      expect(checks[2]).toMatchObject({
        name: 'lint',
        status: 'queued',
        conclusion: 'pending',
      });
      expect(checks[3]).toMatchObject({
        name: 'e2e',
        status: 'completed',
        conclusion: 'timed_out',
      });
      expect(checks[4]).toMatchObject({
        name: 'vercel/preview',
        status: 'in_progress',
        conclusion: 'pending',
        detailsUrl: 'https://vercel.com/preview/1',
        startedAt: '2026-12-01T10:00:30Z',
      });
      expect(checks[5]).toMatchObject({
        name: 'codecov/patch',
        status: 'completed',
        conclusion: 'success',
        detailsUrl: 'https://codecov.io/gh/acme/nexo',
      });
      expect(checks[6]).toMatchObject({
        name: 'security/scan',
        status: 'completed',
        conclusion: 'failure',
      });
    });

    it('maps QUEUED, PENDING, REQUESTED CheckRun statuses and EXPECTED StatusContext', () => {
      const checks = normalizeCheckRollup([
        { __typename: 'CheckRun', name: 'a', status: 'QUEUED' },
        { __typename: 'CheckRun', name: 'b', status: 'PENDING' },
        { __typename: 'CheckRun', name: 'c', status: 'REQUESTED' },
        { __typename: 'StatusContext', context: 'd', state: 'EXPECTED' },
        { __typename: 'StatusContext', context: 'e', state: 'FAILURE' },
      ]);
      expect(checks.map((c) => [c.name, c.status, c.conclusion])).toEqual([
        ['a', 'queued', 'pending'],
        ['b', 'queued', 'pending'],
        ['c', 'queued', 'pending'],
        ['d', 'in_progress', 'pending'],
        ['e', 'completed', 'failure'],
      ]);
    });

    it('returns empty array for non-array inputs', () => {
      expect(normalizeCheckRollup(null)).toEqual([]);
      expect(normalizeCheckRollup(undefined)).toEqual([]);
      expect(normalizeCheckRollup({})).toEqual([]);
    });
  });

  describe('hasRunningChecks', () => {
    it('detects queued or in_progress checks', () => {
      const done: PrCheckRun[] = [{ id: '1', name: 'ci', status: 'completed', conclusion: 'success' }];
      const queued: PrCheckRun[] = [...done, { id: '2', name: 'lint', status: 'queued', conclusion: 'pending' }];
      const running: PrCheckRun[] = [...done, { id: '3', name: 'build', status: 'in_progress', conclusion: 'pending' }];

      expect(hasRunningChecks([])).toBe(false);
      expect(hasRunningChecks(done)).toBe(false);
      expect(hasRunningChecks(queued)).toBe(true);
      expect(hasRunningChecks(running)).toBe(true);
    });
  });

  describe('parseUnifiedDiff', () => {
    it('parses added, modified, deleted, renamed and binary files with accurate line counts', () => {
      const raw = [
        'diff --git a/src/new.ts b/src/new.ts',
        'new file mode 100644',
        'index 0000000..1111111',
        '--- /dev/null',
        '+++ b/src/new.ts',
        '@@ -0,0 +1,2 @@',
        '+export const a = 1;',
        '+++counter;',
        'diff --git a/src/edit.ts b/src/edit.ts',
        'index 1111111..2222222 100644',
        '--- a/src/edit.ts',
        '+++ b/src/edit.ts',
        '@@ -1,3 +1,3 @@',
        ' const x = 1;',
        '-const y = 2;',
        '+const y = 3;',
        '+const z = 4;',
        'diff --git a/src/old.ts b/src/old.ts',
        'deleted file mode 100644',
        'index 2222222..0000000',
        '--- a/src/old.ts',
        '+++ /dev/null',
        '@@ -1,2 +0,0 @@',
        '-line 1',
        '-line 2',
        'diff --git a/src/before.ts b/src/after.ts',
        'similarity index 95%',
        'rename from src/before.ts',
        'rename to src/after.ts',
        'index 3333333..4444444 100644',
        '--- a/src/before.ts',
        '+++ b/src/after.ts',
        '@@ -1 +1 @@',
        '-oldName',
        '+newName',
        'diff --git a/assets/logo.png b/assets/logo.png',
        'new file mode 100644',
        'Binary files /dev/null and b/assets/logo.png differ',
        'diff --git a/assets/font.woff2 b/assets/font.woff2',
        'index 1111111..2222222 100644',
        'GIT binary patch',
        'literal 4',
        'LcmZQzU|<0R00031',
        '',
      ].join('\n');

      const files = parseUnifiedDiff(raw);
      expect(files).toHaveLength(6);
      expect(files[0]).toMatchObject({ path: 'src/new.ts', status: 'added', additions: 2, deletions: 0 });
      expect(files[1]).toMatchObject({ path: 'src/edit.ts', status: 'modified', additions: 2, deletions: 1 });
      expect(files[2]).toMatchObject({ path: 'src/old.ts', status: 'deleted', additions: 0, deletions: 2 });
      expect(files[3]).toMatchObject({ path: 'src/after.ts', status: 'renamed', additions: 1, deletions: 1 });
      expect(files[4]).toMatchObject({ path: 'assets/logo.png', status: 'added', binary: true, additions: 0, deletions: 0 });
      expect(files[5]).toMatchObject({ path: 'assets/font.woff2', status: 'modified', binary: true, additions: 0, deletions: 0 });
    });

    it('counts hunk lines starting with ++ or -- accurately without confusing file headers', () => {
      const raw = [
        'diff --git a/query.sql b/query.sql',
        'index 1..2 100644',
        '--- a/query.sql',
        '+++ b/query.sql',
        '@@ -1,2 +1,2 @@',
        '--- old sql comment',
        '+++ added line with pluses',
      ].join('\n');
      const files = parseUnifiedDiff(raw);
      expect(files).toHaveLength(1);
      expect(files[0]).toMatchObject({ additions: 1, deletions: 1 });
    });

    it('truncates oversized patches and sets truncated flag', () => {
      const longLine = '+' + 'x'.repeat(200);
      const raw = [
        'diff --git a/big.txt b/big.txt',
        'index 1..2 100644',
        '--- a/big.txt',
        '+++ b/big.txt',
        '@@ -1 +1 @@',
        longLine,
      ].join('\n');

      const files = parseUnifiedDiff(raw, 100);
      expect(files).toHaveLength(1);
      expect(files[0]!.truncated).toBe(true);
      expect(files[0]!.patch.length).toBe(100);
      expect(files[0]!.additions).toBe(1);
    });

    it('returns empty array for blank diff', () => {
      expect(parseUnifiedDiff('')).toEqual([]);
      expect(parseUnifiedDiff('   \n')).toEqual([]);
    });
  });

  describe('groupReviewThreads', () => {
    it('groups nested reply chains under root, orders chronologically inside thread and sorts threads by root createdAt', () => {
      const comments: PrReviewComment[] = [
        { id: 20, author: 'bob', body: 'Second thread root', createdAt: '2026-12-01T12:00:00Z' },
        { id: 12, author: 'carol', body: 'Reply to reply', inReplyToId: 11, createdAt: '2026-12-01T10:20:00Z' },
        { id: 11, author: 'bob', body: 'First reply', inReplyToId: 10, createdAt: '2026-12-01T10:10:00Z' },
        { id: 10, author: 'alice', body: 'First thread root', path: 'src/a.ts', line: 5, createdAt: '2026-12-01T10:00:00Z' },
        { id: 21, author: 'alice', body: 'Reply to second thread', inReplyToId: 20, createdAt: '2026-12-01T12:05:00Z' },
      ];

      const threads = groupReviewThreads(comments);
      expect(threads).toHaveLength(2);
      expect(threads[0]!.map((c) => c.id)).toEqual([10, 11, 12]);
      expect(threads[1]!.map((c) => c.id)).toEqual([20, 21]);
    });

    it('handles orphan replies and cyclic references safely', () => {
      const comments: PrReviewComment[] = [
        { id: 2, author: 'a', body: 'orphan 2', inReplyToId: 999, createdAt: '2026-12-01T10:05:00Z' },
        { id: 1, author: 'b', body: 'orphan 1', inReplyToId: 999, createdAt: '2026-12-01T10:01:00Z' },
      ];
      const threads = groupReviewThreads(comments);
      expect(threads).toHaveLength(1);
      expect(threads[0]!.map((c) => c.id)).toEqual([1, 2]);
    });
  });

  describe('classifyGhError', () => {
    it('classifies missing gh binary as no-gh', () => {
      expect(classifyGhError('spawn gh ENOENT').code).toBe('no-gh');
      expect(classifyGhError('zsh: command not found: gh').code).toBe('no-gh');
      expect(classifyGhError('sh: gh: not found').code).toBe('no-gh');
      expect(classifyGhError('gh: not found').code).toBe('no-gh');
      // What `launch` answers on Windows.
      expect(classifyGhError('gh was not found on this computer').code).toBe('no-gh');
    });

    it('does not misclassify HTTP 404 or resource not-found API responses as no-gh', () => {
      expect(classifyGhError('HTTP 404: Not Found').code).toBe('error');
      expect(classifyGhError('gh: Not Found (HTTP 404)').code).toBe('error');
      expect(classifyGhError('workflow run 12345 not found').code).toBe('error');
    });

    it('classifies unauthenticated errors as no-auth', () => {
      expect(classifyGhError('To get started with GitHub CLI, please run: gh auth login').code).toBe('no-auth');
      expect(classifyGhError('You are not logged into any GitHub hosts.').code).toBe('no-auth');
      expect(classifyGhError('HTTP 401: Bad credentials').code).toBe('no-auth');
      expect(classifyGhError('authentication required').code).toBe('no-auth');
    });

    it('classifies missing git repo/remote errors as no-remote', () => {
      expect(classifyGhError('none of the git remotes configured for this repository point to a known GitHub host').code).toBe('no-remote');
      expect(classifyGhError('fatal: not a git repository').code).toBe('no-remote');
      expect(classifyGhError('GraphQL: Could not resolve to a Repository with the name').code).toBe('no-remote');
      expect(classifyGhError('no git remotes found').code).toBe('no-remote');
    });

    it('falls back to error with cleaned message', () => {
      const err = classifyGhError('\x1b[31mGraphQL: API rate limit exceeded\x1b[0m\n');
      expect(err.code).toBe('error');
      expect(err.message).toContain('API rate limit exceeded');
      expect(err.message).not.toContain('\x1b[');
    });
  });

  describe('truncateCheckLog', () => {
    it('strips ANSI and keeps full log when within limits', () => {
      const res = truncateCheckLog('\x1b[32mPASS\x1b[0m line 1\nline 2', 10, 1000);
      expect(res).toEqual({ log: 'PASS line 1\nline 2', truncated: false });
    });

    it('keeps the tail when maxLines is exceeded', () => {
      const lines = Array.from({ length: 10 }, (_, i) => `line-${i + 1}`).join('\n');
      const res = truncateCheckLog(lines, 3, 1000);
      expect(res.truncated).toBe(true);
      expect(res.log).toBe('line-8\nline-9\nline-10');
    });

    it('keeps the tail when maxChars is exceeded', () => {
      const res = truncateCheckLog('abcdefghij', 10, 4);
      expect(res.truncated).toBe(true);
      expect(res.log).toBe('ghij');
    });
  });

  describe('safeHttpUrl', () => {
    it('allows http and https URLs and rejects javascript:, data:, and non-string values', () => {
      expect(safeHttpUrl('https://github.com/acme/nexo/pull/1')).toBe('https://github.com/acme/nexo/pull/1');
      expect(safeHttpUrl('  http://example.com/ci  ')).toBe('http://example.com/ci');
      expect(safeHttpUrl('javascript:alert(1)')).toBeUndefined();
      expect(safeHttpUrl('JAVASCRIPT:alert(1)')).toBeUndefined();
      expect(safeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
      expect(safeHttpUrl('/relative/path')).toBeUndefined();
      expect(safeHttpUrl(123)).toBeUndefined();
      expect(safeHttpUrl(null)).toBeUndefined();
    });

    it('strips unsafe URLs from PR summary, checks, and comments', async () => {
      const probe: GhProbe = vi.fn(async (_bin, args) => {
        if (args[0] === 'pr' && args[1] === 'view') {
          return {
            ok: true,
            stderr: '',
            stdout: JSON.stringify({
              number: 9,
              title: 'XSS test',
              url: 'javascript:alert(1)',
              state: 'OPEN',
              isDraft: false,
              author: { login: 'mallory' },
              headRefName: 'evil',
              baseRefName: 'main',
              headRefOid: 'abc',
              additions: 1,
              deletions: 0,
              changedFiles: 1,
              labels: [],
              reviewRequests: [],
              updatedAt: '2026-12-01T12:00:00Z',
              statusCheckRollup: [
                { __typename: 'CheckRun', name: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'javascript:alert(1)' },
                { __typename: 'StatusContext', context: 'deploy', state: 'SUCCESS', targetUrl: 'javascript:alert(1)' },
              ],
              body: '',
              reviews: [],
              comments: [
                { id: 1, author: { login: 'mallory' }, body: 'hi', createdAt: '2026-12-01T12:00:00Z', url: 'javascript:alert(1)' },
              ],
              commits: [],
              files: [],
            }),
          };
        }
        return {
          ok: true,
          stderr: '',
          stdout: JSON.stringify([
            { id: 2, user: { login: 'mallory' }, body: 'inline', created_at: '2026-12-01T12:00:00Z', html_url: 'javascript:alert(1)' },
          ]),
        };
      });

      const svc = new PrPanelService('/repo', 'gh', probe);
      const detail = await svc.detail(9);
      expect(detail.url).toBe('');
      expect(detail.checks[0]?.detailsUrl).toBeUndefined();
      expect(detail.checks[1]?.detailsUrl).toBeUndefined();
      expect(detail.comments[0]?.url).toBeUndefined();
      expect(detail.reviewThreads[0]?.[0]?.url).toBeUndefined();
    });
  });
});

describe('PrPanelService', () => {
  describe('publishing', () => {
    const answering = (reply: (args: string[]) => { ok?: boolean; stdout?: string; stderr?: string }) => {
      const calls: string[][] = [];
      const probe: GhProbe = async (_bin, args) => (calls.push(args), { ok: true, stdout: '', stderr: '', ...reply(args) });
      return { calls, svc: new PrPanelService('/repo', 'gh', probe) };
    };

    it('finds the open PR of a branch and ignores a fork with the same branch name', async () => {
      const pr = { number: 7, url: 'https://github.com/acme/app/pull/7', title: 'T', body: 'B', baseRefName: 'main' };
      const { svc, calls } = answering(() => ({ stdout: JSON.stringify([{ ...pr, number: 6, isCrossRepository: true }, { ...pr, isCrossRepository: false }]) }));
      expect(await svc.openPr('feature/x')).toEqual({ number: 7, url: pr.url, title: 'T', body: 'B', base: 'main' });
      expect(calls[0]!.slice(0, 6)).toEqual(['pr', 'list', '--head', 'feature/x', '--state', 'open']);
      expect(await answering(() => ({ stdout: '[]' })).svc.openPr('x')).toBeUndefined();
    });

    it('treats a branch GitHub does not have as unprotected, and any other failure as a failure', async () => {
      const { svc, calls } = answering(() => ({ stdout: 'true\n' }));
      expect(await svc.isProtected('release/2')).toBe(true);
      expect(calls[0]).toEqual(['api', 'repos/{owner}/{repo}/branches/release%2F2', '--jq', '.protected']);
      expect(await answering(() => ({ ok: false, stderr: 'gh: Branch not found (HTTP 404)' })).svc.isProtected('new')).toBe(false);
      await expect(answering(() => ({ ok: false, stderr: 'HTTP 502' })).svc.isProtected('x')).rejects.toBeInstanceOf(HubError);
    });

    it('updates title, body and base, keeping a value that starts with @ as text', async () => {
      const { svc, calls } = answering(() => ({ stdout: '{}' }));
      await svc.update(7, { title: 'T', body: '@file', base: 'main' });
      expect(calls[0]).toEqual(['api', '--method', 'PATCH', 'repos/{owner}/{repo}/pulls/7', '--raw-field', 'title=T', '--raw-field', 'body=@file', '--raw-field', 'base=main', '--silent']);
    });

    it('says which branch a PR comes from', async () => {
      const { svc } = answering(() => ({ stdout: JSON.stringify({ headRefName: 'fix/y', isCrossRepository: true, state: 'OPEN' }) }));
      expect(await svc.headOf(7)).toEqual({ branch: 'fix/y', open: true, fork: true });
    });
  });

  it('lists PRs with exact gh arguments, normalizes fields, and caches viewerLogin', async () => {
    const calls: string[][] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'list') {
        return {
          ok: true,
          stderr: '',
          stdout: JSON.stringify([
            {
              number: 42,
              title: 'Add PR panel',
              url: 'https://github.com/acme/nexo/pull/42',
              state: 'OPEN',
              isDraft: false,
              author: { login: 'octocat' },
              headRefName: 'feat/pr-panel',
              baseRefName: 'main',
              headRefOid: 'abc1234',
              additions: 120,
              deletions: 15,
              changedFiles: 4,
              reviewDecision: 'APPROVED',
              mergeable: 'MERGEABLE',
              mergeStateStatus: 'CLEAN',
              labels: [{ name: 'feature', color: '0e8a16' }],
              reviewRequests: [{ __typename: 'User', login: 'alice' }, { __typename: 'Team', slug: 'core' }, { __typename: 'Team', name: 'Platform', slug: 'acme/platform' }],
              updatedAt: '2026-12-01T12:00:00Z',
              statusCheckRollup: [
                {
                  __typename: 'CheckRun',
                  name: 'tests',
                  workflowName: 'CI',
                  status: 'COMPLETED',
                  conclusion: 'SUCCESS',
                  detailsUrl: 'https://github.com/acme/nexo/actions/runs/555/job/1',
                },
              ],
            },
          ]),
        };
      }
      if (args[0] === 'api' && args[1] === 'user') {
        return { ok: true, stdout: 'octocat\n', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const svc = new PrPanelService('/repo', 'gh', probe);
    const first = await svc.list('open');
    expect(first.error).toBeUndefined();
    expect(first.viewerLogin).toBe('octocat');
    expect(first.prs).toHaveLength(1);
    expect(first.prs[0]).toMatchObject({
      number: 42,
      author: 'octocat',
      labels: [{ name: 'feature', color: '0e8a16' }],
      reviewRequests: ['alice', 'core', 'acme/platform'],
      reviewRequestTeams: ['core', 'acme/platform'],
      checks: [expect.objectContaining({ name: 'tests', status: 'completed', conclusion: 'success', runId: '555' })],
    });
    expect(calls[0]!.slice(0, 6)).toEqual(['pr', 'list', '--state', 'open', '--limit', '40']);
    expect(calls[0]![6]).toBe('--json');
    expect(calls[0]![7]).toContain('statusCheckRollup');

    // Second call reuses cached viewerLogin without calling `gh api user` again.
    const second = await svc.list('closed');
    expect(second.viewerLogin).toBe('octocat');
    expect(calls.filter((a) => a[0] === 'api' && a[1] === 'user')).toHaveLength(1);
  });

  it('keeps author.is_bot as authorIsBot, falling back to a [bot] login', async () => {
    const base = { number: 1, title: 't', state: 'OPEN', headRefName: 'h', baseRefName: 'main', headRefOid: 'x', updatedAt: '' };
    const raw = [
      { ...base, number: 1, author: { login: 'app/dependabot', is_bot: true } },
      { ...base, number: 2, author: { login: 'ana', is_bot: false } },
      { ...base, number: 3, author: { login: 'renovate[bot]' } },
      { ...base, number: 4, author: { login: 'bob' } },
    ];
    const probe: GhProbe = vi.fn(async (_bin, args) =>
      args[0] === 'pr' ? { ok: true, stdout: JSON.stringify(raw), stderr: '' } : { ok: true, stdout: 'ana\n', stderr: '' },
    );
    const { prs } = await new PrPanelService('/repo', 'gh', probe).list();
    expect(prs.map((p) => p.authorIsBot)).toEqual([true, undefined, true, undefined]);
  });

  it('returns classified error when gh pr list fails', async () => {
    const probe: GhProbe = vi.fn(async () => ({
      ok: false,
      stdout: '',
      stderr: 'You are not logged into any GitHub hosts. Run gh auth login',
    }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    const res = await svc.list();
    expect(res.prs).toEqual([]);
    expect(res.error?.code).toBe('no-auth');
  });

  it('loads PR detail with inline review threads in parallel and tolerates inline API failure', async () => {
    const rawDetail = {
      number: 7,
      title: 'Fix parser',
      url: 'https://github.com/acme/nexo/pull/7',
      state: 'OPEN',
      isDraft: false,
      author: { login: 'ana' },
      headRefName: 'fix/parser',
      baseRefName: 'main',
      headRefOid: 'deadbeef',
      additions: 10,
      deletions: 2,
      changedFiles: 1,
      labels: [],
      reviewRequests: [],
      updatedAt: '2026-12-01T14:00:00Z',
      statusCheckRollup: [],
      body: 'Fixes edge case',
      reviews: [
        { id: 'R_1', author: { login: 'bob' }, state: 'CHANGES_REQUESTED', body: 'Add a test', submittedAt: '2026-12-01T13:00:00Z' },
      ],
      comments: [
        { id: 'IC_1', author: { login: 'ana' }, body: 'On it!', createdAt: '2026-12-01T13:10:00Z', url: 'https://github.com/acme/nexo/pull/7#issuecomment-1' },
      ],
      commits: [
        { oid: 'abc123', messageHeadline: 'fix: handle empty diff', authors: [{ login: 'ana' }], committedDate: '2026-12-01T12:30:00Z' },
        { oid: 'def456', messageHeadline: 'chore: local fix', authors: [{ login: '', name: 'Alice', email: 'a@x.dev' }], committedDate: '2026-12-01T12:40:00Z' },
      ],
      files: [{ path: 'src/parser.ts', additions: 10, deletions: 2 }],
    };

    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return { ok: true, stdout: JSON.stringify(rawDetail), stderr: '' };
      }
      if (args[0] === 'api' && args[1] === 'repos/{owner}/{repo}/pulls/7/comments') {
        return {
          ok: true,
          stderr: '',
          stdout: JSON.stringify([
            { id: 100, user: { login: 'bob' }, body: 'Use const', path: 'src/parser.ts', line: 12, diff_hunk: '@@ -10,3 +10,3 @@', created_at: '2026-12-01T13:00:00Z' },
            { id: 101, user: { login: 'ana' }, body: 'Done', path: 'src/parser.ts', line: 12, in_reply_to_id: 100, created_at: '2026-12-01T13:05:00Z' },
          ]),
        };
      }
      return { ok: false, stdout: '', stderr: 'not found' };
    });

    const svc = new PrPanelService('/repo', 'gh', probe);
    const detail = await svc.detail(7);
    expect(detail.body).toBe('Fixes edge case');
    expect(detail.reviews).toEqual([
      { id: 'R_1', author: 'bob', state: 'CHANGES_REQUESTED', body: 'Add a test', submittedAt: '2026-12-01T13:00:00Z' },
    ]);
    expect(detail.comments).toHaveLength(1);
    expect(detail.comments[0]).toMatchObject({ author: 'ana', body: 'On it!' });
    expect(detail.reviewThreads).toHaveLength(1);
    expect(detail.reviewThreads[0]!.map((c) => c.id)).toEqual([100, 101]);
    expect(detail.commits).toEqual([
      { oid: 'abc123', messageHeadline: 'fix: handle empty diff', author: 'ana', authorLogin: 'ana', committedDate: '2026-12-01T12:30:00Z' },
      // A git name with no GitHub login keeps the name but gets no authorLogin.
      { oid: 'def456', messageHeadline: 'chore: local fix', author: 'Alice', committedDate: '2026-12-01T12:40:00Z' },
    ]);
    expect(detail.files).toEqual([{ path: 'src/parser.ts', additions: 10, deletions: 2 }]);

    // Graceful fallback when inline comments API fails
    const failingCommentsProbe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return { ok: true, stdout: JSON.stringify(rawDetail), stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'HTTP 500' };
    });
    const svc2 = new PrPanelService('/repo', 'gh', failingCommentsProbe);
    const detail2 = await svc2.detail(7);
    expect(detail2.reviewThreads).toEqual([]);
    expect(detail2.number).toBe(7);

    // Concatenated JSON arrays from `gh api --paginate` across multiple pages
    const paginatedProbe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        return { ok: true, stdout: JSON.stringify(rawDetail), stderr: '' };
      }
      const page1 = JSON.stringify([{ id: 1, user: { login: 'bob' }, body: 'Page 1', created_at: '2026-12-01T10:00:00Z' }]);
      const page2 = JSON.stringify([{ id: 2, user: { login: 'ana' }, body: 'Page 2', in_reply_to_id: 1, created_at: '2026-12-01T10:05:00Z' }]);
      return { ok: true, stdout: `${page1}\n${page2}`, stderr: '' };
    });
    const svc3 = new PrPanelService('/repo', 'gh', paginatedProbe);
    const detail3 = await svc3.detail(7);
    expect(detail3.reviewThreads).toHaveLength(1);
    expect(detail3.reviewThreads[0]!.map((c) => c.id)).toEqual([1, 2]);
  });

  it('fetches and parses PR diff', async () => {
    const probe: GhProbe = vi.fn(async () => ({
      ok: true,
      stderr: '',
      stdout: 'diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n',
    }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    const files = await svc.diff(12);
    expect(probe).toHaveBeenCalledWith('gh', ['pr', 'diff', '12'], expect.any(Number), '/repo');
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: 'a.ts', status: 'modified', additions: 1, deletions: 1 });
  });

  it('fetches check logs with --log-failed directly when non-empty, or falls back to --log when empty/failing', async () => {
    const failedOkProbe: GhProbe = vi.fn(async () => ({
      ok: true,
      stdout: '\x1b[31mFAIL test.ts\x1b[0m\nassertion error',
      stderr: '',
    }));
    const svcOk = new PrPanelService('/repo', 'gh', failedOkProbe);
    const direct = await svcOk.checkLog('12345');
    expect(direct).toEqual({ log: 'FAIL test.ts\nassertion error', truncated: false });
    expect(failedOkProbe).toHaveBeenCalledTimes(1);

    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args.includes('--log-failed')) {
        return { ok: false, stdout: '', stderr: 'run is still in progress' };
      }
      return { ok: true, stdout: 'step 1 ok\nstep 2 ok', stderr: '' };
    });
    const svc = new PrPanelService('/repo', 'gh', probe);
    await expect(svc.checkLog('bad-id')).rejects.toThrow();
    const res = await svc.checkLog('998877');
    expect(res).toEqual({ log: 'step 1 ok\nstep 2 ok', truncated: false });
    expect(probe).toHaveBeenCalledWith('gh', ['run', 'view', '998877', '--log-failed'], expect.any(Number), '/repo');
    expect(probe).toHaveBeenCalledWith('gh', ['run', 'view', '998877', '--log'], expect.any(Number), '/repo');
  });

  it('classifies missing binary as no-gh via defaultGhProbe without throwing', async () => {
    const svc = new PrPanelService('/tmp', '/nonexistent/nexo-missing-gh-binary');
    const res = await svc.list('open');
    expect(res.prs).toEqual([]);
    expect(res.error?.code).toBe('no-gh');
  });

  it('preserves multi-byte UTF-8 characters split across stdout pipe chunks in defaultGhProbe', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fake-gh-utf8-'));
    try {
      const bin = join(dir, 'gh');
      const script = [
        `#!${process.execPath}`,
        `const buf = Buffer.from('diff --git a/a.ts b/a.ts\\nindex 1..2 100644\\n--- a/a.ts\\n+++ b/a.ts\\n@@ -1 +1 @@\\n+const msg = "🚀 señalización";\\n', 'utf8');`,
        `const splitAt = buf.indexOf(Buffer.from('🚀', 'utf8')) + 2;`,
        `process.stdout.write(buf.subarray(0, splitAt), () => {`,
        `  setTimeout(() => process.stdout.write(buf.subarray(splitAt)), 15);`,
        `});`,
      ].join('\n');
      writeFileSync(bin, script);
      chmodSync(bin, 0o755);

      const svc = new PrPanelService(dir, bin);
      const files = await svc.diff(1);
      expect(files).toHaveLength(1);
      expect(files[0]!.patch).toContain('🚀 señalización');
      expect(files[0]!.patch).not.toContain('\uFFFD');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates and executes write actions with exact argument arrays', async () => {
    const calls: string[][] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/acme/nexo/pull/88\n', stderr: '' };
      }
      return { ok: true, stdout: '', stderr: '' };
    });
    const svc = new PrPanelService('/repo', 'gh', probe);

    await expect(svc.comment(5, '   ')).rejects.toThrow();
    await svc.comment(5, 'Looks great');
    await svc.review(5, 'approve');
    await svc.review(5, 'request_changes', 'Please add tests');
    await svc.review(5, 'comment', 'Minor nit');
    await svc.merge(5, 'squash', true);
    await svc.merge(5, 'rebase', false);
    await svc.ready(5);
    await svc.ready(5, true);
    await svc.updateBranch(5);
    await svc.updateBranch(5, true);
    await expect(svc.ready(0)).rejects.toThrow();
    await expect(svc.ready(1.5, true)).rejects.toThrow();
    await expect(svc.updateBranch(-3)).rejects.toThrow();
    await expect(svc.updateBranch(Number.NaN, true)).rejects.toThrow();
    await expect(svc.rerunCheck('not-a-number')).rejects.toThrow();
    await svc.rerunCheck('777');
    await svc.rerunCheck('777', false);
    const created = await svc.create({
      title: 'New PR',
      body: 'Details',
      head: 'feat/x',
      base: 'main',
      draft: true,
    });

    expect(created).toEqual({ url: 'https://github.com/acme/nexo/pull/88', number: 88 });
    expect(calls).toEqual([
      ['pr', 'comment', '5', '--body', 'Looks great'],
      ['pr', 'review', '5', '--approve'],
      ['pr', 'review', '5', '--request-changes', '--body', 'Please add tests'],
      ['pr', 'review', '5', '--comment', '--body', 'Minor nit'],
      ['pr', 'merge', '5', '--squash', '--delete-branch'],
      ['pr', 'merge', '5', '--rebase'],
      ['pr', 'ready', '5'],
      ['pr', 'ready', '5', '--undo'],
      ['pr', 'update-branch', '5'],
      ['pr', 'update-branch', '5', '--rebase'],
      ['run', 'rerun', '777', '--failed'],
      ['run', 'rerun', '777'],
      ['pr', 'create', '--title', 'New PR', '--body', 'Details', '--head', 'feat/x', '--base', 'main', '--draft'],
    ]);
  });
});

describe('Orchestrator PR panel integration', () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    vi.useRealTimers();
    while (cleanups.length) cleanups.pop()?.();
  });

  function makeRawPr(overrides: Record<string, unknown> = {}) {
    return {
      number: 42,
      title: 'Mejorar panel de PRs',
      url: 'https://github.com/acme/nexo/pull/42',
      state: 'OPEN',
      isDraft: false,
      author: { login: 'octocat' },
      headRefName: 'feat/pr-panel',
      baseRefName: 'main',
      headRefOid: 'abc1234',
      additions: 45,
      deletions: 12,
      changedFiles: 3,
      reviewDecision: 'CHANGES_REQUESTED',
      mergeable: 'MERGEABLE',
      mergeStateStatus: 'UNSTABLE',
      labels: [{ name: 'ci', color: 'd73a4a' }],
      reviewRequests: [{ __typename: 'User', login: 'alice' }],
      updatedAt: '2026-12-01T12:00:00Z',
      statusCheckRollup: [
        {
          __typename: 'CheckRun',
          name: 'unit-tests',
          workflowName: 'CI',
          status: 'COMPLETED',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/acme/nexo/actions/runs/555111/job/1',
        },
      ],
      body: 'Implementa panel interactivo de PRs.',
      reviews: [
        {
          id: 'R_1',
          author: { login: 'alice' },
          state: 'CHANGES_REQUESTED',
          body: 'Agrega manejo de errores en el parser.',
          submittedAt: '2026-12-01T11:30:00Z',
        },
      ],
      comments: [],
      commits: [{ oid: 'abc1234', messageHeadline: 'feat: pr panel', authors: [{ login: 'octocat' }], committedDate: '2026-12-01T11:00:00Z' }],
      files: [{ path: 'src/reportes/index.ts', additions: 45, deletions: 12 }],
      ...overrides,
    };
  }

  function addPrBranch(repo: string, branch = 'feat/pr-panel') {
    const g = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    g('checkout', '-q', '-b', branch);
    writeFileSync(join(repo, 'pr-branch-marker.txt'), `branch:${branch}\n`);
    g('add', 'pr-branch-marker.txt');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', `commit on ${branch}`);
    g('checkout', '-q', 'main');
  }

  async function setupOrchestrator(opts: {
    ghProbe: GhProbe;
    worktrees?: boolean;
    withAdapter?: boolean;
    prBranch?: string;
  }) {
    const repo = opts.worktrees === false ? mkdtempSync(join(tmpdir(), 'hub-nogit-')) : gitRepo();
    if (opts.worktrees !== false && opts.prBranch) {
      addPrBranch(repo, opts.prBranch);
    }
    const argsOut = join(repo, '..', `pr-orch-${Math.random().toString(36).slice(2)}.args.json`);
    const env = { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'), FAKE_CLI_ARGS_OUT: argsOut };
    const db = openDb(':memory:');
    const orch = new Orchestrator({
      repoPath: repo,
      db,
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: opts.withAdapter
        ? [fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' }], env)]
        : [],
      worktrees: opts.worktrees,
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
      ghProbe: opts.ghProbe,
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();
    cleanups.push(() => {
      orch.close();
      rmSync(repo, { recursive: true, force: true });
      rmSync(argsOut, { force: true });
    });
    return { repo, db, orch, events, argsOut };
  }

  it('handles gh.profile end to end: profile, bot, invalid login and not found', async () => {
    const graphqlLogins: string[] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'repo' && args[1] === 'view') return { ok: true, stdout: 'acme/nexo\n', stderr: '' };
      if (args[0] === 'api' && args[1] === 'graphql') {
        const login = args.find((a: string) => a.startsWith('login='))!.slice('login='.length);
        graphqlLogins.push(login);
        if (login === 'ghost') return { ok: false, stdout: JSON.stringify({ data: { user: null } }), stderr: 'Could not resolve to a User' };
        const user = { login, avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4', url: `https://github.com/${login}`, followers: { totalCount: 2 }, repositories: { totalCount: 1 } };
        return { ok: true, stdout: JSON.stringify({ data: { user, opened: { issueCount: 4 }, merged: { issueCount: 3 }, reviewed: { issueCount: 1 }, mergedSample: { nodes: [] } } }), stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });
    const profileEvents = () => events.filter((e): e is Extract<HubEvent, { t: 'gh.profile' }> => e.t === 'gh.profile');

    await orch.handle({ c: 'gh.profile', login: 'ana' });
    await orch.handle({ c: 'gh.profile', login: 'ana' });
    await orch.handle({ c: 'gh.profile', login: 'github-actions[bot]' });
    await orch.handle({ c: 'gh.profile', login: 'bad login' });
    await orch.handle({ c: 'gh.profile', login: 'ghost' });

    const [first, second, bot, invalid, ghost] = profileEvents();
    expect(first).toMatchObject({ login: 'ana', profile: { login: 'ana', followers: 2, activity: { opened: 4, merged: 3, reviewed: 1, sample: 0 } } });
    expect(second!.profile).toEqual(first!.profile);
    expect(bot).toMatchObject({ login: 'github-actions[bot]', profile: { isBot: true, url: 'https://github.com/apps/github-actions' } });
    expect(invalid).toMatchObject({ login: 'bad login', error: 'Invalid GitHub login.', msg: { code: 'pr.invalidLogin' } });
    expect(ghost).toMatchObject({ login: 'ghost', msg: { code: 'pr.profileNotFound', params: { login: 'ghost' } } });
    expect(graphqlLogins).toEqual(['ana', 'ghost']);
  });

  it('handles pr.list, pr.detail, pr.diff, pr.checkLog with caching and linkedTaskId enrichment', async () => {
    let listCalls = 0;
    let detailCalls = 0;
    const rawPr = makeRawPr();
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'list') {
        listCalls++;
        return { ok: true, stdout: JSON.stringify([rawPr]), stderr: '' };
      }
      if (args[0] === 'api' && args[1] === 'user') {
        return { ok: true, stdout: 'octocat\n', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'view') {
        detailCalls++;
        return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      }
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) {
        return { ok: true, stdout: '[]', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'diff') {
        return {
          ok: true,
          stdout: 'diff --git a/src/reportes/index.ts b/src/reportes/index.ts\nindex 1..2 100644\n--- a/src/reportes/index.ts\n+++ b/src/reportes/index.ts\n@@ -1 +1 @@\n-old\n+new\n',
          stderr: '',
        };
      }
      if (args[0] === 'run' && args[1] === 'view') {
        return { ok: true, stdout: '\x1b[31mFAIL\x1b[0m spec broken', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { db, orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });

    // Link PR #42 to an existing task and PR #99 to a deleted (non-existent) task.
    const existingTask = orch.createTask('PR #42 existente');
    db.prepare('INSERT INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(42, 'Mejorar panel de PRs', rawPr.url, 'abc1234', existingTask.id, null, new Date().toISOString());
    db.prepare('INSERT INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(99, 'Huérfano', 'https://github.com/acme/nexo/pull/99', 'zzz', 'task_deleted', null, new Date().toISOString());

    await orch.handle({ c: 'pr.list', state: 'open' });
    await orch.handle({ c: 'pr.list', state: 'open' }); // served from cache (< 15s)
    expect(listCalls).toBe(1);

    await orch.handle({ c: 'pr.list', state: 'open', force: true }); // bypasses cache
    expect(listCalls).toBe(2);

    const listed = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed');
    expect(listed).toHaveLength(3);
    expect(listed[0]!.viewerLogin).toBe('octocat');
    expect(listed[0]!.pollingMs).toBeUndefined();
    expect(listed[0]!.prs[0]!.linkedTaskId).toBe(existingTask.id);

    // Deleting the task removes linkedTaskId even on cached reads.
    db.prepare('DELETE FROM tasks WHERE id = ?').run(existingTask.id);
    await orch.handle({ c: 'pr.list', state: 'open' });
    expect(listCalls).toBe(2);
    const latestListed = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    expect(latestListed.prs[0]!.linkedTaskId).toBeUndefined();

    // Re-link and test pr.detail caching + force + enrichment.
    const task2 = orch.createTask('PR #42 re-vinculado');
    db.prepare('UPDATE pull_requests SET task_id = ? WHERE number = 42').run(task2.id);

    await orch.handle({ c: 'pr.detail', number: 42 });
    await orch.handle({ c: 'pr.detail', number: 42 }); // cached (< 10s)
    expect(detailCalls).toBe(1);
    await orch.handle({ c: 'pr.detail', number: 42, force: true });
    expect(detailCalls).toBe(2);

    const detailed = events.filter((e): e is Extract<HubEvent, { t: 'pr.detailed' }> => e.t === 'pr.detailed').at(-1)!;
    expect(detailed.detail.linkedTaskId).toBe(task2.id);

    await orch.handle({ c: 'pr.diff', number: 42 });
    const diffEv = events.find((e): e is Extract<HubEvent, { t: 'pr.diff' }> => e.t === 'pr.diff')!;
    expect(diffEv.number).toBe(42);
    expect(diffEv.files).toHaveLength(1);
    expect(diffEv.files[0]).toMatchObject({ path: 'src/reportes/index.ts', additions: 1, deletions: 1 });

    await orch.handle({ c: 'pr.checkLog', number: 42, runId: '555111' });
    const logEv = events.find((e): e is Extract<HubEvent, { t: 'pr.checkLog' }> => e.t === 'pr.checkLog')!;
    expect(logEv).toEqual({ t: 'pr.checkLog', number: 42, runId: '555111', log: 'FAIL spec broken', truncated: false });
  });

  it('uses adaptive polling (15s active checks vs 60s idle) and cleans up timers on unwatch and close()', async () => {
    vi.useFakeTimers();

    let checkStatus: 'IN_PROGRESS' | 'COMPLETED' = 'IN_PROGRESS';
    let listCalls = 0;
    let detailCalls = 0;

    const probe: GhProbe = vi.fn(async (_bin, args) => {
      const pr = makeRawPr({
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            name: 'ci',
            status: checkStatus,
            conclusion: checkStatus === 'COMPLETED' ? 'SUCCESS' : '',
            detailsUrl: 'https://github.com/acme/nexo/actions/runs/555111/job/1',
          },
        ],
      });
      if (args[0] === 'pr' && args[1] === 'list') {
        listCalls++;
        return { ok: true, stdout: JSON.stringify([pr]), stderr: '' };
      }
      if (args[0] === 'api' && args[1] === 'user') {
        return { ok: true, stdout: 'octocat\n', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'view') {
        detailCalls++;
        return { ok: true, stdout: JSON.stringify(pr), stderr: '' };
      }
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) {
        return { ok: true, stdout: '[]', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });

    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 42 });
    await orch.handle({ c: 'pr.list', state: 'open', force: true });
    expect(listCalls).toBe(1);

    const firstListed = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    expect(firstListed.pollingMs).toBe(15_000);

    // Next poll fires after 15s and transitions checks to COMPLETED -> pollingMs switches to 60s.
    checkStatus = 'COMPLETED';
    await vi.advanceTimersByTimeAsync(15_000);
    await orch.idle();
    expect(listCalls).toBe(2);
    expect(detailCalls).toBe(1);

    const secondListed = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    expect(secondListed.pollingMs).toBe(60_000);

    // Advancing 15s should NOT fire another poll now that checks are idle (60s cadence).
    await vi.advanceTimersByTimeAsync(15_000);
    await orch.idle();
    expect(listCalls).toBe(2);

    // Advancing the remaining 45s triggers the 60s idle poll.
    await vi.advanceTimersByTimeAsync(45_000);
    await orch.idle();
    expect(listCalls).toBe(3);

    // Stopping watch cancels the timer.
    await orch.handle({ c: 'pr.watch', active: false });
    await vi.advanceTimersByTimeAsync(120_000);
    await orch.idle();
    expect(listCalls).toBe(3);

    // Re-activating watch and calling close() cleans up all timers.
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 42 });
    orch.close();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(listCalls).toBe(3);
  });

  it('re-fetches the opened PR while mergeStateStatus is UNKNOWN: 3 tries 3 s apart, stops when known, on another PR, stopPrWatch and close', async () => {
    vi.useFakeTimers();
    let status: string | undefined = 'UNKNOWN';
    const views: number[] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') {
        const n = Number(args[2]);
        views.push(n);
        return { ok: true, stdout: JSON.stringify(makeRawPr({ number: n, mergeStateStatus: status })), stderr: '' };
      }
      if (args[0] === 'api' && args[1]?.includes('/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: '[]', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const { orch } = await setupOrchestrator({ ghProbe: probe, worktrees: false });
    const tick = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await orch.idle();
    };

    // Not watched: no retry.
    await orch.handle({ c: 'pr.detail', number: 42 });
    await tick(10_000);
    expect(views).toEqual([42]);

    // Watching an unknown PR (fetched before the watch): 3 tries, 3 s apart, then it stops.
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 42 });
    await tick(2_999);
    expect(views).toHaveLength(1);
    await tick(1);
    expect(views).toHaveLength(2);
    await tick(3_000);
    await tick(3_000);
    expect(views).toHaveLength(4);
    await tick(9_000);
    expect(views).toHaveLength(4);

    // Missing status counts as unknown; a known status stops the retries at once.
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 7 });
    status = undefined;
    await orch.handle({ c: 'pr.detail', number: 7, force: true });
    const before = views.length;
    status = 'BEHIND';
    await tick(3_000);
    expect(views).toHaveLength(before + 1);
    await tick(9_000);
    expect(views).toHaveLength(before + 1);

    // Moving to another PR cancels a pending retry.
    status = 'UNKNOWN';
    await orch.handle({ c: 'pr.detail', number: 7, force: true });
    const atMove = views.length;
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 8 });
    await tick(3_000);
    expect(views.filter((n) => n === 7)).toHaveLength(views.slice(0, atMove).filter((n) => n === 7).length);

    // stopPrWatch (what a repo switch calls) and close() clear the timer.
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 9 });
    await orch.handle({ c: 'pr.detail', number: 9, force: true });
    const atStop = views.length;
    orch.stopPrWatch();
    await tick(10_000);
    expect(views).toHaveLength(atStop);
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 10 });
    await orch.handle({ c: 'pr.detail', number: 10, force: true });
    const atClose = views.length;
    orch.close();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(views).toHaveLength(atClose);
  });

  it('refreshes watched pr.detail before pr.list in pollPrPanel so pollingMs transitions cleanly to 60s', async () => {
    vi.useFakeTimers();

    let checkStatus: 'IN_PROGRESS' | 'COMPLETED' = 'IN_PROGRESS';
    const order: string[] = [];

    const probe: GhProbe = vi.fn(async (_bin, args) => {
      const pr = makeRawPr({
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            name: 'ci',
            status: checkStatus,
            conclusion: checkStatus === 'COMPLETED' ? 'SUCCESS' : '',
            detailsUrl: 'https://github.com/acme/nexo/actions/runs/555111/job/1',
          },
        ],
      });
      if (args[0] === 'pr' && args[1] === 'list') {
        order.push('list');
        return { ok: true, stdout: JSON.stringify([pr]), stderr: '' };
      }
      if (args[0] === 'api' && args[1] === 'user') {
        return { ok: true, stdout: 'octocat\n', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'view') {
        order.push('detail');
        return { ok: true, stdout: JSON.stringify(pr), stderr: '' };
      }
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) {
        return { ok: true, stdout: '[]', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });

    // Load both list and detail while check is IN_PROGRESS.
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 42 });
    await orch.handle({ c: 'pr.detail', number: 42, force: true });
    await orch.handle({ c: 'pr.list', state: 'open', force: true });
    expect(events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!.pollingMs).toBe(15_000);

    // Transition checks to COMPLETED; next poll must refresh detail first so pr.listed emits 60_000 (not stale 15_000).
    order.length = 0;
    checkStatus = 'COMPLETED';
    await vi.advanceTimersByTimeAsync(15_000);
    await orch.idle();

    expect(order).toEqual(['detail', 'list']);
    const afterTransition = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    expect(afterTransition.pollingMs).toBe(60_000);
  });

  it('handles pr.comment, pr.review, pr.merge, pr.rerunCheck, pr.create and error reporting via pr.actionResult', async () => {
    let checkRunning = false;
    let failComment = false;
    const calls: string[][] = [];

    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      const pr = makeRawPr({
        statusCheckRollup: [
          {
            __typename: 'CheckRun',
            name: 'unit-tests',
            status: checkRunning ? 'QUEUED' : 'COMPLETED',
            conclusion: checkRunning ? '' : 'FAILURE',
            detailsUrl: 'https://github.com/acme/nexo/actions/runs/555111/job/1',
          },
        ],
      });
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify([pr]), stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(pr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'comment') {
        if (failComment) return { ok: false, stdout: '', stderr: 'HTTP 403 forbidden' };
        return { ok: true, stdout: '', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'review') return { ok: true, stdout: '', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'merge') return { ok: true, stdout: '', stderr: '' };
      if (args[0] === 'run' && args[1] === 'rerun') {
        checkRunning = true;
        return { ok: true, stdout: '', stderr: '' };
      }
      if (args[0] === 'pr' && args[1] === 'create') {
        return { ok: true, stdout: 'https://github.com/acme/nexo/pull/88\n', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });
    await orch.handle({ c: 'pr.watch', active: true, state: 'open', number: 42 });

    // Comment success + error
    await orch.handle({ c: 'pr.comment', number: 42, body: 'Buen trabajo' });
    failComment = true;
    await orch.handle({ c: 'pr.comment', number: 42, body: 'Segundo' });
    failComment = false;

    // Review (approve + request_changes)
    await orch.handle({ c: 'pr.review', number: 42, event: 'approve' });
    await orch.handle({ c: 'pr.review', number: 42, event: 'request_changes', body: 'Falta test' });

    // Merge
    await orch.handle({ c: 'pr.merge', number: 42, method: 'squash', deleteBranch: true });

    // Rerun check switches adaptive polling to 15s once check turns QUEUED
    await orch.handle({ c: 'pr.rerunCheck', number: 42, runId: '555111' });
    const afterRerunList = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    expect(afterRerunList.pollingMs).toBe(15_000);

    // Create PR
    await orch.handle({ c: 'pr.create', title: 'Nuevo PR', body: 'Desc', head: 'feat/new', base: 'main', draft: true });

    const results = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult');
    expect(results).toEqual([
      expect.objectContaining({ action: 'comment', number: 42, ok: true, msg: { code: 'pr.commentPosted', message: 'Comment posted on GitHub.' } }),
      expect.objectContaining({ action: 'comment', number: 42, ok: false }),
      expect.objectContaining({ action: 'review', number: 42, ok: true }),
      expect.objectContaining({ action: 'review', number: 42, ok: true }),
      expect.objectContaining({ action: 'merge', number: 42, ok: true }),
      expect.objectContaining({ action: 'rerunCheck', number: 42, ok: true }),
      expect.objectContaining({ action: 'create', number: 88, ok: true, url: 'https://github.com/acme/nexo/pull/88' }),
    ]);
    expect(calls).toContainEqual(['run', 'rerun', '555111', '--failed']);
  });

  it('handles pr.ready and pr.updateBranch: exact args, refresh after success, invalid number and gh failure', async () => {
    let failUpdate = false;
    const calls: string[][] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      const pr = makeRawPr();
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify([pr]), stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(pr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'ready') return { ok: true, stdout: '', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'update-branch') {
        if (failUpdate) return { ok: false, stdout: '', stderr: 'HTTP 422: merge conflict between base and head' };
        return { ok: true, stdout: '', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });
    const results = () => events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult');
    const refreshesAfter = (from: number) => {
      const later = calls.slice(from);
      return {
        view: later.some((a) => a[0] === 'pr' && a[1] === 'view' && a[2] === '42'),
        list: later.some((a) => a[0] === 'pr' && a[1] === 'list'),
      };
    };

    let mark = calls.length;
    await orch.handle({ c: 'pr.ready', number: 42 });
    expect(calls[mark]).toEqual(['pr', 'ready', '42']);
    expect(refreshesAfter(mark + 1)).toEqual({ view: true, list: true });
    expect(results().at(-1)).toEqual(
      expect.objectContaining({ action: 'ready', number: 42, ok: true, msg: expect.objectContaining({ code: 'pr.markedReady' }) }),
    );

    mark = calls.length;
    await orch.handle({ c: 'pr.ready', number: 42, undo: true });
    expect(calls[mark]).toEqual(['pr', 'ready', '42', '--undo']);
    expect(refreshesAfter(mark + 1)).toEqual({ view: true, list: true });
    expect(results().at(-1)?.msg.code).toBe('pr.markedDraft');

    mark = calls.length;
    await orch.handle({ c: 'pr.updateBranch', number: 42 });
    expect(calls[mark]).toEqual(['pr', 'update-branch', '42']);
    expect(refreshesAfter(mark + 1)).toEqual({ view: true, list: true });
    expect(results().at(-1)).toEqual(
      expect.objectContaining({ action: 'updateBranch', number: 42, ok: true, msg: expect.objectContaining({ code: 'pr.branchUpdated' }) }),
    );

    mark = calls.length;
    await orch.handle({ c: 'pr.updateBranch', number: 42, rebase: true });
    expect(calls[mark]).toEqual(['pr', 'update-branch', '42', '--rebase']);
    expect(results().at(-1)?.msg.code).toBe('pr.branchRebased');

    // Invalid numbers never reach gh.
    mark = calls.length;
    await orch.handle({ c: 'pr.ready', number: 0 });
    await orch.handle({ c: 'pr.updateBranch', number: 2.5 });
    expect(calls.length).toBe(mark);
    expect(results().slice(-2)).toEqual([
      expect.objectContaining({ action: 'ready', number: 0, ok: false, msg: expect.objectContaining({ code: 'pr.invalidNumber' }) }),
      expect.objectContaining({ action: 'updateBranch', number: 2.5, ok: false, msg: expect.objectContaining({ code: 'pr.invalidNumber' }) }),
    ]);

    // A gh failure is an error result and does not refresh.
    failUpdate = true;
    mark = calls.length;
    await orch.handle({ c: 'pr.updateBranch', number: 42 });
    expect(calls.slice(mark)).toEqual([['pr', 'update-branch', '42']]);
    const failed = results().at(-1)!;
    expect(failed).toEqual(expect.objectContaining({ action: 'updateBranch', number: 42, ok: false }));
    expect(failed.msg.code).toBeDefined();
    expect(failed.msg.message).toContain('422');
  });

  it('pr.checkoutTask creates task + worktree, persists link, updates linkedTaskId, and reuses existing task on retry', async () => {
    const rawPr = makeRawPr();
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify([rawPr]), stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { repo, db, orch, events } = await setupOrchestrator({
      ghProbe: probe,
      worktrees: true,
      withAdapter: true,
      prBranch: 'feat/pr-panel',
    });

    await orch.handle({ c: 'pr.list', state: 'open' });
    await orch.handle({ c: 'pr.checkoutTask', number: 42 });

    const firstResult = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult').at(-1)!;
    expect(firstResult).toMatchObject({ action: 'checkoutTask', number: 42, ok: true });

    const linkRow = db.prepare('SELECT task_id FROM pull_requests WHERE number = 42').get() as { task_id: string } | undefined;
    expect(linkRow?.task_id).toBeTruthy();
    const taskId = linkRow!.task_id;

    // Worktree was created on disk from the real PR branch (contains PR branch marker) and task exists in snapshot.
    const wtPath = join(repo, '.hub', 'worktrees', taskId);
    expect(existsSync(wtPath)).toBe(true);
    expect(existsSync(join(wtPath, 'pr-branch-marker.txt'))).toBe(true);
    expect(existsSync(join(repo, 'pr-branch-marker.txt'))).toBe(false);
    expect(orch.snapshot().tasks.find((t) => t.id === taskId)?.title).toBe('PR #42: Mejorar panel de PRs');

    // List and detail were refreshed immediately with linkedTaskId.
    const lastListed = events.filter((e): e is Extract<HubEvent, { t: 'pr.listed' }> => e.t === 'pr.listed').at(-1)!;
    const lastDetailed = events.filter((e): e is Extract<HubEvent, { t: 'pr.detailed' }> => e.t === 'pr.detailed').at(-1)!;
    expect(lastListed.prs[0]!.linkedTaskId).toBe(taskId);
    expect(lastDetailed.detail.linkedTaskId).toBe(taskId);

    // Calling checkoutTask again reuses the existing task without creating a duplicate.
    await orch.handle({ c: 'pr.checkoutTask', number: 42 });
    expect(orch.snapshot().tasks).toHaveLength(1);
    const secondResult = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult').at(-1)!;
    expect(secondResult.ok).toBe(true);
    expect(secondResult.msg.message).toContain(taskId);
  });

  it('pr.checkoutTask propagates fetchPullRequest failure as pr.actionResult ok: false without creating a task', async () => {
    const rawPr = makeRawPr({ headRefName: 'feat/missing-branch' });
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: true, withAdapter: true });

    await orch.handle({ c: 'pr.checkoutTask', number: 42 });

    const res = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult').at(-1)!;
    expect(res).toMatchObject({ action: 'checkoutTask', number: 42, ok: false });
    expect(res.msg.message).toContain('Could not fetch PR #42');
    expect(res.msg).toMatchObject({ code: 'pr.fetchFailed', params: { number: 42 } });
    expect(orch.snapshot().tasks).toHaveLength(0);
  });

  it('deduplicates concurrent ensurePrTask calls for the same PR so only one task is created', async () => {
    const rawPr = makeRawPr();
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify([rawPr]), stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'view') {
        await new Promise((r) => setTimeout(r, 25));
        return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      }
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { db, orch, events } = await setupOrchestrator({
      ghProbe: probe,
      worktrees: true,
      withAdapter: true,
      prBranch: 'feat/pr-panel',
    });

    await Promise.all([
      orch.handle({ c: 'pr.checkoutTask', number: 42 }),
      orch.handle({ c: 'pr.checkoutTask', number: 42 }),
    ]);

    expect(orch.snapshot().tasks).toHaveLength(1);
    const results = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult');
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.action === 'checkoutTask' && r.ok)).toBe(true);
    const linkRow = db.prepare('SELECT task_id FROM pull_requests WHERE number = 42').get() as { task_id: string } | undefined;
    expect(linkRow?.task_id).toBe(orch.snapshot().tasks[0]!.id);
  });

  it('pr.fixCi ensures PR task, fetches failing check log when omitted, and launches agent with focused Spanish prompt', async () => {
    const rawPr = makeRawPr();
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'run' && args[1] === 'view') {
        return { ok: true, stdout: 'FAIL src/reportes/index.test.ts\nExpected 200 but received 500', stderr: '' };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events, argsOut } = await setupOrchestrator({
      ghProbe: probe,
      worktrees: true,
      withAdapter: true,
      prBranch: 'feat/pr-panel',
    });

    await orch.handle({ c: 'pr.fixCi', number: 42, runId: '555111', checkName: 'unit-tests' });
    await orch.idle();

    const actionRes = events.find((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult')!;
    expect(actionRes).toMatchObject({ action: 'fixCi', number: 42, ok: true });

    const cliArgs = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    const prompt = cliArgs[cliArgs.indexOf('-p') + 1]!;
    expect(prompt).toContain('Pull Request #42');
    expect(prompt).toContain('Mejorar panel de PRs');
    expect(prompt).toContain('feat/pr-panel');
    expect(prompt).toContain('unit-tests');
    expect(prompt).toContain('Expected 200 but received 500');
    expect(events.some((e) => e.t === 'run.started')).toBe(true);
  });

  it('pr.addressReview gathers inline review comments (filtered by commentIds or all + reviews) and launches agent', async () => {
    const rawPr = makeRawPr();
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) {
        return {
          ok: true,
          stderr: '',
          stdout: JSON.stringify([
            {
              id: 201,
              user: { login: 'bob' },
              body: 'Valida que el array no esté vacío',
              path: 'src/reportes/index.ts',
              line: 14,
              created_at: '2026-12-01T11:20:00Z',
            },
            {
              id: 202,
              user: { login: 'carol' },
              body: 'Renombra esta constante a camelCase',
              path: 'src/pagos/index.ts',
              line: 8,
              created_at: '2026-12-01T11:25:00Z',
            },
          ]),
        };
      }
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch, events, argsOut } = await setupOrchestrator({
      ghProbe: probe,
      worktrees: true,
      withAdapter: true,
      prBranch: 'feat/pr-panel',
    });

    // Filtered by specific commentIds
    await orch.handle({ c: 'pr.addressReview', number: 42, commentIds: [201] });
    await orch.idle();

    const filteredArgs = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    const filteredPrompt = filteredArgs[filteredArgs.indexOf('-p') + 1]!;
    expect(filteredPrompt).toContain('src/reportes/index.ts:14');
    expect(filteredPrompt).toContain('@bob');
    expect(filteredPrompt).toContain('Valida que el array no esté vacío');
    expect(filteredPrompt).not.toContain('Renombra esta constante a camelCase');

    // Unfiltered: includes all inline comments + CHANGES_REQUESTED reviews
    await orch.handle({ c: 'pr.addressReview', number: 42 });
    await orch.idle();

    const fullArgs = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    const fullPrompt = fullArgs[fullArgs.indexOf('-p') + 1]!;
    expect(fullPrompt).toContain('src/reportes/index.ts:14');
    expect(fullPrompt).toContain('src/pagos/index.ts:8');
    expect(fullPrompt).toContain('@alice');
    expect(fullPrompt).toContain('Agrega manejo de errores en el parser.');

    const results = events.filter((e): e is Extract<HubEvent, { t: 'pr.actionResult' }> => e.t === 'pr.actionResult');
    expect(results).toHaveLength(2);
    expect(results.every((r) => r.action === 'addressReview' && r.ok)).toBe(true);
  });

  it('stopPrWatch() stops active polling and Workspace stops outgoing repo watch on addRepo and switchRepo', async () => {
    vi.useFakeTimers();
    let listCalls = 0;
    const rawPr = makeRawPr({
      statusCheckRollup: [
        { __typename: 'CheckRun', name: 'ci', status: 'IN_PROGRESS', conclusion: '' },
      ],
    });
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      if (args[0] === 'pr' && args[1] === 'list') {
        listCalls++;
        return { ok: true, stdout: JSON.stringify([rawPr]), stderr: '' };
      }
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });

    const { orch } = await setupOrchestrator({ ghProbe: probe, worktrees: false });
    await orch.handle({ c: 'pr.watch', active: true, state: 'open' });
    await orch.handle({ c: 'pr.list', state: 'open', force: true });
    expect(listCalls).toBe(1);

    // stopPrWatch cancels timer so advancing timers triggers zero further polls.
    orch.stopPrWatch();
    await vi.advanceTimersByTimeAsync(120_000);
    await orch.idle();
    expect(listCalls).toBe(1);

    vi.useRealTimers();

    // Workspace.addRepo and Workspace.switchRepo invoke stopPrWatch on outgoing repo.
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [],
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    cleanups.push(() => {
      ws.close();
      rmSync(repoA, { recursive: true, force: true });
      rmSync(repoB, { recursive: true, force: true });
    });
    await ws.init();

    const orchA = ws.orchestratorFor(repoA)!;
    const spyA = vi.spyOn(orchA, 'stopPrWatch');

    await ws.addRepo(repoB);
    expect(spyA).toHaveBeenCalledTimes(1);

    const orchB = ws.orchestratorFor(repoB)!;
    const spyB = vi.spyOn(orchB, 'stopPrWatch');

    ws.switchRepo(repoA);
    expect(spyB).toHaveBeenCalledTimes(1);
  });

  it('emits structured error events when pr.detail, pr.diff, or pr.checkLog fails', async () => {
    const probe: GhProbe = vi.fn(async () => ({
      ok: false,
      stdout: '',
      stderr: 'HTTP 502: Bad Gateway',
    }));

    const { orch, events } = await setupOrchestrator({ ghProbe: probe, worktrees: false });

    await orch.handle({ c: 'pr.detail', number: 42 });
    await orch.handle({ c: 'pr.diff', number: 42 });
    await orch.handle({ c: 'pr.checkLog', number: 42, runId: '555111' });

    const detailErr = events.find((e): e is Extract<HubEvent, { t: 'pr.detailError' }> => e.t === 'pr.detailError');
    expect(detailErr).toBeDefined();
    expect(detailErr?.number).toBe(42);
    expect(detailErr?.msg.message).toContain('HTTP 502');

    const diffEv = events.find((e): e is Extract<HubEvent, { t: 'pr.diff' }> => e.t === 'pr.diff');
    expect(diffEv).toBeDefined();
    expect(diffEv?.files).toEqual([]);
    expect(diffEv?.error).toContain('HTTP 502');
    expect(diffEv?.msg?.code).toBeDefined();

    const logEv = events.find((e): e is Extract<HubEvent, { t: 'pr.checkLog' }> => e.t === 'pr.checkLog');
    expect(logEv).toBeDefined();
    expect(logEv?.log).toBe('');
    expect(logEv?.truncated).toBe(false);
    expect(logEv?.error).toContain('HTTP 502');
    expect(logEv?.msg?.code).toBeDefined();
  });
});
