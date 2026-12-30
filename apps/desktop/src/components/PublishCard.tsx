import { useEffect, useState } from 'react';
import { ExternalLink, GitPullRequestCreate, Loader2, Wrench } from 'lucide-react';
import { branchCarriesTicket, branchProblem, type HubCommand, type PublishFile, type PublishView } from '@hub/shared';
import { describeMsg, useT } from '../i18n';
import { useSendHold } from '../state/sendHold';
import { useHub } from '../state/store';
import { Pill } from './primitives';

const FIELD = 'w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 text-[13px] text-text focus:border-line-strong focus:outline-none disabled:opacity-40';
const MARK: Record<PublishFile['status'], string> = { added: '+', modified: '~', deleted: '−' };

/**
 * Review before publishing. Its Publish button is the only sender of `publish.send`: no autofocus and no shortcut, so
 * nothing reaches GitHub by accident.
 */
export function PublishCard({ taskId, live, onClose }: { taskId: string; live: boolean; onClose?: () => void }) {
  const t = useT();
  const entry = useHub((s) => s.publish[taskId]);
  const send = useHub((s) => s.send);
  useEffect(() => {
    if (live) send({ c: 'publish.open', taskId });
  }, [taskId, live, send]);

  if (entry?.error) return <p role="alert" className="mt-2.5 text-[12.5px] text-warning">{describeMsg(entry.error, entry.error.message)}</p>;
  if (!entry?.view) {
    return (
      <p role="status" className="mt-2.5 flex items-center gap-2 text-[12.5px] text-text-muted">
        <Loader2 size={13} className="animate-spin" /> {t('tasks.publish.loading')}
      </p>
    );
  }
  // A draft written again by an agent starts the form over; anything else keeps what the person typed.
  return <PublishForm key={entry.view.draftAt} view={entry.view} busy={!!entry.phase && entry.phase !== 'idle'} phase={entry.phase ?? 'idle'} live={live} onClose={onClose} />;
}

