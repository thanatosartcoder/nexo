import { HubError, LOCAL_API_KEY_MASK, msg, type AutomationPatch, type AutomationSettings, type BrowserSettings, type HubSettings, type ModelRef, type Msg, type Provider, type ProviderAdapter, type QuotaForecast, type QuotaWindow, type RoutePreview, type RouteStep, type SettingsPatch, type UsageEvent } from '@hub/shared';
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
  pick,
  project,
  providerOf,
  rowKey,
  validateTable,
  type Classification,
  type StepState,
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

/** Automatic mode defaults (Fase 22 §5): off, every kind on, 3 a day, only my PRs. */
export const DEFAULT_AUTOMATION: AutomationSettings = {
  enabled: false,
  kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true },
  dailyCap: 3,
  scope: 'mine',
};

/** Deep-merges an automation patch over a base value (and `kinds` over its kinds); absent values keep the base. */
export function mergeAutomation(base: AutomationSettings, patch?: AutomationPatch | null): AutomationSettings {
  if (!patch) return base;
  const { kinds, ...top } = patch;
  const defined = <T extends object>(o: T): Partial<T> =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
  const next = { ...base, ...defined(top), kinds: { ...base.kinds, ...(kinds ? defined(kinds) : {}) } };
  const cap = Number(next.dailyCap);
  return { ...next, dailyCap: Number.isFinite(cap) ? Math.min(20, Math.max(1, Math.round(cap))) : DEFAULT_AUTOMATION.dailyCap };
}

const HOUR = 3_600_000;
/** Cheap classifier models, in order of preference (NOTES: Haiku answers clean JSON). */
const CLASSIFIERS = ['claude-haiku-5-5', 'gemini-4-hydrogen'];

export interface RoutingDeps {
  repo: CoreRepo;
  catalog: () => Map<string, ModelRef>;
  /** Installed adapter of a provider (undefined when it is missing or not installed). */
  adapterFor: (provider: Provider) => ProviderAdapter | undefined;
  /** Whether an adapter for the provider is configured at all, installed or not. */
  hasAdapter?: (provider: Provider) => boolean;
  repoPath: string;
  now?: () => number;
  /** Whether the local model server answers (wired in Fase 19 task 5); undefined counts as offline. */
  localOnline?: () => boolean;
  /** One-time notices (e.g. the internal local model did not answer). */
  notify?: (m: Msg) => void;
}

