import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { detectSubmodules, fileMatchesPaths, type ModuleSpec } from './modules';

const CODE_EXTS = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.kts', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp', '.cs',
  '.php', '.scala', '.dart', '.ex', '.exs', '.erl', '.clj', '.lua', '.sh', '.sql', '.css', '.scss', '.html',
]);
const SKIP_TOP = new Set(['vendor', 'node_modules', 'storage', 'bootstrap', 'public', 'dist', 'build', 'target', 'coverage', '.git', '.hub', '.turbo', '.next']);

/**
 * Builds a compact directory tree summary (depths 1–3, code file counts only,
 * plus composer.json/package.json metadata) so an inexpensive model can group
 * the repo into clean business modules in a couple thousand tokens.
 */
export function summarizeRepoTree(repo: string, files: string[], maxDirs = 140): string {
  const counts = new Map<string, number>();
  const direct = new Map<string, number>();
  for (const f of files) {
    if (!CODE_EXTS.has(extname(f).toLowerCase())) continue;
    const parts = f.split('/');
    if (parts.length < 2) continue;
    const top = parts[0]!;
    if (top.startsWith('.') || SKIP_TOP.has(top.toLowerCase())) continue;
    const maxDepth = Math.min(3, parts.length - 1);
    for (let d = 1; d <= maxDepth; d++) {
      const dir = parts.slice(0, d).join('/');
      counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
    const parent = parts.slice(0, maxDepth).join('/');
    direct.set(parent, (direct.get(parent) ?? 0) + 1);
  }

  // Keep the most informative directories (prefer deeper folders with multiple files, cap total lines).
  const ranked = [...counts.entries()]
    .sort((a, b) => {
      const depthA = a[0].split('/').length;
      const depthB = b[0].split('/').length;
      // Put depth 1 & 2 first, then top depth-3 folders by file count.
      if (depthA <= 2 && depthB > 2) return -1;
      if (depthB <= 2 && depthA > 2) return 1;
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    })
    .slice(0, maxDirs)
    .sort((a, b) => a[0].localeCompare(b[0]));

  const lines: string[] = [];
  const composer = join(repo, 'composer.json');
  if (existsSync(composer)) {
    try {
      const json = JSON.parse(readFileSync(composer, 'utf8')) as { name?: string; autoload?: { 'psr-4'?: Record<string, unknown> } };
      lines.push(`composer.json: name=${json.name ?? '—'}, psr-4=${JSON.stringify(json.autoload?.['psr-4'] ?? {})}`);
    } catch {
      // Ignore malformed composer.json.
    }
  }
  const pkg = join(repo, 'package.json');
  if (existsSync(pkg)) {
    try {
      const json = JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string; workspaces?: unknown };
      lines.push(`package.json: name=${json.name ?? '—'}${json.workspaces ? `, workspaces=${JSON.stringify(json.workspaces)}` : ''}`);
    } catch {
      // Ignore malformed package.json.
    }
  }
  lines.push('Carpetas con código (ruta: archivos):');
  for (const [dir, n] of ranked) {
    lines.push(`- ${dir}: ${n}`);
  }
  return lines.join('\n');
}

export const CITY_ORGANIZE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['modules'],
  properties: {
    modules: {
      type: 'array',
      minItems: 1,
      maxItems: 30,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'paths'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 32 },
          paths: {
            type: 'array',
            minItems: 1,
            items: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  },
};

export function organizeCityPrompt(treeSummary: string): string {
  return [
    'Eres un arquitecto de software organizando un mapa visual de módulos (edificios) para este repositorio.',
    'A partir del árbol de carpetas, devuelve SOLO un JSON con `{ "modules": [{ "name": "...", "paths": ["..."] }] }`.',
    'Reglas:',
    '- Crea entre 6 y 24 módulos bien equilibrados (o menos si el repo es pequeño). No dejes todo colapsado en 3–4 torres gigantes ni crees 50 micro-módulos.',
    '- Agrupa carpetas relacionadas del mismo dominio funcional en un mismo módulo cuando tenga sentido (por ejemplo Domain/Facturas + Http/Facturas → "Facturas"), o separa dominios grandes en sus submódulos reales.',
    '- Cada ruta en `paths` DEBE existir exactamente en el árbol dado (prefijo de carpeta relativo al repo, sin glob ni barra final).',
    '- Nombres cortos, claros y únicos (1–3 palabras, máx. 28 caracteres), sin prefijos redundantes como "src/".',
    '- Omite carpetas de tests, vendor, node_modules, storage o migraciones, salvo que el repo solo tenga eso.',
    '',
    treeSummary,
  ].join('\n');
}

