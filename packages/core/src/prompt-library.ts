import { resolve } from 'node:path';
import { AGENT } from './agent-text';
import { newId, now, type GlobalDb } from '@hub/db';
import { HubError, isValidLibrarySlug, msg, slugifyLibraryName, type HubCommand, type Msg, type LibraryScope, type ReusablePrompt, type ReusableRule } from '@hub/shared';

/** Hard cap for the `## Reglas activas` block appended to systemAppend (Plan 5, Fase 16). */
export const MAX_RULES_BLOCK_CHARS = 12_000;

export type RuleInput = Omit<ReusableRule, 'id' | 'updatedAt'> & { id?: string };
export type PromptInput = Omit<ReusablePrompt, 'id' | 'usageCount' | 'updatedAt'> & { id?: string };

export interface LibraryContext {
  repoPath: string;
  profileIds: string[];
}

export interface EffectiveRules {
  rules: ReusableRule[];
  missingSlugs: string[];
  truncated: boolean;
  formattedBlock: string;
}

type Row = Record<string, any>;

const SCOPES: readonly LibraryScope[] = ['global', 'profile', 'repo'];
const RULES_HEADER = AGENT.rulesHeader;

function parseList(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function cleanList(list: readonly string[] | undefined): string[] {
  return [...new Set((list ?? []).map((s) => s.trim()).filter(Boolean))];
}

function toRule(r: Row): ReusableRule {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    ...(r.description ? { description: r.description } : {}),
    body: r.body,
    scope: r.scope,
    scopeId: r.scope_id,
    autoApply: !!r.auto_apply,
    roles: parseList(r.roles_json),
    tags: parseList(r.tags_json),
    updatedAt: r.updated_at,
  };
}

function toPrompt(r: Row): ReusablePrompt {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    ...(r.description ? { description: r.description } : {}),
    body: r.body,
    scope: r.scope,
    scopeId: r.scope_id,
    ruleSlugs: parseList(r.rule_slugs_json),
    tags: parseList(r.tags_json),
    usageCount: Number(r.usage_count) || 0,
    updatedAt: r.updated_at,
  };
}

/** Higher wins: repo > profile > global. */
const PRIORITY: Record<LibraryScope, number> = { global: 0, profile: 1, repo: 2 };

interface StarterRule {
  slug: string;
  title: string;
  body: string;
  autoApply: boolean;
  roles: string[];
  tags: string[];
}

interface StarterPrompt {
  slug: string;
  title: string;
  body: string;
  ruleSlugs: string[];
  tags: string[];
}

const STARTER_RULES: StarterRule[] = [
  {
    slug: 'verificar-antes-de-cerrar',
    title: 'Verificar antes de cerrar',
    body: 'Antes de dar la tarea por terminada, ejecuta los tests y el typecheck del proyecto y confirma que pasan. Si algo falla, dilo explícitamente con la salida relevante.',
    autoApply: false,
    roles: ['implementer', 'tester'],
    tags: ['calidad'],
  },
  {
    slug: 'cambios-minimos',
    title: 'Cambios mínimos',
    body: 'Limita los cambios a lo que pide la tarea. No refactorices código no relacionado ni cambies formato de archivos que no tocas.',
    autoApply: false,
    roles: [],
    tags: ['estilo'],
  },
  {
    slug: 'seguridad-y-validacion',
    title: 'Seguridad y validación',
    body: 'Valida todas las entradas externas, no registres secretos ni tokens y no construyas SQL o comandos de shell concatenando texto del usuario.',
    autoApply: false,
    roles: [],
    tags: ['seguridad'],
  },
  {
    slug: 'estilo-y-tests',
    title: 'Estilo y tests',
    body: 'Sigue las convenciones existentes del repositorio (nombres, estructura, formato) y añade o actualiza tests para cada cambio de comportamiento.',
    autoApply: false,
    roles: ['implementer'],
    tags: ['estilo', 'tests'],
  },
];

