import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { BrainCircuit, Check, CircleAlert, Hand, Loader2, Pause, Play, RotateCcw, Square, Trash2 } from 'lucide-react';
import type { HubCommand, ModelRef, WorkflowStepView, WorkflowView } from '@hub/shared';
import { isParallelStep, resolveGoto, type FlowRole } from '@hub/workflows';
import { color, providerColor } from '@hub/ui';
import { BrowserLoginCard } from '../components/BrowserLoginCard';
import { StepFields } from '../components/StepFields';
import { ModelOptions, Select, TextArea } from '../components/fields';
import { Glass, Pill, ProviderIcon, cx } from '../components/primitives';
import { EmptyState } from '../components/EmptyState';
import { checkDraft, draftFromEntry, fmtTokens, roleGuide, roleName, stepLabel, stepPath, useDraftActions } from '../state/flowDraft';
import { useHub } from '../state/store';
import { flowHoldKey, useSendHold } from '../state/sendHold';
import { describeMsg, useT } from '../i18n';

const GAP_X = 290;
const PALETTE: FlowRole[] = ['planner', 'investigator', 'implementer', 'reviewer', 'tester', 'docs', 'approval', 'publish', 'custom'];
/** Sensible model per role when dropped from the palette (matches the templates). */
const ROLE_MODEL: Partial<Record<FlowRole, string>> = {
  planner: 'gemini-4-carbon',
  reviewer: 'claude-sonnet-5-5',
  tester: 'gemini-4-hydrogen',
  docs: 'gemini-4-hydrogen',
  publish: 'gemini-4-hydrogen',
};

/** What the canvas shows: the draft being edited, or a flow execution (live). */
type Target = { kind: 'draft' } | { kind: 'live'; id: string };

interface StepData extends Record<string, unknown> {
  index: number;
  label: string;
  role: string;
  model?: ModelRef;
  modelId?: string;
  fallback?: string;
  message?: string;
  onFail?: { goto: number; label: string; max: number };
  attempt?: number;
  tests?: { ok: boolean; durationMs: number; tail?: string };
  branches?: StepData[];
  /** Non-empty when rendered as one branch inside a parallel column. */
  branchBadge?: string;
  state?: WorkflowStepView['state'];
  tokens?: number;
  max?: number;
  estimate?: number;
  invalid?: boolean;
  selected: boolean;
}

function providerOf(m?: ModelRef, id?: string): 'claude' | 'gemini' | 'opencode' | 'local' | undefined {
  const p =
    m?.provider ??
    (id?.startsWith('claude') ? 'claude' : id?.startsWith('gemini') ? 'gemini' : id?.startsWith('local/') ? 'local' : id?.includes('/') ? 'opencode' : undefined);
  return p === 'claude' || p === 'gemini' || p === 'opencode' || p === 'local' ? p : undefined;
}

