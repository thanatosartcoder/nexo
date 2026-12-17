import type { Building, CityBreadcrumb, CityRoad, LanguageSlice } from '@hub/shared';
import { analyze, type Dependency, type ModuleStats } from './analyze';
import { CELL, layoutCity, streetPath, type Cell } from './layout';
import { detectModules, detectSubmodules, moduleLabels, moduleName, resolveScopeNode, type ModuleSpec } from './modules';

export * from './modules';
export * from './layout';
export * from './languages';
export * from './organize';
export { analyze, countCode, fileFacts, importsOf, resolveImport, isCode, type Dependency, type FileFacts, type ModuleStats } from './analyze';
export * from './symbols';
export * from './resolve-file';

/** Persisted per module (city_buildings / city_sub_buildings): position in cells and floors earned by flows. */
export interface StoredBuilding {
  module: string;
  x: number;
  y: number;
  floorsEarned: number;
}

/** Height from log(LOC) (SPEC §10.1); footprint from the number of files. */
export function shape(stats: { loc: number; files: number }): { side: number; baseHeight: number } {
  return {
    side: Math.min(2.8, 1.3 + Math.log10(stats.files + 1) * 0.7),
    baseHeight: Math.min(8, 0.8 + Math.log10(stats.loc + 1) * 1.5),
  };
}

export interface CityModel {
  roots: string[];
  modules: ModuleSpec[];
  buildings: Building[];
  roads: CityRoad[];
  /** Aggregated GitHub-style language composition for this scope/repo. */
  languages: LanguageSlice[];
  /** Positions to persist (cells). */
  cells: Map<string, Cell>;
  locSource: 'tokei' | 'hub';
}

export interface SubCityModel extends CityModel {
  scope: string[];
  breadcrumbs: CityBreadcrumb[];
  customized: boolean;
}

export function assembleCity(
  stats: ModuleStats[],
  deps: Dependency[],
  stored: StoredBuilding[],
  locSource: 'tokei' | 'hub' = 'hub',
  languages: LanguageSlice[] = [],
): Omit<CityModel, 'roots' | 'modules'> {
  const labels = moduleLabels(stats.map((s) => s.root));
  const explicit = new Map(stats.filter((s) => s.label).map((s) => [s.root, s.label!]));
  const name = (root: string) => explicit.get(root) ?? labels.get(root) ?? moduleName(root);
  const previous = new Map(stored.map((s) => [s.module, { x: s.x, y: s.y }]));
  const floors = new Map(stored.map((s) => [s.module, s.floorsEarned]));
  const edges = deps.map((d) => ({ from: name(d.from), to: name(d.to), weight: d.weight }));
  const cells = layoutCity(
    stats.map((s) => ({ id: name(s.root), size: s.loc + s.files })),
    edges,
    previous,
  );
  const buildings = stats.map((s): Building => {
    const id = name(s.root);
    const c = cells.get(id)!;
    const { side, baseHeight } = shape(s);
    return {
      module: id,
      footprint: { w: side, d: side },
      baseHeight,
      loc: s.loc,
      files: s.files,
      floorsEarned: floors.get(id) ?? 0,
      churn30d: s.churn,
      position: { x: c.x * CELL, y: c.y * CELL },
      activeAgents: [],
      ...(s.paths ? { paths: s.paths } : {}),
      ...(s.topFiles ? { topFiles: s.topFiles } : {}),
      ...(s.externalDeps?.length ? { externalDeps: s.externalDeps } : {}),
      ...(s.hasChildren !== undefined ? { hasChildren: s.hasChildren } : {}),
      ...(s.childCount !== undefined ? { childCount: s.childCount } : {}),
      ...(s.languages?.length ? { languages: s.languages } : {}),
      ...(s.testFiles !== undefined ? { testFiles: s.testFiles } : {}),
      ...(s.codeFiles !== undefined ? { codeFiles: s.codeFiles } : {}),
    };
  });
  // One street per pair of modules, whatever the direction of the imports.
  const pairs = new Map<string, CityRoad>();
  for (const e of edges) {
    const [a, b] = [e.from, e.to].sort() as [string, string];
    const k = `${a}\n${b}`;
    const road = pairs.get(k);
    if (road) road.weight += e.weight;
    else if (cells.has(a) && cells.has(b)) pairs.set(k, { from: a, to: b, weight: e.weight, path: streetPath(cells.get(a)!, cells.get(b)!) });
  }
  return { buildings, roads: [...pairs.values()], languages, cells, locSource };
}

function annotateDrillable(stats: ModuleStats[], specs: ModuleSpec[], files: string[]): void {
  const byName = new Map(specs.map((s) => [s.name, s]));
  for (const s of stats) {
    const spec = byName.get(s.label ?? s.root);
    if (!spec) continue;
    const subs = detectSubmodules(spec, files);
    s.hasChildren = subs.length > 0;
    s.childCount = subs.length;
  }
}

export async function computeCity(repo: string, files: string[], churn: Map<string, number>, stored: StoredBuilding[]): Promise<CityModel> {
  const modules = detectModules(repo, files);
  const roots = [...new Set(modules.flatMap((m) => m.paths))].sort();
  const { stats, deps, languages, locSource } = await analyze(repo, modules, files, churn);
  annotateDrillable(stats, modules, files);
  return { roots, modules, ...assembleCity(stats, deps, stored, locSource, languages) };
}

/**
 * Computes a navigable sub-city inside `scope` (Plan 3, City Drill-Down):
 *  - resolves `scope` down the module tree (stopping at the deepest valid ancestor);
 *  - computes internal streets between sub-modules + externalDeps against sibling root modules;
 *  - annotates each sub-building with its own `hasChildren` / `childCount` for recursive drill-down.
 */
export async function computeSubCity(
  repo: string,
  rootModules: ModuleSpec[],
  scope: string[],
  files: string[],
  churn: Map<string, number>,
  stored: StoredBuilding[],
): Promise<SubCityModel> {
  const resolved = resolveScopeNode(rootModules, scope, files);
  const specs = resolved.children.length ? resolved.children : rootModules;
  const effectiveScope = resolved.children.length ? resolved.scope : [];
  const effectiveBreadcrumbs = resolved.children.length ? resolved.breadcrumbs : [];

  // External context = other top-level modules outside the root building we entered.
  const rootName = effectiveScope[0];
  const externalModules = rootName ? rootModules.filter((m) => m.name !== rootName) : undefined;

  const { stats, deps, languages, locSource } = await analyze(repo, specs, files, churn, externalModules);
  annotateDrillable(stats, specs, files);
  const roots = [...new Set(specs.flatMap((m) => m.paths))].sort();
  return {
    scope: effectiveScope,
    breadcrumbs: effectiveBreadcrumbs,
    customized: resolved.children.length ? resolved.customized : false,
    roots,
    modules: specs,
    ...assembleCity(stats, deps, stored, locSource, languages),
  };
}
