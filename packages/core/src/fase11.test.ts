import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandVerdict, suggestCommandPrefix } from '@hub/adapters';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import {
  appendChecklistItem,
  checklistProgress,
  parseChecklist,
  toggleChecklistItem,
  type AdapterEvent,
  type HubEvent,
  type ProviderAdapter,
  type RunInput,
} from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { gatherRepoFlowContext } from './repo-flow-assistant';
import { adfToMarkdown, importTicket, matchBranchForKey, parseTicketReference } from './ticket-import';
import { gitRepo } from './test-helpers';

describe('Fase 11 · Control real de agentes y tareas', () => {
  it('11.2 checklists: parses, counts, toggles and appends Markdown subtasks cleanly', () => {
    const base = 'Contexto inicial\n\n- [ ] Verificar permisos\n- [x] Escribir tests\n- [ ] Revisar diff';
    const items = parseChecklist(base);
    expect(items).toHaveLength(3);
    expect(checklistProgress(base)).toEqual({ done: 1, total: 3 });

    const toggled = toggleChecklistItem(base, 0);
    expect(checklistProgress(toggled)).toEqual({ done: 2, total: 3 });
    expect(toggled).toContain('- [x] Verificar permisos');

    const added = appendChecklistItem(toggled, 'Hacer merge');
    expect(checklistProgress(added)).toEqual({ done: 2, total: 4 });
    expect(added.endsWith('\n- [ ] Hacer merge')).toBe(true);
  });

  it('11.1 command prefixes & live interactive approval (once + always persists to allowedCommands)', async () => {
    expect(suggestCommandPrefix('php artisan test --filter=OrderTest')).toBe('php artisan test');
    expect(suggestCommandPrefix('git rev-parse HEAD')).toBe('git rev-parse');
    expect(commandVerdict('php artisan test', ['git status'], '/tmp').canAlwaysAllow).toBe(true);
    expect(commandVerdict('git status && rm -rf /', ['git status'], '/tmp').canAlwaysAllow).toBe(false);

    const repo = gitRepo();
    let sawDecision: string | undefined;
    const interactiveAdapter: ProviderAdapter = {
      id: 'antigravity',
      provider: 'gemini',
      async isInstalled() {
        return true;
      },
      async isAuthenticated() {
        return true;
      },
      async listModels() {
        return [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' }];
      },
      async *run(input: RunInput): AsyncIterable<AdapterEvent> {
        yield { type: 'session', sessionId: 's1', model: input.model };
        sawDecision = await input.approveCommand?.({
          command: 'php artisan test --filter=OrderTest',
          reason: 'comando no está en la lista permitida',
          suggestedPrefix: 'php artisan test',
          canAlwaysAllow: true,
        });
        // After "always", the live allowedCommands array passed to this run must include the new prefix!
        expect(input.allowedCommands).toContain('php artisan test');
        yield { type: 'done', ok: true, summary: 'listo' };
      },
      async cancel() {},
    };

    const orch = new Orchestrator({
      repoPath: repo,
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [interactiveAdapter],
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => {
      events.push(coded(e));
      if (e.t === 'permission.requested') {
        void orch.handle({ c: 'permission.respond', requestId: e.request.id, decision: 'always' });
      }
    });
    await orch.init();
    try {
      await orch.handle({ c: 'task.create', title: 'Probar permiso en vivo', model: 'gemini-4-neon' });
      const task = orch.snapshot().tasks[0]!;
      await orch.handle({ c: 'run.start', taskId: task.id, model: 'gemini-4-neon' });
      await orch.idle();

      expect(sawDecision).toBe('always');
      expect(orch.snapshot().settings?.allowedCommands).toContain('php artisan test');
      expect(events.some((e) => e.t === 'permission.resolved' && e.decision === 'always')).toBe(true);
    } finally {
      orch.close();
    }
  });

  it('11.3 CLAUDE.md flow assistant gathers repo docs and extracts safe missing commands', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-flow-repo-'));
    writeFileSync(
      join(dir, 'CLAUDE.md'),
      '# Workflow\n\n1. Run `php artisan test` first.\n2. Run `composer stan` for static analysis.\n3. Never run `rm -rf / && git status`.\n',
    );
    writeFileSync(
      join(dir, 'composer.json'),
      JSON.stringify({ scripts: { test: 'pest', stan: 'phpstan analyse', deploy: 'deploy.sh' } }),
    );
    const ctx = gatherRepoFlowContext(dir, ['git status']);
    expect(ctx.sources).toContain('CLAUDE.md');
    expect(ctx.suggestedCommands).toContain('php artisan test');
    expect(ctx.suggestedCommands).toContain('composer stan');
    expect(ctx.suggestedCommands).toContain('composer test');
    expect(ctx.suggestedCommands).not.toContain('composer deploy');
    expect(ctx.suggestedCommands).not.toContain('git status');
  });

  it('11.4 ticket importer parses Jira/GitHub/Linear, converts ADF checklists and matches baseBranch', async () => {
    expect(parseTicketReference('https://acme.atlassian.net/browse/APP-101')).toMatchObject({
      source: 'jira',
      host: 'acme.atlassian.net',
      key: 'APP-101',
    });
    expect(parseTicketReference('https://github.com/acme/app/issues/42')).toMatchObject({
      source: 'github',
      ownerRepo: 'acme/app',
      key: '#42',
    });
    expect(parseTicketReference('#99')).toMatchObject({ source: 'github', key: '#99' });
    expect(parseTicketReference('https://linear.app/acme/issue/ENG-77/fix-cache')).toMatchObject({
      source: 'linear',
      key: 'ENG-77',
    });
    expect(
      parseTicketReference('https://acme.atlassian.net/jira/software/projects/APP/boards/1?selectedIssue=APP-101&atlOrigin=abc'),
    ).toMatchObject({
      source: 'jira',
      host: 'acme.atlassian.net',
      key: 'APP-101',
      url: 'https://acme.atlassian.net/browse/APP-101',
    });
    expect(parseTicketReference('https://acme.atlassian.net/browse/APP-101?atlOrigin=xyz')).toMatchObject({
      source: 'jira',
      host: 'acme.atlassian.net',
      key: 'APP-101',
    });
    expect(parseTicketReference('https://acme.atlassian.net/jira/browse/APP-204')).toMatchObject({
      source: 'jira',
      host: 'acme.atlassian.net',
      key: 'APP-204',
      url: 'https://acme.atlassian.net/browse/APP-204',
    });

    expect(matchBranchForKey('APP-101', ['main', 'feature/APP-101-audit-owner'])).toBe(
      'feature/APP-101-audit-owner',
    );

    const md = adfToMarkdown({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Stamp owner on create.' }] },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'Orders & Invoices' }] },
            { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Sync ERP' }] },
          ],
        },
      ],
    });
    expect(md).toContain('Stamp owner on create.');
    expect(md).toContain('- [ ] Orders & Invoices');
    expect(md).toContain('- [x] Sync ERP');

    // Mock Jira API v3 response and verify Orchestrator ticket.import event end-to-end.
    const repo = gitRepo();
    execFileSync('git', ['checkout', '-q', '-b', 'feature/APP-101-audit-owner'], { cwd: repo });
    execFileSync('git', ['checkout', '-q', 'main'], { cwd: repo });

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          key: 'APP-101',
          fields: {
            summary: 'Audit owner on Orders',
            description: {
              type: 'doc',
              content: [
                {
                  type: 'taskList',
                  content: [{ type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'Run preflight' }] }],
                },
              ],
            },
            labels: ['backend'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const imported = await importTicket('https://acme.atlassian.net/browse/APP-101', {
      repoPath: repo,
      branches: ['main', 'feature/APP-101-audit-owner'],
      integrations: { jira: { email: 'dev@acme.test', apiToken: 'tok' } },
      fetchFn: mockFetch,
    });
    expect(imported.title).toBe('APP-101: Audit owner on Orders');
    expect(imported.description).toContain('- [ ] Run preflight');
    expect(imported.suggestedBranch).toBe('feature/APP-101-audit-owner');
  });
});
