import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { NotificationPrefs, Provider } from '@hub/shared';
import { THEMES, THEME_LIST, themeGradientCss, type ThemeId } from '@hub/ui';
import { Lumi, useMascotEnabled } from '../lumi/Lumi';
import { isNamespaceLoaded, loadNamespace, setLocale, useLocale, useT } from '../../i18n';
import { inTauri, pickAndAddRepo } from '../../state/core';
import { formatShortcutBadge, useSetupChecks } from '../../state/setupChecks';
import { useHub } from '../../state/store';
import { themeText } from '../../state/themeLabel';
import { FLY_MS, WELCOME_STEPS, createFinisher, flyDelta, glowTransform, shouldFly } from './welcomeLogic';
import { fillNewTask, generateFlow, pickIdea, pickLanguage, pickTheme, toggleNotification } from './welcomeActions';
import { FeatureStories } from './FeatureStories';
import { AiOrbit } from './AiOrbit';
import { MiniCity } from './MiniCity';
import { LogoIntro } from './LogoIntro';
import { celebrateClose } from './logoClose';
import { PROG_GAP, SPARK_PX, introPlan, sparkX } from './knotLogic';
import { reducedMotion } from './sceneTiming';
import { starterIdeas } from './starterIdeas';
import { WELCOME_CSS } from './welcomeStyles';

/** Notification prefs offered in step 5; the rest stay in Settings → General. */
/** Width of the step bar: one 22 px segment per step and a gap between them. */
const PROG_W = WELCOME_STEPS * 22 + (WELCOME_STEPS - 1) * PROG_GAP;

const QUICK_NOTIFS = ['workflowFinished', 'approvalPending', 'quotaExhausted', 'prOrCi'] as const satisfies readonly (keyof NotificationPrefs)[];

