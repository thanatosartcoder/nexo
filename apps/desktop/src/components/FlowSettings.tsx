import { useMemo } from 'react';
import { nextScheduled, isValidCron } from '@hub/workflows';
import { fmtTokens, issueFor, useDraftActions, type DraftCheck } from '../state/flowDraft';
import { Field, Select, TextInput } from './fields';
import { Toggle, cx } from './primitives';
import { RuleChipsPicker } from './RuleChipsPicker';
import { fmt } from '../i18n';

const LEVELS = [1, 2, 3, 4, 5];
const EMPTY_SLUGS: string[] = [];

/** Trigger, budget and options of the draft (SPEC §9.1, §8.5). */
export function FlowSettings({ flow, check }: { flow: Record<string, any>; check: DraftCheck }) {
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
        <h3 className="label-mono">Disparador</h3>
        <Select
          aria-label="Tipo de disparador"
          value={trigger.type}
          onChange={(e) => {
            const type = e.target.value;
            setTrigger(
              type === 'task_level_gte'
                ? { type, level: 4 }
                : type === 'schedule'
                  ? { type, cron: '0 7 * * 1-5', task: flow.name ? `${flow.name} (programado)` : 'Tarea programada' }
                  : { type },
            );
          }}
        >
          <option value="manual" className="bg-panel-solid">Manual (Aplicar flujo)</option>
          <option value="task_level_gte" className="bg-panel-solid">Tareas desde un nivel</option>
          <option value="schedule" className="bg-panel-solid">Programado (cron)</option>
          <option value="pull_request" className="bg-panel-solid">Pull request nuevo (GitHub)</option>
          <option value="commit" className="bg-panel-solid">Commit nuevo en una rama</option>
          <option value="ci_failed" className="bg-panel-solid">Fallo de CI (GitHub Actions)</option>
        </Select>
        {trigger.type === 'task_level_gte' && (
          <Field label="Nivel mínimo" hint="Las tareas nuevas de este nivel o más corren el flujo solas." error={err('disparador.level')}>
            <Select value={trigger.level ?? 4} onChange={(e) => setTrigger({ ...trigger, level: Number(e.target.value) })}>
              {LEVELS.map((l) => (
                <option key={l} value={l} className="bg-panel-solid">
                  Nivel {l}+
                </option>
              ))}
            </Select>
          </Field>
        )}
        {trigger.type === 'pull_request' && (
          <>
            <Field
              label="Rama destino (opcional)"
              hint="Solo PR hacia esta rama; vacío = cualquiera. Nexo mira los PR abiertos cada 2 min con `gh`; los que ya estaban abiertos no cuentan. Nada se publica en GitHub."
              error={err('disparador.base')}
            >
              <TextInput
                className="font-mono"
                placeholder="main"
                value={trigger.base ?? ''}
                onChange={(e) => setTrigger({ ...trigger, base: e.target.value.trim() || undefined })}
              />
            </Field>
            <Toggle label="Incluir PR en borrador" checked={!!trigger.drafts} onChange={(v) => setTrigger({ ...trigger, drafts: v || undefined })} />
          </>
        )}
        {trigger.type === 'commit' && (
          <>
            <Field
              label="Rama a vigilar (opcional)"
              hint="Vacío = rama actual. Se revisa cada minuto sin instalar hooks de git; los commits de fusión de Nexo se ignoran."
              error={err('disparador.branch')}
            >
              <TextInput
                className="font-mono"
                placeholder="main"
                value={trigger.branch ?? ''}
                onChange={(e) => setTrigger({ ...trigger, branch: e.target.value.trim() || undefined })}
              />
            </Field>
            <Field
              label="Rutas (globs separados por coma, opcional)"
              hint="Ej.: src/**, packages/core/**/*.ts. Vacío = cualquier archivo."
              error={err('disparador.paths')}
            >
              <TextInput
                className="font-mono"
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
              label="Workflow (opcional)"
              hint="Nombre exacto del workflow en GitHub Actions; vacío = cualquiera."
              error={err('disparador.workflow')}
            >
              <TextInput
                placeholder="CI"
                value={trigger.workflow ?? ''}
                onChange={(e) => setTrigger({ ...trigger, workflow: e.target.value.trim() || undefined })}
              />
            </Field>
            <Field
              label="Rama (opcional)"
              hint="Consulta `gh run list --status failure` cada 2 min con las últimas 80 líneas del fallo. Nada se publica en GitHub."
              error={err('disparador.branch')}
            >
              <TextInput
                className="font-mono"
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
              label="Cron (min hora día mes díaSemana)"
              error={err('disparador.cron')}
              hint={next ? `Próxima: ${fmt.dateTime(next, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : undefined}
            >
              <TextInput className="font-mono" value={trigger.cron ?? ''} invalid={!!err('disparador.cron')} onChange={(e) => setTrigger({ ...trigger, cron: e.target.value })} />
            </Field>
            <Field label="Tarea que se crea" error={err('disparador.task')}>
              <TextInput value={trigger.task ?? ''} invalid={!!err('disparador.task')} onChange={(e) => setTrigger({ ...trigger, task: e.target.value })} />
            </Field>
          </>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="label-mono">Presupuesto</h3>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Tokens del flujo" error={err('presupuesto.tokens')}>
            <TextInput
              type="number"
              min={1000}
              step={50000}
              placeholder="Sin tope"
              value={budget?.tokens ?? ''}
              onChange={(e) => setField('budget', e.target.value ? { ...(budget ?? {}), tokens: Number(e.target.value) } : undefined)}
            />
          </Field>
          <Field label="Al 100 %">
            <Select
              disabled={!budget?.tokens}
              value={budget?.onExceed ?? 'pause'}
              onChange={(e) => setField('budget', { ...budget, onExceed: e.target.value === 'pause' ? undefined : e.target.value })}
            >
              <option value="pause" className="bg-panel-solid">Pausar</option>
              <option value="fallback" className="bg-panel-solid">Usar respaldo</option>
            </Select>
          </Field>
        </div>
        <p className="text-[12px] text-text-muted">Aviso al 80 %. «Usar respaldo» aplica al tope de cada paso; el del flujo siempre pausa.</p>
        {total !== undefined && (
          <div>
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-text-2">Estimado (tarea nivel 3)</span>
              <span className="font-mono text-text">
                {fmtTokens(total)}
                {budget?.tokens ? ` / ${fmtTokens(budget.tokens)}` : ''}
              </span>
            </div>
            {pct !== undefined && (
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised" role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Estimado sobre el presupuesto">
                <div className={cx('h-full rounded-full', pct >= 100 ? 'bg-danger' : pct >= 80 ? 'bg-warning' : 'bg-gemini')} style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-1.5">
        <RuleChipsPicker
          label="Reglas del flujo"
          value={Array.isArray(flow.rules) ? flow.rules : EMPTY_SLUGS}
          onChange={(next) => setField('rules', next.length ? next : undefined)}
        />
        {err('reglas') ? (
          <span className="text-[12px] text-danger">{err('reglas')}</span>
        ) : (
          <p className="text-[12px] text-text-muted">Se añaden a todos los pasos, junto a las reglas automáticas del repo.</p>
        )}
      </section>

      <section className="flex flex-col">
        <h3 className="label-mono mb-1">Opciones</h3>
        <Toggle label="Avisar antes de cambiar de proveedor" checked={options.confirmProviderSwitch} onChange={(v) => setOption('confirmProviderSwitch', v)} />
        <Toggle label="Guardar decisiones en el Context Hub" checked={options.saveDecisionsToHub} onChange={(v) => setOption('saveDecisionsToHub', v)} />
        <Toggle label="Trabajar en un worktree aparte" checked={options.worktree} onChange={(v) => setOption('worktree', v)} />
        <Toggle label="Ejecutar tests del proyecto en cada paso con cambios" checked={!!options.runTests} onChange={(v) => setOption('runTests', v)} />
      </section>
    </div>
  );
}
