import { parse, stringify } from 'yaml';
import type { FlowEntry } from '@hub/shared';
import { estimateFlow, flowToYaml, validateFlow, type FlowIssue, type FlowRole } from '@hub/workflows';
import { describeMsg, t } from '../i18n';
import { useHub, type FlowDraft } from './store';

export { roleGuide, roleName, stepLabel } from './roleLabels';

type Obj = Record<string, any>;

/** Step patch for a role change: drops the fields the new role cannot have. */
export function roleChange(step: Obj, nextRole: string, defaultModel: string): Obj {
  if (nextRole === 'approval') {
    return {
      role: 'approval',
      model: undefined,
      fallback: undefined,
      maxTokens: undefined,
      mcp: undefined,
      instructions: undefined,
      models: undefined,
      pause: undefined,
      browser: undefined,
    };
  }
  return {
    role: nextRole,
    model: step.model || defaultModel,
    message: undefined,
    pause: nextRole === 'arena' ? undefined : step.pause,
    browser: nextRole === 'tester' || nextRole === 'custom' ? step.browser : undefined,
    // Arena needs its contenders: start with the step model and its fallback.
    models: nextRole === 'arena' ? (step.models ?? [step.model || defaultModel, step.fallback].filter(Boolean)) : undefined,
  };
}

export function draftFromEntry(entry: FlowEntry): FlowDraft {
  return {
    origin: entry.source,
    // A template saved under its own name becomes a saved flow; until then it's new.
    previousSlug: entry.source === 'saved' ? entry.slug : undefined,
    ...(entry.source === 'template' ? { templateSlug: entry.slug } : {}),
    flow: (parse(entry.yaml) as Obj) ?? {},
    dirty: false,
  };
}

export function newDraft(defaultModel = 'gemini-4-neon'): FlowDraft {
  return {
    origin: 'new',
    flow: { name: t('flows.newFlowName'), trigger: { type: 'manual' }, steps: [{ role: 'implementer', model: defaultModel }] },
    dirty: true,
  };
}

export interface DraftCheck {
  ok: boolean;
  issues: FlowIssue[];
  warnings: FlowIssue[];
  /** Per-step estimate and total (level 3), when the flow is valid. */
  estimate?: { steps: number[]; total: number };
}

export function checkDraft(flow: Obj, known: ReadonlySet<string>): DraftCheck {
  const r = validateFlow(flow, known);
  if (!r.ok) return { ok: false, issues: r.issues, warnings: [] };
  return { ok: true, issues: [], warnings: r.warnings, estimate: estimateFlow(r.flow) };
}

/** Issues for one field path, e.g. "pasos[2].modelo". */
export function issueFor(check: DraftCheck, path: string): string | undefined {
  const issue = [...check.issues, ...check.warnings].find((i) => i.path === path);
  return issue ? describeMsg(issue.msg, issue.message) : undefined;
}


/** YAML for saving: normalized when valid, as-is otherwise (the core reports the errors). */
export function draftYaml(flow: Obj): string {
  const r = validateFlow(flow);
  return r.ok ? flowToYaml(r.flow) : stringify(flow);
}

export function stepPath(i: number, field?: string): string {
  return `pasos[${i + 1}]${field ? `.${field}` : ''}`;
}

/** Editing actions on the current draft; every change marks it dirty. */
export function useDraftActions() {
  const setDraft = useHub((s) => s.setDraft);
  const get = () => useHub.getState().draft;
  const update = (fn: (flow: Obj) => Obj) => {
    const d = get();
    if (d) setDraft({ ...d, flow: fn(structuredClone(d.flow)), dirty: true });
  };
  const steps = (f: Obj): Obj[] => (Array.isArray(f.steps) ? f.steps : []);
  return {
    update,
    setField: (key: string, value: unknown) =>
      update((f) => {
        if (value === undefined || value === '') delete f[key];
        else f[key] = value;
        return f;
      }),
    setStep: (i: number, patch: Obj) =>
      update((f) => {
        const list = steps(f);
        const next = { ...list[i], ...patch };
        for (const [k, v] of Object.entries(next)) if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0 && k !== 'models')) delete next[k];
        list[i] = next;
        f.steps = list;
        return f;
      }),
    addStep: (role: FlowRole, model?: string, at?: number) =>
      update((f) => {
        const list = steps(f);
        const step: Obj = role === 'approval' ? { role } : { role, model };
        if (role === 'custom') step.instructions = t('flows.customInstructions');
        list.splice(at ?? list.length, 0, step);
        f.steps = list;
        return f;
      }),
    moveStep: (from: number, to: number) =>
      update((f) => {
        const list = steps(f);
        if (to < 0 || to >= list.length) return f;
        const [s] = list.splice(from, 1);
        list.splice(to, 0, s!);
        f.steps = list;
        return f;
      }),
    removeStep: (i: number) =>
      update((f) => {
        const list = steps(f);
        list.splice(i, 1);
        f.steps = list;
        return f;
      }),
    reorder: (order: number[]) =>
      update((f) => {
        const list = steps(f);
        f.steps = order.map((i) => list[i]);
        return f;
      }),
  };
}

export function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}
