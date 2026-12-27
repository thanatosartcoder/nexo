import { msg, type HubSettings, type ModelRef, type Msg, type Provider, type ProviderAdapter, type QuotaForecast, type QuotaWindow, type UsageEvent } from '@hub/shared';
import {
  CLASSIFY_SCHEMA,
  DEFAULT_CRITICAL_MODULES,
  DEFAULT_TABLE,
  chainFor,
  classifyHeuristic,
  classifyPrompt,
  forecast,
  normalizeTable,
  parseClassification,
  project,
  select,
  type CandidateState,
  type Classification,
} from '@hub/router';
import { DEFAULT_ALLOWED_COMMANDS } from '@hub/adapters';
import type { CoreRepo } from './repo';

export const DEFAULT_SETTINGS: HubSettings = {
  table: DEFAULT_TABLE,
  warnBeforeSwitch: true,
  switchAtPct: 95,
  llmClassifier: true,
  criticalModules: DEFAULT_CRITICAL_MODULES,
  effort: 'medium',
  allowedCommands: DEFAULT_ALLOWED_COMMANDS,
};

const HOUR = 3_600_000;
/** Cheap classifier models, in order of preference (NOTES: Haiku answers clean JSON). */
const CLASSIFIERS = ['claude-haiku-5-5', 'gemini-4-hydrogen'];

export interface RoutingDeps {
  repo: CoreRepo;
  catalog: () => Map<string, ModelRef>;
  adapterFor: (provider: Provider) => ProviderAdapter | undefined;
  repoPath: string;
  now?: () => number;
}

/** Fase 2: classification, quota-aware model choice and quota forecasts (SPEC §7–§8). */
export class Routing {
  constructor(private readonly d: RoutingDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  settings(): HubSettings {
    const raw = this.d.repo.setting('router');
    const localTestCmd = this.d.repo.setting('test_command');
    let base: HubSettings = DEFAULT_SETTINGS;
    if (raw) {
      try {
        base = { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<HubSettings>) };
      } catch {
        base = DEFAULT_SETTINGS;
      }
    }
    base = { ...base, table: normalizeTable(base.table) };
    // Repo-specific testCommand overrides any global value (ADR-0022).
    if (localTestCmd !== undefined) {
      return { ...base, testCommand: localTestCmd || undefined };
    }
    return base;
  }

  updateSettings(patch: Partial<HubSettings>): HubSettings {
    const { testCommand, ...globalPatch } = patch;
    if ('testCommand' in patch) {
      this.d.repo.setSetting('test_command', testCommand ?? '');
    }
    const current = this.settings();
    const { testCommand: _ignored, ...globalCurrent } = current;
    const nextGlobal = { ...globalCurrent, ...globalPatch };
    this.d.repo.setSetting('router', JSON.stringify(nextGlobal));
    if (patch.table?.defaultChain[0]) this.d.repo.setSetting('default_model', patch.table.defaultChain[0]);
    return this.settings();
  }

  heuristic(title: string, description: string | undefined, knownModules: string[]): Classification {
    return classifyHeuristic({ title, description, criticalModules: this.settings().criticalModules, knownModules });
  }

  /**
   * Asks a cheap model (Haiku, then Hydrogen) and falls back to the heuristic.
   * Usage of the classifier call is returned so it can be recorded.
   */
  async classify(
    title: string,
    description: string | undefined,
    knownModules: string[],
  ): Promise<{ result: Classification; usage?: UsageEvent; model?: ModelRef }> {
    const heuristic = this.heuristic(title, description, knownModules);
    if (!this.settings().llmClassifier) return { result: heuristic };
    const prompt = classifyPrompt({ title, description }, heuristic, this.settings().locale ?? 'es');
    const answer = await this.structured(prompt, CLASSIFY_SCHEMA, parseClassification);
    if (!answer) return { result: heuristic };
    const { value, usage, model } = answer;
    // The LLM refines the level; the heuristic reasons (coded) stay visible when it gave none.
    const reasons = value.reasons.length ? { reasons: value.reasons } : { reasons: heuristic.reasons, reasonMsgs: heuristic.reasonMsgs };
    return { result: { ...value, ...reasons }, usage, model };
  }

  /**
   * One-shot structured answer from the cheapest model with quota (Haiku, then
   * Hydrogen). `parse` returns undefined to try the next model.
   */
  async structured<T>(
    prompt: string,
    schema: object,
    parse: (output: unknown) => T | undefined,
    models: string[] = CLASSIFIERS,
  ): Promise<{ value: T; usage?: UsageEvent; model: ModelRef } | undefined> {
    for (const id of models) {
      const model = this.d.catalog().get(id);
      const adapter = model && this.d.adapterFor(model.provider);
      if (!model || !adapter?.structured || !this.hasQuota(model.provider)) continue;
      try {
        const { output, usage } = await adapter.structured({ prompt, model: id, schema, cwd: this.d.repoPath });
        const value = parse(output);
        if (value !== undefined) return { value, usage, model };
      } catch {
        // Try the next model.
      }
    }
    return undefined;
  }

  /**
   * Installed, and neither window is at its limit (SPEC §7.3 discard rules).
   * Automatic work also stops at the provider's weekly budget (ADR-0017).
   */
  hasQuota(provider: Provider, opts: { auto?: boolean } = {}): boolean {
    return !this.block(provider, opts);
  }