const STARTER_PROMPTS: StarterPrompt[] = [
  {
    slug: 'arquitecto-de-tarea',
    title: 'Arquitecto de tarea',
    body: 'Analiza la tarea «{{tarea}}» en el repo {{repo}}.\n\n{{descripcion}}\n\nPropón un plan paso a paso: archivos a tocar, riesgos y cómo verificarlo. No escribas código todavía.',
    ruleSlugs: ['cambios-minimos'],
    tags: ['plan'],
  },
  {
    slug: 'revisar-pr',
    title: 'Revisar PR',
    body: 'Revisa los cambios de la rama {{rama}} ({{tarea}}). Archivos cambiados:\n{{archivos}}\n\nBusca bugs, casos borde sin cubrir y problemas de seguridad. Prioriza por gravedad.',
    ruleSlugs: ['seguridad-y-validacion'],
    tags: ['revisión'],
  },
  {
    slug: 'corregir-bug',
    title: 'Corregir bug',
    body: 'Corrige el bug: {{tarea}}.\n\n{{descripcion}}\n\nPrimero reprodúcelo con un test que falle, luego aplica la corrección mínima y confirma que el test pasa.',
    ruleSlugs: ['cambios-minimos', 'verificar-antes-de-cerrar'],
    tags: ['bug'],
  },
  {
    slug: 'escribir-tests',
    title: 'Escribir tests',
    body: 'Escribe tests para {{modulo|el módulo afectado}} relacionados con «{{tarea}}». Cubre el caso feliz, errores y casos borde.',
    ruleSlugs: ['estilo-y-tests'],
    tags: ['tests'],
  },
];

/**
 * Reusable rules & prompts library over ~/.hub-ia/global.sqlite (Plan 5, Fase 16).
 * Resolution order for the same slug: repo > profile > global.
 */
export class PromptLibrary {
  constructor(private readonly db: GlobalDb) {}

  // ── Reads ──────────────────────────────────────────────────────────────────

  listRules(): ReusableRule[] {
    return (this.db.prepare('SELECT * FROM rules ORDER BY title COLLATE NOCASE, scope, scope_id').all() as Row[]).map(toRule);
  }

  listPrompts(): ReusablePrompt[] {
    return (this.db.prepare('SELECT * FROM prompts ORDER BY title COLLATE NOCASE, scope, scope_id').all() as Row[]).map(toPrompt);
  }

  // ── Rules ──────────────────────────────────────────────────────────────────

