import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CELL,
  assembleCity,
  computeCity,
  computeSubCity,
  countCode,
  detectModuleRoots,
  detectSubmodules,
  importsOf,
  layoutCity,
  organizeCityPrompt,
  organizeSubCityPrompt,
  parseOrganizedCity,
  resolveImport,
  saveCityConfig,
  streetPath,
  summarizeRepoTree,
} from './index';

function repoWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'hub-city-'));
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(join(dir, p, '..'), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  return dir;
}

describe('analysis', () => {
  it('counts code lines without blanks or comments', () => {
    expect(countCode('// a\n\nconst a = 1;\n/* x\n y */\nexport { a };\n  # py\n')).toBe(2);
  });

  it('finds JS/TS and Python imports', () => {
    expect(importsOf('a.ts', "import x from './x';\nimport type { Y } from '@hub/shared';\nexport * from '../z';\nconst m = await import('./lazy');\nrequire('fs');\nimport './side.css';")).toEqual([
      './x', '@hub/shared', '../z', './lazy', 'fs', './side.css',
    ]);
    expect(importsOf('a.py', 'from .models import User\nimport os\nfrom app.db import x\n')).toEqual(['.models', 'os', 'app.db']);
  });

  it('resolves relative, workspace and path imports to modules', () => {
    const roots = ['packages/core', 'packages/shared', 'src/usuarios'];
    const names = new Map([['@hub/shared', 'packages/shared']]);
    expect(resolveImport('packages/core/src/a.ts', '../../shared/src/t', roots, names)).toBe('packages/shared');
    expect(resolveImport('packages/core/src/a.ts', '@hub/shared/types', roots, names)).toBe('packages/shared');
    expect(resolveImport('packages/core/src/a.ts', 'react', roots, names)).toBeUndefined();
    expect(resolveImport('src/x/a.ts', '@/usuarios/repo', roots, names)).toBe('src/usuarios');
  });

  it('builds a city from a real repo: LOC, files, deps and streets', async () => {
    const repo = repoWith({
      'src/usuarios/index.ts': "import { db } from '../db/index';\nexport const u = db;\n",
      'src/usuarios/extra.ts': 'export const e = 1;\nexport const f = 2;\nexport const g = 3;\n',
      'src/db/index.ts': 'export const db = {};\n',
      'src/reportes/index.ts': "import { u } from '../usuarios';\nimport { db } from '../db';\nexport const r = [u, db];\n",
    });
    const files = ['src/usuarios/index.ts', 'src/usuarios/extra.ts', 'src/db/index.ts', 'src/reportes/index.ts'];
    const city = await computeCity(repo, files, new Map([['src/db/index.ts', 4]]), []);
    expect(city.roots).toEqual(['src/db', 'src/reportes', 'src/usuarios']);
    const by = Object.fromEntries(city.buildings.map((b) => [b.module, b]));
    expect(by.usuarios).toMatchObject({ files: 2, loc: 5 });
    expect(by.db!.churn30d).toBe(4);
    expect(by.usuarios!.baseHeight).toBeGreaterThan(by.db!.baseHeight);
    expect(city.roads.map((r) => `${r.from}-${r.to}`).sort()).toEqual(['db-reportes', 'db-usuarios', 'reportes-usuarios']);
    // Every building on its own grid cell.
    const cells = city.buildings.map((b) => `${b.position.x / CELL},${b.position.y / CELL}`);
    expect(new Set(cells).size).toBe(cells.length);
  });
});

