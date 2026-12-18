import { coded } from './test-coded-events';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { extractPromptVariables, isValidLibrarySlug, renderPromptTemplate, slugifyLibraryName } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { PromptLibrary, type RuleInput } from './prompt-library';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { Workspace } from './workspace';

describe('prompt template helpers (@hub/shared)', () => {
  it('slugifies Spanish titles into clean lowercase slugs', () => {
    expect(slugifyLibraryName('Revisión de PR (Backend / PHP)')).toBe('revision-de-pr-backend-php');
    expect(slugifyLibraryName('   !!!   ')).toBe('item');
    expect(slugifyLibraryName('   !!!   ', 'regla')).toBe('regla');
    expect(isValidLibrarySlug('estilo-php-12')).toBe(true);
    expect(isValidLibrarySlug('Estilo PHP')).toBe(false);
    expect(isValidLibrarySlug('-bad')).toBe(false);
  });

  it('extracts deduplicated builtin and custom variables with defaults', () => {
    const vars = extractPromptVariables(
      'Analiza {{tarea}} en {{rama}} (entorno {{entorno|staging}}) y revisa {{modulo}} + {{entorno|prod}} + {{ticket}}.',
    );
    expect(vars).toEqual([
      { name: 'tarea', builtin: true },
      { name: 'rama', builtin: true },
      { name: 'entorno', defaultValue: 'staging', builtin: false },
      { name: 'modulo', builtin: true },
      { name: 'ticket', builtin: false },
    ]);
  });

  it('renders provided values, falls back to defaults, and preserves missing placeholders safely', () => {
    const out = renderPromptTemplate(
      'Tarea: {{tarea}}\nEntorno: {{entorno|staging}}\nTicket: {{ticket}}\nRama: {{rama}}',
      { tarea: 'APP-101', rama: 'feature/APP-101', entorno: '' },
    );
    expect(out).toBe('Tarea: APP-101\nEntorno: staging\nTicket: {{ticket}}\nRama: feature/APP-101');
  });
});

const rule = (over: Partial<RuleInput> & Pick<RuleInput, 'slug' | 'body'>): RuleInput => ({
  title: over.slug,
  scope: 'global',
  scopeId: '',
  autoApply: false,
  roles: [],
  tags: [],
  ...over,
});

