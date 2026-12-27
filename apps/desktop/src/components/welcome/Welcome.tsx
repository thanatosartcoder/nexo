import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Lumi, useMascotEnabled } from '../lumi/Lumi';
import { Pill } from '../primitives';
import { useT } from '../../i18n';
import { inTauri, pickAndAddRepo } from '../../state/core';
import { formatShortcutBadge, useSetupChecks } from '../../state/setupChecks';
import { useHub } from '../../state/store';
import { FLY_MS, createFinisher, KNOWN_CLIS, WELCOME_STEPS, flyDelta, readyProviders } from './welcomeLogic';

const TITLES = ['welcome.hello.title', 'welcome.ais.title', 'welcome.repo.title', 'welcome.extras.title'] as const;
const BODY: CSSProperties = { maxWidth: 420 };
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 };
const dot = (on: boolean): CSSProperties => ({
  width: 8,
  height: 8,
  borderRadius: '50%',
  display: 'inline-flex',
  background: on ? 'var(--color-gemini, #3ecf8e)' : 'var(--color-line-strong, #888)',
});

/** Pure body of one step (no effects), exported so tests can render each step. */
export function WelcomeStep({ step }: { step: number }) {
  const t = useT();
  const cliTools = useHub((s) => s.cliTools);
  const localConfigured = useHub((s) => Boolean(s.settings?.local?.baseUrl));
  const repos = useHub((s) => s.repos);
  const quickShortcut = useHub((s) => s.settings?.quickCaptureShortcut);
  const { statusLineOk, shortcutActive } = useSetupChecks();
  const ready = readyProviders(cliTools, localConfigured);
  const title = t(TITLES[step - 1] ?? TITLES[0]);
  return (
    <>
      <h2 id="welcome-title" className="text-xl font-medium text-text">
        {title}
      </h2>
      {step === 1 && <p style={BODY} className="text-sm text-text-2">{t('welcome.hello.body')}</p>}
      {step === 2 && (
        <>
          <p style={BODY} className="text-sm text-text-2">{ready.length ? t('welcome.ais.body') : t('welcome.ais.none')}</p>
          <ul style={{ ...row, listStyle: 'none', padding: 0, margin: 0 }}>
            {KNOWN_CLIS.map((k) => {
              const on = ready.includes(k.provider);
              const label = cliTools.find((c) => c.id === k.id)?.label ?? k.id;
              return (
                <li key={k.id} data-ready={on} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-text">
                  <span aria-hidden style={dot(on)} />
                  {label}
                </li>
              );
            })}
            <li data-ready={localConfigured} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1 text-xs text-text">
              <span aria-hidden style={dot(localConfigured)} />
              {t('welcome.ais.local')}
            </li>
          </ul>
        </>
      )}
      {step === 3 && (
        <p style={BODY} className="text-sm text-text-2">
          {repos.length > 0 ? t('welcome.repo.have', { name: (repos.find((r) => r.active) ?? repos[0]!).name }) : t('welcome.repo.body')}
        </p>
      )}
      {step === 4 && (
        <ul style={{ ...row, flexDirection: 'column', listStyle: 'none', padding: 0, margin: 0, maxWidth: 440 }}>
          <li data-done={statusLineOk} className="inline-flex items-center gap-2 text-sm text-text">
            <span aria-hidden style={dot(statusLineOk)} />
            {t('doctor.step2.title')}
          </li>
          <li data-done={shortcutActive} className="inline-flex items-center gap-2 text-sm text-text">
            <span aria-hidden style={dot(shortcutActive)} />
            {t('doctor.step3.title', { shortcut: formatShortcutBadge(quickShortcut, t('doctor.shortcutOff')) })}
          </li>
        </ul>
      )}
    </>
  );
}

