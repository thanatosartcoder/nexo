import { posix } from 'node:path';
import type { Psr4Entry } from './modules';

export interface FileResolveContext {
  /** All repo-relative files. */
  files: Set<string>;
  /** Workspace package name → package root (from packageNames). */
  packages: Map<string, string>;
  psr4: Psr4Entry[];
}

// Paths inside the repo come from git: always `/`, also on Windows.
const { dirname, join, normalize } = posix;

const JS_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro'];

/** First existing file for a base path: as is, with a code extension, or as a folder index. */
function pick(base: string, files: Set<string>, exts = JS_EXTS, indexNames = ['index']): string | undefined {
  const clean = normalize(base).replace(/^\.\//, '');
  if (files.has(clean)) return clean;
  const noExt = clean.replace(/\.(m|c)?jsx?$/, '');
  for (const e of exts) if (files.has(noExt + e)) return noExt + e;
  for (const n of indexNames) for (const e of exts) if (files.has(`${clean}/${n}${e}`)) return `${clean}/${n}${e}`;
  return undefined;
}

/** Resolves an import specifier to the concrete repo file it loads (undefined: external or not found). */
export function resolveImportFile(from: string, spec: string, ctx: FileResolveContext): string | undefined {
  const { files } = ctx;
  if (from.endsWith('.php') || spec.includes('\\')) {
    const clean = spec.replace(/^\\+/, '');
    for (const e of ctx.psr4) {
      if (clean.toLowerCase().startsWith(e.prefix.toLowerCase())) {
        const hit = pick(`${e.dir}/${clean.slice(e.prefix.length).replaceAll('\\', '/')}`, files, ['.php'], []);
        if (hit) return hit;
      }
    }
    return pick(clean.replaceAll('\\', '/'), files, ['.php'], []);
  }
  if (from.endsWith('.py')) {
    const py = (p: string) => pick(p, files, ['.py'], ['__init__']);
    if (spec.startsWith('.')) {
      const dots = spec.match(/^\.+/)![0].length;
      let dir = dirname(from);
      for (let i = 1; i < dots; i++) dir = dirname(dir);
      const rest = spec.slice(dots).replace(/\./g, '/');
      return py(rest ? join(dir, rest) : dir);
    }
    const asPath = spec.replace(/\./g, '/');
    return py(asPath) ?? py(`src/${asPath}`);
  }
  if (spec.startsWith('.')) return pick(join(dirname(from), spec), files);
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
  const root = ctx.packages.get(name);
  if (root) {
    const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
    return sub ? (pick(`${root}/src/${sub}`, files) ?? pick(`${root}/${sub}`, files)) : (pick(`${root}/src`, files) ?? pick(root, files));
  }
  if (/^[@~]\//.test(spec)) return pick(spec.replace(/^[@~]\//, 'src/'), files);
  return pick(spec, files);
}
