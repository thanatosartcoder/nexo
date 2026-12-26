const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const PATH = /(?:^|[\s(`'"])((?:[\w.@-]+\/)+[\w.@-]+)/g;

/** Building a new task is about (Fase 17): explicit "Módulo:"/"Module:" line (es/en desktop), then file paths, then a single building name. */
export function inferTaskModule(text: string, modules: string[], moduleFor: (path: string) => string | undefined): string | undefined {
  const line = /^(?:Módulo|Module):\s*([^\n/]+)/m.exec(text)?.[1]?.trim();
  if (line) {
    const hit = modules.find((m) => fold(m) === fold(line));
    if (hit) return hit;
  }
  const counts = new Map<string, number>();
  for (const m of text.matchAll(PATH)) {
    const mod = moduleFor(m[1]!.replace(/^\.\//, ''));
    if (mod) counts.set(mod, (counts.get(mod) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1]);
  if (best.length && (best.length === 1 || best[0]![1] > best[1]![1])) return best[0]![0];
  const folded = fold(text);
  const named = modules.filter((m) => new RegExp(`(^|[^\\p{L}\\p{N}])${fold(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(folded));
  return named.length === 1 ? named[0] : undefined;
}