export function Welcome() {
  const t = useT();
  const [step, setStep] = useState(1);
  const [flying, setFlying] = useState<CSSProperties | undefined>();
  const lumiRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mascot = useMascotEnabled();
  const send = useHub((s) => s.send);
  const cliTools = useHub((s) => s.cliTools);
  const localConfigured = useHub((s) => Boolean(s.settings?.local?.baseUrl));
  const repos = useHub((s) => s.repos);
  const mode = useHub((s) => s.mode);
  const openSettings = useHub((s) => s.openSettings);
  const runDoctor = useHub((s) => s.runDoctor);
  const { statusLineCheck } = useSetupChecks();
  const ready = readyProviders(cliTools, localConfigured);

  // The status-line extra needs the Doctor report.
  useEffect(() => {
    if (!useHub.getState().doctorReport) runDoctor();
  }, [runDoctor]);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus();
  }, [step]);

  // The finisher lives in a ref so Escape, Skip and the buttons share one idempotent instance.
  const finisher = useRef<ReturnType<typeof createFinisher>>(undefined);
  if (!finisher.current) {
    finisher.current = createFinisher({
      storage: () => localStorage,
      reducedMotion: () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      fly: () => {
        const el = lumiRef.current;
        // No flight when there is nowhere to land: mascot off, or the city on screen hides her.
        const st = useHub.getState();
        if (!el || st.settings?.mascot === false || (st.section === 'map' && st.mapView === 'city')) return false;
        const d = flyDelta(el.getBoundingClientRect(), useHub.getState().lumiDock, window.innerWidth, window.innerHeight);
        setFlying({ transform: `translate(${d.dx}px, ${d.dy}px) scale(${d.scale})`, transition: `transform ${FLY_MS}ms ease-in-out` });
      },
      close: () => useHub.getState().setWelcomeOpen(false),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as number),
    });
  }
  useEffect(() => () => finisher.current?.cancel(), []);
  const finish = (o?: { fly?: boolean }) => finisher.current!.finish(o);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // Another layer (e.g. the command palette) already took this Escape.
      if (e.key !== 'Escape' || e.defaultPrevented || useHub.getState().paletteOpen) return;
      e.preventDefault();
      finish();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  });

  const pickRepo = () => {
    // Task 11 reads `pendingExplore` to explore the repo the user picked here.
    void pickAndAddRepo(send, (dir) => useHub.setState({ pendingExplore: dir }));
  };

  const next = () => (step === WELCOME_STEPS ? finish() : setStep(step + 1));
  const fading: CSSProperties = flying ? { opacity: 0, transition: `opacity ${FLY_MS / 2}ms` } : {};
  const primary =
    step === 1 ? t('welcome.start') : step === WELCOME_STEPS ? t('welcome.done') : t('welcome.next');

  return (
    <div ref={rootRef} role="dialog" aria-modal="true" aria-labelledby="welcome-title" className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-4 text-center">
      <div aria-hidden className="absolute inset-0 bg-panel-solid" style={{ ...(flying ? { opacity: 0, transition: `opacity ${FLY_MS}ms` } : null), zIndex: -1 }} />
      {mascot && (
        <div ref={lumiRef} style={{ display: 'inline-flex', transformOrigin: 'center', ...flying }}>
          <Lumi size="lg" mood={step === 2 ? 'working' : 'idle'} agents={step === 2 ? ready : undefined} label={t('welcome.hello.title')} />
        </div>
      )}
      <div className="flex flex-col items-center gap-3" style={fading}>
        <WelcomeStep step={step} />
        <div style={{ ...row, marginTop: 8 }}>
          {step === 2 && ready.length === 0 && (
            <Pill variant="glass" onClick={() => {
                finish({ fly: false });
                openSettings('providers');
              }}>
              {t('welcome.ais.connect')}
            </Pill>
          )}
          {step === 3 && repos.length === 0 && (
            <Pill variant="glass" disabled={!inTauri() || mode !== 'live'} onClick={pickRepo}>
              {t('welcome.repo.pick')}
            </Pill>
          )}
          {step === 4 && statusLineCheck?.fixAction && (
            <Pill variant="glass" onClick={() => send({ c: 'doctor.fix', action: statusLineCheck.fixAction! })}>
              {t('doctor.step2.install')}
            </Pill>
          )}
          {step === 4 && inTauri() && (
            <Pill variant="glass" onClick={() => void invoke('quick_capture_open').catch(() => undefined)}>
              {t('doctor.step3.tryIt')}
            </Pill>
          )}
        </div>
        <div style={{ ...row, marginTop: 8 }}>
          {step > 1 && (
            <Pill variant="glass" onClick={() => setStep(step - 1)}>
              {t('welcome.back')}
            </Pill>
          )}
          <Pill data-primary variant="cta" onClick={next}>
            {primary}
          </Pill>
        </div>
        <ol aria-label={t('welcome.progress', { n: step, total: WELCOME_STEPS })} style={{ ...row, listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
          {Array.from({ length: WELCOME_STEPS }, (_, i) => (
            <li key={i} aria-current={i + 1 === step ? 'step' : undefined} style={{ ...dot(i + 1 <= step), opacity: i + 1 === step ? 1 : 0.5 }} />
          ))}
        </ol>
        <button type="button" onClick={() => finish()} className="text-xs text-text-muted underline">
          {t('welcome.skip')}
        </button>
      </div>
    </div>
  );
}
