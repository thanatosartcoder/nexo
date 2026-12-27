import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { NotificationPrefs } from '@hub/shared';
import { THEMES, THEME_LIST, themeGradientCss, type ThemeId } from '@hub/ui';
import { Lumi, useMascotEnabled } from '../lumi/Lumi';
import { isNamespaceLoaded, loadNamespace, setLocale, useLocale, useT } from '../../i18n';
import { inTauri, pickAndAddRepo } from '../../state/core';
import { formatShortcutBadge, useSetupChecks } from '../../state/setupChecks';
import { useHub } from '../../state/store';
import { themeText } from '../../state/themeLabel';
import { FEATURE_IDS, FLY_MS, KNOWN_CLIS, WELCOME_STEPS, chipList, createFinisher, flyDelta, glowTransform, readyProviders, shouldFly } from './welcomeLogic';
import { pickLanguage, pickTheme, toggleNotification } from './welcomeActions';
import { WELCOME_CSS } from './welcomeStyles';

/** Notification prefs offered in step 5; the rest stay in Settings → General. */
const QUICK_NOTIFS = ['workflowFinished', 'approvalPending', 'quotaExhausted', 'prOrCi'] as const satisfies readonly (keyof NotificationPrefs)[];

/** Lumi in the middle of a scene, on her breathing halo. `greet` adds the entrance and the wave (step 1). */
function Hero({ children, greet }: { children: ReactNode; greet?: boolean }) {
  return (
    <div className="nx-wl-hero">
      <div aria-hidden className="nx-wl-halo" />
      <div className={greet ? 'nx-wl-enter' : undefined} style={{ position: 'relative' }}>
        <div className={greet ? 'nx-wl-float nx-wl-wave' : 'nx-wl-float'}>{children}</div>
      </div>
    </div>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return <div className="label-mono">{children}</div>;
}

function QuickSettings() {
  const t = useT();
  const theme = useHub((s) => s.theme);
  const setTheme = useHub((s) => s.setTheme);
  const send = useHub((s) => s.send);
  const showToast = useHub((s) => s.showToast);
  const notifications = useHub((s) => s.settings?.notifications);
  const hasSettings = useHub((s) => s.settings !== undefined);
  const locale = useLocale((s) => s.locale);
  const { statusLineCheck, statusLineOk, quickShortcut, shortcutActive } = useSetupChecks();
  const fix = statusLineCheck?.fixAction;
  return (
    <div className="nx-wl-rise" style={{ width: '100%', maxWidth: 640, alignItems: 'stretch', gap: 16 }}>
      <div className="nx-wl-section">
        <Tag>{t('welcome.quick.tag')}</Tag>
        <h2 id="welcome-title" className="nx-wl-t1">
          {t('welcome.quick.title')}
        </h2>
      </div>
      <div className="nx-wl-section">
        <p className="nx-wl-h">
          {t('welcome.quick.theme')}
          <span className="label-mono" style={{ marginLeft: 10 }}>
            {themeText(THEMES[theme], 'name', t)}
          </span>
        </p>
        <div className="nx-wl-row" style={{ gap: 10 }}>
          {THEME_LIST.map((th) => (
            <button
              key={th.id}
              type="button"
              data-theme-swatch={th.id}
              aria-pressed={th.id === theme}
              aria-label={themeText(th, 'name', t)}
              title={themeText(th, 'subtitle', t)}
              onClick={() => pickTheme({ setTheme }, th.id)}
              className="nx-wl-sw"
              style={{ background: `linear-gradient(160deg, ${th.bgGlow}, ${th.bg})` }}
            />
          ))}
        </div>
      </div>
      <div className="nx-wl-divider" />
      <div className="nx-wl-section">
        <p className="nx-wl-h">{t('welcome.quick.language')}</p>
        <div className="nx-wl-row">
          {(['es', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              data-lang={l}
              aria-pressed={locale === l}
              className="nx-wl-pill"
              onClick={() => void pickLanguage({ setLocale, showToast }, l)}
            >
              {l === 'es' ? t('welcome.quick.langEs') : t('welcome.quick.langEn')}
            </button>
          ))}
        </div>
      </div>
      <div className="nx-wl-divider" />
      <div className="nx-wl-section">
        <p className="nx-wl-h">{t('welcome.quick.notify')}</p>
        <div className="nx-wl-row">
          {QUICK_NOTIFS.map((key) => {
            const on = notifications?.[key] !== false;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                disabled={!hasSettings}
                className="nx-wl-pill"
                onClick={() => toggleNotification({ send }, notifications, key)}
              >
                {t(`welcome.quick.notif.${key}`)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="nx-wl-divider" />
      <div className="nx-wl-section">
        <p className="nx-wl-h">{t('welcome.quick.extras')}</p>
        <div className="nx-wl-row">
          <button
            type="button"
            data-done={shortcutActive}
            disabled={!inTauri() || !shortcutActive}
            className="nx-wl-pill"
            onClick={() => void invoke('quick_capture_open').catch(() => undefined)}
          >
            <span aria-hidden className="nx-wl-dot" data-on={shortcutActive} />
            {t('welcome.quick.shortcut', { shortcut: formatShortcutBadge(quickShortcut, t('doctor.shortcutOff')) })}
          </button>
          <button
            type="button"
            data-done={statusLineOk}
            disabled={statusLineOk || !fix}
            className="nx-wl-pill"
            onClick={() => fix && send({ c: 'doctor.fix', action: fix })}
          >
            <span aria-hidden className="nx-wl-dot" data-on={statusLineOk} />
            {t('welcome.quick.quota')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Body of one step, 0-based (no effects), exported so tests can render each step.
 * `lumi` is the big Lumi Welcome owns (it carries the fly ref); steps that feature her place it.
 */
export function WelcomeStep({
  step,
  lumi,
  onConnect,
  onPick,
}: {
  step: number;
  lumi?: ReactNode;
  onConnect?: () => void;
  onPick?: () => void;
}) {
  const t = useT();
  const cliTools = useHub((s) => s.cliTools);
  const localConfigured = useHub((s) => Boolean(s.settings?.local?.baseUrl));
  const repos = useHub((s) => s.repos);
  const mode = useHub((s) => s.mode);
  const ready = readyProviders(cliTools, localConfigured);

  if (step === 0) {
    return (
      <div className="nx-wl-scene">
        {lumi && <Hero greet>{lumi}</Hero>}
        <div className="nx-wl-rise">
          <Tag>{t('welcome.hello.tag')}</Tag>
          <h2 id="welcome-title" className="nx-wl-t1">
            {t('welcome.hello.title')}
          </h2>
          <p className="nx-wl-sub">{t('welcome.hello.body')}</p>
        </div>
      </div>
    );
  }
  if (step === 1) {
    return (
      <div className="nx-wl-scene">
        <div className="nx-wl-rise" style={{ width: '100%' }}>
          <Tag>{t('welcome.features.tag')}</Tag>
          <h2 id="welcome-title" className="nx-wl-t1">
            {t('welcome.features.title')}
          </h2>
          <ul className="nx-wl-grid" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
            {FEATURE_IDS.map((id, i) => (
              <li key={id} data-feature={id} className="nx-wl-card">
                <span className="label-mono">{`0${i + 1} / 0${FEATURE_IDS.length}`}</span>
                <p className="nx-wl-h" style={{ fontSize: 15 }}>
                  {t(`welcome.features.${id}.title`)}
                </p>
                <p className="nx-wl-sub" style={{ fontSize: 12.5 }}>
                  {t(`welcome.features.${id}.body`)}
                </p>
                <span className="nx-wl-row" style={{ justifyContent: 'flex-start', gap: 6, marginTop: 4 }}>
                  {chipList(t(`welcome.features.${id}.chips`)).map((c) => (
                    <span key={c} className="nx-wl-pill" style={{ padding: '4px 9px', fontSize: 11 }}>
                      {c}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }
  if (step === 2) {
    return (
      <div className="nx-wl-scene">
        {lumi && <Hero>{lumi}</Hero>}
        <div className="nx-wl-rise">
          <Tag>{t('welcome.ais.tag')}</Tag>
          <h2 id="welcome-title" className="nx-wl-t1">
            {t('welcome.ais.title')}
          </h2>
          <p className="nx-wl-sub">{ready.length ? t('welcome.ais.body') : t('welcome.ais.none')}</p>
          <ul className="nx-wl-row" style={{ marginTop: 6 }}>
            {KNOWN_CLIS.map((k) => {
              const on = ready.includes(k.provider);
              return (
                <li key={k.id} data-ready={on} className="nx-wl-pill">
                  <span aria-hidden className="nx-wl-dot" data-on={on} />
                  {cliTools.find((c) => c.id === k.id)?.label ?? k.id}
                </li>
              );
            })}
            <li data-ready={localConfigured} className="nx-wl-pill">
              <span aria-hidden className="nx-wl-dot" data-on={localConfigured} />
              {t('welcome.ais.local')}
            </li>
          </ul>
          {ready.length === 0 && (
            <div>
              <button type="button" className="nx-wl-pill" onClick={onConnect}>
                {t('welcome.ais.connect')}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (step === 3) {
    const repo = repos.find((r) => r.active) ?? repos[0];
    return (
      <div className="nx-wl-scene">
        <div className="nx-wl-rise">
          <Tag>{t('welcome.repo.tag')}</Tag>
          <h2 id="welcome-title" className="nx-wl-t1">
            {repo ? repo.name : t('welcome.repo.title')}
          </h2>
          <p className="nx-wl-sub">{repo ? t('welcome.repo.have', { name: repo.name }) : t('welcome.repo.body')}</p>
          {!repo && (
            <div>
              <button type="button" className="nx-wl-pill" disabled={!inTauri() || mode !== 'live'} onClick={onPick}>
                {t('welcome.repo.pick')}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (step === 4) {
    return (
      <div className="nx-wl-scene">
        <QuickSettings />
      </div>
    );
  }
  return (
    <div className="nx-wl-scene">
      <div className="nx-wl-rise">
        <Tag>{t('welcome.first.tag')}</Tag>
        <h2 id="welcome-title" className="nx-wl-t1">
          {t('welcome.first.title')}
        </h2>
      </div>
      {/* Outside the faded set (nx-wl-keep) so Lumi stays visible while she flies; only the bubble fades. */}
      <div className="nx-wl-keep" style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        {lumi}
        <p className="nx-wl-bubble">{t('welcome.first.body')}</p>
      </div>
    </div>
  );
}

/** Two theme layers: the new one fades in over the old (opacity only), so a theme change in step 5 shows live. */
function useThemeLayers(theme: ThemeId): { prev?: ThemeId; cur: ThemeId } {
  const [layers, setLayers] = useState<{ prev?: ThemeId; cur: ThemeId }>({ cur: theme });
  if (layers.cur !== theme) {
    const next = { prev: layers.cur, cur: theme };
    setLayers(next);
    return next;
  }
  return layers;
}

export function Welcome() {
  const t = useT();
  const [step, setStep] = useState(0);
  // Text lives in a lazy namespace: until it arrives, only the themed background shows.
  const [textReady, setTextReady] = useState(() => isNamespaceLoaded('welcome'));
  const [flying, setFlying] = useState<CSSProperties | undefined>();
  const lumiRef = useRef<HTMLDivElement>(null);
  // The finisher is created once; it reads the current step through this ref.
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  }, [step]);
  const rootRef = useRef<HTMLDivElement>(null);
  const mascot = useMascotEnabled();
  const send = useHub((s) => s.send);
  const cliTools = useHub((s) => s.cliTools);
  const localConfigured = useHub((s) => Boolean(s.settings?.local?.baseUrl));
  const openSettings = useHub((s) => s.openSettings);
  const runDoctor = useHub((s) => s.runDoctor);
  const theme = useHub((s) => s.theme);
  const layers = useThemeLayers(theme);
  const ready = readyProviders(cliTools, localConfigured);

  useEffect(() => {
    if (textReady) return;
    let live = true;
    // On failure, show the keys rather than a welcome stuck without text.
    const done = () => live && setTextReady(true);
    loadNamespace('welcome').then(done, done);
    return () => {
      live = false;
    };
  }, [textReady]);

  // The status-line extra needs the Doctor report.
  useEffect(() => {
    if (!useHub.getState().doctorReport) runDoctor();
  }, [runDoctor]);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('[data-primary]')?.focus();
  }, [step, textReady]);

  // The finisher lives in a ref so Escape, Skip and the buttons share one idempotent instance.
  const finisher = useRef<ReturnType<typeof createFinisher>>(undefined);
  if (!finisher.current) {
    finisher.current = createFinisher({
      storage: () => localStorage,
      reducedMotion: () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      fly: () => {
        const el = lumiRef.current;
        // No flight when there is nowhere to land (mascot off, the city hides her dock) or no Lumi on this step:
        // steps 2, 4 and 5 close instantly instead (see shouldFly).
        const st = useHub.getState();
        const cityVisible = st.section === 'map' && st.mapView === 'city';
        if (!el || !shouldFly({ step: stepRef.current, cityVisible, mascotOn: st.settings?.mascot !== false })) return false;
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
  const connectAi = () => {
    finish({ fly: false });
    openSettings('providers');
  };

  const last = step === WELCOME_STEPS - 1;
  const next = () => (last ? finish() : setStep(step + 1));
  // Steps 1, 3 and 6 feature Lumi; she flies to her dock from whichever one is showing.
  const lumiSize = step === 5 ? 'md' : 'lg';
  const lumi =
    mascot && textReady && (step === 0 || step === 2 || step === 5) ? (
      <div ref={lumiRef} style={{ display: 'inline-flex', transformOrigin: 'center', ...flying }}>
        <Lumi size={lumiSize} mood={step === 2 && ready.length ? 'working' : 'idle'} agents={step === 2 ? ready : undefined} label={t('welcome.lumi')} />
      </div>
    ) : undefined;
  const palette = THEMES[layers.cur];

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      className={`nx-wl-root fixed inset-0 z-50${flying ? ' nx-wl-flying' : ''}`}
    >
      <style>{WELCOME_CSS}</style>
      <div aria-hidden className="nx-wl-layer" style={{ overflow: 'hidden' }}>
        {layers.prev && <div className="nx-wl-layer" style={{ background: themeGradientCss(THEMES[layers.prev]) }} />}
        <div key={layers.cur} className={`nx-wl-layer${layers.prev ? ' nx-wl-bg-in' : ''}`} style={{ background: themeGradientCss(palette) }} />
        <div
          className="nx-wl-glow"
          style={{ background: `radial-gradient(circle, rgb(${palette.bgGlowRgb} / 0.35), transparent 65%)`, transform: glowTransform(step) }}
        />
      </div>
      {textReady && (
        <>
          <div className="nx-wl-stage">
            <WelcomeStep key={step} step={step} lumi={lumi} onConnect={connectAi} onPick={pickRepo} />
          </div>
          <div className="nx-wl-foot">
            {step > 0 ? (
              <button type="button" className="nx-wl-round" data-size="sm" aria-label={t('welcome.back')} onClick={() => setStep(step - 1)}>
                <ChevronLeft size={16} aria-hidden />
              </button>
            ) : (
              <span aria-hidden style={{ width: 38, flex: 'none' }} />
            )}
            <button type="button" className="nx-wl-skip" onClick={() => finish()}>
              {t('welcome.skip')}
            </button>
            <ol className="nx-wl-prog" aria-label={t('welcome.progress', { n: step + 1, total: WELCOME_STEPS })}>
              {Array.from({ length: WELCOME_STEPS }, (_, i) => (
                <li key={i} className="nx-wl-seg" data-on={i <= step} aria-current={i === step ? 'step' : undefined}>
                  <i />
                </li>
              ))}
            </ol>
            <span className="label-mono" style={{ minWidth: 40, textAlign: 'right' }}>
              {step + 1}/{WELCOME_STEPS}
            </span>
            <button type="button" data-primary className="nx-wl-round" aria-label={last ? t('welcome.done') : t('welcome.next')} onClick={next}>
              <ChevronRight size={20} aria-hidden />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
