import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { Orchestrator } from './orchestrator';

function makeDrilldownRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hub-drill-'));
  const files: Record<string, string> = {
    '.hub/city.json': JSON.stringify({
      version: 1,
      modules: [
        { name: 'Frontend', paths: ['resources/js', 'assets/css'] },
        { name: 'Backend', paths: ['src/api'] },
      ],
    }),
    'resources/js/app.ts': "import { Btn } from './components/Btn';\nexport const app = Btn;\n",
    'resources/js/components/Btn.ts': 'export const Btn = () => 1;\nexport const Icon = () => 2;\n',
    'resources/js/pages/Home.ts': "import { Btn } from '../components/Btn';\nimport { api } from '../../../src/api/client';\nexport const Home = [Btn, api];\n",
    'assets/css/theme.css': 'body { color: #fff; }\n',
    'src/api/client.ts': 'export const api = () => true;\n',
  };
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@hub.local');
  git('config', 'user.name', 'Test');
  git('add', '.');
  git('commit', '-m', 'init');
  return dir;
}

function structuredAdapter(output: unknown): ProviderAdapter {
  return {
    id: 'antigravity',
    provider: 'gemini',
    isInstalled: async () => true,
    isAuthenticated: async () => true,
    listModels: async () => [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' }],
    run: () => {
      throw new Error('not used');
    },
    cancel: async () => {},
    structured: async () => ({
      output,
      usage: { type: 'usage' as const, input: 300, output: 120 },
    }),
  };
}

describe('City drill-down & scoped AI organize (Plan 3, 10.2 + 10.4)', () => {
  it('enters sub-cities, persists sub-building positions, filters memory by paths, organizes interior with AI and resets', async () => {
    const repo = makeDrilldownRepo();
    const db = openDb(':memory:');
    const aiReply = {
      modules: [
        { name: 'Interfaz', paths: ['resources/js/components', 'assets/css'] },
        { name: 'Pantallas', paths: ['resources/js/pages'] },
      ],
    };
    const orch = new Orchestrator({
      repoPath: repo,
      db,
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [structuredAdapter(aiReply)],
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();

    try {
      // Root has Frontend (drillable) and Backend (leaf)
      const rootFrontend = orch.snapshot().buildings.find((b) => b.module === 'Frontend')!;
      expect(rootFrontend.hasChildren).toBe(true);
      expect(rootFrontend.childCount).toBe(2);

      // Enter Frontend → level 1 (js, css)
      await orch.handle({ c: 'city.enter', scope: ['Frontend'] });
      let cityEv = events.findLast((e): e is Extract<HubEvent, { t: 'city.updated' }> => e.t === 'city.updated')!;
      expect(cityEv.scope).toEqual(['Frontend']);
      expect(cityEv.breadcrumbs).toEqual([{ module: 'Frontend', paths: ['resources/js', 'assets/css'] }]);
      expect(cityEv.buildings.map((b) => b.module).sort()).toEqual(['css', 'js']);
      expect(cityEv.customized).toBe(false);

      // Sub-building positions persisted in Migration 12 city_sub_buildings table
      const storedRows = db.prepare('SELECT module, x, y FROM city_sub_buildings WHERE scope = ?').all('Frontend') as any[];
      expect(storedRows).toHaveLength(2);

      // Enter level 2: Frontend › js
      await orch.handle({ c: 'city.enter', scope: ['Frontend', 'js'] });
      cityEv = events.findLast((e): e is Extract<HubEvent, { t: 'city.updated' }> => e.t === 'city.updated')!;
      expect(cityEv.scope).toEqual(['Frontend', 'js']);
      expect(cityEv.buildings.map((b) => b.module).sort()).toEqual(['(raíz)', 'components', 'pages']);
      const pages = cityEv.buildings.find((b) => b.module === 'pages')!;
      expect(pages.externalDeps).toEqual([{ module: 'Backend', direction: 'out', weight: 1 }]);

      // Memory filtered by sub-building paths finds decisions that touched files inside `pages`
      await orch.store.saveDecision({
        title: 'Paginación en Home',
        rationale: 'Usar cursor',
        files: ['resources/js/pages/Home.ts'],
      });
      await orch.store.saveDecision({
        title: 'Botón primario',
        rationale: 'Tokens clay',
        files: ['resources/js/components/Btn.ts'],
      });
      await orch.handle({ c: 'memory.list', module: 'pages', paths: ['resources/js/pages'] });
      const memEv = events.findLast((e): e is Extract<HubEvent, { t: 'memory.listed' }> => e.t === 'memory.listed')!;
      expect(memEv.entries.map((e) => e.title)).toEqual(['Paginación en Home']);

      // Organize interior of Frontend with AI → writes .hub/city.json v2 children without losing Backend
      await orch.handle({ c: 'city.organize', scope: ['Frontend'] });
      cityEv = events.findLast((e): e is Extract<HubEvent, { t: 'city.updated' }> => e.t === 'city.updated')!;
      expect(cityEv.scope).toEqual(['Frontend']);
      expect(cityEv.customized).toBe(true);
      expect(cityEv.buildings.map((b) => b.module).sort()).toEqual(['Interfaz', 'Pantallas']);

      const saved = JSON.parse(readFileSync(join(repo, '.hub', 'city.json'), 'utf8'));
      expect(saved.version).toBe(2);
      expect(saved.modules.map((m: any) => m.name)).toEqual(['Frontend', 'Backend']);
      expect(saved.modules[0].children.map((c: any) => c.name)).toEqual(['Interfaz', 'Pantallas']);

      // Reset interior of Frontend → returns to automatic detection (css, js)
      await orch.handle({ c: 'city.resetScope', scope: ['Frontend'] });
      cityEv = events.findLast((e): e is Extract<HubEvent, { t: 'city.updated' }> => e.t === 'city.updated')!;
      expect(cityEv.scope).toEqual(['Frontend']);
      expect(cityEv.customized).toBe(false);
      expect(cityEv.buildings.map((b) => b.module).sort()).toEqual(['css', 'js']);

      // Return to root
      await orch.handle({ c: 'city.enter', scope: [] });
      cityEv = events.findLast((e): e is Extract<HubEvent, { t: 'city.updated' }> => e.t === 'city.updated')!;
      expect(cityEv.scope).toEqual([]);
      expect(cityEv.buildings.map((b) => b.module).sort()).toEqual(['Backend', 'Frontend']);
    } finally {
      orch.close();
      db.close();
    }
  });
});
