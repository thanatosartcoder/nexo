import { watch, type FSWatcher } from 'node:fs';
import {
  computeCity,
  computeSubCity,
  moduleForPath,
  moduleForSpecPath,
  type ModuleSpec,
  type StoredBuilding,
  type SubCityModel,
} from '@hub/city';
import { now, type HubDb } from '@hub/db';
import type { Building, CityRoad, LanguageSlice } from '@hub/shared';
import { churn30d, isGitRepo, listRepoFiles } from './git';

/** Paths whose changes don't change the city. */
const IGNORED = /^(\.git\/(?!HEAD$)|\.hub\/|node_modules\/|dist\/|build\/|target\/|coverage\/|\.next\/|\.turbo\/)|\/node_modules\//;

const scopeKey = (scope: string[]) => scope.join('/');

/**
 * The code city (SPEC §10.1 + Plan 3 City Drill-Down):
 * modules, LOC, churn and import streets from the repo; positions and earned
 * floors persisted in city_buildings (root) and city_sub_buildings (sub-levels).
 * Files and 30-day churn are cached between refreshes so entering a building is instant.
 */
export class CityService {
  roots: string[] = [];
  modules: ModuleSpec[] = [];
  buildings: Building[] = [];
  roads: CityRoad[] = [];
  languages: LanguageSlice[] = [];
  locSource: 'tokei' | 'hub' = 'hub';
  lastFiles: string[] = [];
  private lastChurn = new Map<string, number>();

  /** Called after every top-level pass (Fase 17: the code index syncs here). Errors are swallowed by the caller. */
  onComputed?: () => Promise<void> | void;

  get churn(): Map<string, number> {
    return this.lastChurn;
  }
  private subCache = new Map<string, SubCityModel>();
  private watcher?: FSWatcher;
  private timer?: ReturnType<typeof setTimeout>;
  private refreshing?: Promise<void>;
  private again = false;

  constructor(
    private readonly db: HubDb,
    private readonly repoPath: string,
    private readonly onChange: () => void,
    private readonly debounceMs = 1500,
  ) {}

  moduleFor(path: string): string | undefined {
    return this.modules.length ? moduleForSpecPath(this.modules, path) : moduleForPath(this.roots, path);
  }

  private stored(): StoredBuilding[] {
    return (this.db.prepare('SELECT module, x, y, floors_earned FROM city_buildings WHERE x IS NOT NULL').all() as any[]).map((r) => ({
      module: r.module,
      x: r.x,
      y: r.y,
      floorsEarned: r.floors_earned ?? 0,
    }));
  }

  private storedSub(scope: string): StoredBuilding[] {
    return (this.db.prepare('SELECT module, x, y FROM city_sub_buildings WHERE scope = ? AND x IS NOT NULL').all(scope) as any[]).map((r) => ({
      module: r.module,
      x: r.x,
      y: r.y,
      floorsEarned: 0,
    }));
  }

