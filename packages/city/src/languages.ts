import { basename, extname } from 'node:path';
import type { LanguageSlice } from '@hub/shared';

export interface LanguageMeta {
  name: string;
  /** GitHub Linguist palette hex color. */
  color: string;
}

const BY_EXT: Record<string, LanguageMeta> = {
  '.ts': { name: 'TypeScript', color: '#3178C6' },
  '.tsx': { name: 'TypeScript', color: '#3178C6' },
  '.mts': { name: 'TypeScript', color: '#3178C6' },
  '.cts': { name: 'TypeScript', color: '#3178C6' },
  '.js': { name: 'JavaScript', color: '#F1E05A' },
  '.jsx': { name: 'JavaScript', color: '#F1E05A' },
  '.mjs': { name: 'JavaScript', color: '#F1E05A' },
  '.cjs': { name: 'JavaScript', color: '#F1E05A' },
  '.php': { name: 'PHP', color: '#4F5D95' },
  '.phtml': { name: 'PHP', color: '#4F5D95' },
  '.rs': { name: 'Rust', color: '#DEA584' },
  '.py': { name: 'Python', color: '#3572A5' },
  '.go': { name: 'Go', color: '#00ADD8' },
  '.java': { name: 'Java', color: '#B07219' },
  '.kt': { name: 'Kotlin', color: '#A97BFF' },
  '.kts': { name: 'Kotlin', color: '#A97BFF' },
  '.swift': { name: 'Swift', color: '#F05138' },
  '.rb': { name: 'Ruby', color: '#701516' },
  '.cs': { name: 'C#', color: '#178600' },
  '.c': { name: 'C', color: '#555555' },
  '.h': { name: 'C', color: '#555555' },
  '.cc': { name: 'C++', color: '#F34B7D' },
  '.cpp': { name: 'C++', color: '#F34B7D' },
  '.hpp': { name: 'C++', color: '#F34B7D' },
  '.vue': { name: 'Vue', color: '#41B883' },
  '.svelte': { name: 'Svelte', color: '#FF3E00' },
  '.astro': { name: 'Astro', color: '#FF5A03' },
  '.css': { name: 'CSS', color: '#663399' },
  '.scss': { name: 'SCSS', color: '#C6538C' },
  '.sass': { name: 'SCSS', color: '#C6538C' },
  '.less': { name: 'Less', color: '#1D365D' },
  '.html': { name: 'HTML', color: '#E34C26' },
  '.htm': { name: 'HTML', color: '#E34C26' },
  '.twig': { name: 'Twig', color: '#C1D026' },
  '.sql': { name: 'SQL', color: '#E38C00' },
  '.sh': { name: 'Shell', color: '#89E051' },
  '.bash': { name: 'Shell', color: '#89E051' },
  '.zsh': { name: 'Shell', color: '#89E051' },
  '.dart': { name: 'Dart', color: '#00B4AB' },
  '.scala': { name: 'Scala', color: '#C22D40' },
  '.ex': { name: 'Elixir', color: '#6E4A7E' },
  '.exs': { name: 'Elixir', color: '#6E4A7E' },
  '.erl': { name: 'Erlang', color: '#B83998' },
  '.clj': { name: 'Clojure', color: '#DB5855' },
  '.lua': { name: 'Lua', color: '#000080' },
};

const COLOR_BY_NAME = new Map<string, string>(
  Object.values(BY_EXT).map((m) => [m.name, m.color]),
);
COLOR_BY_NAME.set('Blade', '#F7523F');
COLOR_BY_NAME.set('Otros', '#8B8075');

/** Identifies the GitHub-style language & color for a tracked source file path. */
export function languageOf(filePath: string): LanguageMeta | undefined {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.blade.php')) return { name: 'Blade', color: '#F7523F' };
  const ext = extname(lower);
  return BY_EXT[ext];
}

const TEST_PATH_RE = /(?:^|\/)(?:__tests__|tests?|specs?)\//i;
const TEST_FILE_RE = /(?:\.(?:test|spec)\.[^./]+|_test\.[^./]+|Test(?:Case)?\.php|Tests?\.(?:java|kt|cs|swift|ts|js))$/i;

/** True when a source file is a unit/integration/e2e test file. */
export function isTestFile(filePath: string): boolean {
  return TEST_PATH_RE.test(filePath) || TEST_FILE_RE.test(basename(filePath));
}

/**
 * Aggregates LOC by language into sorted GitHub-style slices (percentages summing cleanly).
 * Tail languages below 1.2% beyond the top 6 collapse into "Otros".
 */
export function summarizeLanguages(counts: Map<string, number>, maxNamed = 6): LanguageSlice[] {
  let total = 0;
  for (const loc of counts.values()) {
    if (loc > 0) total += loc;
  }
  if (total <= 0) return [];

  const sorted = [...counts.entries()]
    .filter(([, loc]) => loc > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  const primary: [string, number][] = [];
  let otherLoc = 0;
  for (const [name, loc] of sorted) {
    const pct = (loc / total) * 100;
    if (primary.length < maxNamed && (primary.length < 3 || pct >= 1.2)) {
      primary.push([name, loc]);
    } else {
      otherLoc += loc;
    }
  }
  if (otherLoc > 0) primary.push(['Otros', otherLoc]);

  return primary.map(([name, loc]) => ({
    name,
    color: COLOR_BY_NAME.get(name) ?? '#8B8075',
    loc,
    pct: Math.round((loc / total) * 1000) / 10,
  }));
}
