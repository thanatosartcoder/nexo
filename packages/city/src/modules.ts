import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

/**
 * Module detection (SPEC §10.1 + PHP/DDD support):
 *   - optional `.hub/city.json` `{ "modules": ["src/Domain/*", ...] }` override
 *   - monorepo (pnpm/npm/yarn workspaces, Turborepo, Nx): apps/*, packages/*, libs/*, services/*
 *   - PHP (`composer.json` PSR-4): expands each declared source root into its module folders
 *   - otherwise: first-level folders under src/ (expanding architectural layer containers like Domain/Support/App when they hold submodules)
 *   - otherwise: first-level folders of the repo
 * Files come from `git ls-files`, so .gitignore is respected.
 */
const WORKSPACE_DIRS = new Set(['apps', 'packages', 'libs', 'services']);
const IGNORED_TOP = new Set(['vendor', 'node_modules', 'storage', 'bootstrap', 'public', 'tests', 'test', 'spec', 'docs', 'docker', 'build', 'dist']);
const LAYER_CONTAINERS = new Set([
  'domain',
  'domains',
  'app',
  'application',
  'infrastructure',
  'infra',
  'support',
  'modules',
  'module',
  'features',
  'feature',
  'contexts',
  'context',
  'shared',
  'core',
  'common',
  'presentation',
  'interfaces',
  'http',
]);
const CODE_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs',
  '.php', '.scala', '.dart', '.ex', '.exs', '.erl', '.clj', '.lua', '.sh', '.sql', '.css', '.scss', '.html',
]);

const hasCodeExt = (f: string) => CODE_EXTS.has(extname(f).toLowerCase());

export interface Psr4Entry {
  /** Namespace prefix ending with `\`, e.g. "Domain\\". */
  prefix: string;
  /** Repo-relative directory without trailing slash, e.g. "src/Domain". */
  dir: string;
}

/** One building in the code city: a display name, one or more repo prefixes, and optional nested children (`.hub/city.json` v2). */
export interface ModuleSpec {
  name: string;
  paths: string[];
  children?: ModuleSpec[];
}

export function isMonorepo(repo: string): boolean {
  const pkg = join(repo, 'package.json');
  return (
    existsSync(join(repo, 'pnpm-workspace.yaml')) ||
    existsSync(join(repo, 'nx.json')) ||
    existsSync(join(repo, 'turbo.json')) ||
    (existsSync(pkg) && /"workspaces"/.test(readFileSync(pkg, 'utf8')))
  );
}

/** Reads PSR-4 namespace → directory mappings from composer.json (PHP). */
export function psr4Prefixes(repo: string): Psr4Entry[] {
  const file = join(repo, 'composer.json');
  if (!existsSync(file)) return [];
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as {
      autoload?: { 'psr-4'?: Record<string, string | string[]> };
      'autoload-dev'?: { 'psr-4'?: Record<string, string | string[]> };
    };
    const out: Psr4Entry[] = [];
    for (const section of [json.autoload?.['psr-4'], json['autoload-dev']?.['psr-4']]) {
      if (!section || typeof section !== 'object') continue;
      for (const [rawPrefix, rawDirs] of Object.entries(section)) {
        const prefix = rawPrefix.replace(/^\\+/, '').replace(/\\*$/, '\\');
        if (!prefix || prefix === '\\') continue;
        const dirs = Array.isArray(rawDirs) ? rawDirs : [rawDirs];
        for (const d of dirs) {
          if (typeof d !== 'string') continue;
          const dir = d.replace(/^\.\//, '').replace(/\/+$/, '');
          if (dir) out.push({ prefix, dir });
        }
      }
    }
    return out.sort((a, b) => b.prefix.length - a.prefix.length);
  } catch {
    return [];
  }
}

