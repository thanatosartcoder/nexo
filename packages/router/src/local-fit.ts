import { isCloudModel, msg, type FitVerdict, type LocalModelDetails, type LocalModelFit, type LocalRecommendation, type MachineInfo, type Msg } from '@hub/shared';

export const AGENT_MIN_CONTEXT = 32768;
export const SLOW_FIRST_TOKEN_MS = 60_000;
/** Approximate Q4 sizes; Nexo shows them as estimates and never downloads. */
export const LOCAL_RECOMMENDATIONS = [
  { id: 'qwen2.5-coder:3b', label: 'Qwen2.5 Coder 3B', sizeGb: 1.9, paramsB: 3 },
  { id: 'qwen2.5-coder:7b', label: 'Qwen2.5 Coder 7B', sizeGb: 4.7, paramsB: 7 },
  { id: 'qwen2.5-coder:14b', label: 'Qwen2.5 Coder 14B', sizeGb: 9, paramsB: 14 },
  { id: 'qwen2.5-coder:32b', label: 'Qwen2.5 Coder 32B', sizeGb: 20, paramsB: 32 },
];
export { isCloudModel };
export const contextGb = (paramsB: number, ctx: number): number => 0.125 * (ctx / 1024) * (paramsB / 10);
const budgetGb = (m: MachineInfo) => m.totalRamGb * (m.unifiedMemory ? 0.75 : 0.6);

export function estimateFit(x: { sizeGb?: number; paramsB?: number; ctx?: number }, m: MachineInfo): { fit: FitVerdict; needGb?: number } {
  if (x.sizeGb === undefined || x.paramsB === undefined) return { fit: 'unknown' };
  const needGb = x.sizeGb + contextGb(x.paramsB, x.ctx ?? AGENT_MIN_CONTEXT);
  const b = budgetGb(m);
  return { fit: needGb <= b * 0.8 ? 'good' : needGb <= b ? 'tight' : 'no', needGb };
}

/**
 * Fills `configuredContext` for models that are not loaded: their own `num_ctx` wins; otherwise the context
 * observed on a model this server loaded (`OLLAMA_CONTEXT_LENGTH` is not visible remotely), capped at the
 * model's trained maximum. Loaded and cloud models are left alone.
 */
export function withServerContext(details: LocalModelDetails[], observedServerContext: number | undefined): LocalModelDetails[] {
  return details.map((d) => {
    if (d.cloud || d.loadedContext !== undefined || d.configuredContext !== undefined || observedServerContext === undefined) return d;
    return { ...d, configuredContext: d.maxContext !== undefined ? Math.min(observedServerContext, d.maxContext) : observedServerContext };
  });
}

export function fitModel(d: LocalModelDetails, m: MachineInfo, firstTokenMs?: number): LocalModelFit {
  if (d.cloud) return { ...d, fit: 'unknown', agent: 'unknown', notes: [msg('local.cloudModel')] };
  const ctx = d.loadedContext ?? d.configuredContext;
  const { fit, needGb } = estimateFit(
    { ...(d.sizeGb !== undefined ? { sizeGb: d.sizeGb } : {}), ...(d.paramsB !== undefined ? { paramsB: d.paramsB } : {}), ...(ctx !== undefined ? { ctx } : {}) },
    m,
  );
  const notes: Msg[] = [];
  if (ctx !== undefined && ctx < AGENT_MIN_CONTEXT) notes.push(msg('local.smallContext', { context: ctx }));
  if (firstTokenMs !== undefined && firstTokenMs >= SLOW_FIRST_TOKEN_MS) notes.push(msg('local.slowFirstToken', { seconds: Math.round(firstTokenMs / 1000) }));
  let agent: LocalModelFit['agent'];
  if (d.tools === false || fit === 'no' || notes.length) agent = 'internalOnly';
  else if (d.tools === undefined || ctx === undefined) agent = 'unknown';
  else agent = 'yes';
  return { ...d, fit, ...(needGb !== undefined ? { needGb } : {}), agent, notes };
}

export function recommend(m: MachineInfo): LocalRecommendation[] {
  return LOCAL_RECOMMENDATIONS.map((r) => ({
    ...r,
    pull: `ollama pull ${r.id}`,
    fit: estimateFit({ sizeGb: r.sizeGb, paramsB: r.paramsB, ctx: AGENT_MIN_CONTEXT }, m).fit,
    fitsDisk: m.diskFreeGb === undefined ? true : r.sizeGb + 1 <= m.diskFreeGb,
  }));
}
