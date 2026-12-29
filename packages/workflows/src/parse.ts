import { LineCounter, parseDocument, stringify, isNode, type Document } from 'yaml';
import type { z } from 'zod';
import { MSG_EN, msg, type Msg, type MsgCode, type MsgParams } from '@hub/shared';
import { FlowSchema, MCP_SERVERS, ROLES, isParallelStep, type Flow, type FlowInput, type FlowStep } from './schema';

export interface FlowIssue {
  /** Readable path, e.g. "pasos[2].modelo" (Spanish aliases; the desktop matches fields by it). */
  path: string;
  /** The YAML path itself, e.g. ['steps', 1, 'model'], to label it in the UI language (issuePathLabel). */
  pathKeys?: (string | number)[];
  /** English text (`msg.message`), or the raw parser text when there is no code. */
  message: string;
  /** Coded message for the UI (Fase 18); absent for raw YAML parser / zod default errors. */
  msg?: Msg;
  /** 1-based line in the YAML, when known. */
  line?: number;
}

export type ParseResult = { ok: true; flow: Flow; warnings: FlowIssue[] } | { ok: false; issues: FlowIssue[] };

const FIELD_ES: Record<string, string> = {
  steps: 'pasos',
  model: 'modelo',
  fallback: 'respaldo',
  instructions: 'instrucciones',
  maxTokens: 'maxTokens',
  trigger: 'disparador',
  budget: 'presupuesto',
  options: 'opciones',
  name: 'nombre',
  role: 'rol',
  models: 'modelos',
  message: 'mensaje',
  rules: 'reglas',
  prompt: 'prompt',
};

export function issuePath(path: readonly PropertyKey[], locale: 'es' | 'en' = 'es'): string {
  let out = '';
  for (const p of path) {
    if (typeof p === 'number') out += `[${p + 1}]`;
    else out += (out ? '.' : '') + (locale === 'es' ? (FIELD_ES[String(p)] ?? String(p)) : String(p));
  }
  return out || (locale === 'es' ? 'flujo' : 'flow');
}

/** An issue's path for display: the YAML's own keys in English, Spanish aliases in Spanish; `path` when there are no keys. */
export function issuePathLabel(issue: Pick<FlowIssue, 'path' | 'pathKeys'>, locale: 'es' | 'en'): string {
  return issue.pathKeys ? issuePath(issue.pathKeys, locale) : issue.path;
}

const keysOf = (path: readonly PropertyKey[]) => path.filter((p): p is string | number => typeof p !== 'symbol');

function lineOf(doc: Document, counter: LineCounter, path: readonly PropertyKey[]): number | undefined {
  // Walk up until a node exists (a missing key points at its parent).
  for (let n = path.length; n >= 0; n--) {
    const node = doc.getIn(path.slice(0, n) as unknown[], true);
    if (isNode(node) && node.range) return counter.linePos(node.range[0]).line;
  }
  return undefined;
}

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let cur: unknown = root;
  for (const p of path) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[p];
  }
  return cur;
}

function flattenZodIssues(issues: readonly z.ZodIssue[], doc?: Document, rawInput?: unknown): z.ZodIssue[] {
  const out: z.ZodIssue[] = [];
  for (const i of issues) {
    if (i.code === 'invalid_union' && 'errors' in i && Array.isArray(i.errors) && i.errors.length === 2) {
      const node = doc?.getIn(i.path as unknown[], true);
      const raw = doc && isNode(node) ? node.toJS(doc) : valueAt(rawInput, i.path);
      // Branch 0 = StepSchema, branch 1 = ParallelStepSchema.
      const isPar = !!raw && typeof raw === 'object' && 'parallel' in raw;
      const picked = i.errors[isPar ? 1 : 0] as z.ZodIssue[] | undefined;
      if (picked?.length) {
        for (const sub of picked) out.push({ ...sub, path: [...i.path, ...sub.path] });
        continue;
      }
    }
    out.push(i);
  }
  return out;
}

