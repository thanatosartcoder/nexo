import { useEffect, useMemo, useState } from 'react';
import { Copy, MessageSquareText, Plus, Save, Sparkles, Trash2 } from 'lucide-react';
import type { LibraryScope, ReusablePrompt } from '@hub/shared';
import { extractPromptVariables, slugifyLibraryName } from '@hub/shared';
import { Field, TextInput } from './fields';
import { BodyEditor, Chip, LibrarySearch, ScopeChips, ScopeFields, copyText, parseTags, useLibraryFilter, useScopeContext } from './LibraryParts';
import { Count, Glass, Pill, cx } from './primitives';
import { EmptyState } from './EmptyState';
import { useHub } from '../state/store';
import { useT } from '../i18n';

interface PromptDraft {
  id?: string;
  title: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  body: string;
  scope: LibraryScope;
  scopeId: string;
  ruleSlugs: string[];
  tags: string;
}

const EMPTY_DRAFT: PromptDraft = {
  title: '',
  slug: '',
  slugTouched: false,
  description: '',
  body: '',
  scope: 'global',
  scopeId: '',
  ruleSlugs: [],
  tags: '',
};

function draftOf(p: ReusablePrompt): PromptDraft {
  return {
    id: p.id,
    title: p.title,
    slug: p.slug,
    slugTouched: true,
    description: p.description ?? '',
    body: p.body,
    scope: p.scope,
    scopeId: p.scopeId,
    ruleSlugs: p.ruleSlugs,
    tags: p.tags.join(', '),
  };
}