  /** Recomputes the city; concurrent calls collapse into one extra pass. */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.again = true;
      return this.refreshing;
    }
    this.refreshing = (async () => {
      do {
        this.again = false;
        await this.compute();
      } while (this.again);
    })().finally(() => (this.refreshing = undefined));
    return this.refreshing;
  }

  private async compute(): Promise<void> {
    if (!(await isGitRepo(this.repoPath))) return;
    const files = await listRepoFiles(this.repoPath);
    const churn = await churn30d(this.repoPath);
    const city = await computeCity(this.repoPath, files, churn, this.stored());
    // Floors of a module that disappears stay stored: they come back if it does.
    const floors = new Map((this.db.prepare('SELECT module, floors_earned FROM city_buildings').all() as any[]).map((r) => [r.module, r.floors_earned ?? 0]));
    const upsert = this.db.prepare(
      `INSERT INTO city_buildings (module, x, y, w, d, loc, files, churn30d, floors_earned, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
       ON CONFLICT(module) DO UPDATE SET x = excluded.x, y = excluded.y, w = excluded.w, d = excluded.d, loc = excluded.loc,
         files = excluded.files, churn30d = excluded.churn30d, updated_at = excluded.updated_at`,
    );
    const at = now();
    this.db.exec('BEGIN');
    try {
      for (const b of city.buildings) {
        const c = city.cells.get(b.module)!;
        upsert.run(b.module, c.x, c.y, b.footprint.w, b.footprint.d, b.loc ?? 0, b.files ?? 0, b.churn30d, at);
        b.floorsEarned = floors.get(b.module) ?? 0;
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    this.lastFiles = files;
    this.lastChurn = churn;
    this.subCache.clear();
    this.roots = city.roots;
    this.modules = city.modules;
    this.buildings = city.buildings;
    this.roads = city.roads;
    this.languages = city.languages;
    this.locSource = city.locSource;
    try {
      await this.onComputed?.();
    } catch (err) {
      console.warn(`[city] onComputed failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Computes (or returns cached) sub-city for `scope` (`[]` = root city). */
  async viewFor(scope: string[]): Promise<SubCityModel> {
    if (!scope.length) {
      return {
        scope: [],
        breadcrumbs: [],
        customized: false,
        roots: this.roots,
        modules: this.modules,
        buildings: this.buildings,
        roads: this.roads,
        languages: this.languages,
        cells: new Map(),
        locSource: this.locSource,
      };
    }

    const reqKey = scopeKey(scope);
    const hit = this.subCache.get(reqKey);
    if (hit) return hit;

    if (!this.lastFiles.length && (await isGitRepo(this.repoPath))) {
      await this.refresh();
    }

    const sub = await computeSubCity(this.repoPath, this.modules, scope, this.lastFiles, this.lastChurn, this.storedSub(reqKey));
    const effectiveKey = scopeKey(sub.scope);

    if (sub.scope.length) {
      const upsert = this.db.prepare(
        `INSERT INTO city_sub_buildings (scope, module, x, y, w, d, loc, files, churn30d, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(scope, module) DO UPDATE SET x = excluded.x, y = excluded.y, w = excluded.w, d = excluded.d,
           loc = excluded.loc, files = excluded.files, churn30d = excluded.churn30d, updated_at = excluded.updated_at`,
      );
      const at = now();
      this.db.exec('BEGIN');
      try {
        for (const b of sub.buildings) {
          const c = sub.cells.get(b.module);
          if (c) upsert.run(effectiveKey, b.module, c.x, c.y, b.footprint.w, b.footprint.d, b.loc ?? 0, b.files ?? 0, b.churn30d, at);
        }
        this.db.exec('COMMIT');
      } catch (err) {
        this.db.exec('ROLLBACK');
        throw err;
      }
      this.subCache.set(reqKey, sub);
      this.subCache.set(effectiveKey, sub);
    }

    return sub;
  }

  /** +1 floor for a finished flow (SPEC §10.4). */
  addFloor(module: string): number {
    this.db
      .prepare(
        `INSERT INTO city_buildings (module, floors_earned, updated_at) VALUES (?, 1, ?)
         ON CONFLICT(module) DO UPDATE SET floors_earned = COALESCE(floors_earned, 0) + 1, updated_at = excluded.updated_at`,
      )
      .run(module, now());
    const floors = (this.db.prepare('SELECT floors_earned AS f FROM city_buildings WHERE module = ?').get(module) as any).f as number;
    const b = this.buildings.find((x) => x.module === module);
    if (b) b.floorsEarned = floors;
    return floors;
  }

  maxFloors(): number {
    return ((this.db.prepare('SELECT MAX(floors_earned) AS m FROM city_buildings').get() as any)?.m as number) ?? 0;
  }

  /** "Reorganizar": forget positions for `scope` (or root) and lay that level out again from the import graph. */
  async relayout(scope?: string[]): Promise<void> {
    if (scope?.length) {
      const key = scopeKey(scope);
      this.db.prepare('UPDATE city_sub_buildings SET x = NULL, y = NULL WHERE scope = ?').run(key);
      this.subCache.delete(key);
      return;
    }
    this.db.prepare('UPDATE city_buildings SET x = NULL, y = NULL').run();
    await this.refresh();
  }

  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.repoPath, { recursive: true }, (_event, file) => {
        const f = String(file ?? '').replaceAll('\\', '/');
        if (!f || IGNORED.test(f)) return;
        this.schedule();
      });
      this.watcher.on('error', () => this.close());
    } catch {
      // Recursive watch unsupported here: the city still refreshes after merges and on demand.
    }
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.refresh()
        .then(() => this.onChange())
        .catch(() => undefined);
    }, this.debounceMs);
    this.timer.unref?.();
  }

  close(): void {
    clearTimeout(this.timer);
    this.watcher?.close();
    this.watcher = undefined;
  }
}
