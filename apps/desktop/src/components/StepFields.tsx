import { MCP_SERVERS, ROLES, resolveGoto, type FlowRole } from '@hub/workflows';
import { useHub } from '../state/store';
import { issueFor, roleGuide, roleName, stepLabel, stepPath, useDraftActions, type DraftCheck } from '../state/flowDraft';
import { useT } from '../i18n';
import { Field, ModelOptions, Select, TextArea, TextInput } from './fields';
import { Toggle, cx } from './primitives';
import { PromptPickerButton, appendPromptText } from './PromptPicker';
import { RuleChipsPicker } from './RuleChipsPicker';
import { useApplicableLibrary } from '../state/library';

const EMPTY_SLUGS: string[] = [];

/** Fields of one flow step (SPEC §12.1 #2 inspector): model, fallback, token cap, MCP and instructions. */
export function StepFields({ index, step, check, compact }: { index: number; step: Record<string, any>; check: DraftCheck; compact?: boolean }) {
  const t = useT();
  const models = useHub((s) => s.models);
  const defaultModel = useHub((s) => s.defaultModel?.model ?? 'gemini-4-neon');
  const draftSteps: Record<string, any>[] = useHub((s) => (Array.isArray(s.draft?.flow.steps) ? s.draft!.flow.steps : []));
  const { setStep } = useDraftActions();
  const { prompts } = useApplicableLibrary();
  const linkedPrompt: string | undefined = step.prompt;
  const promptEntry = linkedPrompt ? prompts.find((p) => p.slug === linkedPrompt) : undefined;
  const err = (field: string) => issueFor(check, stepPath(index, field));
  const mcp: string[] | undefined = step.mcp;
  const role = (ROLES as readonly string[]).includes(step.role) ? (step.role as FlowRole) : undefined;
  const isApproval = step.role === 'approval';
  const prevSteps = draftSteps.slice(0, index);
  const resolvedGoto = step.onFail?.goto !== undefined ? resolveGoto(draftSteps as { role: string; name?: string }[], index, step.onFail.goto) : undefined;

  return (
    <div className={cx('grid gap-3', compact ? 'grid-cols-1' : 'grid-cols-2')}>
      <Field label={t('flows.fields.role')} error={err('rol')}>
        <Select
          value={step.role ?? ''}
          invalid={!!err('rol')}
          onChange={(e) => {
            const nextRole = e.target.value;
            if (nextRole === 'approval') {
              setStep(index, {
                role: 'approval',
                model: undefined,
                fallback: undefined,
                maxTokens: undefined,
                mcp: undefined,
                instructions: undefined,
                models: undefined,
                pause: undefined,
                browser: undefined,
              });
              return;
            }
            setStep(index, {
              role: nextRole,
              model: step.model || defaultModel,
              message: undefined,
              pause: nextRole === 'arena' ? undefined : step.pause,
              browser: nextRole === 'tester' || nextRole === 'custom' ? step.browser : undefined,
              // Arena needs its contenders: start with the step model and its fallback.
              models: nextRole === 'arena' ? (step.models ?? [step.model || defaultModel, step.fallback].filter(Boolean)) : undefined,
            });
          }}
        >
          {ROLES.map((r) => (
            <option key={r} value={r} className="bg-panel-solid">
              {roleName(r)}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('flows.fields.nameOptional')} error={err('name')}>
        <TextInput value={step.name ?? ''} placeholder={role ? roleName(role) : ''} maxLength={40} onChange={(e) => setStep(index, { name: e.target.value || undefined })} />
      </Field>
      {isApproval ? (
        <Field label={t('flows.fields.approvalMessage')} error={err('mensaje')} hint={t('flows.fields.approvalHint')} className={compact ? '' : 'col-span-2'}>
          <TextArea
            rows={compact ? 3 : 2}
            value={step.message ?? ''}
            invalid={!!err('mensaje')}
            placeholder={t('flows.fields.approvalPlaceholder')}
            onChange={(e) => setStep(index, { message: e.target.value || undefined })}
          />
        </Field>
      ) : (
        <>
          <Field label={t('flows.fields.model')} error={err('modelo')}>
            <Select value={step.model ?? ''} invalid={!!err('modelo')} onChange={(e) => setStep(index, { model: e.target.value })}>
              <ModelOptions models={models} value={step.model} />
            </Select>
          </Field>
          <Field label={t('flows.fields.fallback')} error={err('respaldo')} hint={t('flows.fields.fallbackHint')}>
            <Select value={step.fallback ?? ''} invalid={!!err('respaldo')} onChange={(e) => setStep(index, { fallback: e.target.value || undefined })}>
              <ModelOptions models={models} value={step.fallback} empty={t('flows.fields.noFallback')} />
            </Select>
          </Field>
          {step.role === 'arena' && (
            <Field label={t('flows.fields.arenaModels')} error={err('modelos')} hint={t('flows.fields.arenaHint')} className={compact ? '' : 'col-span-2'}>
              <div className="flex flex-wrap gap-1.5">
                {models.map((m) => {
                  const list: string[] = step.models ?? [];
                  const on = list.includes(m.model);
                  return (
                    <button
                      key={m.model}
                      type="button"
                      aria-pressed={on}
                      disabled={!on && list.length >= 3}
                      onClick={() => setStep(index, { models: on ? list.filter((x) => x !== m.model) : [...list, m.model] })}
                      className={cx(
                        'h-9 rounded-full border px-3 text-[12px] transition-colors disabled:opacity-40',
                        // i18n-ignore class names
                        on ? 'border-cta/50 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                      )}
                    >
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          <Field label={t('flows.fields.maxTokens')} error={err('maxTokens')} hint={t('flows.fields.maxTokensHint')}>
            <TextInput
              type="number"
              min={1000}
              step={10000}
              inputMode="numeric"
              value={step.maxTokens ?? ''}
              invalid={!!err('maxTokens')}
              placeholder={t('flows.fields.noCap')}
              onChange={(e) => setStep(index, { maxTokens: e.target.value ? Number(e.target.value) : undefined })}
            />
          </Field>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="label-mono mb-1">{t('flows.fields.mcp')}</legend>
            <div className="flex flex-wrap gap-2">
              {MCP_SERVERS.map((m) => {
                // No list = every server (the Context Hub is always attached).
                const on = !mcp || mcp.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const current = mcp ?? [...MCP_SERVERS];
                      const next = on ? current.filter((x) => x !== m) : [...current, m];
                      setStep(index, { mcp: next.length === MCP_SERVERS.length ? undefined : next });
                    }}
                    className={cx(
                      'h-9 rounded-full border px-3 font-mono text-[12px] transition-colors',
                      // i18n-ignore class names
                      on ? 'border-cta/50 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                    )}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
            {mcp && !mcp.includes('context-hub') && <span className="text-[12px] text-warning">{t('flows.fields.mcpNoHub')}</span>}
          </fieldset>
          <Field label={t('flows.fields.instructions')} error={err('instrucciones')} className={compact ? '' : 'col-span-2'}>
            <TextArea
              rows={compact ? 4 : 2}
              value={step.instructions ?? ''}
              invalid={!!err('instrucciones')}
              placeholder={t('flows.fields.instructionsPlaceholder')}
              onChange={(e) => setStep(index, { instructions: e.target.value || undefined })}
            />
          </Field>
          <div className={cx('flex justify-end', compact ? '' : 'col-span-2')}>
            <PromptPickerButton
              align="right"
              onSelect={(pick) => setStep(index, { instructions: appendPromptText(step.instructions ?? '', pick.text) })}
            />
          </div>
          <Field
            label={t('flows.fields.prompt')}
            error={err('prompt')}
            hint={
              linkedPrompt && !promptEntry
                ? t('flows.fields.promptMissing', { slug: linkedPrompt })
                : t('flows.fields.promptHint')
            }
          >
            <Select value={linkedPrompt ?? ''} invalid={!!err('prompt')} onChange={(e) => setStep(index, { prompt: e.target.value || undefined })}>
              <option value="" className="bg-panel-solid">
                {t('flows.fields.noPrompt')}
              </option>
              {linkedPrompt && !promptEntry && (
                <option value={linkedPrompt} className="bg-panel-solid">
                  {t('flows.fields.promptMissingOption', { slug: linkedPrompt })}
                </option>
              )}
              {prompts.map((p) => (
                <option key={p.id} value={p.slug} className="bg-panel-solid">
                  {p.title} · /{p.slug}
                </option>
              ))}
            </Select>
          </Field>
          {promptEntry && (
            <div className="flex items-end">
              <button
                type="button"
                title={t('flows.fields.expandTitle')}
                onClick={() => setStep(index, { instructions: appendPromptText(step.instructions ?? '', promptEntry.body), prompt: undefined })}
                className="h-9 rounded-full border border-line px-3 text-[12px] text-text-muted transition-colors hover:text-text"
              >
                {t('flows.fields.expand')}
              </button>
            </div>
          )}
          <div className={compact ? '' : 'col-span-2'}>
            <RuleChipsPicker
              label={t('flows.fields.rules')}
              value={Array.isArray(step.rules) ? step.rules : EMPTY_SLUGS}
              onChange={(next) => setStep(index, { rules: next.length ? next : undefined })}
            />
            {err('reglas') && <span className="text-[12px] text-danger">{err('reglas')}</span>}
          </div>
          {step.role !== 'arena' && (
            <div className={cx('flex flex-col', compact ? '' : 'col-span-2')} title={t('flows.fields.pauseHint')}>
              <Toggle checked={!!step.pause} label={t('flows.fields.pause')} onChange={(v) => setStep(index, { pause: v || undefined })} />
              <span className="text-[12px] text-text-muted">{t('flows.fields.pauseHint')}</span>
            </div>
          )}
          {(step.role === 'tester' || step.role === 'custom') && (
            <div className={cx('flex flex-col', compact ? '' : 'col-span-2')} title={t('flows.fields.browserHint')}>
              <Toggle checked={!!step.browser} label={t('flows.fields.browser')} onChange={(v) => setStep(index, { browser: v || undefined })} />
              <span className="text-[12px] text-text-muted">{t('flows.fields.browserHint')}</span>
            </div>
          )}
          {index > 0 && (
            <>
              <Field label={t('flows.fields.onFail')} error={err('onFail.goto') ?? err('onFail')} hint={t('flows.fields.onFailHint')}>
                <Select
                  value={resolvedGoto !== undefined ? String(resolvedGoto + 1) : ''}
                  invalid={!!(err('onFail.goto') || err('onFail'))}
                  onChange={(e) => {
                    if (!e.target.value) return setStep(index, { onFail: undefined });
                    const targetIdx = Number(e.target.value) - 1;
                    const targetStep = prevSteps[targetIdx];
                    const uniqueRole = targetStep && prevSteps.filter((p) => p.role === targetStep.role).length === 1;
                    const goto = uniqueRole ? targetStep.role : targetIdx + 1;
                    setStep(index, { onFail: { goto, max: step.onFail?.max ?? 2 } });
                  }}
                >
                  <option value="" className="bg-panel-solid">
                    {t('flows.fields.noRetry')}
                  </option>
                  {prevSteps.map((p, idx) => (
                    <option key={idx} value={String(idx + 1)} className="bg-panel-solid">
                      {idx + 1}. {stepLabel(p)}
                    </option>
                  ))}
                </Select>
              </Field>
              {step.onFail && (
                <Field label={t('flows.fields.maxRetries')} error={err('onFail.max')}>
                  <Select
                    value={String(step.onFail.max ?? 2)}
                    onChange={(e) => setStep(index, { onFail: { ...step.onFail, max: Number(e.target.value) } })}
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={String(n)} className="bg-panel-solid">
                        {t('flows.fields.retries', { n })}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </>
          )}
        </>
      )}
      {role && <p className={cx('text-[12px] leading-relaxed text-text-muted', compact ? '' : 'col-span-2')}>{t('flows.fields.roleGuide', { guide: roleGuide(role) })}</p>}
    </div>
  );
}
