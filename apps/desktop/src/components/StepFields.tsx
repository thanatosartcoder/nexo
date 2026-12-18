import { MCP_SERVERS, ROLES, ROLE_GUIDE, ROLE_LABEL, resolveGoto, type FlowRole } from '@hub/workflows';
import { useHub } from '../state/store';
import { issueFor, stepPath, useDraftActions, type DraftCheck } from '../state/flowDraft';
import { Field, ModelOptions, Select, TextArea, TextInput } from './fields';
import { cx } from './primitives';
import { PromptPickerButton, appendPromptText } from './PromptPicker';
import { RuleChipsPicker } from './RuleChipsPicker';
import { useApplicableLibrary } from '../state/library';

const EMPTY_SLUGS: string[] = [];

/** Fields of one flow step (SPEC §12.1 #2 inspector): model, fallback, token cap, MCP and instructions. */
export function StepFields({ index, step, check, compact }: { index: number; step: Record<string, any>; check: DraftCheck; compact?: boolean }) {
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
      <Field label="Rol" error={err('rol')}>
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
              });
              return;
            }
            setStep(index, {
              role: nextRole,
              model: step.model || defaultModel,
              message: undefined,
              // Arena needs its contenders: start with the step model and its fallback.
              models: nextRole === 'arena' ? (step.models ?? [step.model || defaultModel, step.fallback].filter(Boolean)) : undefined,
            });
          }}
        >
          {ROLES.map((r) => (
            <option key={r} value={r} className="bg-panel-solid">
              {ROLE_LABEL[r]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Nombre (opcional)" error={err('name')}>
        <TextInput value={step.name ?? ''} placeholder={role ? ROLE_LABEL[role] : ''} maxLength={40} onChange={(e) => setStep(index, { name: e.target.value || undefined })} />
      </Field>
      {isApproval ? (
        <Field label="Mensaje de aprobación (opcional)" error={err('mensaje')} hint="Se muestra cuando el flujo se detiene esperando tu visto bueno" className={compact ? '' : 'col-span-2'}>
          <TextArea
            rows={compact ? 3 : 2}
            value={step.message ?? ''}
            invalid={!!err('mensaje')}
            placeholder="Ej.: Revisa el plan antes de implementar"
            onChange={(e) => setStep(index, { message: e.target.value || undefined })}
          />
        </Field>
      ) : (
        <>
          <Field label="Modelo" error={err('modelo')}>
            <Select value={step.model ?? ''} invalid={!!err('modelo')} onChange={(e) => setStep(index, { model: e.target.value })}>
              <ModelOptions models={models} value={step.model} />
            </Select>
          </Field>
          <Field label="Respaldo" error={err('respaldo')} hint="Si falla o se queda sin cuota">
            <Select value={step.fallback ?? ''} invalid={!!err('respaldo')} onChange={(e) => setStep(index, { fallback: e.target.value || undefined })}>
              <ModelOptions models={models} value={step.fallback} empty="Sin respaldo" />
            </Select>
          </Field>
          {step.role === 'arena' && (
            <Field label="Modelos en la Arena" error={err('modelos')} hint="Elige 2 o 3: corren en paralelo y tú eliges la mejor propuesta" className={compact ? '' : 'col-span-2'}>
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
          <Field label="Tope de tokens" error={err('maxTokens')} hint="Vacío = sin tope por paso">
            <TextInput
              type="number"
              min={1000}
              step={10000}
              inputMode="numeric"
              value={step.maxTokens ?? ''}
              invalid={!!err('maxTokens')}
              placeholder="Sin tope"
              onChange={(e) => setStep(index, { maxTokens: e.target.value ? Number(e.target.value) : undefined })}
            />
          </Field>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="label-mono mb-1">Herramientas MCP</legend>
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
                      on ? 'border-cta/50 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                    )}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
            {mcp && !mcp.includes('context-hub') && <span className="text-[12px] text-warning">Sin context-hub el traspaso al paso siguiente se genera desde la salida.</span>}
          </fieldset>
          <Field label="Instrucciones del paso" error={err('instrucciones')} className={compact ? '' : 'col-span-2'}>
            <TextArea
              rows={compact ? 4 : 2}
              value={step.instructions ?? ''}
              invalid={!!err('instrucciones')}
              placeholder="Qué debe hacer este agente además de su rol…"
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
            label="Prompt reutilizable (opcional)"
            error={err('prompt')}
            hint={
              linkedPrompt && !promptEntry
                ? `«${linkedPrompt}» no existe en la librería de este repo`
                : 'Se rellena con los datos de la tarea al ejecutar el paso; sus reglas también se aplican'
            }
          >
            <Select value={linkedPrompt ?? ''} invalid={!!err('prompt')} onChange={(e) => setStep(index, { prompt: e.target.value || undefined })}>
              <option value="" className="bg-panel-solid">
                Sin prompt
              </option>
              {linkedPrompt && !promptEntry && (
                <option value={linkedPrompt} className="bg-panel-solid">
                  /{linkedPrompt} (no existe)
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
                title="Copia el texto del prompt en las instrucciones y quita la referencia, para un YAML que no dependa de la librería"
                onClick={() => setStep(index, { instructions: appendPromptText(step.instructions ?? '', promptEntry.body), prompt: undefined })}
                className="h-9 rounded-full border border-line px-3 text-[12px] text-text-muted transition-colors hover:text-text"
              >
                Expandir a instrucciones
              </button>
            </div>
          )}
          <div className={compact ? '' : 'col-span-2'}>
            <RuleChipsPicker
              label="Reglas del paso (opcional)"
              value={Array.isArray(step.rules) ? step.rules : EMPTY_SLUGS}
              onChange={(next) => setStep(index, { rules: next.length ? next : undefined })}
            />
            {err('reglas') && <span className="text-[12px] text-danger">{err('reglas')}</span>}
          </div>
          {index > 0 && (
            <>
              <Field label="Si falla, volver a" error={err('onFail.goto') ?? err('onFail')} hint="Si falla o reporta error, reintenta desde ese paso">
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
                    Sin reintento
                  </option>
                  {prevSteps.map((p, idx) => (
                    <option key={idx} value={String(idx + 1)} className="bg-panel-solid">
                      {idx + 1}. {p.name || ROLE_LABEL[p.role as FlowRole] || p.role}
                    </option>
                  ))}
                </Select>
              </Field>
              {step.onFail && (
                <Field label="Máx. reintentos" error={err('onFail.max')}>
                  <Select
                    value={String(step.onFail.max ?? 2)}
                    onChange={(e) => setStep(index, { onFail: { ...step.onFail, max: Number(e.target.value) } })}
                  >
                    {[1, 2, 3].map((n) => (
                      <option key={n} value={String(n)} className="bg-panel-solid">
                        {n} {n === 1 ? 'reintento' : 'reintentos'}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </>
          )}
        </>
      )}
      {role && <p className={cx('text-[12px] leading-relaxed text-text-muted', compact ? '' : 'col-span-2')}>Rol: {ROLE_GUIDE[role]}</p>}
    </div>
  );
}