describe('layout', () => {
  const nodes = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({ id, size: 10 - i }));
  const edges = [
    { from: 'a', to: 'b', weight: 10 },
    { from: 'e', to: 'f', weight: 10 },
  ];

  it('is deterministic and puts coupled modules next to each other', () => {
    const one = layoutCity(nodes, edges);
    const two = layoutCity(nodes, edges);
    expect([...one]).toEqual([...two]);
    const dist = (x: string, y: string) => Math.max(Math.abs(one.get(x)!.x - one.get(y)!.x), Math.abs(one.get(x)!.y - one.get(y)!.y));
    expect(dist('a', 'b')).toBe(1);
    expect(dist('e', 'f')).toBe(1);
  });

  it('keeps an unconnected city compact', () => {
    const cells = [...layoutCity(nodes, []).values()];
    const span = Math.max(...cells.map((c) => Math.max(Math.abs(c.x), Math.abs(c.y))));
    expect(span).toBeLessThanOrEqual(2);
  });

  it('keeps existing buildings where they were and places new ones near their neighbours', () => {
    const previous = layoutCity(nodes, edges);
    const grown = layoutCity([...nodes, { id: 'g', size: 50 }], [...edges, { from: 'g', to: 'e', weight: 3 }], previous);
    for (const n of nodes) expect(grown.get(n.id)).toEqual(previous.get(n.id));
    const g = grown.get('g')!;
    const e = previous.get('e')!;
    expect(Math.max(Math.abs(g.x - e.x), Math.abs(g.y - e.y))).toBe(1);
  });

  it('streets run along the corridors between cells', () => {
    expect(streetPath({ x: 0, y: 0 }, { x: 2, y: 1 })).toEqual([
      { x: 0.5 * CELL, y: 0.5 * CELL },
      { x: 1.5 * CELL, y: 0.5 * CELL },
    ]);
  });

  it('assembles floors from storage and keeps stored positions', () => {
    const stats = [
      { root: 'src/a', files: 3, loc: 100, churn: 0 },
      { root: 'src/b', files: 1, loc: 10, churn: 2 },
    ];
    const city = assembleCity(stats, [], [{ module: 'a', x: 4, y: -2, floorsEarned: 3 }]);
    const a = city.buildings.find((b) => b.module === 'a')!;
    expect(a.position).toEqual({ x: 4 * CELL, y: -2 * CELL });
    expect(a.floorsEarned).toBe(3);
  });

  it('detects workspaces in monorepos', () => {
    const repo = repoWith({ 'pnpm-workspace.yaml': 'packages:\n  - packages/*\n' });
    expect(detectModuleRoots(repo, ['packages/a/src/x.ts', 'apps/web/src/y.ts', 'libs/ui/z.ts', 'README.md'])).toEqual(['apps/web', 'libs/ui', 'packages/a']);
  });

  it('expands PHP PSR-4 roots, disambiguates duplicate names and builds streets from PHP use statements', async () => {
    const repo = repoWith({
      'composer.json': JSON.stringify({
        autoload: {
          'psr-4': {
            'App\\': 'app/',
            'Domain\\': 'src/Domain/',
            'Support\\': 'src/Support/',
          },
        },
      }),
      'src/Domain/Billing/Invoice.php': `<?php
namespace Domain\\Billing;
use Domain\\Users\\User;
use Support\\Money\\{Currency, Money as Cash};
class Invoice {
  use HasFactory;
  public function total(): int { return 1; }
}
`,
      'src/Domain/Users/User.php': '<?php\nnamespace Domain\\Users;\nclass User {}\n',
      'src/Support/Money/Money.php': '<?php\nnamespace Support\\Money;\nclass Money {}\n',
      'src/Support/Dates/Clock.php': '<?php\nnamespace Support\\Dates;\nclass Clock {}\n',
      'app/Users/UserController.php': '<?php\nnamespace App\\Users;\nuse Domain\\Users\\User;\nclass UserController {}\n',
      'app/Http/Kernel.php': '<?php\nnamespace App\\Http;\nclass Kernel {}\n',
    });
    const files = [
      'composer.json',
      'src/Domain/Billing/Invoice.php',
      'src/Domain/Users/User.php',
      'src/Support/Money/Money.php',
      'src/Support/Dates/Clock.php',
      'app/Users/UserController.php',
      'app/Http/Kernel.php',
    ];
    expect(importsOf('Invoice.php', 'use Domain\\Users\\User;\nuse Support\\Money\\{Currency, Money as Cash};\n  use HasFactory;\n')).toEqual([
      'Domain\\Users\\User',
      'Support\\Money\\Currency',
      'Support\\Money\\Money',
    ]);
    const city = await computeCity(repo, files, new Map(), []);
    expect(city.roots).toEqual([
      'app/Http',
      'app/Users',
      'src/Domain/Billing',
      'src/Domain/Users',
      'src/Support/Dates',
      'src/Support/Money',
    ]);
    const names = city.buildings.map((b) => b.module).sort();
    expect(names).toEqual(['Billing', 'Dates', 'Domain/Users', 'Http', 'Money', 'app/Users'].sort());
    const cells = city.buildings.map((b) => `${b.position.x / CELL},${b.position.y / CELL}`);
    expect(new Set(cells).size).toBe(cells.length);
    expect(city.roads.map((r) => `${r.from}-${r.to}`).sort()).toEqual([
      'Billing-Domain/Users',
      'Billing-Money',
      'Domain/Users-app/Users',
    ]);
  });

  it('expands layered src/ folders (Domain, Support) even without composer.json and respects .hub/city.json', () => {
    const layered = repoWith({});
    expect(
      detectModuleRoots(layered, [
        'src/Domain/Orders/Order.php',
        'src/Domain/Users/User.php',
        'src/Support/Mail/Mailer.php',
        'src/Support/Money/Money.php',
      ]),
    ).toEqual(['src/Domain/Orders', 'src/Domain/Users', 'src/Support/Mail', 'src/Support/Money']);

    const custom = repoWith({ '.hub/city.json': JSON.stringify({ modules: ['src/Domain/*', 'app/Http'] }) });
    expect(
      detectModuleRoots(custom, ['src/Domain/A/x.php', 'src/Domain/B/y.php', 'app/Http/C.php', 'src/Support/D/z.php']),
    ).toEqual(['app/Http', 'src/Domain/A', 'src/Domain/B']);
  });

  it('summarizes tree, parses AI multi-path modules, persists .hub/city.json and connects them with streets', async () => {
    const repo = repoWith({
      'composer.json': JSON.stringify({ autoload: { 'psr-4': { 'App\\': 'app/', 'Domain\\': 'src/Domain/' } } }),
      'src/Domain/Billing/Invoice.php': '<?php\nuse Domain\\Users\\User;\nclass Invoice {}\n',
      'app/Http/Billing/InvoiceController.php': '<?php\nuse Domain\\Billing\\Invoice;\nclass InvoiceController {}\n',
      'src/Domain/Users/User.php': '<?php\nclass User {}\n',
    });
    const files = [
      'composer.json',
      'src/Domain/Billing/Invoice.php',
      'app/Http/Billing/InvoiceController.php',
      'src/Domain/Users/User.php',
    ];
    const summary = summarizeRepoTree(repo, files);
    expect(summary).toContain('composer.json:');
    expect(summary).toContain('src/Domain/Billing: 1');
    expect(summary).toContain('app/Http/Billing: 1');

    const parsed = parseOrganizedCity(
      '```json\n{"modules":[{"name":"Facturación","paths":["src/Domain/Billing","app/Http/Billing","no/existe"]},{"name":"Usuarios","paths":["src/Domain/Users"]}]}\n```',
      files,
    );
    expect(parsed).toEqual([
      { name: 'Facturación', paths: ['src/Domain/Billing', 'app/Http/Billing'] },
      { name: 'Usuarios', paths: ['src/Domain/Users'] },
    ]);

    saveCityConfig(repo, parsed!, 'Gemini 4 Hydrogen');
    const city = await computeCity(repo, files, new Map(), []);
    expect(city.buildings.map((b) => [b.module, b.files]).sort()).toEqual([
      ['Facturación', 2],
      ['Usuarios', 1],
    ]);
    expect(city.roads.map((r) => `${r.from}-${r.to}`)).toEqual(['Facturación-Usuarios']);
  });
});

