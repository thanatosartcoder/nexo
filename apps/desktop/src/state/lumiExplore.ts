import type { Building, LanguageSlice } from '@hub/shared';
import type { UiText } from './uiText';

export const SEEN_REPOS_KEY = 'nexo.lumi.seenRepos';
export const SEEN_REPOS_MAX = 50;
/** Total length of the reveal; the store clears `exploring` a little after it. */
export const REVEAL_MS = 3500;

const browser = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

/** Repos Lumi already explored; `null` when the key does not exist yet (first run) or storage is unusable. */
export function readSeenRepos(storage?: Pick<Storage, 'getItem'>): string[] | null {
  try {
    // Inside the try: reading `localStorage` itself can throw when storage is blocked.
    const raw = (storage ?? browser())?.getItem(SEEN_REPOS_KEY);
    if (raw == null) return null;
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
  } catch {
    return null;
  }
}

function write(paths: string[], storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? browser())?.setItem(SEEN_REPOS_KEY, JSON.stringify(paths.slice(-SEEN_REPOS_MAX)));
  } catch {
    /* private mode: not remembered */
  }
}

export function markRepoSeen(path: string, storage?: Pick<Storage, 'getItem' | 'setItem'>): void {
  write([...(readSeenRepos(storage) ?? []).filter((p) => p !== path), path], storage);
}

/** First run: every repo already known counts as seen. Writes only when the key does not exist. */
export function seedSeenRepos(paths: string[], storage?: Pick<Storage, 'getItem' | 'setItem'>): void {
  if (readSeenRepos(storage) === null) write(paths, storage);
}

interface ExploreInput {
  projectName: string;
  buildings: Building[];
  repoLanguages?: LanguageSlice[];
  detectedTestCommand?: string;
}

/** Size of a building for ordering: its (log-LOC) base height, always present. */
export const buildingSize = (b: Building): number => b.baseHeight;

/** Two to four bubbles: what Lumi found in the repo. */
export function exploreBubbles(s: ExploreInput): UiText[] {
  const out: UiText[] = [{ key: 'lumi.explore.modules', params: { n: s.buildings.length, name: s.projectName } }];
  if (s.buildings.length > 1) {
    const big = s.buildings.reduce((m, x) => (buildingSize(x) > buildingSize(m) ? x : m));
    out.push({ key: 'lumi.explore.biggest', params: { module: big.module } });
  }
  const top = s.repoLanguages?.reduce((m, x) => (x.pct > m.pct ? x : m));
  if (top) out.push({ key: 'lumi.explore.language', params: { lang: top.name } });
  out.push({ key: s.detectedTestCommand ? 'lumi.explore.tests' : 'lumi.explore.noTests' });
  return out;
}

/** Delay in ms for the building at `index` when the buildings are ordered by size, smallest first. */
export function buildingRevealDelay(index: number, count: number, totalMs = REVEAL_MS): number {
  if (count <= 1) return 0;
  // Leaves room for each rise (about a quarter of the total) so the last one ends inside `totalMs`.
  return Math.round((index / (count - 1)) * totalMs * 0.75);
}
