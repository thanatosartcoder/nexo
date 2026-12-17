import { describe, expect, it } from 'vitest';
import { computeCity, moduleForSpecPath } from '@hub/city';
import { openDb } from '@hub/db';
import { CodeIndexService } from './code-index-service';
import { churn30d, listRepoFiles } from './git';

const repo = process.env.HUB_BENCH_REPO;

describe.skipIf(!repo)('code index benchmark', () => {
  it('full pass, then an incremental pass with no changes under 50 ms', async () => {
    const files = await listRepoFiles(repo!);
    const churn = await churn30d(repo!);
    const city = await computeCity(repo!, files, churn, []);
    const svc = new CodeIndexService(openDb(':memory:'), repo!, () => {});
    const input = { files, churn, roots: city.roots, moduleFor: (p: string) => moduleForSpecPath(city.modules, p) };
    let t = performance.now();
    const full = await svc.sync(input);
    console.log(`full: ${full.written} files in ${(performance.now() - t).toFixed(0)} ms`, svc.status());
    t = performance.now();
    const inc = await svc.sync(input);
    const ms = performance.now() - t;
    console.log(`incremental: ${inc.written} files in ${ms.toFixed(0)} ms`);
    expect(inc).toEqual({ written: 0, removed: 0 });
    expect(ms).toBeLessThan(50);
  }, 120_000);
});
