import type { BuildingFileStat, ExternalDep, LanguageSlice } from '@hub/shared';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, posix } from 'node:path';
import { promisify } from 'node:util';
import { isTestFile, languageOf, summarizeLanguages } from './languages';
import { docOf, symbolsOf } from './symbols';
import { moduleLabels, moduleName, packageNames, psr4Prefixes, rootForPath, type ModuleSpec, type Psr4Entry } from './modules';

const run = promisify(execFile);

/** Source files whose lines count as code. */
const CODE_EXT = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs',
  '.php', '.phtml', '.twig', '.scala', '.dart', '.ex', '.exs', '.erl', '.clj', '.lua', '.sh', '.bash', '.zsh',
  '.sql', '.css', '.scss', '.sass', '.less', '.html', '.htm',
]);
const IMPORT_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro', '.py', '.php']);
const MAX_BYTES = 1_000_000;

export const isCode = (f: string) => CODE_EXT.has(extname(f).toLowerCase());

/** Lines that are neither blank nor a comment-only line: close to tokei's "code" count. */
export function countCode(text: string): number {
  let n = 0;
  let block = false;
  for (const raw of text.split('\n')) {
    const l = raw.trim();
    if (!l) continue;
    if (block) {
      if (l.includes('*/')) block = false;
      continue;
    }
    if (l.startsWith('/*')) {
      if (!l.includes('*/')) block = true;
      continue;
    }
    if (l.startsWith('//') || l.startsWith('#') || l.startsWith('*') || l.startsWith('--') || l.startsWith('<!--')) continue;
    n++;
  }
  return n;
}

