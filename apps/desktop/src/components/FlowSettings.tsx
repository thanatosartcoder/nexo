import { useMemo } from 'react';
import { nextScheduled, isValidCron } from '@hub/workflows';
import { fmtTokens, issueFor, useDraftActions, type DraftCheck } from '../state/flowDraft';
import { Field, Select, TextInput } from './fields';
import { Toggle, cx } from './primitives';
import { RuleChipsPicker } from './RuleChipsPicker';
import { fmt, useT } from '../i18n';

const LEVELS = [1, 2, 3, 4, 5];
const EMPTY_SLUGS: string[] = [];

/** Trigger, budget and options of the draft (SPEC §9.1, §8.5). */
export function FlowSettings({ flow, check }: { flow: Record<string, any>; check: DraftCheck }) {
  const t = useT();
  const { setField } = useDraftActions();
  const trigger = flow.trigger ?? { type: 'manual' };
  const options = { confirmProviderSwitch: true, saveDecisionsToHub: true, worktree: true, runTests: false, ...(flow.options ?? {}) };
  const budget = flow.budget as { tokens?: number; onExceed?: string } | undefined;
  const err = (p: string) => issueFor(check, p);

  const next = useMemo(() => {
    if (trigger.type !== 'schedule' || typeof trigger.cron !== 'string' || !isValidCron(trigger.cron)) return undefined;
    return nextScheduled({ type: 'schedule', cron: trigger.cron, task: 'x' });
  }, [trigger.type, trigger.cron]);

  const setTrigger = (t: Record<string, unknown>) => setField('trigger', t);
  const setOption = (k: string, v: boolean) => {
    const o = { ...options, [k]: v };
    setField('options', o.confirmProviderSwitch && o.saveDecisionsToHub && o.worktree && !o.runTests ? undefined : o);
  };

  const total = check.estimate?.total;
  const pct = total && budget?.tokens ? Math.min(100, (total / budget.tokens) * 100) : undefined;

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3">
        <h3 className="label-mono">{t('flows.settings.trigger')}</h3>
        <Select
          aria-label={t('flows.settings.triggerAria')}
          value={trigger.type}
          onChange={(e) => {
            const type = e.target.value;
            setTrigger(
              type === 'task_level_gte'
                ? { type, level: 4 }
                : type === 'schedule'
                  ? { type, cron: '0 7 * * 1-5', task: flow.name ? t('flows.scheduledTask', { name: String(flow.name) }) : t('flows.scheduledTaskDefault') }
                  : { type },
            );
          }}
        >
          <option value="manual" className="bg-panel-solid">{t('flows.settings.manual')}</option>
          <option value="task_level_gte" className="bg-panel-solid">{t('flows.settings.level')}</option>
          <option value="schedule" className="bg-panel-solid">{t('flows.settings.schedule')}</option>
          <option value="pull_request" className="bg-panel-solid">{t('flows.settings.pullRequest')}</option>
          <option value="commit" className="bg-panel-solid">{t('flows.settings.commit')}</option>
          <option value="ci_failed" className="bg-panel-solid">{t('flows.settings.ciFailed')}</option>
        </Select>
        {trigger.type === 'task_level_gte' && (
          <Field label={t('flows.settings.minLevel')} hint={t('flows.settings.minLevelHint')} error={err('disparador.level')}>
            <Select value={trigger.level ?? 4} onChange={(e) => setTrigger({ ...trigger, level: Number(e.target.value) })}>
              {LEVELS.map((l) => (
                <option key={l} value={l} className="bg-panel-solid">
                  {t('flows.settings.levelOption', { n: l })}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {trigger.type === 'pull_request' && (
          <>
            <Field
              label={t('flows.settings.prBase')}
              hint={t('flows.settings.prBaseHint')}
              error={err('disparador.base')}
            >
              <TextInput
                className="font-mono"
                // i18n-ignore branch name example
                placeholder="main"
                value={trigger.base ?? ''}
                onChange={(e) => setTrigger({ ...trigger, base: e.target.value.trim() || undefined })}
              />
            </Field>
            <Toggle label={t('flows.settings.prDrafts')} checked={!!trigger.drafts} onChange={(v) => setTrigger({ ...trigger, drafts: v || undefined })} />
          </>
        )}
        {trigger.type === 'commit' && (
          <>
            <Field
              label={t('flows.settings.commitBranch')}
              hint={t('flows.settings.commitBranchHint')}
              error={err('disparador.branch')}
            >
              <TextInput
                className="font-mono"
                // i18n-ignore branch name example
                placeholder="main"
                value={trigger.branch ?? ''}
                onChange={(e) => setTrigger({ ...trigger, branch: e.target.value.trim() || undefined })}
              />
            </Field>
            <Field
              label={t('flows.settings.commitPaths')}
              hint={t('flows.settings.commitPathsHint')}
              error={err('disparador.paths')}
            >
              <TextInput
                className="font-mono"
                // i18n-ignore glob example
                placeholder="src/**"
                value={Array.isArray(trigger.paths) ? trigger.paths.join(', ') : ''}
                onChange={(e) => {
                  const list = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  setTrigger({ ...trigger, paths: list.length ? list : undefined });
                }}
              />
            </Field>
          </>
        )}
        {trigger.type === 'ci_failed' && (
          <>
            <Field
              label={t('flows.settings.ciWorkflow')}
              hint={t('flows.settings.ciWorkflowHint')}
              error={err('disparador.workflow')}
            >
              <TextInput
                // i18n-ignore workflow name example
                placeholder="CI"
                value={trigger.workflow ?? ''}
                onChange={(e) => setTrigger({ ...trigger, workflow: e.target.value.trim() || undefined })}
              />
            </Field>
            <Field
              label={t('flows.settings.ciBranch')}
              hint={t('flows.settings.ciBranchHint')}
              error={err('disparador.branch')}
            >
              <TextInput
                className="font-mono"
                // i18n-ignore branch name example
                placeholder="main"
                value={trigger.branch ?? ''}
                onChange={(e) => setTrigger({ ...trigger, branch: e.target.value.trim() || undefined })}
              />
            </Field>
          </>
        )}
        {trigger.type === 'schedule' && (
          <>
            <Field
              label={t('flows.settings.cron')}
              error={err('disparador.cron')}
              hint={next ? t('flows.settings.nextRun', { when: fmt.dateTime(next, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : undefined}
            >
              <TextInput className="font-mono" value={trigger.cron ?? ''} invalid={!!err('disparador.cron')} onChange={(e) => setTrigger({ ...trigger, cron: e.target.value })} />
            </Field>
            <Field label={t('flows.settings.taskToCreate')} error={err('disparador.task')}>
              <TextInput value={trigger.task ?? ''} invalid={!!err('disparador.task')} onChange={(e) => setTrigger({ ...trigger, task: e.target.value })} />
            </Field>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="label-mono">{t('flows.settings.budget')}</h3>
        <div className="grid grid-cols-2 gap-2">
          <Field label={t('flows.settings.budgetTokens')} error={err('presupuesto.tokens')}>
            <TextInput
              type="number"
              min={1000}
              step={50000}
              placeholder={t('flows.fields.noCap')}
              value={budget?.tokens ?? ''}
              onChange={(e) => setField('budget', e.target.value ? { ...(budget ?? {}), tokens: Number(e.target.value) } : undefined)}
            />
          </Field>
          <Field label={t('flows.settings.atLimit')}>
            <Select
              disabled={!budget?.tokens}
              value={budget?.onExceed ?? 'pause'}
              onChange={(e) => setField('budget', { ...budget, onExceed: e.target.value === 'pause' ? undefined : e.target.value })}
            >
              <option value="pause" className="bg-panel-solid">{t('flows.settings.pause')}</option>
              <option value="fallback" className="bg-panel-solid">{t('flows.settings.useFallback')}</option>
            </Select>
          </Field>
        </div>
        <p className="text-[12px] text-text-muted">{t('flows.settings.budgetHint')}</p>
        {total !== undefined && (
          <div>
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-text-2">{t('flows.settings.estimated')}</span>
              <span className="font-mono text-text">
                {fmtTokens(total)}
                {budget?.tokens ? ` / ${fmtTokens(budget.tokens)}` : ''}
              </span>
            </div>
            {pct !== undefined && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={t('flows.settings.estimatedAria')}>
                <div className={cx('h-full rounded-full', pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-gemini')} style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-1.5">
        <RuleChipsPicker
          label={t('flows.settings.flowRules')}
          value={Array.isArray(flow.rules) ? flow.rules : EMPTY_SLUGS}
          onChange={(next) => setField('rules', next.length ? next : undefined)}
        />
        {err('reglas') ? (
          <span className="text-[12px] text-danger">{err('reglas')}</span>
        ) : (
          <p className="text-[12px] text-text-muted">{t('flows.settings.flowRulesHint')}</p>
        )}
      </section>

      <section className="flex flex-col">
        <h3 className="label-mono mb-1">{t('flows.settings.options')}</h3>
        <Toggle label={t('flows.settings.confirmSwitch')} checked={options.confirmProviderSwitch} onChange={(v) => setOption('confirmProviderSwitch', v)} />
        <Toggle label={t('flows.settings.saveDecisions')} checked={options.saveDecisionsToHub} onChange={(v) => setOption('saveDecisionsToHub', v)} />
        <Toggle label={t('flows.settings.worktree')} checked={options.worktree} onChange={(v) => setOption('worktree', v)} />
        <Toggle label={t('flows.settings.runTests')} checked={!!options.runTests} onChange={(v) => setOption('runTests', v)} />
      </section>
    </div>
  );
}
