import { useState } from 'react';
import { Loader2, Pencil, SkipForward } from 'lucide-react';
import type { CheckpointView, HubCommand, WorkflowView } from '@hub/shared';
import { useHub } from '../state/store';
import { flowHoldKey, useSendHold } from '../state/sendHold';
import { roleName } from '../state/roleLabels';
import { useT } from '../i18n';
import { Pill, ProviderBadge } from './primitives';

const MAX_FILES = 8;
const MAX_INSTRUCTIONS = 4000;

function fmtTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Step name in the UI language: a named step keeps its name, an unnamed one shows its role. */
function stepName(label: string, role?: string): string {
  return role ? roleName(role) : label;
}

function Bullets({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div className="mt-2">
      <p className="label-mono">{title}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {items.map((it, i) => (
          <li key={i} className="text-[12.5px] text-text-2">
            {'• '}
            {it}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The card a supervised flow (or a step with `pause`) shows when it stops after a step (Fase 26). */
export function CheckpointCard({ wf, live }: { wf: WorkflowView & { checkpoint: CheckpointView }; live: boolean }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const cp = wf.checkpoint;
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState(false);
  const [instr, setInstr] = useState(cp.next?.instructions ?? '');
  const runId = wf.id!;
  const name = stepName(cp.label, cp.role);
  const next = cp.next;
  const nextName = next ? stepName(next.label, next.role) : '';
  const trimmed = note.trim();
  const files = cp.files;
  const { held, hold } = useSendHold(flowHoldKey(wf));
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };

  const diffOpen = () => {
    useHub.setState({ diffTaskId: wf.taskId });
    send({ c: 'workflow.checkpointDiff', workflowRunId: runId });
  };
  const approve = (extra: { nextInstructions?: string; skipNext?: boolean }) => {
    act({ c: 'workflow.approve', workflowRunId: runId, ...(trimmed ? { note: trimmed } : {}), ...extra });
    setNote('');
    setEditing(false);
  };

  return (
    <section aria-label={t('tasks.checkpoint.aria')} className="mt-2.5 flex flex-col">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[13px] text-text">{t('tasks.checkpoint.title', { n: cp.step + 1, total: wf.steps.length, step: name })}</p>
        {cp.model && <ProviderBadge provider={cp.model.provider} size={18} />}
        <span className="font-mono text-[11px] text-text-muted">{fmtTokens(cp.tokens)}</span>
        {cp.tests && <span className={cp.tests.ok ? 'font-mono text-[11px] text-gemini' : 'font-mono text-[11px] text-danger'}>{cp.tests.ok ? t('tasks.checkpoint.testsOk') : t('tasks.checkpoint.testsFail')}</span>}
      </div>
      {cp.handoff && (
        <>
          <Bullets title={t('tasks.checkpoint.done')} items={cp.handoff.done} />
          <Bullets title={t('tasks.checkpoint.pending')} items={cp.handoff.pending} />
          {cp.handoff.risks && <Bullets title={t('tasks.checkpoint.risks')} items={[cp.handoff.risks]} />}
        </>
      )}
      {files && (
        <div className="mt-2">
          <div className="flex items-center gap-2">
            <p className="label-mono flex-1">{files.length ? t('tasks.checkpoint.files', { n: cp.filesTotal ?? files.length }) : t('tasks.checkpoint.noFiles')}</p>
            <button type="button" disabled={!live} onClick={diffOpen} className="text-[12px] text-text underline-offset-4 hover:underline disabled:opacity-40">
              {t('tasks.checkpoint.viewDiff')}
            </button>
          </div>
          <ul className="mt-1 flex flex-col gap-0.5">
            {files.slice(0, MAX_FILES).map((f) => (
              <li key={f.path} className="flex items-center gap-2 font-mono text-[11.5px]">
                <span className="min-w-0 flex-1 truncate text-text-2">{f.path}</span>
                <span className="text-gemini">+{f.additions}</span>
                <span className="text-danger">−{f.deletions}</span>
              </li>
            ))}
          </ul>
          {(cp.filesTotal ?? files.length) > MAX_FILES && <p className="mt-0.5 text-[12px] text-text-muted">{t('tasks.checkpoint.more', { n: (cp.filesTotal ?? files.length) - MAX_FILES })}</p>}
        </div>
      )}
      <textarea
        rows={2}
        aria-label={t('tasks.checkpoint.notePlaceholder')}
        placeholder={t('tasks.checkpoint.notePlaceholder')}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="glass mt-2.5 w-full resize-y rounded-[14px] px-3 py-2 text-[12.5px] text-text placeholder:text-text-muted focus:outline-none"
      />
      {next?.editable && editing && (
        <textarea
          rows={3}
          maxLength={MAX_INSTRUCTIONS}
          aria-label={t('tasks.checkpoint.nextInstructions', { step: nextName })}
          value={instr}
          onChange={(e) => setInstr(e.target.value)}
          className="glass mt-2 w-full resize-y rounded-[14px] px-3 py-2 text-[12.5px] text-text placeholder:text-text-muted focus:outline-none"
        />
      )}
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Pill
          variant="cta"
          className="h-10 flex-1 text-[13px]"
          disabled={!live || held}
          onClick={() => approve(editing && instr !== (next?.instructions ?? '') ? { nextInstructions: instr } : {})}
        >
          {held && <Loader2 size={13} className="animate-spin" />}
          {t('tasks.checkpoint.approve')}
        </Pill>
        <Pill
          variant="warning"
          className="h-10 flex-1 text-[13px]"
          disabled={!live || held || !trimmed}
          onClick={() => {
            act({ c: 'workflow.reject', workflowRunId: runId, note: trimmed });
            setNote('');
            setEditing(false);
          }}
        >
          {t('tasks.checkpoint.redo')}
        </Pill>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {next && (
          <>
            {next.editable && (
              <Pill className="h-9 text-[12px]" disabled={!live} aria-pressed={editing} onClick={() => setEditing(!editing)}>
                <Pencil size={12} /> {t('tasks.checkpoint.editNext', { step: nextName })}
              </Pill>
            )}
            <Pill className="h-9 text-[12px]" disabled={!live || held} onClick={() => approve({ skipNext: true })}>
              <SkipForward size={12} /> {t('tasks.checkpoint.skipNext', { step: nextName })}
            </Pill>
          </>
        )}
        <Pill className="h-9 text-[12px]" disabled={!live || held} onClick={() => act({ c: 'workflow.cancel', taskId: wf.taskId })}>
          {t('common.cancel')}
        </Pill>
      </div>
    </section>
  );
}