/** Context Hub → Prompts: reusable prompt templates with {{variables}} and linked rules (Plan 5, Fase 16). */
export function PromptsTab() {
  const t = useT();
  const prompts = useHub((s) => s.prompts);
  const rules = useHub((s) => s.rules);
  const send = useHub((s) => s.send);
  const setContextTab = useHub((s) => s.setContextTab);
  const requestedId = useHub((s) => s.selectedLibraryId);
  const { repoPath, label } = useScopeContext();
  const { query, setQuery, scope, setScope, filtered } = useLibraryFilter(prompts, repoPath);

  /** One chip per rule slug (overrides in several scopes share the slug). */
  const ruleChoices = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const r of rules) if (!bySlug.has(r.slug)) bySlug.set(r.slug, r.title);
    return [...bySlug.entries()].map(([slug, title]) => ({ slug, title })).sort((a, b) => a.title.localeCompare(b.title));
  }, [rules]);

  const [selectedId, setSelectedId] = useState<string | undefined>(requestedId);
  const [draft, setDraft] = useState<PromptDraft>(EMPTY_DRAFT);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingKey, setPendingKey] = useState<string>();

  useEffect(() => {
    if (requestedId) setSelectedId(requestedId);
  }, [requestedId]);

  const selected = useMemo(() => prompts.find((p) => p.id === selectedId), [prompts, selectedId]);

  // Reload the form only when the selection or its saved version changes, not on every library broadcast.
  useEffect(() => {
    setConfirmDelete(false);
    setDraft(selected ? draftOf(selected) : EMPTY_DRAFT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.updatedAt]);

  useEffect(() => {
    if (!pendingKey) return;
    const hit = prompts.find((p) => `${p.scope}:${p.scopeId}:${p.slug}` === pendingKey);
    if (hit) {
      setSelectedId(hit.id);
      setPendingKey(undefined);
    }
  }, [prompts, pendingKey]);

  const patch = (p: Partial<PromptDraft>) => setDraft((d) => ({ ...d, ...p }));
  const slug = draft.slugTouched ? draft.slug : slugifyLibraryName(draft.title, 'prompt');
  const variables = useMemo(() => extractPromptVariables(draft.body), [draft.body]);
  const knownSlugs = useMemo(() => new Set(ruleChoices.map((r) => r.slug)), [ruleChoices]);
  const canSave = !!draft.title.trim() && !!draft.body.trim() && (draft.scope === 'global' || !!draft.scopeId);

  const save = () => {
    if (!canSave) return;
    send({
      c: 'prompt.save',
      prompt: {
        ...(draft.id ? { id: draft.id } : {}),
        slug,
        title: draft.title.trim(),
        ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
        body: draft.body,
        scope: draft.scope,
        scopeId: draft.scope === 'global' ? '' : draft.scopeId,
        ruleSlugs: draft.ruleSlugs,
        tags: parseTags(draft.tags),
      },
    });
    if (!draft.id) setPendingKey(`${draft.scope}:${draft.scope === 'global' ? '' : draft.scopeId}:${slug}`);
  };

  const remove = () => {
    if (!selected) return;
    if (!confirmDelete) return setConfirmDelete(true);
    send({ c: 'prompt.delete', id: selected.id });
    setSelectedId(undefined);
  };

  const toggleRule = (s: string) =>
    patch({ ruleSlugs: draft.ruleSlugs.includes(s) ? draft.ruleSlugs.filter((x) => x !== s) : [...draft.ruleSlugs, s] });
  /** Linked slugs whose rule no longer exists in any scope stay visible so they can be removed. */
  const orphanSlugs = draft.ruleSlugs.filter((s) => !knownSlugs.has(s));

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4">
      <Glass className="flex w-[340px] shrink-0 flex-col gap-3 p-4">
        <LibrarySearch value={query} onChange={setQuery} label={t('context.prompts.searchAria')} />
        <ScopeChips value={scope} onChange={setScope} />

        <div className="flex items-center justify-between px-1">
          <span className="label-mono">{t('context.prompts.list')}</span>
          <Count>{filtered.length}</Count>
        </div>

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <li className="py-10 text-center text-[13px] text-text-muted">
              {prompts.length ? t('context.prompts.noneMatch') : <EmptyState pose="reading" title={t('empty.context')} hint={t('context.prompts.noneYet')} />}
            </li>
          ) : (
            filtered.map((p) => {
              const active = p.id === selectedId;
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => setSelectedId(p.id)}
                    className={cx(
                      'w-full rounded-[14px] border px-3 py-2.5 text-left transition-colors',
                      // i18n-ignore class names, not text
                      active ? 'border-cta/50 bg-glass-hover' : 'border-transparent hover:bg-glass',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="label-mono truncate">{label(p.scope, p.scopeId)}</span>
                      {p.usageCount > 0 && <span className="ml-auto shrink-0 font-mono text-[10.5px] text-text-muted">{t('context.prompts.uses', { n: p.usageCount })}</span>}
                    </div>
                    <p className="mt-1 truncate text-[13.5px] text-text">{p.title}</p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                      /{p.slug}
                      {p.ruleSlugs.length ? ` · ${t('context.ruleCount', { n: p.ruleSlugs.length })}` : ''}
                    </p>
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <Pill
            variant="cta"
            className="w-full justify-center"
            onClick={() => {
              setSelectedId(undefined);
              setDraft(EMPTY_DRAFT);
            }}
          >
            <Plus size={14} /> {t('context.prompts.newPrompt')}
          </Pill>
          <Pill className="w-full justify-center" onClick={() => send({ c: 'library.seedDefaults' })}>
            <Sparkles size={14} /> {t('context.prompts.seed')}
          </Pill>
        </div>
      </Glass>

      <Glass className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="min-w-0">
            <p className="label-mono flex items-center gap-1.5 !text-blueprint">
              <MessageSquareText size={13} /> {selected ? t('context.prompts.headerPrompt') : t('context.prompts.newPrompt')}
            </p>
            <h2 className="mt-0.5 truncate text-[20px] font-light text-text">{draft.title.trim() || t('context.untitled')}</h2>
            <p className="mt-1 font-mono text-[11px] text-text-muted">/{slug}</p>
          </div>
          {selected && (
            <div className="flex shrink-0 items-center gap-2">
              <Pill onClick={() => copyText(selected.body)}>
                <Copy size={14} /> {t('context.copyMarkdown')}
              </Pill>
              <Pill variant={confirmDelete ? 'warning' : 'glass'} onClick={remove}>
                <Trash2 size={14} /> {confirmDelete ? t('context.confirmDelete') : t('context.deleteEntry')}
              </Pill>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('context.titleField')}>
            <TextInput value={draft.title} onChange={(e) => patch({ title: e.target.value })} placeholder={t('context.prompts.titlePlaceholder')} />
          </Field>
          {/* i18n-ignore "Slug" is a technical term, same in both languages */}
          <Field label="Slug" hint={t('context.prompts.slugHint')}>
            <TextInput
              value={slug}
              onChange={(e) => patch({ slug: e.target.value, slugTouched: true })}
              onBlur={() => patch({ slug: slugifyLibraryName(slug, 'prompt') })}
              className="font-mono"
            />
          </Field>
        </div>
        <ScopeFields scope={draft.scope} scopeId={draft.scopeId} onChange={(s, id) => patch({ scope: s, scopeId: id })} />
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('context.prompts.descField')}>
            <TextInput value={draft.description} onChange={(e) => patch({ description: e.target.value })} placeholder={t('context.prompts.descPlaceholder')} />
          </Field>
          <Field label={t('context.prompts.tagsField')}>
            <TextInput value={draft.tags} onChange={(e) => patch({ tags: e.target.value })} placeholder={t('context.prompts.tagsPlaceholder')} />
          </Field>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="label-mono">{t('context.prompts.linkedRules')}</span>
            <button type="button" onClick={() => setContextTab('rules')} className="text-[12px] text-text-muted hover:text-text">
              {t('context.prompts.newRuleLink')}
            </button>
          </div>
          {ruleChoices.length === 0 && orphanSlugs.length === 0 ? (
            <p className="text-[12px] text-text-muted">{t('context.prompts.noRules')}</p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {ruleChoices.map((r) => (
                <button
                  key={r.slug}
                  type="button"
                  aria-pressed={draft.ruleSlugs.includes(r.slug)}
                  title={`/${r.slug}`}
                  onClick={() => toggleRule(r.slug)}
                  className={cx('h-9 rounded-full px-3.5 text-[12.5px]', draft.ruleSlugs.includes(r.slug) ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
                >
                  {r.title}
                </button>
              ))}
              {orphanSlugs.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-pressed
                  title={t('context.prompts.orphanTitle')}
                  onClick={() => toggleRule(s)}
                  className="h-9 rounded-full px-3.5 text-[12.5px] text-warning hover:bg-glass-hover"
                >
                  {t('context.prompts.orphanLabel', { slug: s })}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="label-mono">{t('context.prompts.variables')}</span>
          {variables.length === 0 ? (
            <p className="text-[12px] text-text-muted">{t('context.prompts.variablesHelp')}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {variables.map((v) => (
                <Chip key={v.name} className={v.builtin ? 'text-gemini' : undefined}>
                  {v.builtin
                    ? t('context.prompts.varBuiltin', { name: v.name })
                    : v.defaultValue
                      ? t('context.prompts.varDefault', { name: v.name, value: v.defaultValue })
                      : t('context.prompts.varAsk', { name: v.name })}
                </Chip>
              ))}
            </div>
          )}
        </div>

        <BodyEditor
          label={t('context.prompts.bodyLabel')}
          value={draft.body}
          onChange={(v) => patch({ body: v })}
          placeholder={t('context.prompts.bodyPlaceholder')}
        />

        <div className="flex justify-end">
          <Pill variant="cta" disabled={!canSave} onClick={save}>
            <Save size={14} /> {t('context.prompts.save')}
          </Pill>
        </div>
      </Glass>
    </div>
  );
}
