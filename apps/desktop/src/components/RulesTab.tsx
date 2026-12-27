import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, Plus, Save, ScrollText, Sparkles, Trash2 } from 'lucide-react';
import type { LibraryScope, ReusableRule } from '@hub/shared';
import { slugifyLibraryName } from '@hub/shared';
// Load-bearing for chunking: dropping this value import moves ~48 kB of workflows code into the entry chunk.
import { ROLES } from '@hub/workflows';
import { Field, TextInput } from './fields';
import { BodyEditor, LibrarySearch, ScopeChips, ScopeFields, copyText, parseTags, useLibraryFilter, useScopeContext } from './LibraryParts';
import { Count, Glass, Pill, Toggle, cx } from './primitives';
import { EmptyState } from './EmptyState';
import { useHub } from '../state/store';
import { roleName } from '../state/roleLabels';
import { useT } from '../i18n';

/** Roles a rule can be limited to; approval steps never run an agent. */
const RULE_ROLES = ROLES.filter((r) => r !== 'approval');

interface RuleDraft {
  id?: string;
  title: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  body: string;
  scope: LibraryScope;
  scopeId: string;
  autoApply: boolean;
  roles: string[];
  tags: string;
}

const EMPTY_DRAFT: RuleDraft = {
  title: '',
  slug: '',
  slugTouched: false,
  description: '',
  body: '',
  scope: 'global',
  scopeId: '',
  autoApply: false,
  roles: [],
  tags: '',
};

function draftOf(r: ReusableRule): RuleDraft {
  return {
    id: r.id,
    title: r.title,
    slug: r.slug,
    slugTouched: true,
    description: r.description ?? '',
    body: r.body,
    scope: r.scope,
    scopeId: r.scopeId,
    autoApply: r.autoApply,
    roles: r.roles,
    tags: r.tags.join(', '),
  };
}