describe('drill-down (Plan 3, 10.1)', () => {
  it('drills recursively into multi-path and single-path buildings with internal streets, externalDeps and topFiles', async () => {
    const repo = repoWith({
      '.hub/city.json': JSON.stringify({
        version: 1,
        modules: [
          { name: 'Frontend', paths: ['resources/js', 'assets/css'] },
          { name: 'Backend', paths: ['src/api'] },
        ],
      }),
      'resources/js/app.ts': "import { Btn } from './components/Btn';\nimport { Home } from './pages/Home';\nexport const app = [Btn, Home];\n",
      'resources/js/components/Btn.ts': 'export const Btn = () => 1;\nexport const Icon = () => 2;\nexport const Badge = () => 3;\n',
      'resources/js/pages/Home.ts': "import { Btn } from '../components/Btn';\nimport { fetchApi } from '../../../src/api/client';\nexport const Home = () => [Btn, fetchApi];\n",
      'assets/css/theme.css': 'body { color: white; }\n',
      'src/api/client.ts': 'export const fetchApi = () => true;\n',
    });
    const files = [
      'resources/js/app.ts',
      'resources/js/components/Btn.ts',
      'resources/js/pages/Home.ts',
      'assets/css/theme.css',
      'src/api/client.ts',
    ];

    // Root city: Frontend has 2 paths → drillable; Backend has only 1 file → leaf.
    const root = await computeCity(repo, files, new Map([['resources/js/pages/Home.ts', 5]]), []);
    const frontend = root.buildings.find((b) => b.module === 'Frontend')!;
    const backend = root.buildings.find((b) => b.module === 'Backend')!;
    expect(frontend.hasChildren).toBe(true);
    expect(frontend.childCount).toBe(2);
    expect(frontend.paths).toEqual(['resources/js', 'assets/css']);
    // Tied at 3 LOC, Home.ts wins on 30-day churn (5 > 0).
    expect(frontend.topFiles?.[0]?.path).toBe('resources/js/pages/Home.ts');
    expect(backend.hasChildren).toBe(false);
    expect(backend.childCount).toBe(0);

    // Level 1: inside Frontend → splits into `js` (drillable) and `css` (leaf).
    const lvl1 = await computeSubCity(repo, root.modules, ['Frontend'], files, new Map(), []);
    expect(lvl1.scope).toEqual(['Frontend']);
    expect(lvl1.breadcrumbs).toEqual([{ module: 'Frontend', paths: ['resources/js', 'assets/css'] }]);
    expect(lvl1.buildings.map((b) => [b.module, b.hasChildren]).sort()).toEqual([
      ['css', false],
      ['js', true],
    ]);

    // Level 2: inside Frontend › js → splits into `components`, `pages`, `(raíz)` with internal streets & externalDeps to Backend!
    const lvl2 = await computeSubCity(repo, root.modules, ['Frontend', 'js'], files, new Map(), []);
    expect(lvl2.scope).toEqual(['Frontend', 'js']);
    expect(lvl2.buildings.map((b) => b.module).sort()).toEqual(['(raíz)', 'components', 'pages']);
    expect(lvl2.roads.map((r) => `${r.from}-${r.to}`).sort()).toEqual(['(raíz)-components', '(raíz)-pages', 'components-pages']);
    const pages = lvl2.buildings.find((b) => b.module === 'pages')!;
    expect(pages.hasChildren).toBe(false);
    expect(pages.externalDeps).toEqual([{ module: 'Backend', direction: 'out', weight: 1 }]);
  });

  it('honors recursive children in .hub/city.json v2 and falls back gracefully on invalid scopes', async () => {
    const repo = repoWith({
      '.hub/city.json': JSON.stringify({
        version: 2,
        modules: [
          {
            name: 'Frontend',
            paths: ['resources/js', 'assets'],
            children: [
              { name: 'UI', paths: ['resources/js/components', 'assets/css'] },
              { name: 'Vistas', paths: ['resources/js/pages'] },
            ],
          },
        ],
      }),
      'resources/js/components/Card.ts': 'export const Card = 1;\n',
      'assets/css/card.css': '.card { display: block; }\n',
      'resources/js/pages/Index.ts': 'export const Index = 2;\n',
    });
    const files = ['resources/js/components/Card.ts', 'assets/css/card.css', 'resources/js/pages/Index.ts'];
    const root = await computeCity(repo, files, new Map(), []);
    const sub = await computeSubCity(repo, root.modules, ['Frontend'], files, new Map(), []);
    expect(sub.customized).toBe(true);
    expect(sub.buildings.map((b) => b.module).sort()).toEqual(['UI', 'Vistas']);
    expect(detectSubmodules(root.modules[0]!, files).map((m) => m.name)).toEqual(['UI', 'Vistas']);

    // Unknown child scope degrades cleanly to the deepest valid ancestor (Frontend)
    const fallback = await computeSubCity(repo, root.modules, ['Frontend', 'NoExiste'], files, new Map(), []);
    expect(fallback.scope).toEqual(['Frontend']);
    expect(fallback.buildings.map((b) => b.module).sort()).toEqual(['UI', 'Vistas']);
  });
});

describe('organize prompts', () => {
  it('ask for module names in the reply language and keep the JSON keys', () => {
    expect(organizeCityPrompt('tree')).toContain('names in Spanish');
    expect(organizeCityPrompt('tree', 'en')).toContain('names in English');
    expect(organizeCityPrompt('tree', 'en')).toContain('{ "modules": [{ "name": "...", "paths": ["..."] }] }');
    expect(organizeSubCityPrompt('Pagos', 'sub')).toContain('names in Spanish');
    const sub = organizeSubCityPrompt('Pagos', 'sub', 'en');
    expect(sub).toContain('names in English');
    expect(sub).toContain('the module "Pagos"');
    expect(sub).toContain('{ "modules": [{ "name": "...", "paths": ["..."] }] }');
  });
});
