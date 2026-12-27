import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import { LOCAL_API_KEY_MASK } from '@hub/shared';
import type { HubSettings, ModelRef } from '@hub/shared';
import { LOCAL_PRESETS, agentLabelKey, fitLabelKey, internalModelOptions, isLoopbackUrl } from '../../state/localAi';
import { MachineOverview, ModelFitBar } from '../../components/MachineOverview';
import { describeMsg, useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Field, TextInput, Select } from '../../components/fields';
import { Pill, cx } from '../../components/primitives';
import { Section } from './shared';

const TEST_TIMEOUT_MS = 100_000;

function LocalAiBody({ settings, models }: { settings: HubSettings; models: ModelRef[] }) {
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

export function LocalAiSection() {
  const t = useT();
  const settings = useHub((s) => s.settings);
  const models = useHub((s) => s.models);
  if (!settings) return null;
  return (
    <Section title={t('settings.local.title')} hint={t('settings.local.hint')}>
      <LocalAiBody settings={settings} models={models} />
    </Section>
  );
}