function parseSpecArray(rawItems: unknown[], files: string[]): ModuleSpec[] {
  const named: ModuleSpec[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as { name?: unknown; paths?: unknown; children?: unknown };
    if (typeof obj.name !== 'string' || !Array.isArray(obj.paths)) continue;
    const name = obj.name.trim();
    const paths = [
      ...new Set(
        obj.paths
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim().replace(/^\.\//, '').replace(/\/+$/, ''))
          .filter((p) => p && files.some((f) => f === p || f.startsWith(p + '/'))),
      ),
    ];
    if (!name || !paths.length) continue;
    const children = Array.isArray(obj.children) ? parseSpecArray(obj.children, files) : undefined;
    named.push({ name, paths, ...(children?.length ? { children } : {}) });
  }
  return named;
}

/** Optional explicit module config from `.hub/city.json` (either `{ name, paths, children? }[]` or string patterns). */
function customModuleSpecs(repo: string, files: string[]): ModuleSpec[] | undefined {
  const file = join(repo, '.hub', 'city.json');
  if (!existsSync(file)) return undefined;
  try {
    const json = JSON.parse(readFileSync(file, 'utf8')) as { modules?: unknown };
    if (!Array.isArray(json.modules) || json.modules.length === 0) return undefined;
    const named = parseSpecArray(json.modules, files);
    if (named.length) return named;
    const patterns = json.modules.filter((item): item is string => typeof item === 'string');
    if (patterns.length) {
      const roots = new Set<string>();
      for (const raw of patterns) {
        const pat = raw.trim().replace(/^\.\//, '').replace(/\/+$/, '');
        if (!pat) continue;
        if (pat.endsWith('/*')) {
          const base = pat.slice(0, -2);
          for (const sub of childDirs(base, files)) roots.add(sub);
        } else if (files.some((f) => f === pat || f.startsWith(pat + '/'))) {
          roots.add(pat);
        }
      }
      if (roots.size) {
        const sorted = [...roots].sort();
        const labels = moduleLabels(sorted);
        return sorted.map((r) => ({ name: labels.get(r) ?? moduleName(r), paths: [r] }));
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** Optional explicit string patterns from `.hub/city.json` (used by detectModuleRoots). */
function customModuleRoots(repo: string, files: string[]): string[] | undefined {
  const specs = customModuleSpecs(repo, files);
  if (!specs) return undefined;
  return [...new Set(specs.flatMap((s) => s.paths))].sort();
}

/** Immediate subdirectories under `base` that contain at least one file (preferring code files). */
function childDirs(base: string, files: string[]): string[] {
  const prefix = base ? `${base}/` : '';
  const all = new Set<string>();
  const code = new Set<string>();
  for (const f of files) {
    if (prefix && !f.startsWith(prefix)) continue;
    const rest = prefix ? f.slice(prefix.length) : f;
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const seg = rest.slice(0, slash);
    if (seg.startsWith('.')) continue;
    const child = prefix ? `${base}/${seg}` : seg;
    all.add(child);
    if (hasCodeExt(f)) code.add(child);
  }
  return [...(code.size ? code : all)].sort();
}

function filesUnder(dir: string, files: string[]): string[] {
  const prefix = `${dir}/`;
  return files.filter((f) => f.startsWith(prefix));
}

/** Expands a container root into its immediate child modules when it behaves as an architectural layer. */
function expandLayerRoot(root: string, files: string[], forceExpand: boolean): string[] {
  const children = childDirs(root, files);
  if (children.length < 2) return [root];
  const last = root.split('/').at(-1)!.toLowerCase();
  const isContainer = LAYER_CONTAINERS.has(last);
  const subFiles = filesUnder(root, files);
  const codeFiles = subFiles.filter(hasCodeExt);
  const directCode = codeFiles.filter((f) => !f.slice(root.length + 1).includes('/')).length;
  // Don't split a real leaf module whose files live mostly directly inside it.
  if (!forceExpand && directCode > codeFiles.length * 0.5) return [root];
  if (forceExpand || isContainer || codeFiles.length >= 25) return children;
  return [root];
}

export function detectModuleRoots(repo: string, files: string[]): string[] {
  const custom = customModuleRoots(repo, files);
  if (custom) return custom;

  const mono = isMonorepo(repo);
  const roots = new Set<string>();
  if (mono) {
    for (const f of files) {
      const parts = f.split('/');
      if (parts.length < 3) continue;
      if (WORKSPACE_DIRS.has(parts[0]!)) roots.add(`${parts[0]}/${parts[1]}`);
    }
    if (roots.size > 0) return [...roots].sort();
  }

  // PHP / Composer projects: use declared autoload.psr-4 roots so app/, src/Domain/, src/Support/ etc. are all represented.
  const composerFile = join(repo, 'composer.json');
  if (existsSync(composerFile)) {
    try {
      const json = JSON.parse(readFileSync(composerFile, 'utf8')) as { autoload?: { 'psr-4'?: Record<string, string | string[]> } };
      const autoload = json.autoload?.['psr-4'];
      if (autoload && typeof autoload === 'object') {
        const dirs = new Set<string>();
        for (const rawDirs of Object.values(autoload)) {
          for (const d of Array.isArray(rawDirs) ? rawDirs : [rawDirs]) {
            if (typeof d !== 'string') continue;
            const clean = d.replace(/^\.\//, '').replace(/\/+$/, '');
            if (!clean) continue;
            const top = clean.split('/')[0]!.toLowerCase();
            if (IGNORED_TOP.has(top) || clean.startsWith('database/')) continue;
            dirs.add(clean);
          }
        }
        // Drop parent dirs if a more specific child dir is already declared (e.g. both "src" and "src/Domain").
        const specific = [...dirs].filter((d) => ![...dirs].some((o) => o !== d && o.startsWith(d + '/')));
        for (const dir of specific) {
          const under = filesUnder(dir, files).filter(hasCodeExt);
          if (!under.length) continue;
          const expanded = expandLayerRoot(dir, files, true);
          for (const r of expanded) {
            // If a PSR-4 root was just "src" and its children are layers like src/Domain, expand one more level.
            if (dir === 'src' && expanded.length <= 6) {
              for (const sub of expandLayerRoot(r, files, false)) roots.add(sub);
            } else {
              roots.add(r);
            }
          }
        }
        // Also include Laravel/SPA frontend code under resources/js or resources/ts if present.
        for (const fe of ['resources/js', 'resources/ts']) {
          const feCode = filesUnder(fe, files).filter(hasCodeExt);
          if (feCode.length >= 3) {
            for (const sub of expandLayerRoot(fe, files, false)) roots.add(sub);
          }
        }
        if (roots.size > 0) return [...roots].sort();
      }
    } catch {
      // Fall through to generic detection.
    }
  }

  for (const f of files) {
    const parts = f.split('/');
    if (parts.length < 3) continue;
    if (parts[0] === 'src') roots.add(`src/${parts[1]}`);
  }
  // If src/ only has a handful of top-level layer containers (e.g. Domain, Support, App), expand them one level.
  if (roots.size > 0 && roots.size <= 6) {
    const initial = [...roots];
    const hasExpandableLayer = initial.some((r) => {
      const last = r.split('/').at(-1)!.toLowerCase();
      return LAYER_CONTAINERS.has(last) && childDirs(r, files).length >= 2;
    });
    if (hasExpandableLayer) {
      roots.clear();
      for (const r of initial) {
        for (const sub of expandLayerRoot(r, files, false)) roots.add(sub);
      }
      // Also pick up sibling app/ modules if a layered repo splits code between src/ and app/.
      if (filesUnder('app', files).some(hasCodeExt)) {
        for (const sub of expandLayerRoot('app', files, false)) roots.add(sub);
      }
    }
  }

  if (roots.size === 0) {
    for (const f of files) {
      const top = f.split('/')[0]!;
      if (f.includes('/') && !top.startsWith('.') && !IGNORED_TOP.has(top.toLowerCase())) roots.add(top);
    }
  }
  return [...roots].sort();
}

/** Display name of a single module root: its last segment. */
export function moduleName(root: string): string {
  return root.split('/').at(-1)!;
}

/**
 * Unique display label for every root: uses the last segment when unique, or
 * qualifies colliding names with their parent folder (e.g. `Domain/Users` vs `App/Users`).
 */
export function moduleLabels(roots: string[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const r of roots) {
    const base = moduleName(r);
    counts.set(base, (counts.get(base) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  const used = new Set<string>();
  for (const r of roots) {
    const parts = r.split('/');
    let label = parts.at(-1)!;
    if ((counts.get(label) ?? 0) > 1) {
      for (let take = 2; take <= parts.length; take++) {
        const candidate = parts.slice(-take).join('/');
        if (!used.has(candidate)) {
          label = candidate;
          break;
        }
      }
    }
    used.add(label);
    labels.set(r, label);
  }
  return labels;
}

/** Detects modules as `{ name, paths }` specs, honoring named entries in `.hub/city.json` when present. */
export function detectModules(repo: string, files: string[]): ModuleSpec[] {
  const custom = customModuleSpecs(repo, files);
  if (custom) return custom;
  const roots = detectModuleRoots(repo, files);
  const labels = moduleLabels(roots);
  return roots.map((r) => ({ name: labels.get(r) ?? moduleName(r), paths: [r] }));
}

export function fileMatchesPaths(file: string, paths: string[]): boolean {
  return paths.some((p) => file === p || file.startsWith(p + '/'));
}

/**
 * Detects navigable sub-modules inside a building (Plan 3, City Drill-Down):
 *  - honors explicit `spec.children` from `.hub/city.json` v2 when present;
 *  - if `spec.paths` lists multiple directories (e.g. AI-grouped "Frontend"), turns each path into a sub-building;
 *  - if `spec.paths` is a single directory, expands its immediate subdirectories (unwrapping single-child wrapper folders like `src/`), grouping any direct code files under `(raíz)`;
 *  - returns `[]` for leaf buildings (direct files only, no subdirectories with code).
 */
export function detectSubmodules(spec: ModuleSpec, files: string[]): ModuleSpec[] {
  if (spec.children?.length) {
    const valid = spec.children.filter((c) => files.some((f) => fileMatchesPaths(f, c.paths)));
    if (valid.length) return valid;
  }

  const scopedFiles = files.filter((f) => fileMatchesPaths(f, spec.paths));
  if (!scopedFiles.length) return [];

  // Multi-path building (e.g. Frontend = ['resources/js', 'resources/views', 'assets']):
  // split into one sub-building per active directory path when >= 2 paths are directories/groups.
  const dirPaths = spec.paths.filter((p) => scopedFiles.some((f) => f.startsWith(p + '/')));
  if (dirPaths.length >= 2) {
    const labels = moduleLabels(dirPaths);
    const subs: ModuleSpec[] = dirPaths.map((p) => ({ name: labels.get(p) ?? moduleName(p), paths: [p] }));
    const loose = scopedFiles.filter((f) => !dirPaths.some((p) => f.startsWith(p + '/')) && hasCodeExt(f));
    if (loose.length) subs.push({ name: '(raíz)', paths: loose });
    return subs;
  }

  // Single directory path (or only 1 active directory): expand immediate subdirectories.
  const singleDir = dirPaths[0];
  if (!singleDir) return []; // Only individual files → leaf building.

  let base = singleDir;
  let dirs = childDirs(base, scopedFiles);
  let direct = scopedFiles.filter((f) => f.startsWith(base + '/') && !f.slice(base.length + 1).includes('/') && hasCodeExt(f));

  // Unwrap trivial single-folder wrappers (e.g. `packages/core` → `packages/core/src`) up to 3 levels.
  let hops = 0;
  while (dirs.length === 1 && direct.length === 0 && hops < 3) {
    const next = dirs[0]!;
    const nextDirs = childDirs(next, scopedFiles);
    const nextDirect = scopedFiles.filter((f) => f.startsWith(next + '/') && !f.slice(next.length + 1).includes('/') && hasCodeExt(f));
    if (!nextDirs.length) break; // next is a leaf directory; don't unwrap into nothing.
    base = next;
    dirs = nextDirs;
    direct = nextDirect;
    hops++;
  }

  // Leaf check: no subdirectories, or only 1 sub-item total (entering would just mirror the parent).
  if (dirs.length === 0) return [];
  if (dirs.length === 1 && direct.length === 0) return [];

  const labels = moduleLabels(dirs);
  const subs: ModuleSpec[] = dirs.map((d) => ({ name: labels.get(d) ?? moduleName(d), paths: [d] }));
  if (direct.length > 0) subs.push({ name: '(raíz)', paths: direct });
  return subs;
}

export interface ScopeResolution {
  scope: string[];
  breadcrumbs: { module: string; paths: string[] }[];
  current?: ModuleSpec;
  children: ModuleSpec[];
  customized: boolean;
}

/** Walks `scope` (e.g. ['Frontend', 'Componentes']) down the module tree; stops gracefully at the deepest valid ancestor. */
export function resolveScopeNode(rootSpecs: ModuleSpec[], scope: string[], files: string[]): ScopeResolution {
  if (!scope.length) {
    return { scope: [], breadcrumbs: [], children: rootSpecs, customized: false };
  }
  const resolvedScope: string[] = [];
  const breadcrumbs: { module: string; paths: string[] }[] = [];
  let level = rootSpecs;
  let current: ModuleSpec | undefined;

  for (const seg of scope) {
    const match = level.find((m) => m.name === seg) ?? level.find((m) => m.name.toLowerCase() === seg.toLowerCase());
    if (!match) break;
    current = match;
    resolvedScope.push(match.name);
    breadcrumbs.push({ module: match.name, paths: match.paths });
    level = detectSubmodules(match, files);
    if (!level.length) break;
  }

  return {
    scope: resolvedScope,
    breadcrumbs,
    current,
    children: current ? detectSubmodules(current, files) : rootSpecs,
    customized: Boolean(current?.children?.length),
  };
}

export function moduleForSpecPath(specs: ModuleSpec[], path: string): string | undefined {
  let best: { name: string; len: number } | undefined;
  for (const s of specs) {
    for (const p of s.paths) {
      if ((path === p || path.startsWith(p + '/')) && (!best || p.length > best.len)) {
        best = { name: s.name, len: p.length };
      }
    }
  }
  return best?.name;
}

export function rootForPath(roots: string[], path: string): string | undefined {
  return roots.filter((r) => path === r || path.startsWith(r + '/')).sort((a, b) => b.length - a.length)[0];
}

export function moduleForPath(roots: string[], path: string): string | undefined {
  const root = rootForPath(roots, path);
  return root ? (moduleLabels(roots).get(root) ?? moduleName(root)) : undefined;
}

/** Workspace package names ("@hub/shared") → module root, to resolve bare imports. */
export function packageNames(repo: string, roots: string[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const root of roots) {
    const pkg = join(repo, root, 'package.json');
    if (!existsSync(pkg)) continue;
    try {
      const name = JSON.parse(readFileSync(pkg, 'utf8')).name;
      if (typeof name === 'string') names.set(name, root);
    } catch {
      // Broken package.json: the module still exists, it just can't be imported by name.
    }
  }
  return names;
}
