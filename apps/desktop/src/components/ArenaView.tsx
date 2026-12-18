import { useEffect, useMemo, useState } from 'react';
import { Crown, FileCode2, Loader2, Swords, X } from 'lucide-react';
import type { ArenaEntryView, ArenaView as Arena, ModelRef } from '@hub/shared';
import { useHub } from '../state/store';
import { describeMsg, t as tNow, useT } from '../i18n';
import { PatchLines } from './DiffView';
import { Pill, ProviderBadge, cx } from './primitives';

const fmtTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const fmtTime = (ms?: number) =>
  ms === undefined
    ? '—'
    : ms >= 60_000
      ? tNow('common.duration.minSec', { min: Math.floor(ms / 60_000), sec: Math.round((ms % 60_000) / 1000) })
      : tNow('common.duration.sec', { sec: Math.round(ms / 1000) });

/** Picks 2–3 models for a new Arena; models without quota are shown but not selectable. */
function Setup({ taskId }: { taskId: string }) {
  const t = useT();
  const models = useHub((s) => s.models);
  const quotas = useHub((s) => s.quotas);
  const send = useHub((s) => s.send);
  const capped = (m: ModelRef) => quotas.some((q) => q.provider === m.provider && q.usedPct >= 100);
  const [picked, setPicked] = useState<string[]>(() =>
    models
      .filter((m) => !capped(m))
      .map((m) => m.model)
      .filter((id) => /neon|sonnet|carbon/.test(id))
      .slice(0, 2),
  );
  const [busy, setBusy] = useState(false);
  const lastToast = useHub((s) => s.toasts.at(-1)?.id);
  useEffect(() => setBusy(false), [lastToast]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 3 ? p : [...p, id]));

  return (
    <div className="m-auto w-full max-w-xl p-6">
      <p className="text-sm text-text-2">
        {t('arena.intro')}
      </p>
      <ul className="mt-4 grid grid-cols-2 gap-2">
        {models.map((m) => {
          const on = picked.includes(m.model);
          const off = capped(m);
          return (
            <li key={m.model}>
              <button
                type="button"
                aria-pressed={on}
                disabled={off || (!on && picked.length >= 3)}
                onClick={() => toggle(m.model)}
                className={cx(
                  'flex min-h-12 w-full items-center gap-3 rounded-[14px] border px-3 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40',
                  // i18n-ignore class names
                  on ? 'border-cta/70 bg-glass-hover text-text' : 'border-line text-text-2 hover:bg-glass',
                )}
              >
                <ProviderBadge provider={m.provider} size={24} />
                <span className="flex-1">{m.label}</span>
                {off && <span className="label-mono">{t('arena.noQuota')}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-text-muted">
        {t('arena.costHint', { n: picked.length || 2 })}
      </p>
      <div className="mt-5 flex justify-end">
        <Pill
          variant="cta"
          disabled={picked.length < 2 || busy}
          onClick={() => {
            setBusy(true);
            send({ c: 'arena.start', taskId, models: picked });
          }}
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Swords size={15} />} {t('arena.launch')}
        </Pill>
      </div>
    </div>
  );
}

function Column({ arena, entry, best }: { arena: Arena; entry: ArenaEntryView; best: { tokens?: string; time?: string } }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const diff = useHub((s) => s.arenaDiffs[entry.runId]);
  const output = useHub((s) => s.output[entry.runId]);
  const [file, setFile] = useState<string>();
  const finished = entry.status !== 'running';
  useEffect(() => {
    if (finished && arena.status !== 'done' && arena.status !== 'cancelled') send({ c: 'arena.diff', arenaId: arena.id, runId: entry.runId });
  }, [finished, arena.id, arena.status, entry.runId, send]);
  useEffect(() => {
    if (!output) send({ c: 'run.backlog', runId: entry.runId });
    // Fetch the log once per column.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry.runId]);
  const shown = diff?.files.find((f) => f.path === file) ?? diff?.files[0];
  const winner = arena.winnerRunId === entry.runId;
  const tail = useMemo(() => (output ?? []).join('').replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').slice(-6).join('\n'), [output]);

  return (
    <section
      aria-label={t('arena.proposalOf', { model: entry.model.label })}
      className={cx('flex min-h-0 min-w-0 flex-1 flex-col rounded-[18px] border', winner ? 'border-gold/70' : 'border-line')}
    >
      <header className="border-b border-line p-4">
        <div className="flex items-center gap-2.5">
          <ProviderBadge provider={entry.model.provider} size={26} />
          <h3 className="min-w-0 flex-1 truncate text-[15px] text-text">{entry.model.label}</h3>
          {winner && <Crown size={16} className="text-gold" aria-label={t('arena.winner')} />}
          <span className={cx('label-mono', entry.status === 'done' ? '!text-gemini' : entry.status === 'failed' ? '!text-danger' : '')}>
            {entry.status === 'running'
              ? t('arena.entryRunning')
              : entry.status === 'done'
                ? t('arena.entryDone')
                : entry.status === 'failed'
                  ? t('arena.entryFailed')
                  : t('arena.entryCancelled')}
          </span>
        </div>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          {(
            [
              [t('common.tokens'), fmtTokens(entry.tokens), best.tokens === entry.runId],
              [t('common.time'), fmtTime(entry.durationMs), best.time === entry.runId],
              [t('common.changes'), entry.files !== undefined ? `${entry.files} · +${entry.additions} −${entry.deletions}` : '—', false],
            ] as const
          ).map(([k, v, top]) => (
            <div key={k} className="rounded-[12px] bg-[rgb(255_236_214/0.04)] px-2 py-1.5">
              <dt className="label-mono">{k}</dt>
              <dd className={cx('mt-0.5 font-mono text-[12px]', top ? 'text-gemini' : 'text-text-2')}>{v}</dd>
            </div>
          ))}
        </dl>
      </header>

      <div className="min-h-0 flex-1 overflow-auto">
        {!finished ? (
          <pre className="whitespace-pre-wrap p-4 font-mono text-[11.5px] leading-relaxed text-text-muted">{tail || t('arena.starting')}</pre>
        ) : diff?.available && diff.files.length ? (
          <>
            {diff.files.length > 1 && (
              <div className="flex flex-wrap gap-1 border-b border-line p-2">
                {diff.files.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setFile(f.path)}
                    className={cx('flex h-8 items-center gap-1.5 rounded-full px-3 font-mono text-[11px]', f.path === shown?.path ? 'bg-glass-hover text-text' : 'text-text-muted hover:bg-glass')}
                  >
                    <FileCode2 size={12} /> {f.path.split('/').pop()}
                  </button>
                ))}
              </div>
            )}
            {shown && (
              <div className="py-2">
                <p className="truncate px-4 pb-1 font-mono text-[11px] text-text-muted">{shown.path}</p>
                {shown.patch ? <PatchLines patch={shown.patch} /> : <p className="px-4 text-xs text-text-muted">{t('arena.binaryOrLarge')}</p>}
              </div>
            )}
          </>
        ) : (
          <p className="p-4 text-sm text-text-muted">{diff
            ? diff.available
              ? t('arena.noChanges')
              : describeMsg(diff.reasonMsg, diff.reason ?? '')
            : arena.status === 'done'
              ? winner
                ? t('arena.isNowTask')
                : t('arena.discarded')
              : t('common.computingDiff')}</p>
        )}
        {finished && entry.summary && <p className="border-t border-line p-4 text-[13px] text-text-2">{entry.summary}</p>}
      </div>

      {arena.status === 'choosing' && (
        <footer className="border-t border-line p-3">
          <Pill
            variant="cta"
            className="w-full"
            disabled={entry.status !== 'done'}
            onClick={() => send({ c: 'arena.pick', arenaId: arena.id, runId: entry.runId })}
          >
            <Crown size={15} /> {t('arena.pick')}
          </Pill>
        </footer>
      )}
    </section>
  );
}

/** Arena lado a lado (SPEC §12.1 #7). */
export function ArenaView() {
  const t = useT();
  const taskId = useHub((s) => s.arenaTaskId);
  const task = useHub((s) => s.tasks.find((t) => t.id === s.arenaTaskId));
  const arena = useHub((s) => s.arenas.find((a) => a.taskId === s.arenaTaskId && (a.status === 'running' || a.status === 'choosing')) ?? s.arenas.find((a) => a.taskId === s.arenaTaskId));
  const busyTask = useHub((s) => s.runs.some((r) => r.taskId === s.arenaTaskId && r.status === 'running' && !r.arenaId));
  const openArena = useHub((s) => s.openArena);
  const send = useHub((s) => s.send);
  const [fresh, setFresh] = useState(false);

  useEffect(() => setFresh(false), [taskId]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && openArena(undefined);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [openArena]);

  const best = useMemo(() => {
    const done = arena?.entries.filter((e) => e.status === 'done') ?? [];
    if (done.length < 2) return {};
    return {
      tokens: [...done].sort((a, b) => a.tokens - b.tokens)[0]?.runId,
      time: [...done].sort((a, b) => (a.durationMs ?? Infinity) - (b.durationMs ?? Infinity))[0]?.runId,
    };
  }, [arena]);

  if (!taskId) return null;
  const open = arena && (arena.status === 'running' || arena.status === 'choosing');
  const showSetup = !open && (fresh || !arena);

  return (
    <div className="fixed inset-0 z-50 grid grid-rows-[minmax(0,1fr)] place-items-center bg-[rgb(10_8_6/0.6)] p-8 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && openArena(undefined)}>
      <section role="dialog" aria-modal="true" aria-label={t('arena.dialogLabel', { title: task?.title ?? taskId })} className="glass flex h-full max-h-[880px] w-full max-w-[1400px] flex-col rounded-[var(--radius-canvas)] !bg-[rgb(30_23_18/0.96)]">
        <header className="flex items-center gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0 flex-1">
            <p className="label-mono">
              {t('arena.title')}
              {arena?.workflow &&
                ` · ${t('arena.stepOf', { step: arena.workflow.step, total: arena.workflow.total, name: arena.workflow.name })}`}
              {arena &&
                !showSetup &&
                ` · ${
                  arena.status === 'running'
                    ? t('arena.statusRunning')
                    : arena.status === 'choosing'
                      ? t('arena.statusChoosing')
                      : arena.status === 'done'
                        ? t('arena.statusDone')
                        : t('arena.statusCancelled')
                }`}
            </p>
            <h2 className="mt-1 truncate text-[19px] font-light text-text">{task?.title}</h2>
          </div>
          {open && (
            <Pill variant="warning" onClick={() => send({ c: 'arena.cancel', arenaId: arena.id })}>
              {t('arena.cancel')}
            </Pill>
          )}
          {!open && arena && !showSetup && arena.status !== 'done' && (
            <Pill onClick={() => setFresh(true)}>
              <Swords size={15} /> {t('arena.newArena')}
            </Pill>
          )}
          <button type="button" aria-label={t('common.close')} onClick={() => openArena(undefined)} className="grid h-11 w-11 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={18} />
          </button>
        </header>

        {showSetup ? (
          busyTask ? (
            <p className="m-auto text-sm text-text-2">{t('arena.waitForRun')}</p>
          ) : (
            <Setup taskId={taskId} />
          )
        ) : (
          <div className="flex min-h-0 flex-1 gap-3 p-4">
            {arena!.entries.map((e) => (
              <Column key={e.runId} arena={arena!} entry={e} best={best} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
