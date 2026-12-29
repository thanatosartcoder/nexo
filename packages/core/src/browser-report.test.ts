import type { BrowserCheck, BrowserReport } from '@hub/shared';
import { expect, it } from 'vitest';
import { browserVerdict } from './browser-report';

const report = (...results: BrowserCheck['result'][]): BrowserReport => ({
  runId: 'r', url: 'http://a.test/', fromRepo: false, at: '', checks: results.map((result, i) => ({ criterion: `c${i}`, result, note: `n${i}` })),
});

it('passes only when everything was checked and passed', () => {
  expect(browserVerdict(report('pass', 'pass')).kind).toBe('pass');
});
it('fails on any failed check, even with blocked ones, and says which', () => {
  expect(browserVerdict(report('pass', 'blocked', 'fail'))).toEqual({ kind: 'fail', reason: 'c2: n2' });
});
it('is blocked by a blocked check, an empty report or no report', () => {
  expect(browserVerdict(report('pass', 'blocked'))).toEqual({ kind: 'blocked', reason: 'c1: n1' });
  // English for the agent, a code for the person's language.
  const none = { kind: 'blocked', reason: 'The agent finished without a browser report.', reasonMsg: { code: 'browser.noReport' } };
  expect(browserVerdict(report())).toMatchObject(none);
  expect(browserVerdict(undefined)).toMatchObject(none);
});
