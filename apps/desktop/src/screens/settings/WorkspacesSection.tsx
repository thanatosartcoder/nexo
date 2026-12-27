import { useState } from 'react';
import { FolderKanban, Plus, Trash2 } from 'lucide-react';
import type { WorkspaceProfile } from '@hub/shared';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { cx } from '../../components/primitives';
import { Section } from './shared';

const PROFILE_COLORS = ['#7DB38E', '#7B9BD1', '#D9895B', '#EBC77A', '#C38CEB', '#E0795A'];

export function WorkspacesSection() {
  const t = useT();
  const profiles = useHub((s) => s.profiles);
  const repos = useHub((s) => s.repos);
  const send = useHub((s) => s.send);
  const [editing, setEditing] = useState<{
    id?: string;
    name: string;
    color: string;
    repos: string[];
    commands: string;
  }>();

  const openNew = () =>
    setEditing({
      name: '',
      color: PROFILE_COLORS[profiles.length % PROFILE_COLORS.length]!,
      repos: [],
      commands: '',
    });

  const openEdit = (p: WorkspaceProfile) =>
    setEditing({
      id: p.id,
      name: p.name,
      color: p.color ?? PROFILE_COLORS[0]!,
      repos: p.repos,
      commands: (p.allowedCommands ?? []).join('\n'),
    });

  const save = () => {
    if (!editing || !editing.name.trim()) return;
    send({
      c: 'workspace.saveProfile',
      profile: {
        id: editing.id,
        name: editing.name.trim(),
        color: editing.color,
        repos: editing.repos,
        allowedCommands: editing.commands
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean),
      },
    });
    setEditing(undefined);
  };

  return (
    <Section
      title={t('settings.profiles.title')}
      hint={t('settings.profiles.hint')}
    >
      <div className="space-y-2.5">
        {profiles.map((p) => (
          <div key={p.id} className="flex items-start justify-between gap-3 rounded-[14px] border border-line bg-surface/60 p-3.5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium text-text">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color ?? PROFILE_COLORS[0] }} />
                <span>{p.name}</span>
                <span className="font-mono text-[11px] font-normal text-text-muted">
                  · {t('settings.profiles.repoCount', { n: p.repos.length })}
                </span>
              </p>
              {p.allowedCommands && p.allowedCommands.length > 0 && (
                <p className="mt-1 truncate font-mono text-[11px] text-text-muted">
                  {t('settings.profiles.inherited', { commands: p.allowedCommands.join(' · ') })}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => openEdit(p)}
                className="h-8 rounded-full border border-line px-3 text-xs text-text-2 hover:bg-glass-hover hover:text-text"
              >
                {t('common.edit')}
              </button>
              <button
                type="button"
                aria-label={t('settings.profiles.deleteAria', { name: p.name })}
                onClick={() => send({ c: 'workspace.deleteProfile', profileId: p.id })}
                className="grid h-8 w-8 place-items-center rounded-full border border-line text-text-muted hover:border-danger/50 hover:text-danger"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}

        {editing ? (
          <div className="space-y-3 rounded-[14px] border border-line-strong bg-panel-solid p-4">
            <div className="flex flex-wrap items-center gap-3">
              <input
                autoFocus
                value={editing.name}
                onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                placeholder={t('settings.profiles.namePlaceholder')}
                className="h-10 min-w-[200px] flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                {PROFILE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={t('settings.profiles.colorAria', { color: c })}
                    onClick={() => setEditing({ ...editing, color: c })}
                    className={cx('h-6 w-6 rounded-full transition-transform', editing.color === c && 'scale-110 ring-2 ring-cta')}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>

            {repos.length > 0 && (
              <div>
                <p className="label-mono mb-1.5">{t('settings.profiles.repos')}</p>
                <div className="flex flex-wrap gap-2">
                  {repos.map((r) => {
                    const checked = editing.repos.includes(r.path);
                    return (
                      <button
                        key={r.path}
                        type="button"
                        aria-pressed={checked}
                        onClick={() =>
                          setEditing({
                            ...editing,
                            repos: checked ? editing.repos.filter((x) => x !== r.path) : [...editing.repos, r.path],
                          })
                        }
                        className={cx(
                          'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors',
                          // i18n-ignore: class names
                          checked ? 'border-cta/60 bg-cta/15 text-text' : 'border-line text-text-2 hover:bg-glass-hover',
                        )}
                      >
                        <FolderKanban size={12} /> {r.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="block">
              <span className="label-mono">{t('settings.profiles.sharedCommands')}</span>
              <textarea
                rows={3}
                spellCheck={false}
                value={editing.commands}
                onChange={(e) => setEditing({ ...editing, commands: e.target.value })}
                // i18n-ignore: command examples
                placeholder={'vendor/bin/pest\nphp artisan test\ncomposer stan'}
                className="mt-1 w-full rounded-xl border border-line bg-surface p-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(undefined)}
                className="h-8 rounded-full border border-line px-3.5 text-xs text-text-2 hover:bg-glass-hover"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={!editing.name.trim()}
                onClick={save}
                className="h-8 rounded-full bg-cta px-4 text-xs font-medium text-cta-text hover:opacity-90 disabled:opacity-40"
              >
                {t('settings.profiles.save')}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-4 text-xs font-medium text-text hover:bg-glass-hover"
          >
            <Plus size={14} /> {t('settings.profiles.newProfile')}
          </button>
        )}
      </div>
    </Section>
  );
}