function PublishForm({ view, busy, phase, live, onClose }: { view: PublishView; busy: boolean; phase: PublishView['phase']; live: boolean; onClose?: () => void }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const [draft, setDraft] = useState(view.draft);
  const [base, setBase] = useState(view.base);
  /** Only what the person changed: the rest follows the card, also for files that appear later. */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const { held, hold } = useSendHold(`${view.draftAt}|${phase}|${view.failure?.msg.code ?? ''}`);
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };
  const locked = !live || held || busy;
  const edit = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));
  const included = (f: PublishView['uncommitted'][number]) => ticks[f.path] ?? f.include;
  const include = view.uncommitted.filter(included).map((f) => f.path);
  const problem = branchProblem(draft.branch, { base, defaultBranch: view.defaultBranch });
  const ready = !problem && !!draft.title.trim() && !!draft.commitMessage.trim() && !!base.trim() && (view.committedTotal > 0 || include.length > 0);
  // The open PR belongs to the branch the card was built with.
  const pr = draft.branch.trim() === view.draft.branch ? view.existingPr : undefined;

  return (
    <section aria-label={t('tasks.publish.title')} className="mt-2.5 flex flex-col gap-2.5 text-[12.5px]">
      <p className="text-[13px] text-text">{t('tasks.publish.title')}</p>
      {view.failure && (
        <div role="alert" className="rounded-[12px] border border-danger/40 px-3 py-2 text-danger">
          <p>{describeMsg(view.failure.msg, view.failure.msg.message)}</p>
          {view.failure.output && <pre className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-text-2">{view.failure.output}</pre>}
          {view.failure.fixable && (
            <Pill className="mt-2 h-9 text-[12.5px]" disabled={locked} onClick={() => act({ c: 'publish.fix', taskId: view.taskId })}>
              <Wrench size={13} /> {t('tasks.publish.fix')}
            </Pill>
          )}
        </div>
      )}
      {view.githubError && <p className="text-warning">{t('tasks.publish.githubDown', { reason: describeMsg(view.githubError, view.githubError.message) })}</p>}

      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.branch')}</span>
        <input className={`${FIELD} h-10 font-mono`} value={draft.branch} disabled={locked} spellCheck={false} onChange={(e) => edit({ branch: e.target.value })} />
      </label>
      {problem && problem !== 'empty' && <p className="text-danger">{t(problem === 'base' ? 'tasks.publish.isBase' : 'tasks.publish.protected')}</p>}
      {!problem && view.ticket && !branchCarriesTicket(draft.branch, view.ticket) && <p className="text-warning">{t('tasks.publish.noTicket', { ticket: view.ticket })}</p>}
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.base')}</span>
        <input
          className={`${FIELD} h-10 font-mono`}
          value={base}
          disabled={locked}
          spellCheck={false}
          onChange={(e) => setBase(e.target.value)}
          onBlur={() => base.trim() && base.trim() !== view.base && send({ c: 'publish.open', taskId: view.taskId, base: base.trim() })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.prTitle')}</span>
        <input className={`${FIELD} h-10`} value={draft.title} maxLength={250} disabled={locked} onChange={(e) => edit({ title: e.target.value })} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="label-mono">{t('tasks.publish.body')}</span>
        <textarea className={`${FIELD} resize-y py-2.5`} rows={6} value={draft.body} disabled={locked} onChange={(e) => edit({ body: e.target.value })} />
      </label>
      {view.uncommitted.length > 0 && (
        <label className="flex flex-col gap-1">
          <span className="label-mono">{t('tasks.publish.commit')}</span>
          <textarea className={`${FIELD} resize-y py-2.5 font-mono`} rows={2} value={draft.commitMessage} disabled={locked} onChange={(e) => edit({ commitMessage: e.target.value })} />
        </label>
      )}

      {view.uncommitted.length > 0 && (
        <fieldset className="min-w-0">
          <legend className="label-mono">{t('tasks.publish.uncommitted', { n: include.length, total: view.uncommitted.length })}</legend>
          <ul className="mt-1 max-h-44 overflow-y-auto">
            {view.uncommitted.map((f) => (
              <li key={f.path}>
                <label className="flex items-center gap-2 py-1">
                  <input type="checkbox" checked={included(f)} disabled={locked} onChange={(e) => setTicks((x) => ({ ...x, [f.path]: e.target.checked }))} />
                  <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-text-2" title={f.path}>{MARK[f.status]} {f.path}</span>
                  {f.sensitive && <span className="shrink-0 text-[11px] text-warning">{t('tasks.publish.sensitive')}</span>}
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      {view.committedTotal > 0 && (
        <div>
          <p className="label-mono">{t('tasks.publish.committed', { n: view.committedTotal })}</p>
          <ul className="mt-1 max-h-44 overflow-y-auto">
            {view.committed.map((f) => (
              <li key={f.path} className="truncate py-0.5 font-mono text-[11.5px] text-text-2" title={f.path}>
                {MARK[f.status]} {f.path}
                {f.sensitive && <span className="text-warning"> · {t('tasks.publish.sensitive')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {pr && (
        <a href={pr.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-text-2 underline-offset-4 hover:underline">
          <ExternalLink size={12} /> {t('tasks.publish.existing', { number: pr.number })}
        </a>
      )}
      <Pill
        variant="cta"
        className="text-[13px]"
        disabled={locked || !ready}
        onClick={() => act({ c: 'publish.send', taskId: view.taskId, input: { ...draft, base, include, ...(pr ? { expectedPr: pr.number } : {}) } })}
      >
        {busy || held ? <Loader2 size={13} className="animate-spin" /> : <GitPullRequestCreate size={14} />}
        {phase !== 'idle' ? t(`tasks.publish.phase.${phase}`) : pr ? t('tasks.publish.update', { number: pr.number }) : t('tasks.publish.publish')}
      </Pill>
      <Pill
        className="text-[13px]"
        disabled={locked}
        onClick={() => {
          act({ c: 'publish.discard', taskId: view.taskId });
          onClose?.();
        }}
      >
        {t('tasks.publish.discard')}
      </Pill>
    </section>
  );
}