  saveRule(input: RuleInput): ReusableRule {
    const base = this.normalize('rules', input, 'regla');
    const roles = cleanList(input.roles);
    const tags = cleanList(input.tags);
    const at = now();
    if (input.id && this.db.prepare('SELECT 1 FROM rules WHERE id = ?').get(input.id)) {
      const prev = this.db.prepare('SELECT slug FROM rules WHERE id = ?').get(input.id) as { slug: string };
      this.tx(() => {
        this.db
          .prepare(
            `UPDATE rules SET slug = ?, title = ?, description = ?, body = ?, scope = ?, scope_id = ?, auto_apply = ?,
             roles_json = ?, tags_json = ?, updated_at = ? WHERE id = ?`,
          )
          .run(base.slug, base.title, base.description, base.body, base.scope, base.scopeId, input.autoApply ? 1 : 0, JSON.stringify(roles), JSON.stringify(tags), at, input.id!);
        // A renamed slug keeps prompt links when no other rule still answers to the old one.
        if (prev.slug !== base.slug) this.renameLinkedSlug(prev.slug, base.slug);
      });
      return this.rule(input.id)!;
    }
    const id = newId('rule');
    this.db
      .prepare(
        `INSERT INTO rules (id, slug, title, description, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, base.slug, base.title, base.description, base.body, base.scope, base.scopeId, input.autoApply ? 1 : 0, JSON.stringify(roles), JSON.stringify(tags), at);
    return this.rule(id)!;
  }

  deleteRule(id: string): void {
    const row = this.db.prepare('SELECT slug FROM rules WHERE id = ?').get(id) as { slug: string } | undefined;
    if (!row) throw new HubError(msg('library.ruleGone'));
    this.tx(() => {
      this.db.prepare('DELETE FROM rules WHERE id = ?').run(id);
      // Overrides in other scopes still answer to the slug: keep prompt links.
      if (!this.ruleSlugExists(row.slug)) this.unlinkSlug(row.slug);
    });
  }

  toggleRuleAutoApply(id: string, autoApply: boolean): ReusableRule {
    const res = this.db.prepare('UPDATE rules SET auto_apply = ?, updated_at = ? WHERE id = ?').run(autoApply ? 1 : 0, now(), id);
    if (!res.changes) throw new HubError(msg('library.ruleGone'));
    return this.rule(id)!;
  }

  // ── Prompts ────────────────────────────────────────────────────────────────

  savePrompt(input: PromptInput): ReusablePrompt {
    const base = this.normalize('prompts', input, 'prompt');
    const ruleSlugs = cleanList(input.ruleSlugs);
    const bad = ruleSlugs.find((s) => !isValidLibrarySlug(s));
    if (bad) throw new HubError(msg('library.badRuleSlug', { slug: bad }));
    const tags = cleanList(input.tags);
    const at = now();
    if (input.id && this.db.prepare('SELECT 1 FROM prompts WHERE id = ?').get(input.id)) {
      this.db
        .prepare(
          `UPDATE prompts SET slug = ?, title = ?, description = ?, body = ?, scope = ?, scope_id = ?, rule_slugs_json = ?,
           tags_json = ?, updated_at = ? WHERE id = ?`,
        )
        .run(base.slug, base.title, base.description, base.body, base.scope, base.scopeId, JSON.stringify(ruleSlugs), JSON.stringify(tags), at, input.id);
      return this.prompt(input.id)!;
    }
    const id = newId('prompt');
    this.db
      .prepare(
        `INSERT INTO prompts (id, slug, title, description, body, scope, scope_id, rule_slugs_json, tags_json, usage_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(id, base.slug, base.title, base.description, base.body, base.scope, base.scopeId, JSON.stringify(ruleSlugs), JSON.stringify(tags), at);
    return this.prompt(id)!;
  }

  deletePrompt(id: string): void {
    const res = this.db.prepare('DELETE FROM prompts WHERE id = ?').run(id);
    if (!res.changes) throw new HubError(msg('library.promptGone'));
  }

  markPromptUsed(id: string): void {
    this.db.prepare('UPDATE prompts SET usage_count = usage_count + 1 WHERE id = ?').run(id);
  }

  // ── Starters ───────────────────────────────────────────────────────────────

  /** Inserts the starter rules and prompts in the global scope; existing slugs are left untouched. */
  seedDefaults(): { rulesAdded: number; promptsAdded: number } {
    let rulesAdded = 0;
    let promptsAdded = 0;
    const at = now();
    this.tx(() => {
      const insRule = this.db.prepare(
        `INSERT OR IGNORE INTO rules (id, slug, title, description, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
         VALUES (?, ?, ?, '', ?, 'global', '', ?, ?, ?, ?)`,
      );
      for (const r of STARTER_RULES) {
        rulesAdded += Number(insRule.run(newId('rule'), r.slug, r.title, r.body, r.autoApply ? 1 : 0, JSON.stringify(r.roles), JSON.stringify(r.tags), at).changes);
      }
      const insPrompt = this.db.prepare(
        `INSERT OR IGNORE INTO prompts (id, slug, title, description, body, scope, scope_id, rule_slugs_json, tags_json, usage_count, updated_at)
         VALUES (?, ?, ?, '', ?, 'global', '', ?, ?, 0, ?)`,
      );
      for (const p of STARTER_PROMPTS) {
        promptsAdded += Number(insPrompt.run(newId('prompt'), p.slug, p.title, p.body, JSON.stringify(p.ruleSlugs), JSON.stringify(p.tags), at).changes);
      }
    });
    return { rulesAdded, promptsAdded };
  }

  // ── Resolution ─────────────────────────────────────────────────────────────

  resolvePrompt(slug: string, ctx: LibraryContext): ReusablePrompt | undefined {
    const rows = (this.db.prepare('SELECT * FROM prompts WHERE slug = ?').all(slug) as Row[]).map(toPrompt);
    return this.pickByScope(rows, ctx).get(slug);
  }

  resolveEffectiveRules(ctx: LibraryContext & { role?: string; explicitSlugs?: string[]; maxChars?: number }): EffectiveRules {
    const all = (this.db.prepare('SELECT * FROM rules').all() as Row[]).map(toRule);
    const bySlug = this.pickByScope(all, ctx);

    const chosen: ReusableRule[] = [];
    const seen = new Set<string>();
    const auto = [...bySlug.values()]
      .filter((r) => r.autoApply && (r.roles.length === 0 || (!!ctx.role && r.roles.includes(ctx.role))))
      .sort((a, b) => a.title.localeCompare(b.title));
    for (const r of auto) {
      seen.add(r.slug);
      chosen.push(r);
    }
    const missingSlugs: string[] = [];
    for (const slug of cleanList(ctx.explicitSlugs)) {
      if (seen.has(slug)) continue;
      seen.add(slug);
      // Explicit attachment always wins over autoApply and role filters.
      const r = bySlug.get(slug);
      if (r) chosen.push(r);
      else missingSlugs.push(slug);
    }

    const maxChars = ctx.maxChars ?? MAX_RULES_BLOCK_CHARS;
    const rules: ReusableRule[] = [];
    let block = RULES_HEADER;
    let truncated = false;
    for (const r of chosen) {
      const piece = `### ${r.title} (${r.slug})\n${r.body.trim()}\n\n`;
      if (block.length + piece.length > maxChars) {
        truncated = true;
        break;
      }
      block += piece;
      rules.push(r);
    }
    return { rules, missingSlugs, truncated, formattedBlock: rules.length ? block.trimEnd() : '' };
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private rule(id: string): ReusableRule | undefined {
    const r = this.db.prepare('SELECT * FROM rules WHERE id = ?').get(id) as Row | undefined;
    return r ? toRule(r) : undefined;
  }

  private prompt(id: string): ReusablePrompt | undefined {
    const r = this.db.prepare('SELECT * FROM prompts WHERE id = ?').get(id) as Row | undefined;
    return r ? toPrompt(r) : undefined;
  }

  /** Applicable items per slug, keeping only the highest-priority scope. */
  private pickByScope<T extends { slug: string; scope: LibraryScope; scopeId: string }>(items: T[], ctx: LibraryContext): Map<string, T> {
    const repo = resolve(ctx.repoPath);
    const profiles = new Set(ctx.profileIds);
    const out = new Map<string, T>();
    for (const it of items) {
      const applies =
        it.scope === 'global' || (it.scope === 'profile' && profiles.has(it.scopeId)) || (it.scope === 'repo' && it.scopeId === repo);
      if (!applies) continue;
      const prev = out.get(it.slug);
      if (!prev || PRIORITY[it.scope] > PRIORITY[prev.scope]) out.set(it.slug, it);
    }
    return out;
  }

  private normalize(
    table: 'rules' | 'prompts',
    input: { id?: string; slug?: string; title: string; description?: string; body: string; scope: LibraryScope; scopeId?: string },
    noun: 'regla' | 'prompt',
  ) {
    const title = input.title?.trim();
    if (!title) throw new HubError(msg(noun === 'regla' ? 'library.ruleNeedsTitle' : 'library.promptNeedsTitle'));
    const body = input.body?.trim();
    if (!body) throw new HubError(msg(noun === 'regla' ? 'library.ruleNeedsBody' : 'library.promptNeedsBody'));
    if (!SCOPES.includes(input.scope)) throw new HubError(msg('library.unknownScope', { scope: String(input.scope) }));
    const rawScopeId = (input.scopeId ?? '').trim();
    const scopeId = input.scope === 'global' ? '' : input.scope === 'repo' ? (rawScopeId ? resolve(rawScopeId) : '') : rawScopeId;
    if (input.scope !== 'global' && !scopeId) {
      throw new HubError(msg(input.scope === 'repo' ? 'library.scopeRepoMissing' : 'library.scopeProfileMissing'));
    }
    const slug = slugifyLibraryName(input.slug?.trim() || title, noun);
    if (!isValidLibrarySlug(slug)) throw new HubError(msg('library.badSlug', { slug }));
    const dup = this.db
      .prepare(`SELECT id FROM ${table} WHERE scope = ? AND scope_id = ? AND slug = ? AND id != ?`)
      .get(input.scope, scopeId, slug, input.id ?? '');
    if (dup) {
      throw new HubError(msg(noun === 'regla' ? 'library.ruleSlugTaken' : 'library.promptSlugTaken', { slug }));
    }
    return { slug, title, description: input.description?.trim() ?? '', body, scope: input.scope, scopeId };
  }

  private ruleSlugExists(slug: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM rules WHERE slug = ? LIMIT 1').get(slug);
  }

  private promptsLinking(slug: string): { id: string; slugs: string[] }[] {
    // LIKE narrows the scan; the JSON parse confirms the exact slug.
    const rows = this.db.prepare(`SELECT id, rule_slugs_json FROM prompts WHERE rule_slugs_json LIKE ?`).all(`%"${slug}"%`) as Row[];
    return rows.map((r) => ({ id: r.id as string, slugs: parseList(r.rule_slugs_json) })).filter((r) => r.slugs.includes(slug));
  }

  private unlinkSlug(slug: string): void {
    const upd = this.db.prepare('UPDATE prompts SET rule_slugs_json = ? WHERE id = ?');
    for (const p of this.promptsLinking(slug)) upd.run(JSON.stringify(p.slugs.filter((s) => s !== slug)), p.id);
  }

  private renameLinkedSlug(from: string, to: string): void {
    if (this.ruleSlugExists(from)) return;
    const upd = this.db.prepare('UPDATE prompts SET rule_slugs_json = ? WHERE id = ?');
    for (const p of this.promptsLinking(from)) {
      upd.run(JSON.stringify([...new Set(p.slugs.map((s) => (s === from ? to : s)))]), p.id);
    }
  }

  /** Runs fn inside BEGIN/COMMIT unless a transaction is already open. */
  private tx(fn: () => void): void {
    if (this.db.isTransaction) return fn();
    this.db.exec('BEGIN');
    try {
      fn();
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}

export type LibraryCommand = Extract<HubCommand, { c: `library.${string}` | `rule.${string}` | `prompt.${string}` }>;

export const LIBRARY_COMMANDS: ReadonlySet<string> = new Set<LibraryCommand['c']>([
  'library.list',
  'library.seedDefaults',
  'rule.save',
  'rule.delete',
  'rule.toggleAutoApply',
  'prompt.save',
  'prompt.delete',
  'prompt.markUsed',
]);

export function isLibraryCommand(cmd: HubCommand): cmd is LibraryCommand {
  return LIBRARY_COMMANDS.has(cmd.c);
}

/** Applies one library command; the caller broadcasts `library.updated` afterwards. */
export function applyLibraryCommand(lib: PromptLibrary, cmd: LibraryCommand): { notice?: Msg } {
  switch (cmd.c) {
    case 'library.list':
      return {};
    case 'library.seedDefaults': {
      const { rulesAdded, promptsAdded } = lib.seedDefaults();
      return {
        notice:
          rulesAdded || promptsAdded
            ? msg('library.templatesAdded', { rules: rulesAdded, prompts: promptsAdded })
            : msg('library.templatesPresent'),
      };
    }
    case 'rule.save':
      lib.saveRule(cmd.rule);
      return {};
    case 'rule.delete':
      lib.deleteRule(cmd.id);
      return {};
    case 'rule.toggleAutoApply':
      lib.toggleRuleAutoApply(cmd.id, cmd.autoApply);
      return {};
    case 'prompt.save':
      lib.savePrompt(cmd.prompt);
      return {};
    case 'prompt.delete':
      lib.deletePrompt(cmd.id);
      return {};
    case 'prompt.markUsed':
      lib.markPromptUsed(cmd.id);
      return {};
  }
}
