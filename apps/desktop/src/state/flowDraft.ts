import { parse, stringify } from 'yaml';
import type { FlowEntry } from '@hub/shared';
import { ROLES, estimateFlow, flowToYaml, validateFlow, type FlowIssue, type FlowRole } from '@hub/workflows';
import { describeMsg, t } from '../i18n';
import { useHub, type FlowDraft } from './store';

type Obj = Record<string, any>;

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

const isRole = (role: string): role is FlowRole => (ROLES as readonly string[]).includes(role);

/** Role name in the UI language (unknown roles show as written). */
export function roleName(role: string): string {
  return isRole(role) ? t(`roles.${role}`) : role;
}

/** What each role does, in the UI language. */
export function roleGuide(role: FlowRole): string {
  return t(`roles.guide.${role}`);
}

interface StepLike {
  role?: string;
  name?: string;
  parallel?: StepLike[];
  branches?: StepLike[];
}

/** `step.name`, else the translated role; an unnamed parallel group joins its branches with " + ". */
export function stepLabel(step: StepLike): string {
  if (step.name) return step.name;
  const group = step.parallel ?? step.branches;
  if (group) return group.map(stepLabel).join(' + ');
  if (step.role === 'parallel') return t('canvas.parallel');
  return roleName(String(step.role ?? ''));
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