/** Values a `flow.issue.*` template needs, taken from the zod issue itself. */
function issueParams(i: z.ZodIssue, code: MsgCode): MsgParams | undefined {
  const p: MsgParams = {};
  if (code === 'flow.issue.unknownRole') p.roles = ROLES.join(', ');
  if (code === 'flow.issue.unknownMcp') p.servers = MCP_SERVERS.join(', ');
  if ('maximum' in i && (typeof i.maximum === 'number' || typeof i.maximum === 'bigint')) p.max = Number(i.maximum);
  if ('minimum' in i && (typeof i.minimum === 'number' || typeof i.minimum === 'bigint')) p.min = Number(i.minimum);
  if (i.code === 'custom' && i.params) for (const [k, v] of Object.entries(i.params)) if (typeof v === 'string' || typeof v === 'number') p[k] = v;
  return p;
}

function isMsgCode(s: string): s is MsgCode {
  return Object.hasOwn(MSG_EN, s);
}

/** A zod issue as a coded message: our `flow.issue.*` codes, unknown keys and missing fields; else undefined. */
export function zodIssueMsg(i: z.ZodIssue): Msg | undefined {
  if (i.code === 'unrecognized_keys') return msg('flow.issue.unknownField', { fields: i.keys.join(', ') });
  if (isMsgCode(i.message)) return msg(i.message, issueParams(i, i.message));
  if (i.code === 'invalid_type' && /received undefined/.test(i.message)) return msg('flow.issue.missing');
  return undefined;
}

function zodIssues(error: z.ZodError, doc?: Document, counter?: LineCounter, rawInput?: unknown): FlowIssue[] {
  return flattenZodIssues(error.issues, doc, rawInput).map((i) => {
    const m = zodIssueMsg(i);
    return {
      path: issuePath(i.path),
      pathKeys: keysOf(i.path),
      message: m?.message ?? i.message,
      ...(m ? { msg: m } : {}),
      line: doc && counter ? lineOf(doc, counter, i.path) : undefined,
    };
  });
}

/** One-line English summary of an issue, e.g. for an error that lists them all. */
export function issueLine(i: FlowIssue): string {
  return i.line ? msg('flow.issueLine', { line: i.line, path: i.path, message: i.message }).message : `${i.path}: ${i.message}`;
}

/** Model ids not in the catalog are warnings (the CLI may still know them), never silent. */
function modelWarnings(flow: Flow, known?: ReadonlySet<string>): FlowIssue[] {
  if (!known || known.size === 0) return [];
  const out: FlowIssue[] = [];
  const checkStep = (s: FlowStep, basePath: (string | number)[]) => {
    for (const [field, id] of [
      ['model', s.model],
      ['fallback', s.fallback],
      ...(s.models ?? []).map((m) => ['models', m] as const),
    ] as const) {
      if (id && !known.has(id)) {
        const m = msg('flow.issue.modelUnavailable', { model: id });
        out.push({ path: issuePath([...basePath, field]), pathKeys: [...basePath, field], message: m.message, msg: m });
      }
    }
  };
  flow.steps.forEach((s, i) => {
    if (isParallelStep(s)) s.parallel.forEach((sub, j) => checkStep(sub, ['steps', i, 'parallel', j]));
    else checkStep(s, ['steps', i]);
  });
  return out;
}

/** Parses and validates a flow YAML with readable, line-numbered errors (SPEC §9.2). */
export function parseFlowYaml(text: string, knownModels?: ReadonlySet<string>): ParseResult {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, prettyErrors: false });
  if (doc.errors.length) {
    return {
      ok: false,
      issues: doc.errors.map((e) => ({
        path: 'yaml',
        message: e.message.split('\n')[0]!,
        line: e.linePos?.[0]?.line ?? counter.linePos(e.pos[0]).line,
      })),
    };
  }
  const result = FlowSchema.safeParse(doc.toJS());
  if (!result.success) return { ok: false, issues: zodIssues(result.error, doc, counter) };
  return { ok: true, flow: result.data, warnings: modelWarnings(result.data, knownModels) };
}