function extractJsonObject(raw: unknown): Record<string, unknown> | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string') return undefined;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const text = fenced ? fenced[1]! : raw;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Validates and cleans the AI output against actual files in the repo. */
export function parseOrganizedCity(output: unknown, files: string[]): ModuleSpec[] | undefined {
  const obj = extractJsonObject(output);
  if (!obj || !Array.isArray(obj.modules)) return undefined;
  const usedNames = new Set<string>();
  const out: ModuleSpec[] = [];
  for (const item of obj.modules) {
    if (!item || typeof item !== 'object') continue;
    const rawName = typeof (item as { name?: unknown }).name === 'string' ? (item as { name: string }).name.trim().slice(0, 32) : '';
    const rawPaths = Array.isArray((item as { paths?: unknown }).paths) ? ((item as { paths: unknown[] }).paths) : [];
    if (!rawName || !rawPaths.length) continue;
    const paths = [
      ...new Set(
        rawPaths
          .filter((p): p is string => typeof p === 'string')
          .map((p) => p.trim().replace(/^\.\//, '').replace(/\/+$/, ''))
          .filter((p) => p && files.some((f) => f === p || f.startsWith(p + '/'))),
      ),
    ];
    if (!paths.length) continue;
    let name = rawName;
    if (usedNames.has(name.toLowerCase())) {
      let n = 2;
      while (usedNames.has(`${rawName} ${n}`.toLowerCase())) n++;
      name = `${rawName} ${n}`;
    }
    usedNames.add(name.toLowerCase());
    out.push({ name, paths });
  }
  return out.length >= 1 ? out : undefined;
}

/** Persists the AI-organized (or user-edited) module map into `.hub/city.json` (version 2 supports nested children). */
export function saveCityConfig(repo: string, modules: ModuleSpec[], generatedBy?: string): string {
  const dir = join(repo, '.hub');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'city.json');
  const tmp = join(dir, '.city.json.tmp');
  const hasChildren = modules.some((m) => hasNestedChildren(m));
  const payload = {
    version: hasChildren ? 2 : 1,
    ...(generatedBy ? { generatedBy } : {}),
    modules,
  };
  writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n');
  renameSync(tmp, file);
  return file;
}

function hasNestedChildren(m: ModuleSpec): boolean {
  return Boolean(m.children?.length && (m.children.length > 0 || m.children.some(hasNestedChildren)));
}

function cloneTree(specs: ModuleSpec[]): ModuleSpec[] {
  return specs.map((m) => ({
    name: m.name,
    paths: [...m.paths],
    ...(m.children?.length ? { children: cloneTree(m.children) } : {}),
  }));
}

/**
 * Updates (or resets when `children` is undefined) the `children` of the module
 * at `scope` inside `.hub/city.json` v2 without disturbing any other branch.
 */
export function saveSubCityConfig(
  repo: string,
  rootModules: ModuleSpec[],
  scope: string[],
  files: string[],
  children: ModuleSpec[] | undefined,
  generatedBy?: string,
): string {
  if (!scope.length) {
    return saveCityConfig(repo, children ?? rootModules, generatedBy);
  }
  const tree = cloneTree(rootModules);
  let level = tree;
  let target: ModuleSpec | undefined;

  for (let i = 0; i < scope.length; i++) {
    const seg = scope[i]!;
    const match = level.find((m) => m.name === seg) ?? level.find((m) => m.name.toLowerCase() === seg.toLowerCase());
    if (!match) {
      throw new Error(`No encuentro el módulo «${seg}» en la jerarquía de la ciudad.`);
    }
    target = match;
    if (i < scope.length - 1) {
      if (!match.children?.length) {
        // Materialize automatic intermediate level so deeper customization can attach cleanly.
        match.children = detectSubmodules(match, files);
      }
      level = match.children;
    }
  }

  if (!target) throw new Error('Ámbito de edificio no válido.');
  if (children?.length) {
    target.children = children;
  } else {
    delete target.children;
  }
  return saveCityConfig(repo, tree, generatedBy);
}

/**
 * Builds a compact directory tree summary strictly inside `scopePaths` (up to 3
 * relative levels deep) so an inexpensive model can organize a building's interior.
 */
export function summarizeSubtree(scopeName: string, scopePaths: string[], files: string[], maxDirs = 120): string {
  const scoped = files.filter((f) => fileMatchesPaths(f, scopePaths) && CODE_EXTS.has(extname(f).toLowerCase()));
  const counts = new Map<string, number>();

  for (const f of scoped) {
    const base = scopePaths
      .filter((p) => f === p || f.startsWith(p + '/'))
      .sort((a, b) => b.length - a.length)[0];
    if (!base) continue;
    counts.set(base, (counts.get(base) ?? 0) + 1);
    if (!f.startsWith(base + '/')) continue;
    const rel = f.slice(base.length + 1).split('/');
    const maxRelDepth = Math.min(3, rel.length - 1);
    for (let d = 1; d <= maxRelDepth; d++) {
      const dir = `${base}/${rel.slice(0, d).join('/')}`;
      counts.set(dir, (counts.get(dir) ?? 0) + 1);
    }
  }

  const ranked = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxDirs)
    .sort((a, b) => a[0].localeCompare(b[0]));

  const lines = [
    `Edificio / módulo a organizar por dentro: ${scopeName}`,
    `Rutas que cubre: ${scopePaths.join(', ')}`,
    'Subcarpetas con código (ruta relativa al repo: archivos):',
  ];
  for (const [dir, n] of ranked) {
    lines.push(`- ${dir}: ${n}`);
  }
  return lines.join('\n');
}

export function organizeSubCityPrompt(scopeName: string, subtreeSummary: string): string {
  return [
    `Eres un arquitecto de software organizando el interior del módulo "${scopeName}" en sub-edificios claros y navegables.`,
    'A partir de las subcarpetas dadas, devuelve SOLO un JSON con `{ "modules": [{ "name": "...", "paths": ["..."] }] }`.',
    'Reglas:',
    '- Crea entre 2 y 16 sub-módulos bien equilibrados dentro de este edificio.',
    '- Agrupa carpetas relacionadas (por ejemplo vistas + estilos + componentes de una misma área, o capas de un mismo sub-dominio) cuando tenga sentido.',
    '- Cada ruta en `paths` DEBE pertenecer a las rutas dadas en el listado (prefijo exacto relativo al repo, sin glob ni barra final).',
    '- Nombres cortos, claros y únicos (1–3 palabras, máx. 28 caracteres), sin repetir el nombre del módulo padre.',
    '',
    subtreeSummary,
  ].join('\n');
}
