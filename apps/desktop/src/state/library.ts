import { useMemo } from 'react';
import type { LibraryScope, ReusablePrompt, ReusableRule } from '@hub/shared';
import { useHub } from './store';

/** Higher wins, same order as the core's PromptLibrary: repo > profile > global. */
const PRIORITY: Record<LibraryScope, number> = { global: 0, profile: 1, repo: 2 };

const norm = (p: string) => p.replace(/[\\/]+$/, '');

function pick<T extends { slug: string; scope: LibraryScope; scopeId: string }>(items: T[], repoPath: string, profileIds: Set<string>): T[] {
  const out = new Map<string, T>();
  for (const it of items) {
    const applies =
      it.scope === 'global' || (it.scope === 'profile' && profileIds.has(it.scopeId)) || (it.scope === 'repo' && norm(it.scopeId) === repoPath);
    if (!applies) continue;
    const prev = out.get(it.slug);
    if (!prev || PRIORITY[it.scope] > PRIORITY[prev.scope]) out.set(it.slug, it);
  }
  return [...out.values()];
}

export interface ApplicableLibrary {
  /** Rules that apply to the active repo, one per slug, by title. */
  rules: ReusableRule[];
  /** Prompts that apply to the active repo, one per slug, most used first. */
  prompts: ReusablePrompt[];
  ruleBySlug: Map<string, ReusableRule>;
  /** Auto-applied rules without a role filter: they reach every run of the repo. */
  autoRules: ReusableRule[];
}

/** The library as the core resolves it for the active repo (Plan 5, Fase 16). */
export function useApplicableLibrary(): ApplicableLibrary {
  const rules = useHub((s) => s.rules);
  const prompts = useHub((s) => s.prompts);
  const profiles = useHub((s) => s.profiles);
  const repoPath = useHub((s) => s.repoPath);
  return useMemo(() => {
    const repo = norm(repoPath ?? '');
    const profileIds = new Set(profiles.filter((p) => p.repos.some((r) => norm(r) === repo)).map((p) => p.id));
    const applicableRules = pick(rules, repo, profileIds).sort((a, b) => a.title.localeCompare(b.title));
    const applicablePrompts = pick(prompts, repo, profileIds).sort((a, b) => b.usageCount - a.usageCount || a.title.localeCompare(b.title));
    return {
      rules: applicableRules,
      prompts: applicablePrompts,
      ruleBySlug: new Map(applicableRules.map((r) => [r.slug, r])),
      autoRules: applicableRules.filter((r) => r.autoApply && r.roles.length === 0),
    };
  }, [rules, prompts, profiles, repoPath]);
}

/** Case-insensitive multi-word match over title, slug, tags and description. */
export function matchesLibraryQuery(item: { title: string; slug: string; tags: string[]; description?: string }, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = `${item.title} ${item.slug} ${item.tags.join(' ')} ${item.description ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}