describe('PromptLibrary service', () => {
  it('enforces repo > profile > global precedence and keeps prompt links when deleting a repo override', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      lib.saveRule(rule({ slug: 'estilo', title: 'Estilo global', body: 'Regla global', autoApply: true }));
      lib.saveRule(rule({ slug: 'estilo', title: 'Estilo perfil', body: 'Regla perfil', scope: 'profile', scopeId: 'prof-1', autoApply: true }));
      const repoRule = lib.saveRule(rule({ slug: 'estilo', title: 'Estilo repo', body: 'Regla repo', scope: 'repo', scopeId: '/tmp/my-repo', autoApply: true }));
      const p = lib.savePrompt({ slug: 'implementar', title: 'Implementar', body: 'Implementa {{tarea}}', scope: 'global', scopeId: '', ruleSlugs: ['estilo'], tags: [] });

      const ctx = { repoPath: '/tmp/my-repo', profileIds: ['prof-1'] };
      const resolved = lib.resolveEffectiveRules({ ...ctx, role: 'implementer', explicitSlugs: p.ruleSlugs });
      expect(resolved.rules).toHaveLength(1);
      expect(resolved.rules[0]!.body).toBe('Regla repo');
      // Another repo without overrides and outside the profile sees the global one.
      expect(lib.resolveEffectiveRules({ repoPath: '/tmp/otro', profileIds: [] }).rules[0]!.body).toBe('Regla global');

      lib.deleteRule(repoRule.id);
      expect(lib.listPrompts()[0]!.ruleSlugs).toEqual(['estilo']);
      expect(lib.resolveEffectiveRules(ctx).rules[0]!.body).toBe('Regla perfil');
    } finally {
      gdb.close();
    }
  });

  it('strips a rule slug from prompts only when no rule with that slug remains in any scope', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      const r = lib.saveRule(rule({ slug: 'solo-una', body: 'Contenido' }));
      lib.savePrompt({ slug: 'p1', title: 'Prompt 1', body: 'Hola', scope: 'global', scopeId: '', ruleSlugs: ['solo-una', 'otra'], tags: [] });
      lib.deleteRule(r.id);
      expect(lib.listPrompts()[0]!.ruleSlugs).toEqual(['otra']);
    } finally {
      gdb.close();
    }
  });

  it('rejects duplicate slugs in the same scope and renames prompt links when a rule slug changes', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      const r = lib.saveRule(rule({ slug: 'vieja', body: 'x' }));
      expect(() => lib.saveRule(rule({ slug: 'vieja', body: 'y' }))).toThrow(/A rule with slug “vieja” already exists/);
      // Same slug in another scope is an override, not a duplicate.
      expect(() => lib.saveRule(rule({ slug: 'vieja', body: 'y', scope: 'profile', scopeId: 'p' }))).not.toThrow();
      lib.savePrompt({ slug: 'p', title: 'P', body: 'b', scope: 'global', scopeId: '', ruleSlugs: ['vieja'], tags: [] });
      lib.saveRule({ ...rule({ slug: 'nueva', body: 'x' }), id: r.id });
      // The profile override still answers to «vieja»: the link stays.
      expect(lib.listPrompts()[0]!.ruleSlugs).toEqual(['vieja']);
      expect(() => lib.savePrompt({ slug: 'p', title: 'P2', body: 'b', scope: 'global', scopeId: '', ruleSlugs: [], tags: [] })).toThrow(/A prompt with slug/);
      expect(() => lib.saveRule(rule({ slug: 'z', body: '  ' }))).toThrow(/needs content/);
      expect(() => lib.saveRule(rule({ slug: 'z', body: 'x', scope: 'repo', scopeId: '' }))).toThrow(/scope repository/);
    } finally {
      gdb.close();
    }
  });

  it('filters autoApply rules by role, deduplicates explicit slugs, reports missing slugs and enforces the 12k cap', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      lib.saveRule(rule({ slug: 'solo-tester', body: 'Corre pruebas', autoApply: true, roles: ['tester'] }));
      lib.saveRule(rule({ slug: 'grande-1', body: 'A'.repeat(7000) }));
      lib.saveRule(rule({ slug: 'grande-2', body: 'B'.repeat(7000) }));

      const res = lib.resolveEffectiveRules({
        repoPath: '/tmp/r',
        profileIds: [],
        role: 'implementer',
        explicitSlugs: ['grande-1', 'grande-1', 'grande-2', 'inexistente'],
      });
      expect(res.rules.map((r) => r.slug)).toEqual(['grande-1']);
      expect(res.missingSlugs).toEqual(['inexistente']);
      expect(res.truncated).toBe(true);
      expect(res.formattedBlock.startsWith('## Active rules')).toBe(true);
      expect(res.formattedBlock.length).toBeLessThanOrEqual(12_000);

      const tester = lib.resolveEffectiveRules({ repoPath: '/tmp/r', profileIds: [], role: 'tester' });
      expect(tester.rules.map((r) => r.slug)).toEqual(['solo-tester']);
      expect(lib.resolveEffectiveRules({ repoPath: '/tmp/r', profileIds: [] }).formattedBlock).toBe('');
    } finally {
      gdb.close();
    }
  });

  it('seeds starter rules and prompts idempotently', () => {
    const gdb = openGlobalDb(':memory:');
    try {
      const lib = new PromptLibrary(gdb);
      const first = lib.seedDefaults();
      expect(first.rulesAdded).toBeGreaterThanOrEqual(4);
      expect(first.promptsAdded).toBeGreaterThanOrEqual(4);
      expect(lib.seedDefaults()).toEqual({ rulesAdded: 0, promptsAdded: 0 });
      // Every starter prompt links only to rules that exist.
      const slugs = new Set(lib.listRules().map((r) => r.slug));
      for (const p of lib.listPrompts()) for (const s of p.ruleSlugs) expect(slugs.has(s)).toBe(true);
    } finally {
      gdb.close();
    }
  });
});