/** Lumi in the middle of a scene, on her breathing halo. `greet` adds the entrance and the wave (step 1). */
function Hero({ children, greet, intro }: { children: ReactNode; greet?: boolean; intro?: boolean }) {
  return (
    <div className="nx-wl-hero">
      <div aria-hidden className="nx-wl-halo" />
      {intro && <LogoIntro />}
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
/** Lumi as a step shows her: a node, or (step 3) a function of the providers whose tentacles are lit. */
export type LumiSlot = ReactNode | ((agents: Provider[]) => ReactNode);
const lumiNode = (lumi: LumiSlot | undefined, agents: Provider[] = []): ReactNode => (typeof lumi === 'function' ? lumi(agents) : lumi);

export interface StepHandlers {
  onConnect?: () => void;
  onSetUpLocal?: () => void;
  onPick?: () => void;
  /** Step 6: an idea card (closes, fills #new-task), the custom flow and the city. */
  onIdea?: (prompt: string) => void;
  onFlow?: () => void;
  onCity?: () => void;
}

/** Step 6: Lumi's invitation, three first-task ideas built from the repo, and two secondary pills. */
function FirstStep({ lumi, onIdea, onFlow, onCity }: { lumi?: ReactNode } & StepHandlers) {
  const t = useT();
  const projectName = useHub((s) => s.projectName);
  const buildings = useHub((s) => s.buildings);
  const repoLanguages = useHub((s) => s.repoLanguages);
  const detectedTestCommand = useHub((s) => s.detectedTestCommand);
  const ideas = useMemo(
    () => starterIdeas({ projectName, buildings, repoLanguages, detectedTestCommand }, t),
    [projectName, buildings, repoLanguages, detectedTestCommand, t],
  );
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
      <div className="nx-wl-rise" style={{ width: '100%' }}>
        <ul className="nx-wl-ideas" aria-label={t('welcome.first.ideasAria')}>
          {ideas.map((idea) => (
            <li key={idea.key}>
              <button type="button" className="nx-wl-idea" data-idea={idea.key} onClick={() => onIdea?.(idea.prompt)}>
                <span>
                  <span style={{ fontWeight: 500 }}>{t(idea.key, idea.params)}</span>
                  <small>{t(idea.hint, idea.params)}</small>
                </span>
                <i aria-hidden>{'\u203A'}</i>
              </button>
            </li>
          ))}
        </ul>
        <div className="nx-wl-row">
          <button type="button" className="nx-wl-pill" onClick={onFlow}>
            {t('welcome.first.flow')}
          </button>
          <button type="button" className="nx-wl-pill" onClick={onCity}>
            {t('welcome.first.city')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Body of one step, 0-based, exported so tests can render each step. Scenes own their timers, and Welcome remounts
 * the step on every change, so leaving a step clears them. `lumi` is the big Lumi Welcome owns (it carries the fly ref).
 */
/** `intro` is the opening state of step 1: playing, or skipped by a click or key (shows the final state at once). */
export type IntroState = 'play' | 'skipped' | 'off';

export function WelcomeStep({ step, lumi, intro = 'off', ...on }: { step: number; lumi?: LumiSlot; intro?: IntroState } & StepHandlers) {
  const t = useT();

  if (step === 0) {
    const node = lumiNode(lumi);
    return (
      <div className={intro === 'off' ? 'nx-wl-scene' : intro === 'play' ? 'nx-wl-scene nx-wl-intro' : 'nx-wl-scene nx-wl-intro nx-wl-intro-skip'}>
        {node ? (
          <Hero greet intro={intro === 'play'}>
            {node}
          </Hero>
        ) : (
          // Mascot off: the knot still opens the welcome, only Lumi's entrance is missing.
          intro === 'play' && (
            <div className="nx-wl-hero">
              <LogoIntro />
            </div>
          )
        )}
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
        <FeatureStories />
      </div>
    );
  }
  if (step === 2) {
    return (
      <div className="nx-wl-scene">
        <AiOrbit lumi={lumi === undefined ? undefined : (agents) => lumiNode(lumi, agents)} onConnect={on.onConnect} onSetUpLocal={on.onSetUpLocal} />
      </div>
    );
  }
  if (step === 3) {
    return (
      <div className="nx-wl-scene">
        <MiniCity onPick={on.onPick} />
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
  return <FirstStep lumi={lumiNode(lumi)} {...on} />;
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
  // The opening plays once per welcome, the first time step 1 shows; a click or key skips to its final state.
  const [intro, setIntro] = useState<IntroState>(() => (introPlan({ reduced: reducedMotion(), seenIntro: false }) === 'play' ? 'play' : 'off'));
  const go = (n: number) => {
    if (n !== 0) {
      setIntro('off');
    }
    setStep(n);
  };
  const skipIntro = () => setIntro((s) => (s === 'play' ? 'skipped' : s));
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
  const openSettings = useHub((s) => s.openSettings);
  const runDoctor = useHub((s) => s.runDoctor);
  const theme = useHub((s) => s.theme);
  const layers = useThemeLayers(theme);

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
      celebrate: (flew) => celebrateClose(flew, lumiRef.current),
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (id) => clearTimeout(id as number),
    });
  }
  useEffect(() => () => finisher.current?.cancel(), []);
  const finish = (o?: { fly?: boolean }) => finisher.current!.finish(o);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      // Another layer (e.g. the command palette) already took this Escape.
      if (e.key !== 'Escape') skipIntro();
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
  const setUpLocal = () => {
    finish({ fly: false });
    openSettings('local');
  };
  const onIdea = (prompt: string) =>
    pickIdea(
      {
        finish,
        dismissStarter: () => useHub.getState().dismissStarter(),
        // After the overlay is gone (same delay as StarterCard's focusNewTask).
        later: (fn) => void setTimeout(fn, 20),
        fill: (p) => fillNewTask(document.getElementById('new-task') as HTMLInputElement | null, p),
      },
      prompt,
    );
  const onFlow = () =>
    generateFlow({
      send,
      dismissStarter: () => useHub.getState().dismissStarter(),
      dismiss: () => finish({ fly: false }),
      isGenerating: () => useHub.getState().generating,
      setGenerating: (generating) => useHub.setState({ generating }),
      setSection: (sec) => useHub.getState().setSection(sec),
    });
  const onCity = () => {
    const st = useHub.getState();
    st.setSection('map');
    if (st.mapView !== 'city') st.closePlan();
    // The city hides Lumi's dock, so this closes without the flight (shouldFly).
    finish();
  };

  const last = step === WELCOME_STEPS - 1;
  const next = () => (last ? finish() : go(step + 1));
  // Steps 1, 3 and 6 feature Lumi; she flies to her dock from whichever one is showing.
  const lumiSize = step === 5 ? 'md' : 'lg';
  // Step 3 lights her tentacles one by one as the AI pills appear, so she is a function of the lit providers there.
  const lumiWith = (agents?: Provider[]) => (
    <div ref={lumiRef} style={{ display: 'inline-flex', transformOrigin: 'center', ...flying }}>
      <Lumi size={lumiSize} mood={agents?.length ? 'working' : 'idle'} agents={agents} label={t('welcome.lumi')} />
    </div>
  );
  const lumi = mascot && textReady && (step === 0 || step === 2 || step === 5) ? (step === 2 ? lumiWith : lumiWith()) : undefined;
  const palette = THEMES[layers.cur];

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      className={`nx-wl-root fixed inset-0 z-50${flying ? ' nx-wl-flying' : ''}`}
      onPointerDown={skipIntro}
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
            <WelcomeStep
              key={step}
              step={step}
              lumi={lumi}
              intro={step === 0 ? intro : 'off'}
              onConnect={connectAi}
              onSetUpLocal={setUpLocal}
              onPick={pickRepo}
              onIdea={onIdea}
              onFlow={onFlow}
              onCity={onCity}
            />
          </div>
          <div className="nx-wl-foot">
            {step > 0 ? (
              <button type="button" className="nx-wl-round" data-size="sm" aria-label={t('welcome.back')} onClick={() => go(step - 1)}>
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
              <li aria-hidden className="nx-wl-spark" style={{ transform: `translateX(${sparkX(step, WELCOME_STEPS, PROG_W) - SPARK_PX / 2}px)` }}>
                <svg viewBox="14 14 8 8">
                  <path d="M18 15.1L18.8 17.2L20.9 18L18.8 18.8L18 20.9L17.2 18.8L15.1 18L17.2 17.2Z" fill="var(--logo-a)" />
                </svg>
              </li>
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
