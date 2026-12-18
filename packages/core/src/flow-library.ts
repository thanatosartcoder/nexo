import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { Cron } from 'croner';
import { HubError, msg, type FlowEntry } from '@hub/shared';
import {
  estimateFlow,
  exclusiveTemplates,
  flowToYaml,
  issueLine,
  nextScheduled,
  parseFlowYaml,
  slugify,
  templates,
  triggerMsg,
  validateFlow,
  type Flow,
  type FlowIssue,
} from '@hub/workflows';

export interface LoadedFlow {
  slug: string;
  flow: Flow;
  source: FlowEntry['source'];
}

/**
 * Flows live in .hub/flujos/<slug>.yaml, versioned with the user's repo (SPEC §9.1).
 * A watcher reloads edits made outside the app; invalid files are listed with
 * their error and never run.
 */
export class FlowLibrary {
  readonly dir: string;
  private saved = new Map<string, { flow?: Flow; yaml: string; error?: string; issues?: FlowIssue[] }>();
  private watcher?: FSWatcher;
  private debounce?: ReturnType<typeof setTimeout>;
  private jobs: Cron[] = [];

  constructor(
    repoPath: string,
    private readonly opts: {
      knownModels: () => ReadonlySet<string>;
      /** Exclusive templates are listed while their cosmetic is equipped (Arquitecto). */
      exclusive?: () => boolean;
      /** UI language: built-in templates are listed (and saved) in it (Fase 18 §4.3). Spanish by default. */
      locale?: () => 'es' | 'en';
      onChange: () => void;
      /** A schedule trigger fired. */
      onSchedule: (entry: LoadedFlow) => void;
    },
  ) {
    this.dir = join(repoPath, '.hub', 'flujos');
  }