const GEMINI = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const }];
const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

/** Fake adapter that records every RunInput it receives. */
function capturing(provider: 'claude' | 'gemini', captured: RunInput[]): ProviderAdapter {
  const inner = fakeAdapter(provider, provider === 'claude' ? CLAUDE : GEMINI, QUICK);
  return {
    ...inner,
    run: (input) => {
      captured.push(input);
      return inner.run(input);
    },
  };
}

async function setupOrch(captured: RunInput[]) {
  const repoPath = gitRepo();
  const gdb = openGlobalDb(':memory:');
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db: openDb(':memory:'),
    globalDb: gdb,
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [capturing('claude', captured), capturing('gemini', captured)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, gdb, repoPath };
}

describe('Orchestrator + WorkflowEngine prompt/rule injection', () => {
  it('injects autoApply, task, flow and prompt-linked rules into systemAppend and renders step.prompt variables', async () => {
    const captured: RunInput[] = [];
    const { orch, events, gdb } = await setupOrch(captured);
    try {
      await orch.handle({ c: 'rule.save', rule: rule({ slug: 'regla-auto', title: 'Auto global', body: 'Siempre valida entradas.', autoApply: true }) });
      await orch.handle({ c: 'rule.save', rule: rule({ slug: 'regla-prompt', body: 'Responde con checklist.' }) });
      await orch.handle({ c: 'rule.save', rule: rule({ slug: 'regla-flujo', body: 'No modifiques migraciones existentes.' }) });
      await orch.handle({ c: 'rule.save', rule: rule({ slug: 'regla-tarea', body: 'Escribe en español.' }) });
      await orch.handle({ c: 'rule.save', rule: rule({ slug: 'regla-ajena', body: 'NO DEBE APARECER.' }) });
      await orch.handle({
        c: 'prompt.save',
        prompt: {
          slug: 'analizar-tarea',
          title: 'Analizar tarea',
          body: 'Analiza {{tarea}} en el repo {{repo}} (rama {{rama}}).',
          scope: 'global',
          scopeId: '',
          ruleSlugs: ['regla-prompt'],
          tags: [],
        },
      });
      expect(events.findLast((e) => e.t === 'library.updated')).toMatchObject({ t: 'library.updated', prompts: [{ slug: 'analizar-tarea' }] });
      expect(orch.snapshot().rules).toHaveLength(5);

      const yaml = `
name: Análisis guiado
version: 1
rules:
  - regla-flujo
steps:
  - role: custom
    name: Analista
    model: gemini-4-neon
    prompt: analizar-tarea
    instructions: Enfócate en riesgos.
`;
      await orch.handle({ c: 'flow.save', yaml });
      await orch.handle({ c: 'task.create', title: 'APP-204', description: 'Detalle', ruleSlugs: ['regla-tarea'] });
      const task = orch.snapshot().tasks[0]!;
      expect(task.ruleSlugs).toEqual(['regla-tarea']);
      await orch.handle({ c: 'flow.apply', taskId: task.id, slug: 'analisis-guiado' });
      await orch.idle();

      expect(events.filter((e) => e.t === 'error')).toEqual([]);
      expect(captured).toHaveLength(1);
      const run = captured[0]!;
      expect(run.prompt).toContain(`Analiza APP-204 en el repo `);
      expect(run.prompt).toContain(`(rama hub/${task.id})`);
      expect(run.prompt).toContain('Enfócate en riesgos.');
      expect(run.prompt).toMatch(/^Step 1\/1 of flow "/);
      expect(run.systemAppend).toContain('Flow "');
      expect(run.systemAppend).toContain('## Active rules');
      expect(run.systemAppend).toContain('Siempre valida entradas.');
      expect(run.systemAppend).toContain('Responde con checklist.');
      expect(run.systemAppend).toContain('No modifiques migraciones existentes.');
      expect(run.systemAppend).toContain('Escribe en español.');
      expect(run.systemAppend).not.toContain('NO DEBE APARECER.');
      expect(orch.promptLibrary!.listPrompts()[0]!.usageCount).toBe(1);
    } finally {
      orch.close();
      gdb.close();
    }
  });

  it('updates task rule slugs, warns on missing ones, and runs without a rules block when none apply', async () => {
    const captured: RunInput[] = [];
    const { orch, events, gdb } = await setupOrch(captured);
    try {
      const task = orch.createTask('Tarea simple', undefined, 'gemini-4-neon');
      await orch.handle({ c: 'run.start', taskId: task.id, model: 'gemini-4-neon' });
      await orch.idle();
      expect(captured[0]!.systemAppend).not.toContain('## Active rules');

      await orch.handle({ c: 'task.update', taskId: task.id, ruleSlugs: ['no-existe'] });
      expect(orch.snapshot().tasks[0]!.ruleSlugs).toEqual(['no-existe']);
      await orch.handle({ c: 'run.start', taskId: task.id, model: 'gemini-4-neon' });
      await orch.idle();
      expect(events).toContainEqual(expect.objectContaining({ t: 'notice', tone: 'warn', msg: expect.objectContaining({ message: expect.stringContaining('no-existe') }) }));

      await orch.handle({ c: 'task.update', taskId: task.id, ruleSlugs: null });
      expect(orch.snapshot().tasks[0]!.ruleSlugs).toBeUndefined();
    } finally {
      orch.close();
      gdb.close();
    }
  });

  it('fails a custom step whose only content is a missing prompt instead of running it empty', async () => {
    const captured: RunInput[] = [];
    const { orch, gdb } = await setupOrch(captured);
    try {
      await orch.handle({
        c: 'flow.save',
        yaml: `
name: Sin prompt
version: 1
steps:
  - role: custom
    name: Vacío
    model: gemini-4-neon
    prompt: no-existe
`,
      });
      const task = orch.createTask('X', undefined, 'gemini-4-neon');
      await orch.handle({ c: 'flow.apply', taskId: task.id, slug: 'sin-prompt' });
      await orch.idle();
      expect(captured).toHaveLength(0);
      const wf = orch.snapshot().workflows?.find((w) => w.taskId === task.id);
      expect(wf?.status).toBe('failed');
    } finally {
      orch.close();
      gdb.close();
    }
  });
});

describe('Workspace library commands', () => {
  it('serves one shared library across repos and applies profile-scoped rules to member repos only', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    const captured: RunInput[] = [];
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [capturing('claude', captured), capturing('gemini', captured)],
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    ws.subscribe((e) => events.push(coded(e)));
    await ws.init();
    try {
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      await ws.handle({ c: 'workspace.saveProfile', profile: { name: 'Equipo', repos: [repoA] } });
      const profileId = ws.profiles()[0]!.id;
      await ws.handle({ c: 'library.seedDefaults' });
      await ws.handle({
        c: 'rule.save',
        rule: rule({ slug: 'regla-equipo', body: 'Solo para el equipo.', scope: 'profile', scopeId: profileId, autoApply: true }),
      });
      expect(events.findLast((e) => e.t === 'library.updated')).toBeDefined();
      expect(ws.snapshot().rules!.length).toBeGreaterThanOrEqual(5);

      await ws.handle({ c: 'workspace.switchRepo', path: repoA });
      await ws.handle({ c: 'task.create', title: 'En A', model: 'gemini-4-neon' });
      await ws.handle({ c: 'run.start', taskId: ws.snapshot().tasks[0]!.id, model: 'gemini-4-neon' });
      await ws.idle();

      await ws.handle({ c: 'workspace.switchRepo', path: repoB });
      await ws.handle({ c: 'task.create', title: 'En B', model: 'gemini-4-neon' });
      await ws.handle({ c: 'run.start', taskId: ws.snapshot().tasks[0]!.id, model: 'gemini-4-neon' });
      await ws.idle();

      expect(events.filter((e) => e.t === 'error')).toEqual([]);
      expect(captured).toHaveLength(2);
      expect(captured[0]!.systemAppend).toContain('Solo para el equipo.');
      expect(captured[1]!.systemAppend ?? '').not.toContain('Solo para el equipo.');
    } finally {
      ws.close();
      globalDb.close();
    }
  });
});