/** Fase 2: classification, quota-aware model choice and quota forecasts (SPEC §7–§8). */
export class Routing {
  /** The `local.internalFallback` notice was shown and no local answer has come back since. */
  private internalNoticed = false;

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
    base = {
      ...base,
      table: normalizeTable(base.table),
      automation: mergeAutomation(DEFAULT_AUTOMATION, base.automation),
      lumiChatter: base.lumiChatter ?? 'normal',
    };
    // An empty internal model means "use the cloud order"; it is never kept as a value.
    if (base.internalModel === '') {
      const { internalModel: _unset, ...rest } = base;
      base = rest;
    }
    // Repo-specific values override any global one (ADR-0022).
    if (localTestCmd !== undefined) base = { ...base, testCommand: localTestCmd || undefined };
    const { browser: _never, ...shared } = base;
    const browser = this.browserSettings();
    return browser ? { ...shared, browser } : shared;
  }

  private browserSettings(): BrowserSettings | undefined {
    const raw = this.d.repo.setting('browser_test');
    if (!raw) return undefined;
    try {
      return JSON.parse(raw) as BrowserSettings;
    } catch {
      return undefined;
    }
  }

  updateSettings(patch: SettingsPatch): HubSettings {
    const { testCommand, browser, table: sentTable, automation: sentAutomation, ...rest } = patch;
    // `table: null` restores the built-in table.
    const globalPatch: Partial<HubSettings> = { ...rest, ...(sentTable === null ? { table: DEFAULT_TABLE } : sentTable ? { table: sentTable } : {}) };
    // Validate before touching anything, so a bad table saves nothing.
    if (globalPatch.table) {
      // normalizeTable repairs bad chains silently, so the patch is validated as sent and stored normalized.
      const sent = globalPatch.table;
      const bad = sent.version === 2 && Array.isArray(sent.rows) && Array.isArray(sent.defaultChain) ? validateTable(sent) : undefined;
      if (bad) throw new HubError(bad);
      globalPatch.table = normalizeTable(sent);
    }
    if ('testCommand' in patch) {
      this.d.repo.setSetting('test_command', testCommand ?? '');
    }
    if ('browser' in patch) this.d.repo.setSetting('browser_test', browser ? JSON.stringify(browser) : '');
    const current = this.settings();
    const { testCommand: _ignored, browser: _repoOnly, ...globalCurrent } = current;
    // The UI only ever sees a mask for the key, so a patch without it (or with the mask) keeps the stored one.
    if (globalPatch.local && (globalPatch.local.apiKey === undefined || globalPatch.local.apiKey === LOCAL_API_KEY_MASK)) {
      const { apiKey: _drop, ...noKey } = globalPatch.local;
      const stored = globalCurrent.local?.apiKey;
      globalPatch.local = stored ? { ...noKey, apiKey: stored } : noKey;
    } else if (globalPatch.local?.apiKey === '') {
      // An empty key clears the stored one.
      const { apiKey: _clear, ...noKey } = globalPatch.local;
      globalPatch.local = noKey;
    }
    // `automation` and `automation.kinds` merge with the current value, like `local`'s key above.
    if (sentAutomation) globalPatch.automation = mergeAutomation(globalCurrent.automation ?? DEFAULT_AUTOMATION, sentAutomation);
    const nextGlobal: Partial<HubSettings> = { ...globalCurrent, ...globalPatch };
    // `internalModel: ''` unsets it (JSON drops `undefined`, so the UI cannot send that).
    if (globalPatch.internalModel === '') delete nextGlobal.internalModel;
    this.d.repo.setSetting('router', JSON.stringify(nextGlobal));
    if (globalPatch.table?.defaultChain[0]) this.d.repo.setSetting('default_model', globalPatch.table.defaultChain[0]);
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
   * When `internalModel` is set it goes first for every caller (classifier, flow generation,
   * city organizing). If that model is local and does not answer, the next one is used and a
   * single `local.internalFallback` notice is raised until a local model answers again.
   */
  async structured<T>(
    prompt: string,
    schema: object,
    parse: (output: unknown) => T | undefined,
    models: string[] = CLASSIFIERS,
  ): Promise<{ value: T; usage?: UsageEvent; model: ModelRef } | undefined> {
    const internal = this.settings().internalModel;
    const order = internal ? [internal, ...models.filter((m) => m !== internal)] : models;
    let internalFailed = false;
    for (const id of order) {
      const isInternal = id === internal;
      const model = this.d.catalog().get(id);
      const adapter = model && this.d.adapterFor(model.provider);
      const usable =
        !!model && !!adapter?.structured && this.hasQuota(model.provider) && (model.provider !== 'local' || !!this.d.localOnline?.());
      if (!usable) {
        if (isInternal) internalFailed = true;
        continue;
      }
      try {
        const { output, usage } = await adapter!.structured!({ prompt, model: id, schema, cwd: this.d.repoPath });
        const value = parse(output);
        if (value !== undefined) {
          if (isInternal && model!.provider === 'local') this.internalNoticed = false;
          else if (internalFailed && internal && !this.internalNoticed && (this.d.catalog().get(internal)?.provider ?? (internal.startsWith('local/') ? 'local' : undefined)) === 'local') {
            this.internalNoticed = true;
            this.d.notify?.(msg('local.internalFallback', { model: model!.label }));
          }
          return { value, usage, model: model! };
        }
      } catch {
        // Try the next model.
      }
      if (isInternal) internalFailed = true;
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

  /** Fase 19: strict priority over the level's chain (or the default chain). `after` keeps only the steps past that id. */
  route(
    level: number | undefined,
    opts: { estimatedTokens?: number; manual?: string; exclude?: Provider[]; after?: string } = {},
  ): { chosen?: ModelRef; steps: RouteStep[] } {
    const s = this.settings();
    let chain = chainFor(s.table, level);
    if (opts.after) {
      const i = chain.indexOf(opts.after);
      chain = i >= 0 ? chain.slice(i + 1) : chain;
    }
    const states = new Map<string, StepState>();
    for (const id of new Set([...chain, ...(opts.manual ? [opts.manual] : [])])) states.set(id, this.stepState(id, opts.estimatedTokens));
    return pick({ chain, manual: opts.manual, states, exclude: opts.exclude, switchAtPct: s.switchAtPct });
  }

  private stepState(id: string, estimatedTokens?: number): StepState {
    const model = this.d.catalog().get(id);
    if (!model) {
      // Only installed adapters fill the catalog, so a missing CLI shows up here: infer the provider from the id.
      const p = providerOf(id);
      return p && !this.d.adapterFor(p) && this.d.hasAdapter?.(p) ? { notInstalled: true } : {};
    }
    if (!this.d.adapterFor(model.provider)) return { model, notInstalled: true };
    if (model.provider === 'local') return { model, offline: !this.d.localOnline?.() };
    return {
      model,
      used5h: this.window(model.provider, '5h')?.usedPct,
      used7d: this.window(model.provider, '7d')?.usedPct,
      projection: this.projectionFor(model.provider, estimatedTokens),
    };
  }

  /** What each row of the table would pick right now (`key` = 'default' or the row's levels). */
  routePreview(): RoutePreview[] {
    const s = this.settings();
    const one = (key: string, chain: string[]) => {
      const r = pick({ chain, states: new Map(chain.map((id) => [id, this.stepState(id)])), switchAtPct: s.switchAtPct });
      return { key, steps: r.steps, chosen: r.chosen?.model };
    };
    return [one('default', s.table.defaultChain), ...s.table.rows.map((r) => one(rowKey(r.levels), r.chain))];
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
