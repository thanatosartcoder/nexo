import { openDb, openGlobalDb } from '@hub/db';
import { expect, it } from 'vitest';
import { CoreRepo } from './repo';
import { Routing } from './routing';

const model = (id: string) => ({ provider: 'claude' as const, model: id, label: id });

it('keeps browser settings in the repository, never in the shared ones', () => {
  const db = openDb(':memory:');
  const globalDb = openGlobalDb(':memory:');
  const routing = new Routing({ repo: new CoreRepo(db, model, globalDb) } as never);
  const browser = { url: 'https://acme.my-app.test/login', hints: 'Entra como Administrador', hosts: ['fonts.googleapis.com'] };
  expect(routing.updateSettings({ browser }).browser).toEqual(browser);
  routing.updateSettings({ effort: 'low' });
  const shared = globalDb.prepare("SELECT value FROM settings WHERE key = 'router'").get() as { value: string };
  expect(shared.value).not.toContain('my-app');
  expect(routing.settings().browser).toEqual(browser);
});

it('stores the task address and returns its latest report', () => {
  const db = openDb(':memory:');
  const repo = new CoreRepo(db, model);
  repo.ensureProject('p', 'p', '/p');
  repo.insertTask({ id: 't1', projectId: 'p', title: 'T', model: 'm', manual: false });
  repo.updateTask('t1', { testUrl: 'http://a.test/' });
  expect(repo.task('t1')?.testUrl).toBe('http://a.test/');
  repo.updateTask('t1', { testUrl: null });
  expect(repo.task('t1')?.testUrl).toBeUndefined();

  repo.insertRun({ id: 'r1', taskId: 't1', model: model('m'), worktree: '/w' } as never);
  repo.insertBrowserReport({ runId: 'r1', url: 'http://a.test/', fromRepo: true });
  expect(repo.browserReport('r1')).toMatchObject({ fromRepo: true, checks: [] });
  db.prepare('UPDATE browser_reports SET summary = ?, checks = ? WHERE run_id = ?').run('ok', JSON.stringify([{ criterion: 'c', result: 'pass' }]), 'r1');
  expect(repo.task('t1')?.browserReport).toMatchObject({ runId: 'r1', summary: 'ok', checks: [{ criterion: 'c', result: 'pass' }] });

  repo.insertRun({ id: 'r2', taskId: 't1', model: model('m'), worktree: '/w' } as never);
  repo.insertBrowserReport({ runId: 'r2', url: 'http://b.test/', fromRepo: false });
  expect(repo.task('t1')?.browserReport).toMatchObject({ runId: 'r2', fromRepo: false, checks: [] });
});

it('keeps tasks loading when a stored report has unreadable checks', () => {
  const db = openDb(':memory:');
  const repo = new CoreRepo(db, model);
  repo.ensureProject('p', 'p', '/p');
  repo.insertTask({ id: 't1', projectId: 'p', title: 'T', model: 'm', manual: false });
  repo.insertRun({ id: 'r1', taskId: 't1', model: model('m'), worktree: '/w' } as never);
  repo.insertBrowserReport({ runId: 'r1', url: 'http://a.test/', fromRepo: false });
  for (const bad of ['{not json', '{"criterion":"c"}']) {
    db.prepare('UPDATE browser_reports SET checks = ? WHERE run_id = ?').run(bad, 'r1');
    expect(repo.tasks()[0]?.browserReport?.checks).toEqual([]);
  }
});

it('stores and clears the login wait of a flow', () => {
  const db = openDb(':memory:');
  const repo = new CoreRepo(db, model);
  repo.ensureProject('p', 'p', '/p');
  repo.insertTask({ id: 't1', projectId: 'p', title: 'T', model: 'm', manual: false });
  repo.insertWorkflowRun({ id: 'w1', taskId: 't1', slug: 's', name: 'S', def: {} });

  repo.updateWorkflowRun('w1', { browserLaunch: { note: 'n' }, browserWait: { url: 'http://a.test/' } });
  expect(repo.workflowRun('w1')).toMatchObject({ browser_launch: '{"note":"n"}', browser_wait: '{"url":"http://a.test/"}' });
  repo.updateWorkflowRun('w1', { browserLaunch: null, browserWait: null });
  expect(repo.workflowRun('w1')).toMatchObject({ browser_launch: null, browser_wait: null });
});