function StepNode({ data }: NodeProps<Node<StepData>>) {
  const t = useT();
  const isApproval = data.role === 'approval';
  const p = isApproval ? undefined : providerOf(data.model, data.modelId);
  const accent = isApproval ? color.warning : p ? providerColor[p] : 'var(--color-text-muted)';
  const cap = data.max ?? data.estimate;
  const pct = cap && data.tokens !== undefined ? Math.min(100, (data.tokens / cap) * 100) : undefined;
  return (
    <div
      className={cx(
        'glass w-[236px] rounded-[18px] p-3.5 transition-shadow',
        data.selected && 'ring-2 ring-cta/70',
        data.state === 'active' && 'shadow-[0_0_0_1px_rgb(244_237_228/0.25),0_0_32px_rgb(125_179_142/0.25)]',
        data.state === 'waiting_approval' && 'shadow-[0_0_0_1px_rgb(227_178_94/0.55),0_0_28px_rgb(227_178_94/0.22)]',
        data.invalid && '!border-danger/60',
      )}
    >
      <Handle type="target" position={Position.Left} className="!h-2 !w-2 !border-0 !bg-line-strong" />
      <Handle type="source" position={Position.Right} className="!h-2 !w-2 !border-0 !bg-line-strong" />
      <Handle id="retry-src" type="source" position={Position.Top} className="!h-2 !w-2 !border-0 !bg-transparent" />
      <Handle id="retry-dst" type="target" position={Position.Top} className="!h-2 !w-2 !border-0 !bg-transparent" />
      <Handle id="hub" type="target" position={Position.Bottom} className="!h-2 !w-2 !border-0 !bg-transparent" />
      <div className="flex items-center gap-2">
        <span className="grid h-6 w-6 place-items-center rounded-full font-mono text-[11px] text-cta-text" style={{ background: accent }}>
          {isApproval ? <Hand size={13} /> : (data.branchBadge ?? data.index + 1)}
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] text-text">{data.label}</span>
        {data.tests ? (
          <span
            className={cx('h-2.5 w-2.5 shrink-0 rounded-full', data.tests.ok ? 'bg-gemini' : 'bg-danger')}
            title={t(data.tests.ok ? 'canvas.node.testsGreen' : 'canvas.node.testsRed', { s: (data.tests.durationMs / 1000).toFixed(1) })}
            aria-label={t(data.tests.ok ? 'canvas.node.testsGreenAria' : 'canvas.node.testsRedAria')}
          />
        ) : data.role === 'tester' && data.state !== undefined ? (
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-text-muted/40" title={t('canvas.node.testsPending')} aria-label={t('canvas.node.testsPendingAria')} />
        ) : null}
        {data.state === 'done' && <Check size={15} className="text-gemini" aria-label={t('canvas.node.done')} />}
        {data.state === 'active' && <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-text" aria-label={t('canvas.node.active')} />}
        {data.state === 'waiting_approval' && <Hand size={15} className="text-warning" aria-label={t('canvas.node.waitingApproval')} />}
        {data.state === 'paused' && <Pause size={14} className="text-warning" aria-label={t('canvas.node.paused')} />}
        {data.state === 'failed' && <CircleAlert size={15} className="text-danger" aria-label={t('canvas.node.failed')} />}
        {data.invalid && <CircleAlert size={15} className="text-danger" aria-label={t('canvas.node.invalid')} />}
      </div>
      {isApproval ? (
        <>
          <p className="mt-2 truncate font-mono text-[11px] text-warning">{t('canvas.node.humanApproval')}</p>
          <p className="mt-1 line-clamp-2 text-[11.5px] leading-snug text-text-muted">{data.message || t('canvas.node.approvalDefault')}</p>
        </>
      ) : (
        <>
          <p className="mt-2 flex items-center gap-1.5 truncate font-mono text-[11px]" style={{ color: accent }}>
            {p && <ProviderIcon provider={p} size={12} />}
            <span className="truncate">{data.model?.label ?? data.modelId}</span>
          </p>
          {data.fallback && <p className="truncate font-mono text-[10.5px] text-text-muted">{t('canvas.node.fallback', { model: data.fallback })}</p>}
          {data.attempt && data.onFail && (
            <p className="mt-1 font-mono text-[10.5px] text-warning">
              {t('canvas.node.attempt', { n: data.attempt, max: data.onFail.max + 1 })}
            </p>
          )}
          <div className="mt-2.5">
            <div className="flex justify-between font-mono text-[10.5px] text-text-muted">
              <span>{data.tokens !== undefined ? fmtTokens(data.tokens) : `~${fmtTokens(data.estimate ?? 0)}`}</span>
              <span>{data.max ? t('canvas.node.cap', { n: fmtTokens(data.max) }) : data.tokens !== undefined && data.estimate ? t('canvas.node.estimate', { n: fmtTokens(data.estimate) }) : ''}</span>
            </div>
            <div className="mt-1 h-1 overflow-hidden rounded-full bg-surface-raised">
              <div className="h-full rounded-full" style={{ width: `${pct ?? 0}%`, background: pct !== undefined && pct >= 100 ? color.danger : accent }} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function HubNode() {
  const t = useT();
  return (
    <div className="glass flex items-center gap-2.5 rounded-full px-5 py-3">
      <Handle type="source" position={Position.Top} className="!h-2 !w-2 !border-0 !bg-transparent" />
      <BrainCircuit size={18} className="text-blueprint" />
      {/* i18n-ignore product name */}
      <span className="text-[13px] text-text">Context Hub</span>
      <span className="font-mono text-[10.5px] text-text-muted">{t('canvas.node.hubDesc')}</span>
    </div>
  );
}

const nodeTypes = { step: StepNode, hub: HubNode };

/**
 * Blocks to add. In the editor they go into the draft; in the live view they
 * go into that flow run (and a finished flow runs the new step right away).
 */
function Palette({
  mode,
  models,
  defaultModel,
  onAdd,
  why,
}: {
  mode: 'draft' | 'live' | 'off';
  models: ModelRef[];
  defaultModel: string;
  onAdd: (role: FlowRole, model?: string) => void;
  why?: string;
}) {
  const t = useT();
  const disabled = mode === 'off';
  const [picking, setPicking] = useState<{ role: FlowRole; model: string } | null>(null);
  useEffect(() => {
    if (mode !== 'live') setPicking(null);
  }, [mode]);
  const proposedFor = (role: FlowRole) => {
    const preferred = ROLE_MODEL[role] ?? defaultModel;
    return models.some((m) => m.model === preferred) ? preferred : (models[0]?.model ?? preferred);
  };
  const handleClick = (r: FlowRole) => {
    if (mode === 'live') {
      if (r === 'approval') {
        setPicking(null);
        onAdd(r);
        return;
      }
      setPicking((prev) => (prev?.role === r ? null : { role: r, model: proposedFor(r) }));
      return;
    }
    onAdd(r);
  };
  return (
    <Glass className="relative flex w-[170px] shrink-0 flex-col gap-1.5 p-3">
      <p className="label-mono px-1 pb-1">{t('canvas.palette.blocks')}</p>
      {PALETTE.map((r) => (
        <button
          key={r}
          type="button"
          draggable={!disabled && !(mode === 'live' && r === 'custom')}
          disabled={disabled || (mode === 'live' && r === 'custom')}
          onDragStart={(e) => {
            setPicking(null);
            e.dataTransfer.setData('application/hub-role', r);
            e.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => handleClick(r)}
          title={
            disabled
              ? (why ?? t('canvas.palette.disabled'))
              : mode === 'live' && r === 'custom'
                ? t('canvas.palette.customNeedsInstructions')
                : mode === 'live'
                  ? t('canvas.palette.liveTitle')
                  : t('canvas.palette.draftTitle')
          }
          className={cx(
            'h-11 cursor-grab rounded-[12px] border px-3 text-left text-[13px] transition-colors active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40',
            picking?.role === r ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-2 hover:border-line-strong hover:text-text',
          )}
        >
          {roleName(r)}
        </button>
      ))}
      {picking && mode === 'live' && (
        <div
          role="dialog"
          aria-label={t('canvas.palette.pickModelAria', { role: roleName(picking.role) })}
          onKeyDown={(e) => e.key === 'Escape' && setPicking(null)}
          className="glass absolute left-[178px] top-10 z-30 flex w-[250px] flex-col gap-2.5 rounded-[16px] p-3.5 shadow-xl !bg-panel-solid/95"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono">{t('canvas.palette.addRole', { role: roleName(picking.role) })}</span>
            <button type="button" onClick={() => setPicking(null)} className="text-[12px] text-text-muted hover:text-text" aria-label={t('common.close')}>
              ✕
            </button>
          </div>
          <p className="text-[11.5px] text-text-muted">
            {t('canvas.palette.proposed')} <span className="text-text-2">{models.find((m) => m.model === proposedFor(picking.role))?.label ?? proposedFor(picking.role)}</span>
          </p>
          <Select aria-label={t('canvas.palette.modelAria')} value={picking.model} onChange={(e) => setPicking({ ...picking, model: e.target.value })}>
            <ModelOptions models={models} value={picking.model} />
          </Select>
          <div className="flex gap-2">
            <Pill
              variant="cta"
              className="flex-1"
              onClick={() => {
                onAdd(picking.role, picking.model);
                setPicking(null);
              }}
            >
              {t('common.add')}
            </Pill>
            <Pill onClick={() => setPicking(null)}>{t('common.cancel')}</Pill>
          </div>
        </div>
      )}
      <p className="mt-auto px-1 text-[11px] leading-snug text-text-muted">
        {mode === 'live' ? t('canvas.palette.liveHint') : mode === 'off' && why ? why : t('canvas.palette.draftHint')}
      </p>
    </Glass>
  );
}

/** Token timeline per step (SPEC §12.1 #2): spent (live) or estimated, with the budget mark. */
function Timeline({ steps, budget }: { steps: { label: string; tokens?: number; estimate?: number; provider?: 'claude' | 'gemini' | 'opencode' | 'local' }[]; budget?: number }) {
  const t = useT();
  const values = steps.map((s) => s.tokens ?? s.estimate ?? 0);
  const total = values.reduce((a, b) => a + b, 0);
  const scale = Math.max(total, budget ?? 0, 1);
  return (
    <Glass className="px-5 py-3.5">
      <div className="flex items-baseline justify-between">
        <p className="label-mono">{t('canvas.timeline.title')}</p>
        <p className="font-mono text-[12px] text-text-2">
          {fmtTokens(total)}
          {budget ? ` / ${fmtTokens(budget)}` : ''}
        </p>
      </div>
      <div className="relative mt-2.5 flex h-7 gap-0.5 overflow-hidden rounded-[8px] bg-surface-raised">
        {steps.map((s, i) => (
          <div
            key={i}
            title={t(s.tokens === undefined ? 'canvas.timeline.tipEstimated' : 'canvas.timeline.tip', { label: s.label, tokens: fmtTokens(values[i]!) })}
            className="flex h-full min-w-0 items-center overflow-hidden px-2"
            style={{
              width: `${(values[i]! / scale) * 100}%`,
              background: s.provider ? providerColor[s.provider] : 'var(--color-text-muted)',
              opacity: s.tokens === undefined ? 0.45 : 0.9,
            }}
          >
            <span className="truncate font-mono text-[10.5px] text-cta-text">{s.label}</span>
          </div>
        ))}
        {budget && <div className="absolute inset-y-0 w-0.5 bg-danger" style={{ left: `${Math.min(99.5, (budget / scale) * 100)}%` }} aria-label={t('canvas.timeline.budgetAria')} />}
      </div>
    </Glass>
  );
}

export function LiveInspector({ wf, index }: { wf: WorkflowView; index?: number }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const live = useHub((s) => s.mode === 'live');
  const task = useHub((s) => s.tasks.find((tk) => tk.id === wf.taskId));
  const step = index !== undefined ? wf.steps[index] : undefined;
  const [approvalNote, setApprovalNote] = useState('');
  useEffect(() => setApprovalNote(''), [wf.id, wf.step, wf.status]);
  const waitingApproval = wf.status === 'waiting_approval';
  const { held, hold } = useSendHold(flowHoldKey(wf));
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };
  const canReject = ((wf.step ?? 0) > 0 || !!wf.checkpoint) && approvalNote.trim().length > 0;
  return (
    <Glass className="flex w-[300px] shrink-0 flex-col gap-4 overflow-y-auto p-5">
      <div>
        <p className="label-mono">
          {t('canvas.live.status', {
            status: t(
              wf.status === 'running'
                ? 'canvas.live.running'
                : waitingApproval
                  ? 'canvas.live.waitingApproval'
                  : wf.status === 'paused'
                    ? 'canvas.live.paused'
                    : wf.status === 'done'
                      ? 'canvas.live.done'
                      : wf.status === 'failed'
                        ? 'canvas.live.failed'
                        : 'canvas.live.cancelled',
            ),
          })}
        </p>
        <h3 className="mt-1 text-[17px] font-light text-text">{wf.name}</h3>
        <button type="button" onClick={() => openTask(wf.taskId)} className="mt-0.5 text-left text-[13px] text-text-2 underline-offset-4 hover:underline">
          {task?.title ?? wf.taskId}
        </button>
        {wf.note && <p className="mt-2 rounded-[12px] border border-warning/40 px-3 py-2 text-[12px] text-warning">{describeMsg(wf.noteMsg, wf.note)}</p>}
      </div>
      {wf.publish ? (
        <Pill variant="cta" className="w-full" onClick={() => openTask(wf.taskId)}>
          {t('tasks.publish.inTask')}
        </Pill>
      ) : wf.browserLogin && wf.id ? (
        <BrowserLoginCard wf={wf as typeof wf & { browserLogin: NonNullable<typeof wf.browserLogin> }} live={live} />
      ) : waitingApproval && wf.id ? (
        <div className="flex flex-col gap-2.5 rounded-[14px] border border-warning/45 p-3">
          <p className="label-mono flex items-center gap-1.5 !text-warning">
            <Hand size={13} /> {t('canvas.live.approvalPending')}
          </p>
          <TextArea
            rows={3}
            aria-label={t('common.approvalNoteAria')}
            value={approvalNote}
            placeholder={t('canvas.live.approvalPlaceholder')}
            onChange={(e) => setApprovalNote(e.target.value)}
          />
          <div className="flex flex-col gap-2">
            <Pill
              variant="cta"
              className="w-full"
              disabled={held}
              onClick={() => {
                act({ c: 'workflow.approve', workflowRunId: wf.id!, ...(approvalNote.trim() ? { note: approvalNote.trim() } : {}) });
                setApprovalNote('');
              }}
            >
              {held ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />} {t('common.approve')}
            </Pill>
            <div className="flex gap-2">
              <Pill
                variant="warning"
                className="flex-1"
                disabled={held || !canReject}
                title={(wf.step ?? 0) === 0 ? t('canvas.live.noPreviousStep') : !approvalNote.trim() ? t('canvas.live.writeChanges') : undefined}
                onClick={() => {
                  act({ c: 'workflow.reject', workflowRunId: wf.id!, note: approvalNote.trim() });
                  setApprovalNote('');
                }}
              >
                <RotateCcw size={14} /> {t('common.requestChanges')}
              </Pill>
              <Pill disabled={held} onClick={() => act({ c: 'workflow.cancel', taskId: wf.taskId })} aria-label={t('canvas.live.cancelFlow')}>
                <Square size={14} />
              </Pill>
            </div>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          {wf.status === 'running' && (
            <Pill className="flex-1" disabled={held} onClick={() => act({ c: 'workflow.pause', taskId: wf.taskId })}>
              <Pause size={14} /> {t('canvas.live.pause')}
            </Pill>
          )}
          {wf.status === 'paused' && (
            <Pill variant="cta" className="flex-1" disabled={held} onClick={() => act({ c: 'workflow.resume', taskId: wf.taskId })}>
              <Play size={14} /> {t('canvas.live.resume')}
            </Pill>
          )}
          {(wf.status === 'running' || wf.status === 'paused') && (
            <Pill disabled={held} onClick={() => act({ c: 'workflow.cancel', taskId: wf.taskId })} aria-label={t('canvas.live.cancelFlow')}>
              <Square size={14} />
            </Pill>
          )}
        </div>
      )}
      {step ? (
        <div className="flex flex-col gap-2 border-t border-line pt-4 text-[13px]">
          <div className="flex items-center justify-between gap-2">
            <p className="label-mono">{t('canvas.live.stepTitle', { n: index! + 1, label: stepLabel(step) })}</p>
            {step.state === 'pending' && (wf.status === 'running' || wf.status === 'paused' || waitingApproval) && (
              <button
                type="button"
                aria-label={t('canvas.live.removeStep')}
                title={t('canvas.live.removeStepTitle')}
                onClick={() => send({ c: 'workflow.removeStep', workflowRunId: wf.id!, index: index! })}
                className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-danger"
              >
                <Trash2 size={15} />
              </button>
            )}
          </div>
          {step.role === 'approval' ? (
            <>
              <p className="text-warning">{t('canvas.live.humanApproval')}</p>
              {step.message && <p className="text-text-2">{step.message}</p>}
            </>
          ) : step.branches?.length ? (
            <>
              <p className="text-text">{t('canvas.live.parallelGroup', { n: step.branches.length })}</p>
              <ul className="space-y-1.5">
                {step.branches.map((b, bi) => (
                  <li key={bi} className="rounded-[10px] border border-line px-2.5 py-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-text">{stepLabel(b)}</span>
                      <span className="font-mono text-[10.5px] text-text-muted">{fmtTokens(b.tokens ?? 0)}</span>
                    </div>
                    <p className="font-mono text-[10.5px] text-text-2">{b.model?.label ?? '—'}</p>
                  </li>
                ))}
              </ul>
              <p className="font-mono text-text-2">
                {t('canvas.live.total', { tokens: fmtTokens(step.tokens ?? 0), estimate: fmtTokens(step.estimate ?? 0) })}
              </p>
            </>
          ) : (
            <>
              <p className="text-text">{step.model?.label ?? '—'}</p>
              {step.fallback && <p className="text-text-2">{t('canvas.live.fallbackLabel', { model: step.fallback.label })}</p>}
              <p className="font-mono text-text-2">
                {step.maxTokens
                  ? t('canvas.live.tokensOf', { tokens: fmtTokens(step.tokens ?? 0), max: fmtTokens(step.maxTokens), estimate: fmtTokens(step.estimate ?? 0) })
                  : t('canvas.live.tokens', { tokens: fmtTokens(step.tokens ?? 0), estimate: fmtTokens(step.estimate ?? 0) })}
              </p>
            </>
          )}
          {step.role !== 'parallel' && <p className="text-[12px] leading-relaxed text-text-muted">{roleGuide(step.role as FlowRole)}</p>}
          {step.tests && (
            <div className={cx('mt-1 rounded-[12px] border p-2.5 text-[11.5px]', step.tests.ok ? 'border-gemini/40' : 'border-danger/45')}>
              <p className={cx('label-mono flex items-center gap-1.5', step.tests.ok ? '!text-gemini' : '!text-danger')}>
                <span className={cx('h-2 w-2 rounded-full', step.tests.ok ? 'bg-gemini' : 'bg-danger')} />
                {t(step.tests.ok ? 'canvas.live.testsGreen' : 'canvas.live.testsRed', { s: (step.tests.durationMs / 1000).toFixed(1) })}
              </p>
              {step.tests.tail && (
                <pre className="mt-1.5 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-[8px] bg-bg-deep p-2 font-mono text-[10.5px] leading-snug text-text-2">
                  {step.tests.tail}
                </pre>
              )}
            </div>
          )}
          {(step.runIds?.length ?? 0) > 0 && (
            <Pill className="mt-1" onClick={() => openTask(wf.taskId)}>
              {t('canvas.live.viewOutput')}
            </Pill>
          )}
        </div>
      ) : (
        <p className="text-[13px] text-text-muted">{t('canvas.live.pickNode')}</p>
      )}
    </Glass>
  );
}

function DraftInspector({ index, check }: { index?: number; check: ReturnType<typeof checkDraft> }) {
  const t = useT();
  const draft = useHub((s) => s.draft);
  const { removeStep } = useDraftActions();
  const steps: Record<string, any>[] = Array.isArray(draft?.flow.steps) ? draft!.flow.steps : [];
  const step = index !== undefined ? steps[index] : undefined;
  return (
    <Glass className="flex w-[300px] shrink-0 flex-col gap-4 overflow-y-auto p-5">
      {step ? (
        <>
          <div className="flex items-center justify-between">
            <p className="label-mono">{t('canvas.inspector.title', { n: index! + 1 })}</p>
            <button type="button" aria-label={t('canvas.inspector.removeAria')} disabled={steps.length === 1} onClick={() => removeStep(index!)} className="grid h-11 w-11 place-items-center rounded-full text-text-muted hover:text-danger disabled:opacity-30">
              <Trash2 size={16} />
            </button>
          </div>
          {isParallelStep(step) ? (
            <div className="space-y-2 text-[12.5px] text-text-2">
              <p className="text-text">{t('canvas.inspector.parallelGroup', { n: step.parallel.length })}</p>
              <ul className="space-y-1.5">
                {step.parallel.map((sub: Record<string, any>, bi: number) => (
                  <li key={bi} className="rounded-[10px] border border-line px-2.5 py-1.5">
                    <p className="text-text">{stepLabel(sub)}</p>
                    <p className="font-mono text-[11px] text-text-muted">{sub.model}</p>
                  </li>
                ))}
              </ul>
              <p className="text-[11.5px] text-text-muted">{t('canvas.inspector.editSubsteps')}</p>
            </div>
          ) : (
            <StepFields index={index!} step={step} check={check} compact />
          )}
        </>
      ) : (
        <p className="text-[13px] text-text-muted">{t('canvas.inspector.pickNode')}</p>
      )}
    </Glass>
  );
}

function Pipeline({ target }: { target: Target }) {
  const t = useT();
  const draft = useHub((s) => s.draft);
  const models = useHub((s) => s.models);
  const defaultModel = useHub((s) => s.defaultModel?.model ?? 'gemini-4-neon');
  const wf = useHub((s) => (target.kind === 'live' ? s.workflows.find((w) => w.id === target.id) : undefined));
  const { reorder, addStep } = useDraftActions();
  const { screenToFlowPosition, fitView } = useReactFlow();
  const [selected, setSelected] = useState<number>();
  const editing = target.kind === 'draft';

  const known = useMemo(() => new Set(models.map((m) => m.model)), [models]);
  const check = useMemo(() => checkDraft(draft?.flow ?? {}, known), [draft?.flow, known]);
  const draftSteps: Record<string, any>[] = Array.isArray(draft?.flow.steps) ? draft!.flow.steps : [];

  const stepData: StepData[] = useMemo(() => {
    if (wf) {
      return wf.steps.map((s, i) => ({
        index: i,
        label: stepLabel(s),
        role: s.role,
        model: s.model,
        modelId: s.model?.model,
        fallback: s.fallback?.label,
        message: s.message,
        onFail: s.onFail,
        attempt: s.attempt,
        tests: s.tests,
        branches: s.branches?.map((b, bi) => ({
          index: i,
          branchBadge: `${i + 1}${String.fromCharCode(97 + bi)}`,
          label: stepLabel(b),
          role: b.role,
          model: b.model,
          modelId: b.model?.model,
          fallback: b.fallback?.label,
          tests: b.tests,
          state: b.state,
          tokens: b.tokens,
          max: b.maxTokens,
          selected: selected === i,
        })),
        state: s.state,
        tokens: s.tokens,
        max: s.maxTokens,
        estimate: s.estimate,
        selected: selected === i,
      }));
    }
    return draftSteps.map((s, i) => {
      const gotoIdx = s.onFail?.goto !== undefined ? resolveGoto(draftSteps as { role?: string; name?: string; parallel?: { role: string; name?: string }[] }[], i, s.onFail.goto) : undefined;
      const targetStep = gotoIdx !== undefined ? draftSteps[gotoIdx] : undefined;
      const targetLabel = targetStep ? stepLabel(targetStep) : undefined;
      if (isParallelStep(s)) {
        const branches: StepData[] = s.parallel.map((sub: Record<string, any>, bi: number) => ({
          index: i,
          branchBadge: `${i + 1}${String.fromCharCode(97 + bi)}`,
          label: stepLabel(sub),
          role: sub.role,
          model: models.find((m) => m.model === sub.model),
          modelId: sub.model,
          fallback: models.find((m) => m.model === sub.fallback)?.label ?? sub.fallback,
          max: sub.maxTokens,
          invalid: check.issues.some((x) => x.path.startsWith(stepPath(i))),
          selected: selected === i,
        }));
        return {
          index: i,
          label: stepLabel(s),
          role: 'parallel',
          branches,
          ...(s.onFail && gotoIdx !== undefined && targetLabel
            ? { onFail: { goto: gotoIdx, label: targetLabel, max: s.onFail.max ?? 2 } }
            : {}),
          estimate: check.estimate?.steps[i],
          invalid: check.issues.some((x) => x.path.startsWith(stepPath(i))),
          selected: selected === i,
        };
      }
      return {
        index: i,
        label: stepLabel(s),
        role: s.role,
        model: models.find((m) => m.model === s.model),
        modelId: s.model,
        fallback: models.find((m) => m.model === s.fallback)?.label ?? s.fallback,
        message: s.message,
        ...(s.onFail && gotoIdx !== undefined && targetLabel
          ? { onFail: { goto: gotoIdx, label: targetLabel, max: s.onFail.max ?? 2 } }
          : {}),
        max: s.maxTokens,
        estimate: check.estimate?.steps[i],
        invalid: check.issues.some((x) => x.path.startsWith(stepPath(i))),
        selected: selected === i,
      };
    });
  }, [wf, draftSteps, models, check, selected, t]);

  const layout = useCallback((): Node[] => {
    const stepNodes: Node[] = [];
    let maxRows = 1;
    for (const d of stepData) {
      if (d.branches?.length) {
        maxRows = Math.max(maxRows, d.branches.length);
        d.branches.forEach((b, bi) => {
          stepNodes.push({
            id: `s${d.index}-b${bi}`,
            type: 'step',
            position: { x: d.index * GAP_X, y: bi * 175 },
            data: b,
            draggable: false,
          });
        });
      } else {
        stepNodes.push({ id: `s${d.index}`, type: 'step', position: { x: d.index * GAP_X, y: 0 }, data: d, draggable: editing });
      }
    }
    return [
      ...stepNodes,
      { id: 'hub', type: 'hub', position: { x: Math.max(0, ((stepData.length - 1) * GAP_X) / 2 - 40), y: maxRows * 175 + 65 }, data: {}, draggable: false, selectable: false },
    ];
  }, [stepData, editing]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(layout());
  useEffect(() => setNodes(layout()), [layout, setNodes]);
  useEffect(() => {
    // After the nodes are measured, so the padding is real.
    const id = setTimeout(() => void fitView({ padding: 0.18, maxZoom: 1.1, duration: 250 }), 80);
    return () => clearTimeout(id);
  }, [stepData.length, target, fitView]);
  useEffect(() => setSelected(undefined), [target]);

  const edges: Edge[] = useMemo(() => {
    const out: Edge[] = [];
    const idsOf = (d: StepData) => (d.branches?.length ? d.branches.map((_, bi) => `s${d.index}-b${bi}`) : [`s${d.index}`]);
    for (let i = 0; i + 1 < stepData.length; i++) {
      const cur = stepData[i]!;
      const next = stepData[i + 1]!;
      for (const src of idsOf(cur)) {
        for (const dst of idsOf(next)) {
          out.push({
            id: `e-${src}-${dst}`,
            source: src,
            target: dst,
            type: 'smoothstep',
            animated: next.state === 'active',
            style: { stroke: next.state === 'pending' ? 'rgb(var(--glass-rgb) / 0.2)' : 'var(--color-text-muted)', strokeWidth: 1.5 },
          });
        }
      }
    }
    for (const d of stepData) {
      const ids = idsOf(d);
      out.push({ id: `h${d.index}`, source: 'hub', target: ids.at(-1)!, targetHandle: 'hub', type: 'straight', style: { stroke: color.blueprint, strokeDasharray: '4 6', opacity: 0.55 } });
      if (d.onFail && stepData[d.onFail.goto]) {
        const targetIds = idsOf(stepData[d.onFail.goto]!);
        out.push({
          id: `r${d.index}`,
          source: ids[0]!,
          sourceHandle: 'retry-src',
          target: targetIds[0]!,
          targetHandle: 'retry-dst',
          type: 'smoothstep',
          label: t('canvas.retryEdge', { max: d.onFail.max }),
          labelStyle: { fill: color.warning, fontSize: 10.5, fontFamily: 'var(--font-mono)' },
          labelBgStyle: { fill: 'var(--color-bg-deep)', fillOpacity: 0.88 },
          labelBgPadding: [6, 3],
          labelBgBorderRadius: 6,
          markerEnd: { type: MarkerType.ArrowClosed, color: color.warning, width: 14, height: 14 },
          style: { stroke: color.warning, strokeDasharray: '5 4', strokeWidth: 1.5 },
        });
      }
    }
    return out;
  }, [stepData, t]);

  const send = useHub((s) => s.send);
  const wfTask = useHub((s) => (wf ? s.tasks.find((tk) => tk.id === wf.taskId) : undefined));
  // Live: steps can be added while the flow runs, is paused, or after it finished (if not merged yet).
  const liveWhy = !wf
    ? undefined
    : wf.status === 'failed' || wf.status === 'cancelled'
      ? t('canvas.whyEnded')
      : wfTask?.status === 'done'
        ? t('canvas.whyMerged')
        : undefined;
  const full = stepData.length >= 12;
  const fullWhy = t('canvas.whyMaxSteps');
  const why = full ? fullWhy : liveWhy;
  const mode: 'draft' | 'live' | 'off' = full ? 'off' : editing ? (draft ? 'draft' : 'off') : wf && !liveWhy ? 'live' : 'off';
  const add = (role: FlowRole, at?: number, chosenModel?: string) => {
    const model = role === 'approval' ? undefined : (chosenModel ?? ROLE_MODEL[role] ?? defaultModel);
    if (mode === 'draft') {
      addStep(role, model, at);
      if (at !== undefined) setSelected(at);
    } else if (mode === 'live' && wf?.id) {
      send({ c: 'workflow.addStep', workflowRunId: wf.id, step: role === 'approval' ? { role } : { role, model }, ...(at !== undefined ? { at } : {}) });
    }
  };

  const onDrop = (e: DragEvent) => {
    const role = e.dataTransfer.getData('application/hub-role') as FlowRole;
    if (!role || mode === 'off') return;
    e.preventDefault();
    const pos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    add(role, Math.max(0, Math.min(stepData.length, Math.round(pos.x / GAP_X))));
  };

  // React Flow's built-in labels (control tooltips, edge names) in the UI language.
  const ariaLabelConfig = useMemo(
    () => ({
      'controls.ariaLabel': t('canvas.a11y.controls'),
      'controls.zoomIn.ariaLabel': t('canvas.a11y.zoomIn'),
      'controls.zoomOut.ariaLabel': t('canvas.a11y.zoomOut'),
      'controls.fitView.ariaLabel': t('canvas.a11y.fitView'),
    }),
    [t],
  );
  const defaultEdgeOptions = useMemo(() => ({ ariaLabel: t('canvas.a11y.edge') }), [t]);

  const timelineSteps = stepData.map((d) => ({ label: d.label, tokens: wf ? d.tokens : undefined, estimate: d.estimate, provider: providerOf(d.model, d.modelId) }));
  const budget = wf ? wf.budget : (draft?.flow.budget?.tokens as number | undefined);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4">
      <Palette mode={mode} models={models} defaultModel={defaultModel} onAdd={(r, m) => add(r, undefined, m)} why={why} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
        <div className="hub-flow glass relative min-h-0 flex-1 overflow-hidden rounded-[var(--radius-canvas)]" style={{ background: 'color-mix(in srgb, var(--color-bg-deep) 62%, transparent)' }} onDragOver={(e) => mode !== 'off' && (e.preventDefault(), (e.dataTransfer.dropEffect = 'copy'))} onDrop={onDrop}>
          {stepData.length === 0 ? (
            <div className="grid h-full place-items-center">
              <EmptyState pose="drawing" title={t('empty.canvas')} hint={editing ? t('canvas.emptyEditing') : undefined} />
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              onNodesChange={onNodesChange}
              onNodeClick={(_, n) => n.type === 'step' && setSelected((n.data as StepData).index)}
              onPaneClick={() => setSelected(undefined)}
              onNodeDragStop={() => {
                // New order = steps sorted by x; positions snap back to the grid.
                const order = nodes
                  .filter((n) => n.type === 'step')
                  .sort((a, b) => a.position.x - b.position.x)
                  .map((n) => (n.data as StepData).index);
                if (order.some((v, i) => v !== i)) {
                  reorder(order);
                  setSelected(undefined);
                } else setNodes(layout());
              }}
              nodesConnectable={false}
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={ariaLabelConfig}
              defaultEdgeOptions={defaultEdgeOptions}
              minZoom={0.3}
              maxZoom={1.6}
              fitView
              fitViewOptions={{ padding: 0.18, maxZoom: 1.1 }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="rgb(var(--glass-rgb) / 0.12)" />
              <Controls showInteractive={false} position="bottom-right" />
            </ReactFlow>
          )}
        </div>
        <Timeline steps={timelineSteps} budget={budget} />
      </div>
      {wf ? <LiveInspector wf={wf} index={selected} /> : <DraftInspector index={selected} check={check} />}
    </div>
  );
}

/** Canvas de agentes (SPEC §12.1 #2): edit a flow as a pipeline, or watch an execution live. */
export function CanvasScreen() {
  const t = useT();
  const workflows = useHub((s) => s.workflows);
  const draft = useHub((s) => s.draft);
  const flows = useHub((s) => s.flows);
  const setDraft = useHub((s) => s.setDraft);
  const setSection = useHub((s) => s.setSection);
  const tasks = useHub((s) => s.tasks);
  const open = workflows.find((w) => w.status === 'running' || w.status === 'paused' || w.status === 'waiting_approval');
  const [target, setTarget] = useState<Target>(() => (open ? { kind: 'live', id: open.id! } : { kind: 'draft' }));

  useEffect(() => {
    if (!draft && flows[0]) setDraft(draftFromEntry(flows[0]));
  }, [draft, flows, setDraft]);

  const value = target.kind === 'live' ? `live:${target.id}` : 'draft';
  return (
    // min-w-0: without it the canvas grows to its content's width and pushes the live panel off-screen.
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-2">
          <span className="label-mono">{t('canvas.view')}</span>
          <select
            value={value}
            onChange={(e) => setTarget(e.target.value === 'draft' ? { kind: 'draft' } : { kind: 'live', id: e.target.value.slice(5) })}
            className="glass h-11 rounded-full px-4 text-sm text-text focus:outline-none"
          >
            <option value="draft" className="bg-panel-solid">
              {t(draft?.dirty ? 'canvas.editorOptionDirty' : 'canvas.editorOption', { name: String(draft?.flow.name ?? '—') })}
            </option>
            {workflows.slice(0, 12).map((w) => (
              <option key={w.id} value={`live:${w.id}`} className="bg-panel-solid">
                {w.status === 'running' ? '● ' : w.status === 'paused' ? '❚❚ ' : ''}
                {w.name} · {tasks.find((tk) => tk.id === w.taskId)?.title.slice(0, 40) ?? w.taskId}
              </option>
            ))}
          </select>
        </label>
        {target.kind === 'draft' && (
          <Pill className="h-11" onClick={() => setSection('workflows')}>
            {t('common.openEditor')}
          </Pill>
        )}
      </div>
      <ReactFlowProvider>
        <Pipeline target={target} />
      </ReactFlowProvider>
    </div>
  );
}
