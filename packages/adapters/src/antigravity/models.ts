import type { ModelInfo } from '@hub/shared';

/** Used when `agy models` is unavailable or lists no Gemini model. */
export const FALLBACK_MODELS: ModelInfo[] = [
  { id: 'gemini-4-neon', label: 'Gemini Neon', provider: 'gemini' },
  { id: 'gemini-4-carbon', label: 'Gemini Carbon', provider: 'gemini' },
  { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', provider: 'gemini' },
];

const EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
const SUFFIX = /-(low|medium|high|xhigh)$/;
const LABEL_SUFFIX = /\s*\((Low|Medium|High|XHigh)\)\s*$/;

/** Parses `agy models` (tab-separated `id<TAB>label`), grouping effort variants under one base model. */
export function parseAgyModels(stdout: string): { models: ModelInfo[]; variants: Map<string, string[]> } {
  const models: ModelInfo[] = [];
  const variants = new Map<string, string[]>();
  for (const line of stdout.split('\n')) {
    const [id, name] = line.split('\t').map((s) => s?.trim());
    if (!id || !name || !id.startsWith('gemini-') || id.startsWith('gemini-pro-orchestrator')) continue;
    const m = SUFFIX.exec(id);
    const base = m ? id.slice(0, -m[0].length) : id;
    if (!variants.has(base)) {
      variants.set(base, []);
      models.push({ id: base, label: name.replace(LABEL_SUFFIX, ''), provider: 'gemini' });
    }
    if (m) variants.get(base)!.push(m[1]!);
  }
  return { models, variants };
}

/** The agy model id carries the effort level: gemini-4-neon + medium → gemini-4-neon-medium. */
export function agyModelId(model: string, effort?: string, variants?: Map<string, string[]>): string {
  if (SUFFIX.test(model)) return model;
  const want = effort ?? 'medium';
  const have = variants?.get(model);
  if (!have?.length || have.includes(want)) return `${model}-${want}`;
  const rank = (e: string) => EFFORTS.indexOf(e as (typeof EFFORTS)[number]);
  const wi = rank(want);
  // Closest listed effort; on a tie the lower one wins.
  const nearest = [...have].sort((a, b) => Math.abs(rank(a) - wi) - Math.abs(rank(b) - wi) || rank(a) - rank(b))[0]!;
  return `${model}-${nearest}`;
}