/** tokei when it is installed (SPEC §10.1); otherwise our own counter. */
export async function tokeiLoc(repo: string): Promise<Map<string, number> | undefined> {
  try {
    const { stdout } = await run('tokei', ['--output', 'json', '.'], { cwd: repo, maxBuffer: 64 * 1024 * 1024 });
    const json = JSON.parse(stdout) as Record<string, { reports?: { name: string; stats: { code: number } }[] }>;
    const out = new Map<string, number>();
    for (const lang of Object.values(json)) {
      for (const r of lang.reports ?? []) out.set(posix.normalize(process.platform === 'win32' ? r.name.replaceAll('\\', '/') : r.name).replace(/^\.\//, ''), r.stats.code);
    }
    return out;
  } catch {
    return undefined;
  }
}

export interface FileFacts {
  loc: number;
  imports: string[];
  /** Names the file defines (Fase 17). */
  symbols: string[];
  /** First descriptive comment (Fase 17). */
  doc?: string;
  /** `size:mtime`, used by the code index to skip unchanged files. */
  stamp: string;
}

const cache = new Map<string, { key: string; facts: FileFacts; importsRead: boolean }>();

const JS_IMPORT = /(?:^|[\s;])(?:import|export)\s[^'"`]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;(])import\s*['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/gm;
const PY_IMPORT = /^\s*(?:from\s+(\.+[\w.]*|[\w.]+)\s+import|import\s+([\w.]+))/gm;
const PHP_USE = /^\s*use\s+(?:(?:function|const)\s+)?\\?([A-Za-z_][\w\\]*)(?:\s*\{\s*([^}]+)\}|(?:\s+as\s+[A-Za-z_]\w*)?)\s*;/gm;

export function importsOf(file: string, text: string): string[] {
  const out: string[] = [];
  const ext = extname(file).toLowerCase();
  if (ext === '.php') {
    PHP_USE.lastIndex = 0;
    for (let m = PHP_USE.exec(text); m; m = PHP_USE.exec(text)) {
      const base = m[1]!;
      const group = m[2];
      if (group) {
        const prefix = base.endsWith('\\') ? base : `${base}\\`;
        for (const item of group.split(',')) {
          const clean = item.trim().replace(/^(?:function|const)\s+/, '').replace(/\s+as\s+\w+$/, '').trim();
          if (clean) out.push(`${prefix}${clean}`);
        }
      } else if (base.includes('\\')) {
        out.push(base);
      }
    }
    return out;
  }
  const re = ext === '.py' ? PY_IMPORT : JS_IMPORT;
  re.lastIndex = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (spec) out.push(spec);
  }
  return out;
}

/** LOC and imports per file, cached by size and mtime so recalculating after a save is cheap. */
export async function fileFacts(repo: string, file: string, wantImports: boolean): Promise<FileFacts | undefined> {
  if (!isCode(file)) return undefined;
  const abs = join(repo, file);
  let s;
  try {
    s = await stat(abs);
  } catch {
    return undefined; // listed by git but deleted on disk
  }
  if (!s.isFile() || s.size > MAX_BYTES) return undefined;
  const key = `${s.size}:${s.mtimeMs}`;
  const hit = cache.get(abs);
  if (hit?.key === key && (hit.importsRead || !wantImports)) return hit.facts;
  const text = await readFile(abs, 'utf8');
  const facts: FileFacts = {
    loc: countCode(text),
    imports: wantImports && IMPORT_EXT.has(extname(file)) ? importsOf(file, text) : [],
    symbols: symbolsOf(file, text),
    doc: docOf(file, text),
    stamp: key,
  };
  cache.set(abs, { key, facts, importsRead: wantImports });
  return facts;
}

function rootForPathCaseInsensitive(roots: string[], path: string): string | undefined {
  const exact = rootForPath(roots, path);
  if (exact) return exact;
  const lower = path.toLowerCase();
  return roots
    .filter((r) => {
      const rl = r.toLowerCase();
      return lower === rl || lower.startsWith(rl + '/');
    })
    .sort((a, b) => b.length - a.length)[0];
}

/** Resolves an import specifier to the module root it lands in (or undefined: external package). */
export function resolveImport(
  from: string,
  spec: string,
  roots: string[],
  names: Map<string, string>,
  psr4: Psr4Entry[] = [],
): string | undefined {
  if (extname(from).toLowerCase() === '.php' || spec.includes('\\')) {
    const clean = spec.replace(/^\\+/, '');
    const lower = clean.toLowerCase();
    for (const entry of psr4) {
      if (lower.startsWith(entry.prefix.toLowerCase())) {
        const rest = clean.slice(entry.prefix.length).replaceAll('\\', '/');
        const hit = rootForPathCaseInsensitive(roots, `${entry.dir}/${rest}`);
        if (hit) return hit;
      }
    }
    const asPath = clean.replaceAll('\\', '/');
    return rootForPathCaseInsensitive(roots, asPath) ?? rootForPathCaseInsensitive(roots, `src/${asPath}`);
  }
  if (spec.startsWith('.')) {
    if (extname(from) === '.py') {
      const dots = spec.match(/^\.+/)![0].length;
      let dir = posix.dirname(from);
      for (let i = 1; i < dots; i++) dir = posix.dirname(dir);
      return rootForPath(roots, posix.normalize(posix.join(dir, spec.slice(dots).replace(/\./g, '/'))));
    }
    return rootForPath(roots, posix.normalize(posix.join(posix.dirname(from), spec)));
  }
  // "@scope/name/sub" or "name/sub" → package name.
  const parts = spec.split('/');
  const pkg = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  const byName = names.get(pkg);
  if (byName) return byName;
  // Python absolute imports and TS path aliases written as repo paths ("src/usuarios/x").
  const asPath = spec.replace(/^[@~]\//, 'src/');
  return rootForPath(roots, extname(from) === '.py' ? asPath.replace(/\./g, '/') : asPath);
}

export interface ModuleStats {
  /** Module identifier (display name for ModuleSpec, or root path for legacy string[] calls). */
  root: string;
  /** Optional explicit display label (set when analyzed from ModuleSpec[]). */
  label?: string;
  /** Repo-relative prefixes belonging to this module. */
  paths?: string[];
  /** Largest / hottest source files in this module (up to 20). */
  topFiles?: BuildingFileStat[];
  /** Cross-boundary imports when viewing a sub-city inside a parent module. */
  externalDeps?: ExternalDep[];
  /** True when this module contains navigable sub-modules. */
  hasChildren?: boolean;
  /** Number of immediate sub-modules inside this module. */
  childCount?: number;
  /** Language breakdown for this module (GitHub-style). */
  languages?: LanguageSlice[];
  /** Number of test/spec files inside this module. */
  testFiles?: number;
  /** Number of non-test source files inside this module. */
  codeFiles?: number;
  files: number;
  loc: number;
  churn: number;
}

export interface Dependency {
  from: string;
  to: string;
  /** Number of import statements. */
  weight: number;
}

const TOP_FILES_CAP = 20;

export async function analyze(
  repo: string,
  input: string[] | ModuleSpec[],
  files: string[],
  churn: Map<string, number>,
  externalModules?: ModuleSpec[],
): Promise<{ stats: ModuleStats[]; deps: Dependency[]; languages: LanguageSlice[]; locSource: 'tokei' | 'hub' }> {
  const isSpecs = input.length > 0 && typeof input[0] !== 'string';
  const specs: ModuleSpec[] = isSpecs
    ? (input as ModuleSpec[])
    : (() => {
        const roots = input as string[];
        const labels = moduleLabels(roots);
        return roots.map((r) => ({ name: labels.get(r) ?? moduleName(r), paths: [r] }));
      })();
  const allPaths = [...new Set(specs.flatMap((s) => s.paths))];
  const pathToModule = new Map<string, string>();
  for (const s of specs) {
    for (const p of s.paths) pathToModule.set(p, isSpecs ? s.name : p);
  }

  // Optional external modules (top-level siblings outside the current drill-down scope) for cross-boundary deps.
  const extPaths: string[] = [];
  const extPathToModule = new Map<string, string>();
  if (externalModules?.length) {
    for (const m of externalModules) {
      for (const p of m.paths) {
        extPaths.push(p);
        extPathToModule.set(p, m.name);
      }
    }
  }
  const uniqueExtPaths = [...new Set(extPaths)];

  const tokei = await tokeiLoc(repo);
  const names = packageNames(repo, [...new Set([...allPaths, ...uniqueExtPaths])]);
  const psr4 = psr4Prefixes(repo);
  const stats = new Map<string, ModuleStats>(
    specs.map((s) => {
      const id = isSpecs ? s.name : s.paths[0]!;
      return [id, { root: id, ...(isSpecs ? { label: s.name } : {}), paths: s.paths, files: 0, loc: 0, churn: 0, testFiles: 0, codeFiles: 0 }];
    }),
  );
  const fileStats = new Map<string, BuildingFileStat[]>();
  const modLangs = new Map<string, Map<string, number>>();
  const totalLangs = new Map<string, number>();
  const edges = new Map<string, number>();
  const extDeps = new Map<string, Map<string, number>>(); // modId -> `${dir}\n${extMod}` -> weight

  const bumpExt = (modId: string, direction: 'in' | 'out', extMod: string) => {
    let m = extDeps.get(modId);
    if (!m) {
      m = new Map();
      extDeps.set(modId, m);
    }
    const k = `${direction}\n${extMod}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  };

  for (const f of files) {
    const matchedPath = rootForPath(allPaths, f);
    if (matchedPath) {
      const modId = pathToModule.get(matchedPath);
      if (!modId) continue;
      const s = stats.get(modId)!;
      s.files++;
      const fileChurn = churn.get(f) ?? 0;
      s.churn += fileChurn;
      const facts = await fileFacts(repo, f, true);
      if (!facts) continue;
      const loc = tokei?.get(f) ?? facts.loc;
      s.loc += loc;
      if (isTestFile(f)) s.testFiles = (s.testFiles ?? 0) + 1;
      else s.codeFiles = (s.codeFiles ?? 0) + 1;
      const lang = languageOf(f);
      if (lang && loc > 0) {
        let lm = modLangs.get(modId);
        if (!lm) {
          lm = new Map();
          modLangs.set(modId, lm);
        }
        lm.set(lang.name, (lm.get(lang.name) ?? 0) + loc);
        totalLangs.set(lang.name, (totalLangs.get(lang.name) ?? 0) + loc);
      }
      let list = fileStats.get(modId);
      if (!list) {
        list = [];
        fileStats.set(modId, list);
      }
      list.push({ path: f, loc, churn30d: fileChurn });
      for (const spec of facts.imports) {
        const targetPath = resolveImport(f, spec, allPaths, names, psr4);
        const target = targetPath ? pathToModule.get(targetPath) : undefined;
        if (target) {
          if (target !== modId) {
            const k = `${modId}\n${target}`;
            edges.set(k, (edges.get(k) ?? 0) + 1);
          }
        } else if (uniqueExtPaths.length) {
          const extPath = resolveImport(f, spec, uniqueExtPaths, names, psr4);
          const extMod = extPath ? extPathToModule.get(extPath) : undefined;
          if (extMod) bumpExt(modId, 'out', extMod);
        }
      }
    } else if (uniqueExtPaths.length) {
      // External file importing one of our sub-modules → incoming external dependency.
      const extFromPath = rootForPath(uniqueExtPaths, f);
      const extFrom = extFromPath ? extPathToModule.get(extFromPath) : undefined;
      if (!extFrom) continue;
      const facts = await fileFacts(repo, f, true);
      if (!facts?.imports.length) continue;
      for (const spec of facts.imports) {
        const targetPath = resolveImport(f, spec, allPaths, names, psr4);
        const target = targetPath ? pathToModule.get(targetPath) : undefined;
        if (target) bumpExt(target, 'in', extFrom);
      }
    }
  }

  for (const [modId, s] of stats) {
    const list = fileStats.get(modId);
    if (list?.length) {
      s.topFiles = list
        .sort((a, b) => b.loc - a.loc || b.churn30d - a.churn30d || a.path.localeCompare(b.path))
        .slice(0, TOP_FILES_CAP);
    }
    const em = extDeps.get(modId);
    if (em?.size) {
      s.externalDeps = [...em.entries()]
        .map(([k, weight]) => {
          const [direction, module] = k.split('\n') as ['in' | 'out', string];
          return { module, direction, weight };
        })
        .sort((a, b) => b.weight - a.weight || a.module.localeCompare(b.module))
        .slice(0, 12);
    }
    const lm = modLangs.get(modId);
    if (lm?.size) s.languages = summarizeLanguages(lm);
  }

  const deps = [...edges].map(([k, weight]) => {
    const [from, to] = k.split('\n') as [string, string];
    return { from, to, weight };
  });
  return { stats: [...stats.values()], deps, languages: summarizeLanguages(totalLangs), locSource: tokei ? 'tokei' : 'hub' };
}