/** Context Hub → Reglas: reusable rules injected into agents' system prompt (Plan 5, Fase 16). */
export function RulesTab() {
  const t = useT();
  const rules = useHub((s) => s.rules);
  const prompts = useHub((s) => s.prompts);
  const send = useHub((s) => s.send);
  const requestedId = useHub((s) => s.selectedLibraryId);
  const { repoPath, label } = useScopeContext();

  const [onlyAuto, setOnlyAuto] = useState(false);
  const autoFilter = useCallback((r: ReusableRule) => !onlyAuto || r.autoApply, [onlyAuto]);
  const { query, setQuery, scope, setScope, filtered } = useLibraryFilter(rules, repoPath, autoFilter);

  const usage = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of prompts) for (const s of p.ruleSlugs) n.set(s, (n.get(s) ?? 0) + 1);
    return n;
  }, [prompts]);

  const [selectedId, setSelectedId] = useState<string | undefined>(requestedId);
  const [draft, setDraft] = useState<RuleDraft>(EMPTY_DRAFT);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** After saving a new rule, select it once library.updated brings it back. */
  const [pendingKey, setPendingKey] = useState<string>();

  useEffect(() => {
    if (requestedId) setSelectedId(requestedId);
  }, [requestedId]);

  const selected = useMemo(() => rules.find((r) => r.id === selectedId), [rules, selectedId]);

  // Reload the form only when the selection or its saved version changes, not on every library broadcast.
  useEffect(() => {
    setConfirmDelete(false);
    setDraft(selected ? draftOf(selected) : EMPTY_DRAFT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.updatedAt]);

  useEffect(() => {
    if (!pendingKey) return;
    const hit = rules.find((r) => `${r.scope}:${r.scopeId}:${r.slug}` === pendingKey);
    if (hit) {
      setSelectedId(hit.id);
      setPendingKey(undefined);
    }
  }, [rules, pendingKey]);

  const patch = (p: Partial<RuleDraft>) => setDraft((d) => ({ ...d, ...p }));
  const slug = draft.slugTouched ? draft.slug : slugifyLibraryName(draft.title, 'rule');
  const canSave = !!draft.title.trim() && !!draft.body.trim() && (draft.scope === 'global' || !!draft.scopeId);
  const usedBy = selected ? (usage.get(selected.slug) ?? 0) : 0;

  const save = () => {
    if (!canSave) return;
    send({
      c: 'rule.save',
      rule: {
        ...(draft.id ? { id: draft.id } : {}),
        slug,
        title: draft.title.trim(),
        ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
        body: draft.body,
        scope: draft.scope,
        scopeId: draft.scope === 'global' ? '' : draft.scopeId,
        autoApply: draft.autoApply,
        roles: draft.roles,
        tags: parseTags(draft.tags),
      },
    });
    if (!draft.id) setPendingKey(`${draft.scope}:${draft.scope === 'global' ? '' : draft.scopeId}:${slug}`);
  };

  const remove = () => {
    if (!selected) return;
    if (!confirmDelete) return setConfirmDelete(true);
    send({ c: 'rule.delete', id: selected.id });
    setSelectedId(undefined);
  };

  const toggleRole = (role: string) =>
    patch({ roles: draft.roles.includes(role) ? draft.roles.filter((r) => r !== role) : [...draft.roles, role] });

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4">
      <Glass className="flex w-[340px] shrink-0 flex-col gap-3 p-4">
        <LibrarySearch value={query} onChange={setQuery} label={t('context.rules.searchAria')} />
        <ScopeChips value={scope} onChange={setScope}>
          <button
            type="button"
            aria-pressed={onlyAuto}
            onClick={() => setOnlyAuto((v) => !v)}
            className={cx('h-9 rounded-full px-3.5 text-[12.5px]', onlyAuto ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
          >
            {t('context.rules.autoApplied')}
          </button>
        </ScopeChips>

        <div className="flex items-center justify-between px-1">
          <span className="label-mono">{t('context.rules.list')}</span>
          <Count>{filtered.length}</Count>
        </div>

        <ul className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          {filtered.length === 0 ? (
            <li className="py-10 text-center text-[13px] text-text-muted">
              {rules.length ? t('context.rules.noneMatch') : <EmptyState pose="reading" title={t('empty.context')} hint={t('context.rules.noneYet')} />}
            </li>
          ) : (
            filtered.map((r) => {
              const active = r.id === selectedId;
              const n = usage.get(r.slug) ?? 0;
              return (
                <li key={r.id} className="relative">
                  <button
                    type="button"
                    aria-current={active || undefined}
                    onClick={() => setSelectedId(r.id)}
                    className={cx(
                      'w-full rounded-[14px] border px-3 py-2.5 pr-14 text-left transition-colors',
                      // i18n-ignore class names, not text
                      active ? 'border-cta/50 bg-glass-hover' : 'border-transparent hover:bg-glass',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="label-mono truncate">{label(r.scope, r.scopeId)}</span>
                      {n > 0 && <span className="ml-auto shrink-0 font-mono text-[10.5px] text-text-muted">{t('context.rules.usedBy', { n })}</span>}
                    </div>
                    <p className="mt-1 truncate text-[13.5px] text-text">{r.title}</p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-text-muted">
                      /{r.slug}
                      {r.roles.length ? ` · ${r.roles.map((x) => roleName(x)).join(', ')}` : ''}
                    </p>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={r.autoApply}
                    aria-label={t('context.rules.autoAria', { title: r.title })}
                    title={r.autoApply ? t('context.rules.autoOn') : t('context.rules.autoOff')}
                    onClick={() => send({ c: 'rule.toggleAutoApply', id: r.id, autoApply: !r.autoApply })}
                    className={cx('absolute right-3 top-1/2 h-7 w-12 -translate-y-1/2 rounded-full transition-colors', r.autoApply ? 'bg-cta' : 'bg-surface-raised')}
                  >
                    <span className={cx('absolute top-1 h-5 w-5 rounded-full transition-[left]', r.autoApply ? 'left-6 bg-cta-text' : 'left-1 bg-text-muted')} />
                  </button>
                </li>
              );
            })
          )}
        </ul>

        <div className="flex flex-col gap-2 border-t border-line pt-3">
          <Pill variant="cta" className="w-full justify-center" onClick={() => {
              setSelectedId(undefined);
              setDraft(EMPTY_DRAFT);
            }}
          >
            <Plus size={14} /> {t('context.rules.newRule')}
          </Pill>
          {rules.length === 0 && (
            <Pill className="w-full justify-center" onClick={() => send({ c: 'library.seedDefaults' })}>
              <Sparkles size={14} /> {t('context.rules.seed')}
            </Pill>
          )}
        </div>
      </Glass>

      <Glass className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="min-w-0">
            <p className="label-mono flex items-center gap-1.5 !text-gold">
              <ScrollText size={13} /> {selected ? t('context.rules.headerRule') : t('context.rules.newRule')}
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
                <Trash2 size={14} />
                {confirmDelete ? (usedBy ? t('context.rules.deleteUsed', { n: usedBy }) : t('context.confirmDelete')) : t('context.deleteEntry')}
              </Pill>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t('context.titleField')}>
            <TextInput value={draft.title} onChange={(e) => patch({ title: e.target.value })} placeholder={t('context.rules.titlePlaceholder')} />
          </Field>
          {/* i18n-ignore "Slug" is a technical term, same in both languages */}
          <Field label="Slug" hint={t('context.rules.slugHint')}>
            <TextInput
              value={slug}
              onChange={(e) => patch({ slug: e.target.value, slugTouched: true })}
              onBlur={() => patch({ slug: slugifyLibraryName(slug, 'rule') })}
              className="font-mono"
            />
          </Field>
        </div>
        <ScopeFields scope={draft.scope} scopeId={draft.scopeId} onChange={(s, id) => patch({ scope: s, scopeId: id })} />
        <Field label={t('context.rules.descField')}>
          <TextInput value={draft.description} onChange={(e) => patch({ description: e.target.value })} placeholder={t('context.rules.descPlaceholder')} />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className="label-mono">{t('context.rules.rolesField')}</span>
          <div className="flex flex-wrap gap-1">
            {RULE_ROLES.map((role) => (
              <button
                key={role}
                type="button"
                aria-pressed={draft.roles.includes(role)}
                onClick={() => toggleRole(role)}
                className={cx('h-9 rounded-full px-3.5 text-[12.5px]', draft.roles.includes(role) ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
              >
                {roleName(role)}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 items-end gap-3">
          <Field label={t('context.rules.tagsField')}>
            <TextInput value={draft.tags} onChange={(e) => patch({ tags: e.target.value })} placeholder={t('context.rules.tagsPlaceholder')} />
          </Field>
          <Toggle checked={draft.autoApply} label={t('context.rules.autoScope')} onChange={(v) => patch({ autoApply: v })} />
        </div>

        <BodyEditor
          label={t('context.rules.bodyLabel')}
          value={draft.body}
          onChange={(v) => patch({ body: v })}
          placeholder={t('context.rules.bodyPlaceholder')}
        />

        <div className="flex items-center justify-between gap-3">
          <span className="text-[12px] text-text-muted">
            {draft.autoApply ? t('context.rules.footAuto') : t('context.rules.footManual')}
          </span>
          <Pill variant="cta" disabled={!canSave} onClick={save}>
            <Save size={14} /> {t('context.rules.save')}
          </Pill>
        </div>
      </Glass>
    </div>
  );
}
