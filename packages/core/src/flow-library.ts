import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, watch, writeFileSync, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { Cron } from 'croner';
import type { FlowEntry } from '@hub/shared';
import {
  EXCLUSIVE_TEMPLATES,
  TEMPLATES,
  estimateFlow,
  flowToYaml,
  nextScheduled,
  parseFlowYaml,
  slugify,
  triggerLabel,
  validateFlow,
  type Flow,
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
  private saved = new Map<string, { flow?: Flow; yaml: string; error?: string }>();
  private watcher?: FSWatcher;
  private debounce?: ReturnType<typeof setTimeout>;
  private jobs: Cron[] = [];

  constructor(
    repoPath: string,
    private readonly opts: {
      knownModels: () => ReadonlySet<string>;
      /** Exclusive templates are listed while their cosmetic is equipped (Arquitecto). */
      exclusive?: () => boolean;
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
    const next = new Map<string, { flow?: Flow; yaml: string; error?: string }>();
    if (existsSync(this.dir)) {
      for (const file of readdirSync(this.dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
        const yaml = readFileSync(join(this.dir, file), 'utf8');
        const r = parseFlowYaml(yaml);
        const slug = file.replace(/\.ya?ml$/, '');
        next.set(
          slug,
          r.ok
            ? { flow: r.flow, yaml }
            : { yaml, error: r.issues.map((i) => `${i.line ? `línea ${i.line} · ` : ''}${i.path}: ${i.message}`).join('\n') },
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
    if (s?.error) throw new Error(`El flujo ${slug}.yaml tiene errores:\n${s.error}`);
    const t = this.templates()[slug];
    if (!t) return undefined;
    const r = validateFlow(t);
    return r.ok ? { slug, flow: r.flow, source: 'template' } : undefined;
  }

  private templates(): Record<string, Record<string, unknown>> {
    return this.opts.exclusive?.() ? { ...TEMPLATES, ...EXCLUSIVE_TEMPLATES } : TEMPLATES;
  }

  entries(): FlowEntry[] {
    const out: FlowEntry[] = [];
    for (const [slug, s] of this.saved) {
      const base = { slug, yaml: s.yaml, source: 'saved' as const };
      if (!s.flow) {
        out.push({ ...base, name: slug, trigger: '—', steps: 0, estimate: 0, error: s.error });
        continue;
      }
      const next = nextScheduled(s.flow.trigger);
      out.push({
        ...base,
        name: s.flow.name,
        description: s.flow.description,
        trigger: triggerLabel(s.flow.trigger),
        steps: s.flow.steps.length,
        estimate: estimateFlow(s.flow).total,
        ...(next ? { nextRun: next.toISOString() } : {}),
      });
    }
    for (const [slug, t] of Object.entries(this.templates())) {
      if (this.saved.has(slug)) continue;
      const r = validateFlow(t);
      if (!r.ok) continue;
      out.push({
        slug,
        yaml: flowToYaml(r.flow),
        source: 'template',
        name: r.flow.name,
        description: r.flow.description,
        trigger: triggerLabel(r.flow.trigger),
        steps: r.flow.steps.length,
        estimate: estimateFlow(r.flow).total,
      });
    }
    return out;
  }

  /** Validates and writes the flow; the slug follows the name. Returns the slug. */
  save(yaml: string, previousSlug?: string): { slug: string; warnings: string[] } {
    const r = parseFlowYaml(yaml, this.opts.knownModels());
    if (!r.ok) {
      throw new Error(`El flujo no es válido:\n${r.issues.map((i) => `${i.line ? `línea ${i.line} · ` : ''}${i.path}: ${i.message}`).join('\n')}`);
    }
    const slug = slugify(r.flow.name);
    if (slug !== previousSlug && this.saved.has(slug)) throw new Error(`Ya existe un flujo llamado «${r.flow.name}».`);
    mkdirSync(this.dir, { recursive: true });
    // Keep the user's formatting and comments: write their text, not a re-serialization.
    const tmp = join(this.dir, `.${slug}.yaml.tmp`);
    writeFileSync(tmp, yaml.endsWith('\n') ? yaml : `${yaml}\n`);
    renameSync(tmp, join(this.dir, `${slug}.yaml`));
    if (previousSlug && previousSlug !== slug && this.saved.has(previousSlug)) this.remove(previousSlug);
    this.reload();
    return { slug, warnings: r.warnings.map((w) => `${w.path}: ${w.message}`) };
  }

  remove(slug: string): void {
    for (const ext of ['yaml', 'yml']) {
      const f = join(this.dir, `${slug}.${ext}`);
      if (existsSync(f)) unlinkSync(f);
    }
    this.reload();
  }
}