export function validateFlow(input: unknown, knownModels?: ReadonlySet<string>): ParseResult {
  const result = FlowSchema.safeParse(input);
  if (!result.success) return { ok: false, issues: zodIssues(result.error, undefined, undefined, input) };
  return { ok: true, flow: result.data, warnings: modelWarnings(result.data, knownModels) };
}

/** Stable YAML: drops defaults so saved files stay short and readable. */
export function flowToYaml(flow: Flow | FlowInput): string {
  const f = FlowSchema.parse(flow);
  const options =
    f.options.confirmProviderSwitch && f.options.saveDecisionsToHub && f.options.worktree && !f.options.runTests ? undefined : f.options;
  const out: Record<string, unknown> = {
    name: f.name,
    ...(f.description ? { description: f.description } : {}),
    version: f.version,
    trigger: f.trigger,
    ...(f.rules?.length ? { rules: f.rules } : {}),
    ...(f.budget ? { budget: f.budget.onExceed === 'pause' ? { tokens: f.budget.tokens } : f.budget } : {}),
    ...(options ? { options } : {}),
    steps: f.steps.map((s) => {
      const out: Record<string, unknown> = { ...s };
      for (const key of ['pause', 'browser']) if (out[key] === false) delete out[key];
      return out;
    }),
  };
  return stringify(out, { lineWidth: 100 });
}

export function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'flujo';
}

export type ImportCheckResult =
  | { ok: true; flow: Flow; slug: string }
  | { ok: false; issues: FlowIssue[]; flow?: Flow; unknownModels: string[] };

/** Strict validation for imported YAML: models missing from the catalog are errors. */
export function validateImportYaml(text: string, knownModels?: ReadonlySet<string>): ImportCheckResult {
  const r = parseFlowYaml(text, knownModels);
  if (!r.ok) return { ok: false, issues: r.issues, unknownModels: [] };
  if (r.warnings.length > 0) {
    const unknown = new Set<string>();
    for (const item of r.flow.steps) {
      const list = isParallelStep(item) ? item.parallel : [item];
      for (const s of list) {
        for (const id of [s.model, s.fallback, ...(s.models ?? [])]) {
          if (id && knownModels && knownModels.size > 0 && !knownModels.has(id)) unknown.add(id);
        }
      }
    }
    return { ok: false, issues: r.warnings, flow: r.flow, unknownModels: [...unknown] };
  }
  return { ok: true, flow: r.flow, slug: slugify(r.flow.name) };
}

/** Replaces every reference to one model id in a flow (step model, fallback, Arena models). */
export function replaceFlowModel(flow: Flow, from: string, to: string): Flow {
  const mapStep = (s: FlowStep): FlowStep => ({
    ...s,
    ...(s.model ? { model: s.model === from ? to : s.model } : {}),
    ...(s.fallback ? { fallback: s.fallback === from ? to : s.fallback } : {}),
    ...(s.models ? { models: s.models.map((m) => (m === from ? to : m)) } : {}),
  });
  return {
    ...flow,
    steps: flow.steps.map((s) => (isParallelStep(s) ? { ...s, parallel: s.parallel.map(mapStep) } : mapStep(s))),
  };
}

/** Picks a non-colliding copy name whose slug ends in -2, -3, etc. */
export function nextCopyName(name: string, existingSlugs: ReadonlySet<string>): { name: string; slug: string } {
  const base = name.replace(/\s+\d+$/, '').trim() || name;
  let n = 2;
  while (true) {
    const suffix = ` ${n}`;
    const candidate = `${base.slice(0, 60 - suffix.length).trimEnd()}${suffix}`;
    const slug = slugify(candidate);
    if (!existingSlugs.has(slug)) return { name: candidate, slug };
    n++;
  }
}