  start(): void {
    mkdirSync(this.dir, { recursive: true });
    this.reload();
    try {
      this.watcher = watch(this.dir, () => {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => {
          this.reload();
          this.opts.onChange();
        }, 150);
      });
      this.watcher.unref?.();
    } catch {
      // No watcher (unsupported FS): edits from the app still reload.
    }
  }

  close(): void {
    this.watcher?.close();
    clearTimeout(this.debounce);
    for (const j of this.jobs) j.stop();
    this.jobs = [];
  }

  reload(): void {
    const next = new Map<string, { flow?: Flow; yaml: string; error?: string; issues?: FlowIssue[] }>();
    if (existsSync(this.dir)) {
      for (const file of readdirSync(this.dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
        const yaml = readFileSync(join(this.dir, file), 'utf8');
        const r = parseFlowYaml(yaml);
        const slug = file.replace(/\.ya?ml$/, '');
        next.set(
          slug,
          r.ok
            ? { flow: r.flow, yaml }
            : { yaml, error: issueList(r.issues), issues: r.issues },
        );
      }
    }
    this.saved = next;
    this.schedule();
  }

  /** Cron jobs for saved flows with a schedule trigger. */
  private schedule(): void {
    for (const j of this.jobs) j.stop();
    this.jobs = [];
    for (const e of this.valid()) {
      if (e.flow.trigger.type !== 'schedule') continue;
      const job = new Cron(e.flow.trigger.cron, { unref: true, protect: true }, () => this.opts.onSchedule(e));
      this.jobs.push(job);
    }
  }

  /** Saved, valid flows (the ones triggers can run). */
  valid(): LoadedFlow[] {
    return [...this.saved.entries()].flatMap(([slug, s]) => (s.flow ? [{ slug, flow: s.flow, source: 'saved' as const }] : []));
  }

  get(slug: string): LoadedFlow | undefined {
    const s = this.saved.get(slug);
    if (s?.flow) return { slug, flow: s.flow, source: 'saved' };
    if (s?.error) throw new HubError(msg('flow.fileHasErrors', { slug, errors: s.error }));
    const t = this.templates()[slug];
    if (!t) return undefined;
    // A built-in template the person saved (under its localized name) runs as their file.
    const twin = this.savedTwin(slug);
    if (twin) return this.get(twin);
    const r = validateFlow(t);
    return r.ok ? { slug, flow: r.flow, source: 'template' } : undefined;
  }

  /**
   * Saved slug that stands for a built-in template: its own key, or its name slugified in either
   * language (saving "Quick bugfix" writes quick-bugfix.yaml for the bugfix-rapido template).
   */
  private savedTwin(templateSlug: string): string | undefined {
    for (const locale of ['es', 'en'] as const) {
      const all = { ...templates(locale), ...exclusiveTemplates(locale) } as Record<string, { name?: unknown }>;
      const name = all[templateSlug]?.name;
      if (typeof name !== 'string') continue;
      const slug = slugify(name);
      if (slug !== templateSlug && this.saved.has(slug)) return slug;
    }
    return undefined;
  }

  private templates(): Record<string, Record<string, unknown>> {
    const locale = this.opts.locale?.() ?? 'es';
    return this.opts.exclusive?.() ? { ...templates(locale), ...exclusiveTemplates(locale) } : templates(locale);
  }

  entries(): FlowEntry[] {
    const out: FlowEntry[] = [];
    for (const [slug, s] of this.saved) {
      const base = { slug, yaml: s.yaml, source: 'saved' as const };
      if (!s.flow) {
        out.push({ ...base, name: slug, trigger: '—', steps: 0, estimate: 0, error: s.error, ...(s.issues ? { issues: s.issues } : {}) });
        continue;
      }
      const next = nextScheduled(s.flow.trigger);
      out.push({
        ...base,
        name: s.flow.name,
        description: s.flow.description,
        ...triggerFields(s.flow),
        steps: s.flow.steps.length,
        estimate: estimateFlow(s.flow).total,
        ...(next ? { nextRun: next.toISOString() } : {}),
      });
    }
    for (const [slug, t] of Object.entries(this.templates())) {
      if (this.saved.has(slug) || this.savedTwin(slug)) continue;
      const r = validateFlow(t);
      if (!r.ok) continue;
      out.push({
        slug,
        yaml: flowToYaml(r.flow),
        source: 'template',
        name: r.flow.name,
        description: r.flow.description,
        ...triggerFields(r.flow),
        steps: r.flow.steps.length,
        estimate: estimateFlow(r.flow).total,
      });
    }
    return out;
  }

  /** Validates and writes the flow; the slug follows the name. Returns the slug. */
  save(yaml: string, previousSlug?: string): { slug: string; warnings: string[]; issues: FlowIssue[] } {
    const r = parseFlowYaml(yaml, this.opts.knownModels());
    if (!r.ok) {
      throw new HubError(msg('flow.invalid', { errors: issueList(r.issues) }));
    }
    const slug = slugify(r.flow.name);
    if (slug !== previousSlug && this.saved.has(slug)) throw new HubError(msg('flow.nameTaken', { name: r.flow.name }));
    mkdirSync(this.dir, { recursive: true });
    // Keep the user's formatting and comments: write their text, not a re-serialization.
    const tmp = join(this.dir, `.${slug}.yaml.tmp`);
    writeFileSync(tmp, yaml.endsWith('\n') ? yaml : `${yaml}\n`);
    renameSync(tmp, join(this.dir, `${slug}.yaml`));
    if (previousSlug && previousSlug !== slug && this.saved.has(previousSlug)) this.remove(previousSlug);
    this.reload();
    return { slug, warnings: r.warnings.map((w) => `${w.path}: ${w.message}`), issues: r.warnings };
  }

  remove(slug: string): void {
    for (const ext of ['yaml', 'yml']) {
      const f = join(this.dir, `${slug}.${ext}`);
      if (existsSync(f)) unlinkSync(f);
    }
    this.reload();
  }
}

/** English, one issue per line (`line N · path: message`); the issues' own codes travel with the YAML check in the UI. */
function issueList(issues: FlowIssue[]): string {
  return issues.map(issueLine).join('\n');
}

function triggerFields(flow: Flow): Pick<FlowEntry, 'trigger' | 'triggerMsg'> {
  const m = triggerMsg(flow.trigger);
  return { trigger: m.message, triggerMsg: m };
}
