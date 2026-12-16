import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeCity, computeSubCity, isTestFile, languageOf, summarizeLanguages } from './index';

describe('language detection & GitHub-style breakdown (Fase 10.1)', () => {
  it('detects common languages including PHP, Blade, TypeScript, Rust and CSS', () => {
    expect(languageOf('src/app.tsx')?.name).toBe('TypeScript');
    expect(languageOf('app/Http/Controllers/OrderController.php')?.name).toBe('PHP');
    expect(languageOf('resources/views/orders/show.blade.php')?.name).toBe('Blade');
    expect(languageOf('src-tauri/src/lib.rs')?.name).toBe('Rust');
    expect(languageOf('styles/main.scss')?.name).toBe('SCSS');
    expect(languageOf('README.md')).toBeUndefined();
  });

  it('distinguishes test files from production source files', () => {
    expect(isTestFile('src/auth/login.test.ts')).toBe(true);
    expect(isTestFile('src/auth/login.spec.tsx')).toBe(true);
    expect(isTestFile('tests/Feature/OrderTest.php')).toBe(true);
    expect(isTestFile('src/Domain/Order/OrderTestCase.php')).toBe(true);
    expect(isTestFile('src/Domain/Order/OrderService.php')).toBe(false);
    expect(isTestFile('src/auth/login.ts')).toBe(false);
  });

  it('summarizes language percentages descending and collapses tiny tails into Otros', () => {
    const counts = new Map<string, number>([
      ['TypeScript', 600],
      ['PHP', 250],
      ['CSS', 80],
      ['Rust', 40],
      ['SQL', 15],
      ['Shell', 10],
      ['HTML', 3],
      ['Lua', 2],
    ]);
    const slices = summarizeLanguages(counts);
    expect(slices[0]).toMatchObject({ name: 'TypeScript', pct: 60 });
    expect(slices[1]).toMatchObject({ name: 'PHP', pct: 25 });
    expect(slices.at(-1)?.name).toBe('Otros');
    const sum = slices.reduce((n, s) => n + s.pct, 0);
    expect(sum).toBeGreaterThanOrEqual(99.5);
    expect(sum).toBeLessThanOrEqual(100.5);
  });

  it('computes repo-wide and per-building languages + testFile counts across root and sub-cities', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-lang-'));
    const write = (rel: string, body: string) => {
      const full = join(dir, rel);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, body);
    };

    write('src/backend/order.php', '<?php\n$a = 1;\n$b = 2;\n$c = 3;\n$d = 4;\n');
    write('src/backend/OrderTest.php', '<?php\nassert(true);\nassert(1 === 1);\n');
    write('src/frontend/ui/App.tsx', 'export const a = 1;\nexport const b = 2;\nexport const c = 3;\n');
    write('src/frontend/styles/app.css', '.a { color: red; }\n.b { color: blue; }\n');

    const files = [
      'src/backend/order.php',
      'src/backend/OrderTest.php',
      'src/frontend/ui/App.tsx',
      'src/frontend/styles/app.css',
    ];
    const city = await computeCity(dir, files, new Map(), []);
    expect(city.languages.map((l) => l.name)).toEqual(expect.arrayContaining(['PHP', 'TypeScript', 'CSS']));

    const backend = city.buildings.find((b) => b.module === 'backend');
    expect(backend?.languages?.[0]?.name).toBe('PHP');
    expect(backend?.testFiles).toBe(1);
    expect(backend?.codeFiles).toBe(1);

    const frontend = city.buildings.find((b) => b.module === 'frontend');
    expect(frontend?.languages?.map((l) => l.name)).toEqual(expect.arrayContaining(['TypeScript', 'CSS']));
    expect(frontend?.testFiles).toBe(0);
    expect(frontend?.codeFiles).toBe(2);

    const sub = await computeSubCity(dir, city.modules, ['frontend'], files, new Map(), []);
    const ui = sub.buildings.find((b) => b.module === 'ui');
    expect(ui?.languages?.[0]?.name).toBe('TypeScript');
  });
});
