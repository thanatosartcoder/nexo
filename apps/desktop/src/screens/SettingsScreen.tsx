import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, Compass, FolderKanban, Keyboard, Plus, RefreshCw, Stethoscope, Trash2, Volume2 } from 'lucide-react';
import type { AssignmentTable, ModelPrice, ModelRef, NotificationPrefs, Provider, WorkspaceProfile } from '@hub/shared';
import { THEME_LIST, themeGradientCss } from '@hub/ui';
import { inTauri } from '../state/core';
import { askNotificationPermission, notificationPermission } from '../state/notifications';
import { playSound } from '../state/sounds';
import { useT, setLocale, useLocale } from '../i18n';
import { useHub } from '../state/store';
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
  const known = models.some((m) => m.model === value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-text focus:border-line-strong focus:outline-none"
    >
      {!known && <option value={value}>{value} (no instalado)</option>}
      {models.map((m) => (
        <option key={m.model} value={m.model}>
          {m.label}
        </option>
      ))}
    </select>
  );
}


function PriceRow({ model, price }: { model: ModelRef; price?: ModelPrice }) {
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
      <td className="py-2 pr-4">{field(input, setInput, `${model.label}: precio de entrada`)}</td>
      <td className="py-2">{field(output, setOutput, `${model.label}: precio de salida`)}</td>
    </tr>
  );
}

const EMPTY_STRINGS: string[] = [];

