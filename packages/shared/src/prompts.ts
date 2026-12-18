export const LIBRARY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;

export const BUILTIN_PROMPT_VARIABLES = ['tarea', 'descripcion', 'rama', 'repo', 'modulo', 'archivos'] as const;
export type BuiltinPromptVariable = (typeof BUILTIN_PROMPT_VARIABLES)[number];

const BUILTIN_SET = new Set<string>(BUILTIN_PROMPT_VARIABLES);
const VAR_RE = /\{\{([a-zA-Z_][a-zA-Z0-9_-]{0,39})(?:\|([^}\r\n]{0,120}))?\}\}/g;

export interface PromptVariableSpec {
  name: string;
  defaultValue?: string;
  builtin: boolean;
}

/** Normalizes any human title into a valid lowercase kebab-case slug. */
export function slugifyLibraryName(input: string, fallback = 'item'): string {
  const cleaned = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return cleaned || fallback;
}

export function isValidLibrarySlug(slug: string): boolean {
  return LIBRARY_SLUG_RE.test(slug);
}

/** Extracts deduplicated {{var}} and {{var|default}} specs in order of first appearance. */
export function extractPromptVariables(body: string): PromptVariableSpec[] {
  const seen = new Set<string>();
  const out: PromptVariableSpec[] = [];
  VAR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = VAR_RE.exec(body)) !== null) {
    const name = match[1]!;
    if (seen.has(name)) continue;
    seen.add(name);
    const trimmedDefault = match[2]?.trim();
    const defaultValue = trimmedDefault ? trimmedDefault : undefined;
    out.push({
      name,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
      builtin: BUILTIN_SET.has(name),
    });
  }
  return out;
}

/** Pure, eval-free template renderer: non-empty value -> defaultValue -> literal placeholder. */
export function renderPromptTemplate(body: string, values: Record<string, string | undefined>): string {
  VAR_RE.lastIndex = 0;
  return body.replace(VAR_RE, (full, name: string, rawDefault?: string) => {
    const val = values[name];
    if (typeof val === 'string' && val.trim() !== '') return val;
    const trimmedDefault = rawDefault?.trim();
    if (trimmedDefault) return trimmedDefault;
    return full;
  });
}
