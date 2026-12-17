import { useMemo, useState, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import type { LibraryScope, WorkspaceProfile } from '@hub/shared';
import { Field, Select, TextArea } from './fields';
import { MarkdownView } from './MarkdownView';
import { cx } from './primitives';
import { useHub } from '../state/store';

/** Shared building blocks for the Prompts and Rules tabs of Context Hub (Plan 5, Fase 16). */

export type ScopeFilter = 'all' | LibraryScope;

const EMPTY_PROFILES: WorkspaceProfile[] = [];

const SCOPE_FILTERS: { id: ScopeFilter; label: string }[] = [
  { id: 'all', label: 'Todos' },
  { id: 'global', label: 'Global' },
  { id: 'profile', label: 'Perfil' },
  { id: 'repo', label: 'Este repo' },
];

export interface LibraryItemLike {
  id: string;
  slug: string;
  title: string;
  description?: string;
  body: string;
  scope: LibraryScope;
  scopeId: string;
  tags: string[];
}

function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** Profiles and the active repo, for scope labels, filters and pickers. */
export function useScopeContext() {
  const profiles = useHub((s) => s.profiles) ?? EMPTY_PROFILES;
  const repoPath = useHub((s) => s.repoPath) ?? '';
  return useMemo(() => {
    const profileName = new Map(profiles.map((p) => [p.id, p.name]));
    const label = (scope: LibraryScope, scopeId: string) =>
      scope === 'global' ? 'Global' : scope === 'profile' ? `Perfil · ${profileName.get(scopeId) ?? 'eliminado'}` : `Repo · ${basename(scopeId)}`;
    return { profiles, repoPath, label };
  }, [profiles, repoPath]);
}

/** Search + scope filter, applied to any library list. */
export function useLibraryFilter<T extends LibraryItemLike>(items: T[], repoPath: string, extra?: (item: T) => boolean) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const filtered = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((it) => {
      if (scope !== 'all' && it.scope !== scope) return false;
      if (scope === 'repo' && it.scopeId !== repoPath) return false;
      if (extra && !extra(it)) return false;
      if (!words.length) return true;
      const hay = `${it.title} ${it.slug} ${it.tags.join(' ')} ${it.description ?? ''} ${it.body}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [items, query, scope, repoPath, extra]);
  return { query, setQuery, scope, setScope, filtered };
}

export function LibrarySearch({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative">
      <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
      <input
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Buscar por título, slug, etiqueta o texto…"
        className="glass h-10 w-full rounded-full pl-9 pr-8 text-[13px] text-text placeholder:text-text-muted focus:outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="Limpiar búsqueda"
          onClick={() => onChange('')}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text"
        >
          <X size={14} />
        </button>
      )}
    </div>
  );
}

export function ScopeChips({ value, onChange, children }: { value: ScopeFilter; onChange: (v: ScopeFilter) => void; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-1">
      {SCOPE_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          aria-pressed={value === f.id}
          onClick={() => onChange(f.id)}
          className={cx('h-9 rounded-full px-3.5 text-[12.5px]', value === f.id ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
        >
          {f.label}
        </button>
      ))}
      {children}
    </div>
  );
}

/** Alcance + profile picker. The repo scope always targets the active repository. */
export function ScopeFields({
  scope,
  scopeId,
  onChange,
}: {
  scope: LibraryScope;
  scopeId: string;
  onChange: (scope: LibraryScope, scopeId: string) => void;
}) {
  const { profiles, repoPath } = useScopeContext();
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Alcance" hint={scope === 'repo' ? `Solo en ${basename(scopeId || repoPath)}` : scope === 'profile' ? 'Repos del perfil' : 'Todos los repos'}>
        <Select
          value={scope}
          onChange={(e) => {
            const next = e.target.value as LibraryScope;
            onChange(next, next === 'global' ? '' : next === 'repo' ? repoPath : (profiles[0]?.id ?? ''));
          }}
        >
          <option value="global" className="bg-panel-solid">Global</option>
          <option value="profile" className="bg-panel-solid" disabled={!profiles.length}>
            Perfil{profiles.length ? '' : ' (no hay perfiles)'}
          </option>
          <option value="repo" className="bg-panel-solid">Este repo</option>
        </Select>
      </Field>
      {scope === 'profile' && (
        <Field label="Perfil">
          <Select value={scopeId} onChange={(e) => onChange('profile', e.target.value)}>
            {profiles.map((p) => (
              <option key={p.id} value={p.id} className="bg-panel-solid">
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </div>
  );
}

/** Markdown body with Editar / Vista previa tabs. */
export function BodyEditor({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  return (
    <div className="flex min-h-[240px] flex-1 flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="label-mono">{label}</span>
        <div role="tablist" className="flex gap-1">
          {(['edit', 'preview'] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cx('h-9 rounded-full px-3.5 text-[12.5px]', tab === t ? 'bg-cta text-cta-text' : 'text-text-2 hover:bg-glass-hover')}
            >
              {t === 'edit' ? 'Editar' : 'Vista previa'}
            </button>
          ))}
        </div>
      </div>
      {tab === 'edit' ? (
        <TextArea aria-label={label} spellCheck={false} rows={12} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-h-[220px] flex-1 font-mono text-[13px]" />
      ) : (
        <div className="min-h-[220px] flex-1 overflow-y-auto rounded-[14px] bg-bg-deep/60 p-5">
          {value.trim() ? <MarkdownView content={value} /> : <p className="text-sm text-text-muted">Sin contenido todavía.</p>}
        </div>
      )}
    </div>
  );
}

export function parseTags(raw: string): string[] {
  return [...new Set(raw.split(',').map((t) => t.trim()).filter(Boolean))];
}

export function copyText(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => undefined);
}

/** Small mono chip used for slugs, roles, tags and variables. */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('rounded-full border border-line px-2.5 py-0.5 font-mono text-[11px] text-text-2', className)}>{children}</span>;
}