/** Which OpenCode models Hub IA offers (ADR-0014): OpenCode can reach dozens, most of them paid by API. */
function OpenCodeSection() {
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
      title="Modelos de OpenCode"
      hint="Los proveedores en los que iniciaste sesión con `opencode providers login`. Los que marques aparecen al asignar tareas, en los flujos y en la Arena; el router automático no los usa. Los modelos gratis pueden usar tu código para entrenar."
    >
      {catalog.length === 0 ? (
        <p className="text-sm text-text-muted">OpenCode no está instalado o no tiene proveedores configurados.</p>
      ) : (
        <>
          <input
            type="search"
            aria-label="Filtrar modelos de OpenCode"
            placeholder={`Filtrar ${catalog.length} modelos…`}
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
          <p className="mt-3 text-xs text-text-muted">{chosen.length ? `${chosen.length} elegidos.` : 'Ninguno elegido: OpenCode no aparece en el resto de la app.'}</p>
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
        setShortcutErr(typeof err === 'string' ? err : err instanceof Error ? err.message : 'No se pudo aplicar el atajo.');
        return;
      }
    }
    send({ c: 'settings.update', patch: { quickCaptureShortcut: clean } });
  };

  if (!settings) {
    return (
      <div className="grid flex-1 place-items-center">
        <Glass className="max-w-md p-8 text-center">
          <p className="label-mono">Ajustes</p>
          <p className="mt-3 text-sm text-text-2">Los ajustes están disponibles con el orquestador real (`pnpm core`).</p>
        </Glass>
      </div>
    );
  }

  const byProvider = (p: Provider) => models.filter((m) => m.provider === p);
  const setTable = (table: AssignmentTable) => send({ c: 'settings.update', patch: { table } });
  const setRow = (i: number, provider: 'claude' | 'gemini', model: string) =>
    setTable({ ...settings.table, rows: settings.table.rows.map((r, j) => (j === i ? { ...r, [provider]: model } : r)) });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-4 pb-8">
        <h1 className="px-1 text-3xl font-light tracking-tight text-text">Ajustes</h1>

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
                  setLocale(l).catch(() => showToast({ kind: 'error', text: t('settings.language.loadFailed') }));
                }}
                className={cx(
                  'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                  locale === l ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
                )}
              >
                <span className="text-sm font-medium text-text">
                  {l === 'es' ? 'Español' : 'English (beta)' /* i18n-ignore: endonyms */}
                </span>
              </button>
            ))}
          </div>
        </Section>

        <Section
          title="Gradiente de fondo"
          hint="Cambia la atmósfera oscura del fondo, los paneles de vidrio y el suelo de la ciudad 3D manteniendo contraste AA."
        >
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {THEME_LIST.map((t) => {
              const active = t.id === theme;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTheme(t.id)}
                  className={cx(
                    'flex flex-col gap-2 rounded-[14px] border p-2.5 text-left transition-all',
                    active ? 'border-cta/70 bg-glass-hover ring-1 ring-cta/30' : 'border-line hover:border-line-strong hover:bg-glass',
                  )}
                >
                  <div
                    className="relative h-14 w-full rounded-[10px] border border-white/10 shadow-inner"
                    style={{ background: themeGradientCss(t) }}
                  >
                    {active && (
                      <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-cta text-cta-text">
                        <Check size={12} strokeWidth={2.5} />
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-sm font-medium text-text">{t.name}</p>
                    <p className="text-xs text-text-muted">{t.subtitle}</p>
                  </div>
                </button>
              );
            })}
          </div>
          <div className="mt-4 border-t border-line pt-3">
            <Toggle
              label="Modo ahorro de GPU en la ciudad 3D (desactiva N8AO y pausa el render en reposo)"
              checked={!!settings.lowGpu}
              onChange={(v) => send({ c: 'settings.update', patch: { lowGpu: v } })}
            />
          </div>
        </Section>

        <WorkspaceProfilesSection />

        <Section
          title="CLIs instalados y sesión"
          hint="Nexo siempre invoca los binarios oficiales instalados en tu sistema y nunca toca sus tokens OAuth."
        >
          <div className="mb-3 flex flex-wrap justify-end gap-2">
            <Pill className="h-9 text-xs" onClick={() => openDoctor('onboarding')}>
              <Compass size={13} />
              Guía de inicio
            </Pill>
            <Pill variant="cta" className="h-9 text-xs" onClick={() => openDoctor('doctor')}>
              <Stethoscope size={13} />
              Ejecutar Doctor
            </Pill>
            <Pill className="h-9 text-xs" onClick={() => send({ c: 'cli.refresh' })}>
              <RefreshCw size={13} />
              Comprobar de nuevo
            </Pill>
          </div>
          {cliTools.length === 0 ? (
            <p className="text-sm text-text-muted">Pulsa «Comprobar de nuevo» para verificar los CLIs instalados en tu PATH.</p>
          ) : (
            <ul className="divide-y divide-line">
              {cliTools.map((t) => {
                const statusColor = !t.installed ? 'bg-text-muted/40' : t.authenticated === false ? 'bg-warning' : 'bg-gemini';
                const statusLabel = !t.installed ? 'No instalado' : t.authenticated === false ? 'Sin sesión' : 'Listo';
                return (
                  <li key={t.id} className="flex items-center justify-between gap-4 py-2.5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm text-text">
                        {t.id === 'claude-code' ? (
                          <ProviderIcon provider="claude" size={16} />
                        ) : t.id === 'antigravity' ? (
                          <ProviderIcon provider="gemini" size={16} />
                        ) : t.id === 'opencode' ? (
                          <ProviderIcon provider="opencode" size={16} />
                        ) : (
                          <span className={cx('h-2 w-2 shrink-0 rounded-full', statusColor)} />
                        )}
                        <span className="font-medium">{t.label}</span>
                        <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-text-muted">{t.bin}</code>
                        {t.version && <span className="font-mono text-[11px] text-text-muted">v{t.version}</span>}
                      </p>
                      {t.note && <p className="mt-0.5 pl-4 text-xs text-text-muted">{t.note}</p>}
                    </div>
                    <span
                      className={cx(
                        'shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[11px]',
                        !t.installed
                          ? 'border-line text-text-muted'
                          : t.authenticated === false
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
          title="Tabla de asignación"
          hint="El router elige entre la fila del nivel de la tarea y el modelo por defecto, según la cuota que queda. Elegir un modelo a mano en una tarea siempre tiene prioridad."
        >
          <table className="w-full text-left">
            <thead>
              <tr className="label-mono">
                <th className="pb-2 pr-4 font-normal">Nivel</th>
                <th className="pb-2 pr-4 font-normal">Tipo de tarea</th>
                <th className="pb-2 pr-4 font-normal">Claude</th>
                <th className="pb-2 font-normal">Gemini 4</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-t border-line">
                <td className="py-2 pr-4 font-mono text-sm text-text">Defecto</td>
                <td className="py-2 pr-4 text-sm text-text-2">Toda tarea sin asignación manual</td>
                <td className="py-2 pr-4">
                  <ModelSelect
                    label="Respaldo de Claude por defecto"
                    value={settings.table.defaultClaude}
                    models={byProvider('claude')}
                    onChange={(m) => setTable({ ...settings.table, defaultClaude: m })}
                  />
                </td>
                <td className="py-2">
                  <ModelSelect
                    label="Modelo por defecto"
                    value={settings.table.defaultModel}
                    models={models}
                    onChange={(m) => setTable({ ...settings.table, defaultModel: m })}
                  />
                </td>
              </tr>
              {settings.table.rows.map((r, i) => (
                <tr key={r.label} className="border-t border-line">
                  <td className="py-2 pr-4 font-mono text-sm text-text">{r.levels.join('–')}</td>
                  <td className="py-2 pr-4 text-sm text-text-2">{r.label}</td>
                  <td className="py-2 pr-4">
                    <ModelSelect label={`Claude para nivel ${r.levels.join('–')}`} value={r.claude} models={byProvider('claude')} onChange={(m) => setRow(i, 'claude', m)} />
                  </td>
                  <td className="py-2">
                    <ModelSelect label={`Gemini para nivel ${r.levels.join('–')}`} value={r.gemini} models={byProvider('gemini')} onChange={(m) => setRow(i, 'gemini', m)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-text-muted">
            Nivel 3 usa Neon: «Gemini 4 Argon» no existe como modelo en Antigravity, solo como orquestador.
          </p>
        </Section>

        <Section title="Cambio de suscripción" hint="Cuando un proveedor llega al umbral de la sesión de 5 h, la tarea pasa a otro con su contexto.">
          <Toggle
            label="Avisar antes de cambiar (6 s para decidir)"
            checked={settings.warnBeforeSwitch}
            onChange={(v) => send({ c: 'settings.update', patch: { warnBeforeSwitch: v } })}
          />
          <label className="mt-2 flex min-h-11 items-center justify-between gap-4">
            <span className="text-sm text-text">Cambiar al llegar a</span>
            <span className="flex items-center gap-3">
              <input
                type="range"
                min={70}
                max={99}
                value={settings.switchAtPct}
                aria-label="Umbral de cambio de proveedor"
                onChange={(e) => send({ c: 'settings.update', patch: { switchAtPct: Number(e.target.value) } })}
                className="w-48 accent-[var(--color-cta)]"
              />
              <span className="w-12 text-right font-mono text-sm text-text">{settings.switchAtPct} %</span>
            </span>
          </label>
        </Section>

        <Section
          title="Presupuesto para trabajo automático"
          hint="Tope del uso semanal que pueden alcanzar los flujos que arrancan solos (por nivel, horario o pull request). Al llegar, esperan al reinicio semanal. Lo que lances tú no se frena."
        >
          {[...new Set(models.map((m) => m.provider))].map((p) => {
            const cap = settings.autoBudgetPct?.[p] ?? 100;
            return (
              <label key={p} className="flex min-h-11 items-center justify-between gap-4">
                <span className="text-sm text-text">{p === 'claude' ? 'Claude' : p === 'gemini' ? 'Gemini' : 'OpenCode'}</span>
                <span className="flex items-center gap-3">
                  <input
                    type="range"
                    min={10}
                    max={100}
                    step={5}
                    value={cap}
                    aria-label={`Presupuesto automático de ${p}`}
                    onChange={(e) => send({ c: 'settings.update', patch: { autoBudgetPct: { ...settings.autoBudgetPct, [p]: Number(e.target.value) } } })}
                    className="w-48 accent-[var(--color-cta)]"
                  />
                  <span className="w-24 text-right font-mono text-sm text-text">{cap >= 100 ? 'sin tope' : `${cap} % sem`}</span>
                </span>
              </label>
            );
          })}
        </Section>

        <Section title="Clasificador" hint="Un modelo barato (Claude Haiku y, si no, Gemini Hydrogen) afina el nivel de cada tarea nueva. Sin él se usan solo heurísticas.">
          <Toggle
            label="Clasificar con un modelo barato"
            checked={settings.llmClassifier}
            onChange={(v) => send({ c: 'settings.update', patch: { llmClassifier: v } })}
          />
          <label className="mt-2 block">
            <span className="text-sm text-text">Módulos críticos</span>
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
            <span className="mt-1 block text-xs text-text-muted">Separados por comas. Una tarea que los menciona sube un nivel.</span>
          </label>
        </Section>

        <Section
          title="Grafo de código"
          hint="Nexo indexa los archivos del proyecto y da a los agentes los archivos clave del edificio de cada tarea. Aquí ves si eso reduce la exploración."
        >
          <Suspense fallback={<p className="text-sm text-text-muted">Cargando…</p>}>
            <CodeGraphCard />
          </Suspense>
        </Section>

        <Section title="Precios equivalentes" hint="USD por millón de tokens. Las suscripciones no cobran por token: solo sirven para comparar modelos en «costo equivalente».">
          <table className="text-left">
            <thead>
              <tr className="label-mono">
                <th className="pb-2 pr-4 font-normal">Modelo</th>
                <th className="pb-2 pr-4 font-normal">Entrada</th>
                <th className="pb-2 font-normal">Salida</th>
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <PriceRow key={m.model} model={m} price={prices.find((p) => p.model === m.model)} />
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-text-muted">Claude Code informa su propio costo; estos precios se usan solo si el CLI no lo hace.</p>
        </Section>

        <OpenCodeSection />

        <Section
          title="Código y git"
          hint="Editor para abrir worktrees y comando de tests del proyecto (se ejecuta en el worktree tras los pasos Tester o cuando el flujo activa «Ejecutar tests»)."
        >
          <p className="label-mono mb-2">Editor preferido</p>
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
                    active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                  )}
                >
                  {preset || 'Automático'}
                </button>
              );
            })}
            <input
              aria-label="Comando del editor"
              value={editor}
              placeholder="Ej.: code, cursor, zed…"
              onChange={(e) => setEditor(e.target.value)}
              onBlur={() => send({ c: 'settings.update', patch: { editor: editor.trim() || undefined } })}
              className="h-9 min-w-[180px] flex-1 rounded-full border border-line bg-surface px-3 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <p className="label-mono mb-2">Comando de tests del proyecto (semáforo)</p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label="Comando de tests del proyecto"
                value={testCmd}
                placeholder="Ej.: pnpm test, vendor/bin/phpunit, node --test"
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
                  Usar detectado: {detectedTestCommand}
                </button>
              )}
            </div>
            <p className="mt-1.5 text-xs text-text-muted">
              Máximo 5 min por ejecución. Por seguridad nunca se ejecuta un comando sin que tú lo confirmes aquí. Vacío = desactivado.
            </p>
          </div>
        </Section>

        <Section
          title="Notificaciones y barra de menús"
          hint="Las notificaciones del sistema solo aparecen cuando la ventana no está activa. El permiso lo concedes tú en el sistema."
        >
          <div className="mb-3 flex items-center justify-between gap-3 rounded-[14px] border border-line px-3.5 py-2.5 text-[13px]">
            <span className="text-text-2">
              Permiso del sistema:{' '}
              <strong className={cx('font-medium', notifPerm === 'granted' ? 'text-gemini' : notifPerm === 'denied' ? 'text-danger' : 'text-warning')}>
                {notifPerm === 'granted' ? 'activo' : notifPerm === 'denied' ? 'denegado en el sistema' : notifPerm === 'unsupported' ? 'no disponible' : 'pendiente'}
              </strong>
            </span>
            {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
              <Pill className="h-9 text-[12.5px]" onClick={() => void askNotificationPermission().then(setNotifPerm)}>
                Pedir permiso
              </Pill>
            )}
          </div>
          {(
            [
              ['workflowFinished', 'Flujo terminado'],
              ['approvalPending', 'Aprobación humana pendiente'],
              ['quotaExhausted', 'Cuota agotada'],
              ['quotaRecovered', 'Cuota recuperada cuando hay trabajo esperando'],
              ['testsFailed', 'Tests del proyecto en rojo'],
              ['prOrCi', 'Pull request o fallo de CI detectado'],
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
                  label="Sonidos sutiles en eventos clave (flujo terminado, aprobación, permiso)"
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
                Probar sonido
              </Pill>
            </div>
            <Toggle
              label="Al cerrar la ventana, dejar Nexo en la barra de menús"
              checked={!!settings.minimizeToTray}
              onChange={(v) => send({ c: 'settings.update', patch: { minimizeToTray: v } })}
            />
          </div>

          <div className="mt-4 border-t border-line pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="flex items-center gap-2 text-sm font-medium text-text">
                  <Keyboard size={14} className="text-cta" />
                  Atajo global de captura rápida
                </p>
                <p className="mt-0.5 text-xs text-text-muted">
                  Abre la mini-ventana flotante desde cualquier aplicación para crear una tarea al instante.
                </p>
              </div>
              {inTauri() && (
                <Pill className="h-8 text-xs" onClick={() => void invoke('quick_capture_open').catch(() => undefined)}>
                  Abrir captura rápida
                </Pill>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {(
                [
                  ['CommandOrControl+Alt+N', '⌘⌥N (defecto)'],
                  ['Alt+Shift+N', '⌥⇧N'],
                  ['CommandOrControl+Shift+Space', '⌘⇧Space'],
                  ['', 'Desactivado'],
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
                      active ? 'border-cta/60 bg-glass-hover text-text' : 'border-line text-text-muted hover:text-text',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
              <input
                aria-label="Atajo global personalizado"
                value={shortcutDraft}
                placeholder="Ej.: CommandOrControl+Alt+N"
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
          title="Comandos permitidos"
          hint="Lo que los agentes pueden ejecutar en la terminal, siempre dentro del worktree de la tarea. Un comando por línea; se compara palabra por palabra desde el inicio. Encadenar (&&, ;, |), redirigir o salir del worktree siempre se niega."
        >
          <textarea
            aria-label="Comandos permitidos, uno por línea"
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
            <p className="text-xs text-text-muted">Se guarda al salir del campo. Vacío = ningún comando.</p>
            <Toggle
              label="Presupuesto por ejecución fuera de flujos"
              checked={(settings.runBudgetTokens ?? 0) > 0}
              onChange={(v) => send({ c: 'settings.update', patch: { runBudgetTokens: v ? 300_000 : 0 } })}
            />
          </div>
          {(settings.runBudgetTokens ?? 0) > 0 && (
            <p className="mt-1 text-right text-xs text-text-muted">Cada ejecución suelta se detiene a los {Math.round((settings.runBudgetTokens ?? 0) / 1000)}k tokens (aviso al 80 %).</p>
          )}
        </Section>

        <Section
          title="Integraciones · Importar tickets"
          hint="Pega una URL de GitHub Issues (o #42) directamente en Nueva tarea — funciona con tu gh local sin configurar nada. Para Jira o Linear, guarda tus credenciales localmente aquí (solo en ~/.hub-ia, nunca en el repositorio)."
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label-mono">Jira · Dominio</span>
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
                placeholder="tu-empresa.atlassian.net"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">Jira · Email</span>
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
                placeholder="tu@empresa.com"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">Jira · API Token</span>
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
                placeholder="ATATT3x…"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="label-mono">Linear · API Key</span>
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
                placeholder="lin_api_…"
                className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
              />
            </label>
          </div>
          <p className="mt-2 text-xs text-text-muted">Se guarda al salir de cada campo.</p>
        </Section>
      </div>
    </div>
  );
}

const PROFILE_COLORS = ['#7DB38E', '#7B9BD1', '#D9895B', '#EBC77A', '#C38CEB', '#E0795A'];

function WorkspaceProfilesSection() {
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
      title="Perfiles de workspace"
      hint="Agrupa repositorios relacionados (ej. Trabajo · Backend, Personal) para organizarlos en el selector superior y compartir comandos permitidos automáticamente."
    >
      <div className="space-y-2.5">
        {profiles.map((p) => (
          <div key={p.id} className="flex items-start justify-between gap-3 rounded-[14px] border border-line bg-surface/60 p-3.5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-sm font-medium text-text">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: p.color ?? PROFILE_COLORS[0] }} />
                <span>{p.name}</span>
                <span className="font-mono text-[11px] font-normal text-text-muted">
                  · {p.repos.length} {p.repos.length === 1 ? 'repo' : 'repos'}
                </span>
              </p>
              {p.allowedCommands && p.allowedCommands.length > 0 && (
                <p className="mt-1 truncate font-mono text-[11px] text-text-muted">
                  Comandos heredados: {p.allowedCommands.join(' · ')}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => openEdit(p)}
                className="h-8 rounded-full border border-line px-3 text-xs text-text-2 hover:bg-glass-hover hover:text-text"
              >
                Editar
              </button>
              <button
                type="button"
                aria-label={`Borrar perfil ${p.name}`}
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
                placeholder="Ej. Trabajo · Backend"
                className="h-10 min-w-[200px] flex-1 rounded-xl border border-line bg-surface px-3 text-sm text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
              />
              <div className="flex items-center gap-1.5">
                {PROFILE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Color ${c}`}
                    onClick={() => setEditing({ ...editing, color: c })}
                    className={cx('h-6 w-6 rounded-full transition-transform', editing.color === c && 'scale-110 ring-2 ring-cta')}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>

            {repos.length > 0 && (
              <div>
                <p className="label-mono mb-1.5">Repositorios en este perfil</p>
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
              <span className="label-mono">Comandos permitidos compartidos (uno por línea)</span>
              <textarea
                rows={3}
                spellCheck={false}
                value={editing.commands}
                onChange={(e) => setEditing({ ...editing, commands: e.target.value })}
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
                Cancelar
              </button>
              <button
                type="button"
                disabled={!editing.name.trim()}
                onClick={save}
                className="h-8 rounded-full bg-cta px-4 text-xs font-medium text-cta-text hover:opacity-90 disabled:opacity-40"
              >
                Guardar perfil
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-4 text-xs font-medium text-text hover:bg-glass-hover"
          >
            <Plus size={14} /> Nuevo perfil de workspace
          </button>
        )}
      </div>
    </Section>
  );
}