  /** Why work can't use a provider now (`quota.reason.*`), and when that ends (a window reset), if known. */
  block(provider: Provider, opts: { auto?: boolean } = {}): { reason: Msg; until?: string } | undefined {
    if (!this.d.adapterFor(provider)) return { reason: msg('quota.reason.notInstalled') };
    const h5 = this.window(provider, '5h');
    const d7 = this.window(provider, '7d');
    if ((d7?.usedPct ?? 0) >= 100) return { reason: msg('quota.reason.weekly'), until: d7?.resetsAt };
    if ((h5?.usedPct ?? 0) >= this.settings().switchAtPct) return { reason: msg('quota.reason.session'), until: h5?.resetsAt };
    const cap = opts.auto ? this.settings().autoBudgetPct?.[provider] : undefined;
    if (cap !== undefined && cap < 100 && (d7?.usedPct ?? 0) >= cap) {
      return { reason: msg('quota.reason.autoBudget', { cap }), until: d7?.resetsAt };
    }
    return undefined;
  }

  private window(provider: Provider, w: '5h' | '7d'): QuotaWindow | undefined {
    return this.d.repo.quotas().find((q) => q.provider === provider && q.window === w && q.model === '*');
  }

  /** Quota % per token learned from the last hour (Δ% / Δtokens), if there's enough data. */
  pctPerToken(provider: Provider): number | undefined {
    const since = this.now() - HOUR;
    const s = this.d.repo.quotaSamples(provider, '5h', since);
    if (s.length < 2) return undefined;
    const delta = s.at(-1)!.usedPct - s[0]!.usedPct;
    const tokens = this.d.repo.tokensSince(provider, s[0]!.at);
    return delta > 0 && tokens > 5_000 ? delta / tokens : undefined;
  }

  private projectionFor(provider: Provider, estimatedTokens?: number) {
    const now = this.now();
    const ppt = this.pctPerToken(provider);
    const taskPct = ppt !== undefined && estimatedTokens ? estimatedTokens * ppt : undefined;
    const effort = this.settings().effort;
    // The tighter of the two windows decides.
    const projections = (['5h', '7d'] as const).flatMap((w) => {
      const q = this.window(provider, w);
      if (!q) return [];
      const resetsAt = q.resetsAt ? Date.parse(q.resetsAt) : undefined;
      return [project({ usedPct: q.usedPct, resetsAt, now, samples: this.d.repo.quotaSamples(provider, w, now - HOUR), effort, taskPct })];
    });
    return projections.find((p) => !p.taskFits) ?? projections.sort((a, b) => (b.minutesBeforeReset ?? 0) - (a.minutesBeforeReset ?? 0))[0];
  }

  private price(model: string, tokens: number): number | undefined {
    const p = this.d.repo.prices().find((x) => x.model === model);
    // Rough split for an agent run: 80 % input, 20 % output.
    return p ? (tokens * 0.8 * p.inputPerMtok + tokens * 0.2 * p.outputPerMtok) / 1e6 : undefined;
  }

  /** SPEC §7.3: best installed candidate for a level, or undefined if none has quota. */
  route(level: number, opts: { estimatedTokens?: number; manual?: string; exclude?: Provider[] } = {}): ModelRef | undefined {
    const s = this.settings();
    const catalog = this.d.catalog();
    // Provisional (Task 3 replaces select with pick): the level chain plus the default chain, as before.
    const ids = [...new Set([...chainFor(s.table, level), ...s.table.defaultChain])].filter((id) => catalog.has(id));
    if (opts.manual && catalog.has(opts.manual) && !ids.includes(opts.manual)) ids.push(opts.manual);
    const candidates: CandidateState[] = ids.map((id) => {
      const model = catalog.get(id)!;
      return {
        model,
        used5h: this.window(model.provider, '5h')?.usedPct,
        used7d: this.window(model.provider, '7d')?.usedPct,
        projection: this.projectionFor(model.provider, opts.estimatedTokens),
        costUsd: opts.estimatedTokens ? this.price(id, opts.estimatedTokens) : undefined,
      };
    });
    return select({
      level,
      candidates,
      defaultModel: s.table.defaultChain[0]!,
      manual: opts.manual,
      exclude: opts.exclude,
      switchAtPct: s.switchAtPct,
    }).chosen;
  }

  /** Popover messages for every provider with quota data (SPEC §8.4). */
  forecasts(): QuotaForecast[] {
    const now = this.now();
    const effort = this.settings().effort;
    const out: QuotaForecast[] = [];
    const byProvider = new Map<Provider, string>();
    for (const m of this.d.catalog().values()) if (!byProvider.has(m.provider)) byProvider.set(m.provider, m.label);
    // Name the heaviest model of the provider in effort hints ("Opus duraría…").
    for (const m of this.d.catalog().values()) if (/opus|carbon/i.test(m.model)) byProvider.set(m.provider, m.label);
    for (const q of this.d.repo.quotas()) {
      if (q.model !== '*') continue;
      const resetsAt = q.resetsAt ? Date.parse(q.resetsAt) : undefined;
      const samples = this.d.repo.quotaSamples(q.provider, q.window, now - HOUR);
      for (const f of forecast(q.window, { usedPct: q.usedPct, resetsAt, now, samples, effort }, byProvider.get(q.provider) ?? q.provider)) {
        out.push({ provider: q.provider, window: q.window, ...f });
      }
    }
    return out;
  }
}
