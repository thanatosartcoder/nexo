import { HashEmbedder, ContextStore, Memory } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { msg, type ModelRef } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { CoreRepo } from './repo';

const draft = { title: 'T', body: 'B', commitMessage: 'feat: t', branch: 'feature/APP-1-t' };

function setup() {
  const db = openDb(':memory:');
  const repo = new CoreRepo(db, (id) => ({ provider: 'claude', model: id, label: id }) as ModelRef);
  return { repo, store: new ContextStore(db, new Memory(db, new HashEmbedder()), '/repo') };
}

describe('publish drafts', () => {
  it("keeps the person's target, choices and draft date across edits and failures", () => {
    const { repo } = setup();
    repo.savePublishDraft('t1', { ...draft, base: 'main', excluded: ['.env'] });
    const { at } = repo.publishDraft('t1')!;
    const failure = { phase: 'committing' as const, msg: msg('publish.commitFailed'), output: 'lint', fixable: true };
    repo.setPublishFailure('t1', failure);
    repo.savePublishDraft('t1', { ...draft, title: 'T2' });
    expect(repo.publishDraft('t1')).toEqual({ draft: { ...draft, title: 'T2' }, at, base: 'main', excluded: ['.env'], failure });
  });

  it('a draft an agent writes again replaces the text, not the choices, and clears the failure', async () => {
    const { repo, store } = setup();
    repo.savePublishDraft('t1', { ...draft, base: 'main', excluded: ['.env'] });
    repo.setPublishFailure('t1', { phase: 'pushing', msg: msg('publish.pushFailed'), fixable: false });
    const before = repo.publishDraft('t1')!.at;
    await new Promise((r) => setTimeout(r, 5));
    store.writePublishDraft('t1', { ...draft, title: ' New ' }, 'm');
    const after = repo.publishDraft('t1')!;
    expect(after).toMatchObject({ draft: { title: 'New' }, base: 'main', excluded: ['.env'] });
    expect(after.failure).toBeUndefined();
    expect(after.at).not.toBe(before);
    repo.deletePublishDraft('t1');
    expect(repo.publishDraft('t1')).toBeUndefined();
  });
});
