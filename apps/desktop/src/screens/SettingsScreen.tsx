import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, ChevronLeft, ChevronRight, Compass, Copy, FolderKanban, Keyboard, Plus, RefreshCw, Stethoscope, Trash2, Volume2, X } from 'lucide-react';
import { LOCAL_API_KEY_MASK, type AssignmentTable, type HubSettings, type ModelPrice, type ModelRef, type NotificationPrefs, type Provider, type WorkspaceProfile } from '@hub/shared';
import { THEME_LIST, themeGradientCss } from '@hub/ui';
import { inTauri } from '../state/core';
import { LOCAL_PRESETS, agentLabelKey, fitLabelKey, internalModelOptions, isLoopbackUrl } from '../state/localAi';
import { routingRowLabel } from '../state/routingRows';
import { MachineOverview, ModelFitBar } from '../components/MachineOverview';
import { addStep, canAdd, moveStep, removeStep, stepStatus } from '../state/priorityChain';
import { providerLabel } from '../components/providerMeta';
import { themeText } from '../state/themeLabel';
import { askNotificationPermission, notificationPermission } from '../state/notifications';
import { playSound } from '../state/sounds';
import { describeMsg, useT, setLocale, useLocale } from '../i18n';
import { useHub } from '../state/store';
import { Field, TextInput, Select } from '../components/fields';
import { Glass, Pill, ProviderBadge, ProviderIcon, Toggle, cx } from '../components/primitives';

const CodeGraphCard = lazy(() => import('../components/CodeGraphCard').then((m) => ({ default: m.CodeGraphCard })));

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Glass className="p-6">
      <h2 className="text-lg font-medium text-text">{title}</h2>
      {hint && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-text-2">{hint}</p>}
      <div className="mt-4">{children}</div>
    </Glass>
  );
}

function ModelSelect({
  value,
  models,
  label,
  onChange,
}: {
  value: string;
  models: ModelRef[];
  label: string;
  onChange: (id: string) => void;
}) {
  const t = useT();
  const known = models.some((m) => m.model === value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-text focus:border-line-strong focus:outline-none"
    >
      {!known && <option value={value}>{t('settings.routing.notInstalled', { model: value })}</option>}
      {models.map((m) => (
        <option key={m.model} value={m.model}>
          {m.label}
        </option>
      ))}
    </select>
  );
}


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

const TEST_TIMEOUT_MS = 100_000;

