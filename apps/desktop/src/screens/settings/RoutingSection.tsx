import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { AssignmentTable, ModelPrice, ModelRef } from '@hub/shared';
import { routingRowLabel } from '../../state/routingRows';
import { addStep, canAdd, moveStep, removeStep, stepStatus } from '../../state/priorityChain';
import { providerLabel } from '../../components/providerMeta';
import { describeMsg, useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Pill, ProviderBadge, ProviderIcon, Toggle } from '../../components/primitives';
import { Section } from './shared';

type ChainRow = { key: string; title: string; chain: string[] };

/** Editor of the priority chains: the default one and one per level band. Every change sends the whole table. */
function PriorityChains({ table, models }: { table: AssignmentTable; models: ModelRef[] }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const preview = useHub((s) => s.routePreview);
  const byId = useMemo(() => new Map(models.map((m) => [m.model, m])), [models]);
  const rows = useMemo<ChainRow[]>(
    () => [
      { key: 'default', title: t('settings.routing.default'), chain: table.defaultChain },
      ...table.rows.map((r) => ({ key: r.levels.join(','), title: `${r.levels.join('–')} · ${routingRowLabel(r, t)}`, chain: r.chain })),
    ],
    [table, t],
  );
  const setChain = (key: string, chain: string[]) =>
    send({
      c: 'settings.update',
      patch: {
        table: key === 'default' ? { ...table, defaultChain: chain } : { ...table, rows: table.rows.map((r) => (r.levels.join(',') === key ? { ...r, chain } : r)) },
      },
    });
  const nameOf = (id: string) => byId.get(id)?.label ?? id;

  return (
    <div className="space-y-4">
      {rows.map((row) => {
        const pv = preview.find((p) => p.key === row.key);
        const skipped = pv?.steps.filter((st) => st.skipped) ?? [];
        const addable = models.filter((m) => !row.chain.includes(m.model));
        return (
          <div key={row.key} role="group" aria-label={t('settings.routing.chainAria', { row: row.title })} className="rounded-xl border border-line p-3">
            <p className="text-sm text-text">{row.title}</p>
            <ul className="mt-2 flex flex-wrap items-center gap-2">
              {row.chain.map((id, i) => {
                const ref = byId.get(id);
                const step = pv?.steps.find((st) => st.model === id);
                const status = stepStatus(step, pv?.chosen, id);
                return (
                  <li key={id} className="flex items-center gap-1.5 rounded-full border border-line px-2 py-1 text-xs text-text-2">
                    <span className="font-mono text-text-muted">{i + 1}</span>
                    {ref && <ProviderIcon provider={ref.provider} size={14} />}
                    <span className={status === 'chosen' ? 'text-text' : undefined}>{nameOf(id)}</span>
                    {!ref && <span className="text-warning">{t('settings.routing.unavailable')}</span>}
                    {status === 'chosen' && <Check size={12} className="text-gemini" />}
                    {status === 'skipped' && <span className="text-text-muted">{describeMsg(step?.skipped, '')}</span>}
                    <button
                      type="button"
                      aria-label={t('settings.routing.moveEarlier')}
                      disabled={i === 0}
                      onClick={() => setChain(row.key, moveStep(row.chain, i, -1))}
                      className="grid h-8 w-8 place-items-center rounded-full border border-line text-text-muted hover:bg-glass-hover hover:text-text"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('settings.routing.moveLater')}
                      disabled={i === row.chain.length - 1}
                      onClick={() => setChain(row.key, moveStep(row.chain, i, 1))}
                      className="grid h-8 w-8 place-items-center rounded-full border border-line text-text-muted hover:bg-glass-hover hover:text-text"
                    >
                      <ChevronRight size={13} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('settings.routing.remove')}
                      disabled={row.chain.length <= 1}
                      onClick={() => setChain(row.key, removeStep(row.chain, i))}
                      className="grid h-8 w-8 place-items-center rounded-full border border-line text-text-muted hover:border-danger/50 hover:text-danger"
                    >
                      <X size={13} />
                    </button>
                  </li>
                );
              })}
              <li className="w-48">
                <select
                  aria-label={t('settings.routing.addStep')}
                  value=""
                  disabled={!canAdd(row.chain)}
                  onChange={(e) => e.target.value && setChain(row.key, addStep(row.chain, e.target.value))}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-text focus:border-line-strong focus:outline-none"
                >
                  <option value="">{`+ ${t('settings.routing.addStep')}`}</option>
                  {(['gemini', 'claude', 'local'] as const).map((p) => {
                    const group = addable.filter((m) => m.provider === p);
                    return group.length ? (
                      <optgroup key={p} label={providerLabel(p, t)}>
                        {group.map((m) => (
                          <option key={m.model} value={m.model}>
                            {m.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null;
                  })}
                  {addable
                    .filter((m) => m.provider !== 'gemini' && m.provider !== 'claude' && m.provider !== 'local')
                    .map((m) => (
                      <option key={m.model} value={m.model}>
                        {m.label}
                      </option>
                    ))}
                </select>
              </li>
            </ul>
            {pv && (
              <p className="mt-2 text-sm text-text-2">
                {pv.chosen ? t('settings.routing.nowUses', { model: nameOf(pv.chosen) }) : t('settings.routing.noneAvailable')}
                {skipped.map((st) => ` · ${t('tasks.route.skipped', { model: nameOf(st.model), reason: describeMsg(st.skipped, '') })}`).join('')}
              </p>
            )}
          </div>
        );
      })}
      <Pill className="h-9 text-xs" onClick={() => send({ c: 'settings.update', patch: { table: null } })}>
        {t('settings.routing.restoreDefaults')}
      </Pill>
    </div>
  );
}

function PriceRow({ model, price }: { model: ModelRef; price?: ModelPrice }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const [input, setInput] = useState(price?.inputPerMtok?.toString() ?? '');
  const [output, setOutput] = useState(price?.outputPerMtok?.toString() ?? '');
  useEffect(() => {
    setInput(price?.inputPerMtok?.toString() ?? '');
    setOutput(price?.outputPerMtok?.toString() ?? '');
  }, [price?.inputPerMtok, price?.outputPerMtok]);
  const save = () => {
    const i = Number(input);
    const o = Number(output);
    if (input === '' || output === '' || !Number.isFinite(i) || !Number.isFinite(o) || i < 0 || o < 0) return;
    if (i === price?.inputPerMtok && o === price?.outputPerMtok) return;
    send({ c: 'price.update', price: { model: model.model, inputPerMtok: i, outputPerMtok: o } });
  };
  const field = (v: string, set: (s: string) => void, label: string) => (
    <input
      inputMode="decimal"
      aria-label={label}
      value={v}
      placeholder="—"
      onChange={(e) => set(e.target.value.replace(',', '.'))}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
      className="h-10 w-24 rounded-xl border border-line bg-surface px-3 text-right font-mono text-sm text-text focus:border-line-strong focus:outline-none"
    />
  );
  return (
    <tr className="border-t border-line">
      <td className="py-2 pr-4">
        <span className="inline-flex items-center gap-2 text-sm text-text">
          <ProviderBadge provider={model.provider} size={20} />
          {model.label}
        </span>
      </td>
      <td className="py-2 pr-4">{field(input, setInput, t('settings.prices.inputAria', { model: model.label }))}</td>
      <td className="py-2">{field(output, setOutput, t('settings.prices.outputAria', { model: model.label }))}</td>
    </tr>
  );
}

export function RoutingSection() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const models = useHub((s) => s.models);
  const prices = useHub((s) => s.prices);
  const send = useHub((s) => s.send);
  const [critical, setCritical] = useState((settings?.criticalModules ?? []).join(', '));
  useEffect(() => setCritical((settings?.criticalModules ?? []).join(', ')), [settings?.criticalModules]);

  if (!settings) return null;

  return (
    <>
      <Section
        title={t('settings.routing.title')}
        hint={t('settings.routing.hint')}
      >
        <PriorityChains table={settings.table} models={models} />
      </Section>

      <Section title={t('settings.switching.title')} hint={t('settings.switching.hint')}>
        <Toggle
          label={t('settings.switching.warn')}
          checked={settings.warnBeforeSwitch}
          onChange={(v) => send({ c: 'settings.update', patch: { warnBeforeSwitch: v } })}
        />
        <label className="mt-2 flex min-h-11 items-center justify-between gap-4">
          <span className="text-sm text-text">{t('settings.switching.switchAt')}</span>
          <span className="flex items-center gap-3">
            <input
              type="range"
              min={70}
              max={99}
              value={settings.switchAtPct}
              aria-label={t('settings.switching.thresholdAria')}
              onChange={(e) => send({ c: 'settings.update', patch: { switchAtPct: Number(e.target.value) } })}
              className="w-48 accent-[var(--color-cta)]"
            />
            <span className="w-12 text-right font-mono text-sm text-text">{settings.switchAtPct} %</span>
          </span>
        </label>
      </Section>

      <Section
        title={t('settings.autoBudget.title')}
        hint={t('settings.autoBudget.hint')}
      >
        {[...new Set(models.map((m) => m.provider))].map((p) => {
          const cap = settings.autoBudgetPct?.[p] ?? 100;
          const product = p === 'claude' ? 'Claude' : p === 'gemini' ? 'Gemini' : 'OpenCode';
          return (
            <label key={p} className="flex min-h-11 items-center justify-between gap-4">
              <span className="text-sm text-text">{product}</span>
              <span className="flex items-center gap-3">
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={cap}
                  aria-label={t('settings.autoBudget.aria', { provider: product })}
                  onChange={(e) => send({ c: 'settings.update', patch: { autoBudgetPct: { ...settings.autoBudgetPct, [p]: Number(e.target.value) } } })}
                  className="w-48 accent-[var(--color-cta)]"
                />
                <span className="w-24 text-right font-mono text-sm text-text">{cap >= 100 ? t('settings.autoBudget.noCap') : t('settings.autoBudget.perWeek', { cap })}</span>
              </span>
            </label>
          );
        })}
      </Section>

      <Section title={t('settings.classifier.title')} hint={t('settings.classifier.hint')}>
        <Toggle
          label={t('settings.classifier.toggle')}
          checked={settings.llmClassifier}
          onChange={(v) => send({ c: 'settings.update', patch: { llmClassifier: v } })}
        />
        <label className="mt-2 block">
          <span className="text-sm text-text">{t('settings.classifier.critical')}</span>
          <input
            value={critical}
            onChange={(e) => setCritical(e.target.value)}
            onBlur={() =>
              send({
                c: 'settings.update',
                patch: { criticalModules: critical.split(',').map((m) => m.trim()).filter(Boolean) },
              })
            }
            className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-sm text-text focus:border-line-strong focus:outline-none"
          />
          <span className="mt-1 block text-xs text-text-muted">{t('settings.classifier.criticalHint')}</span>
        </label>
      </Section>

      <Section title={t('settings.prices.title')} hint={t('settings.prices.hint')}>
        <table className="text-left">
          <thead>
            <tr className="label-mono">
              <th className="pb-2 pr-4 font-normal">{t('settings.prices.model')}</th>
              <th className="pb-2 pr-4 font-normal">{t('settings.prices.input')}</th>
              <th className="pb-2 font-normal">{t('settings.prices.output')}</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => (
              <PriceRow key={m.model} model={m} price={prices.find((p) => p.model === m.model)} />
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-text-muted">{t('settings.prices.note')}</p>
      </Section>
    </>
  );
}