function LocalAiSection({ settings, models }: { settings: HubSettings; models: ModelRef[] }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const result = useHub((s) => s.localTest);
  const machine = useHub((s) => s.machine);
  // Fits and recommendations only come from a successful test; the machine itself is always shown.
  const tested = result?.ok ? result : undefined;
  useEffect(() => {
    send({ c: 'machine.info' });
  }, [send]);
  const screenMenu = useMemo(
    () => ({ file: t('settings.local.menuFile'), edit: t('settings.local.menuEdit'), view: t('settings.local.menuView'), window: t('settings.local.menuWindow') }),
    [t],
  );
  const local = settings.local;
  const [url, setUrl] = useState(local?.baseUrl ?? '');
  useEffect(() => setUrl(local?.baseUrl ?? ''), [local?.baseUrl]);
  // The stored key never reaches the UI (the core sends a mask); a new one is typed into an empty field.
  const hasKey = !!local?.apiKey;
  const [changingKey, setChangingKey] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [copied, setCopied] = useState<string>();
  useEffect(() => {
    setTesting(false);
    setTimedOut(false);
  }, [result]);
  useEffect(() => {
    if (!testing) return;
    const id = window.setTimeout(() => {
      setTesting(false);
      setTimedOut(true);
    }, TEST_TIMEOUT_MS);
    return () => window.clearTimeout(id);
  }, [testing]);

  const saveLocal = (patch: { baseUrl?: string; apiKey?: string }) => send({ c: 'settings.update', patch: { local: { ...local, ...patch } } });
  const saveUrl = (value: string) => {
    const baseUrl = value.trim();
    setUrl(baseUrl);
    if (baseUrl !== (local?.baseUrl ?? '')) saveLocal({ baseUrl });
  };
  const saveKey = () => {
    // The mask is reserved (the core reads it as "keep the stored key"), so it is never saved as a key.
    if (newKey && newKey !== LOCAL_API_KEY_MASK) saveLocal({ apiKey: newKey });
    setNewKey('');
    setChangingKey(false);
  };
  const cancelKey = () => {
    setNewKey('');
    setChangingKey(false);
  };
  const clearKey = () => {
    saveLocal({ apiKey: '' });
    cancelKey();
  };
  const runTest = () => {
    setTesting(true);
    setTimedOut(false);
    send({ c: 'local.test', baseUrl: url.trim(), ...(newKey ? { apiKey: newKey } : {}) });
  };
  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(text);
    window.setTimeout(() => setCopied(undefined), 1600);
  };
  const options = internalModelOptions(models);

  return (
    <div className="space-y-4">
      <Field label={t('settings.local.urlLabel')}>
        <TextInput
          value={url}
          // i18n-ignore: URL example
          placeholder={LOCAL_PRESETS.ollama}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => saveUrl(url)}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Pill className="h-8 text-xs" onClick={() => saveUrl(LOCAL_PRESETS.ollama)}>
          {t('settings.local.presetOllama')}
        </Pill>
        <Pill className="h-8 text-xs" onClick={() => saveUrl(LOCAL_PRESETS.lmstudio)}>
          {t('settings.local.presetLmstudio')}
        </Pill>
      </div>
      {url.trim() !== '' && !isLoopbackUrl(url.trim()) && <p className="text-xs text-warning">{t('settings.local.remoteWarning')}</p>}

      <div>
        <span className="label-mono">{t('settings.local.keyLabel')}</span>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {changingKey || !hasKey ? (
            <>
              <TextInput
                type="password"
                autoComplete="off"
                aria-label={t('settings.local.keyNew')}
                value={newKey}
                onChange={(e) => setNewKey(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveKey();
                  if (e.key === 'Escape') cancelKey();
                }}
                className="max-w-xs"
              />
              <Pill className="h-8 text-xs" disabled={!newKey || newKey === LOCAL_API_KEY_MASK} onClick={saveKey}>
                {t('settings.local.keySave')}
              </Pill>
              {hasKey && (
                <Pill className="h-8 text-xs" onClick={cancelKey}>
                  {t('settings.local.keyCancel')}
                </Pill>
              )}
            </>
          ) : (
            <>
              <span aria-label={t('settings.local.keyStored')} className="font-mono text-sm text-text">
                {LOCAL_API_KEY_MASK}
              </span>
              <Pill className="h-8 text-xs" onClick={() => setChangingKey(true)}>
                {t('settings.local.keyChange')}
              </Pill>
              <Pill className="h-8 text-xs" onClick={clearKey}>
                {t('settings.local.keyRemove')}
              </Pill>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Pill variant="cta" disabled={testing || url.trim() === ''} onClick={runTest}>
          {testing ? t('settings.local.testing') : t('settings.local.test')}
        </Pill>
        <Pill onClick={() => send({ c: 'models.refresh' })}>
          <RefreshCw size={14} />
          {t('settings.local.refresh')}
        </Pill>
      </div>

      {timedOut && !testing && (
        <p role="status" className="text-sm text-danger">
          {t('settings.local.testTimeout')}
        </p>
      )}
      {result && !testing && !timedOut && (
        <p role="status" className={cx('text-sm', result.ok ? 'text-text' : 'text-danger')}>
          {result.ok
            ? [
                t('settings.local.testOk', { count: result.ids.length, ms: result.ms ?? 0 }),
                result.jsonSchema === undefined ? undefined : t(result.jsonSchema ? 'settings.local.schemaYes' : 'settings.local.schemaNo'),
              ]
                .filter(Boolean)
                .join(' · ')
            : describeMsg(result.msg, '')}
        </p>
      )}

      <div className="border-t border-line pt-4">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium text-text">{t('settings.local.internalTitle')}</span>
          <span className="text-xs text-text-muted">{t('settings.local.internalHint')}</span>
          <Select
            aria-label={t('settings.local.internalAria')}
            value={settings.internalModel ?? ''}
            onChange={(e) => send({ c: 'settings.update', patch: { internalModel: e.target.value } })}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value} className="bg-panel-solid">
                {o.value === '' ? t('settings.local.internalCloud') : o.label}
              </option>
            ))}
          </Select>
        </label>
      </div>

      {machine && (
        <div className="border-t border-line pt-4">
          <p className="text-sm font-medium text-text">{t('settings.local.machineTitle')}</p>
          <MachineOverview
            machine={machine}
            fits={tested?.fits}
            menu={screenMenu}
            summary={[
              t('settings.local.machine', { chip: machine.chip, total: machine.totalRamGb, free: machine.freeRamGb }),
              machine.unifiedMemory ? t('settings.local.unified') : undefined,
              machine.diskFreeGb === undefined ? undefined : t('settings.local.disk', { disk: machine.diskFreeGb }),
            ]
              .filter(Boolean)
              .join(' · ')}
          />
          {!tested && <p className="mt-2 text-xs text-text-muted">{t('settings.local.testToSeeFits')}</p>}

          {!!tested?.fits?.length && (
            <ul aria-label={t('settings.local.installed')} className="mt-3 space-y-2">
              {tested.fits.map((f) => (
                <li key={f.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-sm text-text">{f.id}</span>
                    {f.cloud && <span className="text-xs text-text-muted">{t('settings.local.cloud')}</span>}
                  </div>
                  {!f.cloud && (
                    <dl className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-text-2">
                      {f.sizeGb !== undefined && (
                        <div className="flex gap-1">
                          <dt className="text-text-muted">{t('settings.local.colSize')}</dt>
                          <dd>{`${f.sizeGb.toFixed(1)} GB`}</dd>
                        </div>
                      )}
                      {f.needGb !== undefined && (
                        <div className="flex gap-1">
                          <dt className="text-text-muted">{t('settings.local.colNeed')}</dt>
                          <dd>{`${f.needGb.toFixed(1)} GB`}</dd>
                        </div>
                      )}
                      <div className="flex gap-1">
                        <dt className="text-text-muted">{t('settings.local.colFit')}</dt>
                        <dd className={f.fit === 'no' ? 'text-danger' : f.fit === 'tight' ? 'text-warning' : undefined}>{t(fitLabelKey(f.fit))}</dd>
                      </div>
                      <div className="flex gap-1">
                        <dt className="text-text-muted">{t('settings.local.colAgent')}</dt>
                        <dd>{t(agentLabelKey(f.agent))}</dd>
                      </div>
                    </dl>
                  )}
                  {!f.cloud && <ModelFitBar fit={f} totalRamGb={(tested.machine ?? machine).totalRamGb} />}
                  {f.notes.map((n, i) => (
                    <p key={i} className="mt-1 text-xs text-text-muted">
                      {describeMsg(n, n.message)}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}

          {!!tested?.recommendations?.length && (
            <div className="mt-4">
              <p className="text-sm font-medium text-text">{t('settings.local.recommended')}</p>
              <ul className="mt-2 space-y-2">
                {tested.recommendations.map((r) => (
                  <li key={r.id} className="rounded-xl border border-line p-3">
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg-deep px-3.5 py-2.5">
                      <code className="font-mono text-xs text-text">{r.pull}</code>
                      <button
                        type="button"
                        onClick={() => copy(r.pull)}
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-text-2 hover:text-text"
                      >
                        {copied === r.pull ? <Check size={13} className="text-gemini" /> : <Copy size={13} />}
                        <span>{copied === r.pull ? t('common.copied') : t('common.copy')}</span>
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-text-2">
                      {[
                        r.label,
                        t('settings.local.recSize', { size: r.sizeGb.toFixed(1), params: r.paramsB }),
                        t(fitLabelKey(r.fit)),
                        t(r.fitsDisk ? 'settings.local.recDisk' : 'settings.local.recNoDisk'),
                      ].join(' · ')}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {tested && <p className="mt-3 text-xs text-text-muted">{t('settings.local.approx')}</p>}
          <p className="mt-1 text-xs text-text-muted">{t('settings.local.parallelTip')}</p>
        </div>
      )}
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

const EMPTY_STRINGS: string[] = [];

/** Which OpenCode models Hub IA offers (ADR-0014): OpenCode can reach dozens, most of them paid by API. */
function OpenCodeSection() {
  const t = useT();
  const catalog = useHub((s) => s.opencodeCatalog);
  const chosen = useHub((s) => s.settings?.opencodeModels ?? EMPTY_STRINGS);
  const send = useHub((s) => s.send);
  const [filter, setFilter] = useState('');
  const groups = new Map<string, ModelRef[]>();
  for (const m of catalog) {
    if (filter && !`${m.model} ${m.label}`.toLowerCase().includes(filter.toLowerCase())) continue;
    const g = m.label.split(' · ').at(-1) ?? '';
    groups.set(g, [...(groups.get(g) ?? []), m]);
  }
  const toggle = (id: string) =>
    send({ c: 'settings.update', patch: { opencodeModels: chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id] } });

  return (
    <Section
      title={t('settings.opencode.title')}
      hint={t('settings.opencode.hint')}
    >
      {catalog.length === 0 ? (
        <p className="text-sm text-text-muted">{t('settings.opencode.empty')}</p>
      ) : (
        <>
          <input
            type="search"
            aria-label={t('settings.opencode.filterAria')}
            placeholder={t('settings.opencode.filterPlaceholder', { n: catalog.length })}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="mb-3 h-10 w-full rounded-full border border-line bg-transparent px-4 text-sm text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
          />
          <div className="max-h-[320px] space-y-4 overflow-y-auto pr-1">
            {[...groups].map(([group, list]) => (
              <fieldset key={group}>
                <legend className="label-mono mb-1.5">{group}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {list.map((m) => {
                    const on = chosen.includes(m.model);
                    return (
                      <button
                        key={m.model}
                        type="button"
                        aria-pressed={on}
                        title={m.model}
                        onClick={() => toggle(m.model)}
                        className={cx(
                          'h-9 rounded-full border px-3 text-[12.5px] transition-colors',
                          // i18n-ignore: class names
                          on ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                        )}
                      >
                        {m.label.split(' · ')[0]}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-muted">{chosen.length ? t('settings.opencode.chosen', { n: chosen.length }) : t('settings.opencode.noneChosen')}</p>
        </>
      )}
    </Section>
  );
}

export function SettingsScreen() {
  const t = useT();
  const locale = useLocale((s) => s.locale);
  const showToast = useHub((s) => s.showToast);
  const settings = useHub((s) => s.settings);
  const theme = useHub((s) => s.theme);
  const setTheme = useHub((s) => s.setTheme);
  const cliTools = useHub((s) => s.cliTools);
  const models = useHub((s) => s.models);
  const prices = useHub((s) => s.prices);
  const send = useHub((s) => s.send);
  const openDoctor = useHub((s) => s.openDoctor);
  const [critical, setCritical] = useState((settings?.criticalModules ?? []).join(', '));
  useEffect(() => setCritical((settings?.criticalModules ?? []).join(', ')), [settings?.criticalModules]);
  const [commands, setCommands] = useState((settings?.allowedCommands ?? []).join('\n'));
  useEffect(() => setCommands((settings?.allowedCommands ?? []).join('\n')), [settings?.allowedCommands]);
  const [editor, setEditor] = useState(settings?.editor ?? '');
  useEffect(() => setEditor(settings?.editor ?? ''), [settings?.editor]);
  const [testCmd, setTestCmd] = useState(settings?.testCommand ?? '');
  useEffect(() => setTestCmd(settings?.testCommand ?? ''), [settings?.testCommand]);
  const [jiraBaseUrl, setJiraBaseUrl] = useState(settings?.integrations?.jira?.baseUrl ?? '');
  const [jiraEmail, setJiraEmail] = useState(settings?.integrations?.jira?.email ?? '');
  const [jiraToken, setJiraToken] = useState(settings?.integrations?.jira?.apiToken ?? '');
  const [linearKey, setLinearKey] = useState(settings?.integrations?.linear?.apiKey ?? '');
  useEffect(() => {
    setJiraBaseUrl(settings?.integrations?.jira?.baseUrl ?? '');
    setJiraEmail(settings?.integrations?.jira?.email ?? '');
    setJiraToken(settings?.integrations?.jira?.apiToken ?? '');
    setLinearKey(settings?.integrations?.linear?.apiKey ?? '');
  }, [settings?.integrations]);
  const detectedTestCommand = useHub((s) => s.detectedTestCommand);
  const [notifPerm, setNotifPerm] = useState<'granted' | 'denied' | 'default' | 'unsupported'>('default');
  const [shortcutDraft, setShortcutDraft] = useState(
    settings?.quickCaptureShortcut === undefined ? 'CommandOrControl+Alt+N' : settings.quickCaptureShortcut,
  );
  const [shortcutErr, setShortcutErr] = useState<string | undefined>();
  useEffect(() => {
    setShortcutDraft(settings?.quickCaptureShortcut === undefined ? 'CommandOrControl+Alt+N' : settings.quickCaptureShortcut);
  }, [settings?.quickCaptureShortcut]);
  useEffect(() => {
    void notificationPermission().then(setNotifPerm);
  }, []);

  const applyShortcut = async (next: string) => {
    const clean = next.trim();
    setShortcutDraft(clean);
    setShortcutErr(undefined);
    if (inTauri()) {
      try {
        await invoke('shortcut_set', { shortcut: clean });
      } catch (err) {
        setShortcutErr(typeof err === 'string' ? err : err instanceof Error ? err.message : t('settings.tray.shortcut.applyFailed'));
        return;
      }
    }
    send({ c: 'settings.update', patch: { quickCaptureShortcut: clean } });
  };

  if (!settings) {
    return (
      <div className="grid flex-1 place-items-center">
        <Glass className="max-w-md p-8 text-center">
          <p className="label-mono">{t('settings.title')}</p>
          <p className="mt-3 text-sm text-text-2">{t('settings.unavailable')}</p>
        </Glass>
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 pb-8">
        <h1 className="px-1 text-3xl font-light tracking-tight text-text">{t('settings.title')}</h1>

        <Section
          title="Idioma / Language" // i18n-ignore: bilingual on purpose so it can be found in either language
          hint={t('settings.language.hint')}
        >
          <div className="flex gap-2">
            {(['es', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={locale === l}
                onClick={() => {
                  setLocale(l).catch(() => showToast({ kind: 'error', text: { key: 'settings.language.loadFailed' } }));
                }}
                className={cx(
                  'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                  locale === l ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
                )}
              >
                <span className="text-sm font-medium text-text">
                  {l === 'es' ? 'Español' : 'English' /* i18n-ignore: endonyms */}
                </span>
              </button>
            ))}
          </div>
        </Section>

        <Section
          title={t('settings.theme.title')}
          hint={t('settings.theme.hint')}
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {THEME_LIST.map((th) => {
              const active = th.id === theme;
              return (
                <button
                  key={th.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTheme(th.id)}
                  className={cx(
                    'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                    // i18n-ignore: class names
                    active ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
                  )}
                >
                  <div
                    className="relative h-14 w-full rounded-[10px] border border-white/10 shadow-inner"
                    style={{ background: themeGradientCss(th) }}
                  >
                    {active && (
                      <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-cta text-cta-text">
                        <Check size={12} strokeWidth={2.5} />
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-text">{themeText(th, 'name', t)}</p>
                    <p className="text-xs text-text-muted">{themeText(th, 'subtitle', t)}</p>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <Toggle
              label={t('settings.theme.lowGpu')}
              checked={!!settings.lowGpu}
              onChange={(v) => send({ c: 'settings.update', patch: { lowGpu: v } })}
            />
          </div>
        </Section>

        <WorkspaceProfilesSection />

        <Section
          title={t('settings.tools.title')}
          hint={t('settings.tools.hint')}
        >
          <div className="mb-3 flex flex-wrap justify-end gap-2">
            <Pill className="h-9 text-xs" onClick={() => openDoctor('onboarding')}>
              <Compass size={13} />
              {t('settings.tools.onboarding')}
            </Pill>
            <Pill variant="cta" className="h-9 text-xs" onClick={() => openDoctor('doctor')}>
              <Stethoscope size={13} />
              {t('settings.tools.doctor')}
            </Pill>
            <Pill className="h-9 text-xs" onClick={() => send({ c: 'cli.refresh' })}>
              <RefreshCw size={13} />
              {t('settings.tools.refresh')}
            </Pill>
          </div>
          {cliTools.length === 0 ? (
            <p className="text-sm text-text-muted">{t('settings.tools.empty')}</p>
          ) : (
            <ul className="divide-y divide-line">
              {cliTools.map((tool) => {
                const statusColor = !tool.installed ? 'bg-text-muted/40' : tool.authenticated === false ? 'bg-warning' : 'bg-gemini';
                const statusLabel = !tool.installed
                  ? t('settings.tools.notInstalled')
                  : tool.authenticated === false
                    ? t('settings.tools.noSession')
                    : t('settings.tools.ready');
                return (
                  <li key={tool.id} className="flex items-center justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm text-text">
                        {tool.id === 'claude-code' ? (
                          <ProviderIcon provider="claude" size={16} />
                        ) : tool.id === 'antigravity' ? (
                          <ProviderIcon provider="gemini" size={16} />
                        ) : tool.id === 'opencode' ? (
                          <ProviderIcon provider="opencode" size={16} />
                        ) : (
                          <span className={cx('h-2 w-2 shrink-0 rounded-full', statusColor)} />
                        )}
                        <span className="font-medium">{tool.label}</span>
                        <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-muted">{tool.bin}</code>
                        {tool.version && <span className="font-mono text-[11px] text-text-muted">v{tool.version}</span>}
                      </p>
                      {tool.note && <p className="mt-0.5 pl-4 text-xs text-text-muted">{describeMsg(tool.noteMsg, tool.note)}</p>}
                    </div>
                    <span
                      className={cx(
                        'shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px]',
                        !tool.installed
                          ? 'border-line text-text-muted'
                          : tool.authenticated === false
                            ? 'border-warning/40 text-warning'
                            : 'border-gemini/40 text-gemini',
                      )}
                    >
                      {statusLabel}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section
          title={t('settings.routing.title')}
          hint={t('settings.routing.hint')}
        >
          <PriorityChains table={settings.table} models={models} />
        </Section>

        <Section title={t('settings.local.title')} hint={t('settings.local.hint')}>
          <LocalAiSection settings={settings} models={models} />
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

        <Section
          title={t('settings.codeGraph.title')}
          hint={t('settings.codeGraph.hint')}
        >
          <Suspense fallback={<p className="text-sm text-text-muted">{t('settings.codeGraph.loading')}</p>}>
            <CodeGraphCard />
          </Suspense>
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

        <OpenCodeSection />

        <Section
          title={t('settings.git.title')}
          hint={t('settings.git.hint')}
        >
          <p className="label-mono mb-2">{t('settings.git.editor')}</p>
          <div className="flex flex-wrap items-center gap-2">
            {(['', 'code', 'cursor', 'zed', 'phpstorm'] as const).map((preset) => {
              const active = (settings.editor ?? '') === preset;
              return (
                <button
                  key={preset || 'auto'}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setEditor(preset);
                    send({ c: 'settings.update', patch: { editor: preset || undefined } });
                  }}
                  className={cx(
                    'h-9 rounded-full border px-3 text-[12.5px] transition-colors',
                    // i18n-ignore: class names
                    active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                  )}
                >
                  {preset || t('settings.git.auto')}
                </button>
              );
            })}
            <input
              aria-label={t('settings.git.editorAria')}
              value={editor}
              placeholder={t('settings.git.editorPlaceholder')}
              onChange={(e) => setEditor(e.target.value)}
              onBlur={() => send({ c: 'settings.update', patch: { editor: editor.trim() || undefined } })}
              className="h-9 min-w-[180px] flex-1 rounded-full border border-line bg-surface px-3 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <p className="label-mono mb-2">{t('settings.git.testCmd')}</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={t('settings.git.testCmdAria')}
                value={testCmd}
                placeholder={t('settings.git.testCmdPlaceholder')}
                onChange={(e) => setTestCmd(e.target.value)}
                onBlur={() => send({ c: 'settings.update', patch: { testCommand: testCmd.trim() || undefined } })}
                className="h-10 min-w-[240px] flex-1 rounded-full border border-line bg-surface px-4 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
              {detectedTestCommand && detectedTestCommand !== testCmd && (
                <button
                  type="button"
                  onClick={() => {
                    setTestCmd(detectedTestCommand);
                    send({ c: 'settings.update', patch: { testCommand: detectedTestCommand } });
                  }}
                  className="h-10 rounded-full border border-cta/50 bg-glass-hover px-3.5 font-mono text-[12px] text-text transition-colors hover:border-cta"
                >
                  {t('settings.git.useDetected', { command: detectedTestCommand })}
                </button>
              )}
            </div>
            <p className="mt-1.5 text-xs text-text-muted">
              {t('settings.git.testCmdHint')}
            </p>
          </div>
        </Section>

        <Section
          title={t('settings.tray.title')}
          hint={t('settings.tray.hint')}
        >
          <div className="mb-3 flex items-center justify-between gap-3 rounded-[14px] border border-line px-3.5 py-2.5 text-[13px]">
            <span className="text-text-2">
              {t('settings.tray.permission')}{' '}
              <strong className={cx('font-medium', notifPerm === 'granted' ? 'text-gemini' : notifPerm === 'denied' ? 'text-danger' : 'text-warning')}>
                {t(`settings.tray.perm.${notifPerm}`)}
              </strong>
            </span>
            {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
              <Pill className="h-9 text-[12.5px]" onClick={() => void askNotificationPermission().then(setNotifPerm)}>
                {t('settings.tray.askPermission')}
              </Pill>
            )}
          </div>
          {(
            [
              ['workflowFinished', t('settings.tray.notif.workflowFinished')],
              ['approvalPending', t('settings.tray.notif.approvalPending')],
              ['quotaExhausted', t('settings.tray.notif.quotaExhausted')],
              ['quotaRecovered', t('settings.tray.notif.quotaRecovered')],
              ['testsFailed', t('settings.tray.notif.testsFailed')],
              ['prOrCi', t('settings.tray.notif.prOrCi')],
            ] as [keyof NotificationPrefs, string][]
          ).map(([key, label]) => (
            <Toggle
              key={key}
              label={label}
              checked={settings.notifications?.[key] !== false}
              onChange={(v) =>
                send({
                  c: 'settings.update',
                  patch: { notifications: { ...(settings.notifications ?? {}), [key]: v } },
                })
              }
            />
          ))}
          <div className="mt-3 border-t border-line pt-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <Toggle
                  label={t('settings.tray.sounds')}
                  checked={settings.notifications?.sounds !== false}
                  onChange={(v) =>
                    send({
                      c: 'settings.update',
                      patch: { notifications: { ...(settings.notifications ?? {}), sounds: v } },
                    })
                  }
                />
              </div>
              <Pill className="h-8 text-xs" onClick={() => playSound('workflowFinished', { force: true })}>
                <Volume2 size={13} />
                {t('settings.tray.testSound')}
              </Pill>
            </div>
            <Toggle
              label={t('settings.tray.minimizeToTray')}
              checked={!!settings.minimizeToTray}
              onChange={(v) => send({ c: 'settings.update', patch: { minimizeToTray: v } })}
            />
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium text-text">
                  <Keyboard size={14} className="text-cta" />
                  {t('settings.tray.shortcut.title')}
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  {t('settings.tray.shortcut.hint')}
                </p>
              </div>
              {inTauri() && (
                <Pill className="h-8 text-xs" onClick={() => void invoke('quick_capture_open').catch(() => undefined)}>
                  {t('settings.tray.shortcut.open')}
                </Pill>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(
                [
                  ['CommandOrControl+Alt+N', t('settings.tray.shortcut.defaultOption')],
                  ['Alt+Shift+N', '⌥⇧N'],
                  ['CommandOrControl+Shift+Space', '⌘⇧Space'],
                  ['', t('settings.tray.shortcut.off')],
                ] as const
              ).map(([value, label]) => {
                const active = shortcutDraft === value;
                return (
                  <button
                    key={value || 'off'}
                    type="button"
                    aria-pressed={active}
                    onClick={() => void applyShortcut(value)}
                    className={cx(
                      'h-8 rounded-full border px-3 font-mono text-[11.5px] transition-colors',
                      // i18n-ignore: class names
                      active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
              <input
                aria-label={t('settings.tray.shortcut.aria')}
                value={shortcutDraft}
                placeholder={t('settings.tray.shortcut.placeholder')}
                onChange={(e) => setShortcutDraft(e.target.value)}
                onBlur={() => void applyShortcut(shortcutDraft)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void applyShortcut(shortcutDraft);
                  }
                }}
                className="h-8 min-w-[200px] flex-1 rounded-full border border-line bg-surface px-3 font-mono text-[11.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </div>
            {shortcutErr && <p className="mt-2 text-xs text-danger">{shortcutErr}</p>}
          </div>
        </Section>

        <Section
          title={t('settings.commands.title')}
          hint={t('settings.commands.hint')}
        >
          <textarea
            aria-label={t('settings.commands.aria')}
            rows={10}
            spellCheck={false}
            value={commands}
            onChange={(e) => setCommands(e.target.value)}
            onBlur={() => {
              const list = commands.split('\n').map((l) => l.trim()).filter(Boolean);
              send({ c: 'settings.update', patch: { allowedCommands: list } });
            }}
            className="glass w-full rounded-[14px] p-4 font-mono text-[12.5px] leading-relaxed text-text-2 focus:outline-none"
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <p className="text-xs text-text-muted">{t('settings.commands.saveHint')}</p>
            <Toggle
              label={t('settings.commands.runBudget')}
              checked={(settings.runBudgetTokens ?? 0) > 0}
              onChange={(v) => send({ c: 'settings.update', patch: { runBudgetTokens: v ? 300_000 : 0 } })}
            />
          </div>
          {(settings.runBudgetTokens ?? 0) > 0 && (
            <p className="mt-1 text-right text-xs text-text-muted">{t('settings.commands.runBudgetNote', { k: Math.round((settings.runBudgetTokens ?? 0) / 1000) })}</p>
          )}
        </Section>

        <Section
          title={t('settings.tickets.title')}
          hint={t('settings.tickets.hint')}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label-mono">{t('settings.tickets.jiraDomain')}</span>
              <input
                value={jiraBaseUrl}
                onChange={(e) => setJiraBaseUrl(e.target.value)}
                onBlur={() =>
                  send({
                    c: 'settings.update',
                    patch: {
                      integrations: {
                        ...(settings.integrations ?? {}),
                        jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                      },
                    },
                  })
                }
                placeholder={t('settings.tickets.jiraDomainPlaceholder')}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">{t('settings.tickets.jiraEmail')}</span>
              <input
                value={jiraEmail}
                onChange={(e) => setJiraEmail(e.target.value)}
                onBlur={() =>
                  send({
                    c: 'settings.update',
                    patch: {
                      integrations: {
                        ...(settings.integrations ?? {}),
                        jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                      },
                    },
                  })
                }
                placeholder={t('settings.tickets.jiraEmailPlaceholder')}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">{t('settings.tickets.jiraToken')}</span>
              <input
                type="password"
                value={jiraToken}
                onChange={(e) => setJiraToken(e.target.value)}
                onBlur={() =>
                  send({
                    c: 'settings.update',
                    patch: {
                      integrations: {
                        ...(settings.integrations ?? {}),
                        jira: { baseUrl: jiraBaseUrl.trim() || undefined, email: jiraEmail.trim() || undefined, apiToken: jiraToken.trim() || undefined },
                      },
                    },
                  })
                }
                // i18n-ignore: credential format
                placeholder="ATATT3x…"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">{t('settings.tickets.linearKey')}</span>
              <input
                type="password"
                value={linearKey}
                onChange={(e) => setLinearKey(e.target.value)}
                onBlur={() =>
                  send({
                    c: 'settings.update',
                    patch: {
                      integrations: {
                        ...(settings.integrations ?? {}),
                        linear: { apiKey: linearKey.trim() || undefined },
                      },
                    },
                  })
                }
                // i18n-ignore: credential format
                placeholder="lin_api_…"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-text-muted">{t('settings.tickets.saveHint')}</p>
        </Section>
      </div>
    </div>
  );
}

const PROFILE_COLORS = ['#7DB38E', '#7B9BD1', '#D9895B', '#EBC77A', '#C38CEB', '#E0795A'];

function WorkspaceProfilesSection() {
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
