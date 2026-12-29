import { Component, Suspense, lazy, useEffect, useRef, type ErrorInfo, type ReactNode } from 'react';
import { ONBOARDING_SEEN_KEY, shouldOpenWelcome } from './components/welcome/welcomeGate';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { CoreGate } from './components/CoreGate';
import { IconRail } from './components/IconRail';
import { inTauri } from './state/core';
import { initNotificationActions } from './state/notifications';
import { TopBar } from './components/TopBar';
import { SwitchNotice } from './components/SwitchNotice';
import { PermissionPrompt } from './components/PermissionPrompt';
import { Toasts } from './components/Toasts';
import { LumiStyles } from './components/lumi/LumiStyles';
import { LumiFloating } from './components/lumi/LumiFloating';
import { useMascotEnabled } from './components/lumi/useMascot';
import { Glass, Pill } from './components/primitives';
import { CommandPalette } from './components/CommandPalette';
import { MapScreen } from './screens/MapScreen';
import { useHub } from './state/store';
import { stepLabel } from './state/roleLabels';
import { t, useLocale, useT } from './i18n';
import { shouldSendLocale } from './i18n/localeSync';

// Secondary screens and heavy overlays load on demand to keep initial startup & parse time small.
const TaskDrawer = lazy(() => import('./components/TaskDrawer').then((m) => ({ default: m.TaskDrawer })));
const FilePreview = lazy(() => import('./components/FilePreview').then((m) => ({ default: m.FilePreview })));
const DiffView = lazy(() => import('./components/DiffView').then((m) => ({ default: m.DiffView })));
const ArenaView = lazy(() => import('./components/ArenaView').then((m) => ({ default: m.ArenaView })));
const StarterCard = lazy(() => import('./components/lumi/StarterCard'));
const Welcome = lazy(() => import('./components/welcome/Welcome').then((m) => ({ default: m.Welcome })));
const DoctorModal = lazy(() => import('./components/DoctorModal').then((m) => ({ default: m.DoctorModal })));
const TasksScreen = lazy(() => import('./screens/TasksScreen').then((m) => ({ default: m.TasksScreen })));
const CanvasScreen = lazy(() => import('./screens/CanvasScreen').then((m) => ({ default: m.CanvasScreen })));
const WorkflowsScreen = lazy(() => import('./screens/WorkflowsScreen').then((m) => ({ default: m.WorkflowsScreen })));
const WorktreesScreen = lazy(() => import('./screens/WorktreesScreen').then((m) => ({ default: m.WorktreesScreen })));
const PrsScreen = lazy(() => import('./screens/PrsScreen').then((m) => ({ default: m.PrsScreen })));
const AchievementsScreen = lazy(() => import('./screens/AchievementsScreen').then((m) => ({ default: m.AchievementsScreen })));
const ContextScreen = lazy(() => import('./screens/ContextScreen').then((m) => ({ default: m.ContextScreen })));
const QuotasScreen = lazy(() => import('./screens/QuotasScreen').then((m) => ({ default: m.QuotasScreen })));
const SettingsScreen = lazy(() => import('./screens/settings/SettingsScreen').then((m) => ({ default: m.SettingsScreen })));

class ScreenErrorBoundary extends Component<{ resetKey: string; onExit?: () => void; children: ReactNode }, { error?: Error }> {
  override state: { error?: Error } = {};

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: undefined });
    }
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Screen render error:', error, info.componentStack);
  }

  override render() {
    if (this.state.error) {
      return (
        <div className="grid flex-1 place-items-center p-6">
          <Glass className="max-w-lg p-6 text-center">
            <p className="label-mono text-danger">{t('app.renderError')}</p>
            <p className="mt-2 font-mono text-xs text-text-2">{this.state.error.message}</p>
            <div className="mt-4 flex justify-center">
              <Pill variant="cta" onClick={() => this.setState({ error: undefined })}>
                {t('common.retry')}
              </Pill>
              {this.props.onExit && (
                <Pill onClick={this.props.onExit} className="ml-2">
                  {t('app.backToCity')}
                </Pill>
              )}
            </div>
          </Glass>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Syncs quotas, active tasks, >90% alert tint and close-to-tray with the macOS menu bar icon (Fase 9.3). */
function TrayBridge() {
  const quotas = useHub((s) => s.quotas);
  const tasks = useHub((s) => s.tasks);
  const workflows = useHub((s) => s.workflows);
  const minimizeToTray = useHub((s) => !!s.settings?.minimizeToTray);
  const quickShortcut = useHub((s) => s.settings?.quickCaptureShortcut);
  const send = useHub((s) => s.send);
  const locale = useLocale((s) => s.locale);
  const tr = useT();
  const coreLang = locale === 'es' || locale === 'xx' ? 'es' : 'en';
  const lastPayloadRef = useRef('');
  const lastLocaleSentRef = useRef('');
  const lastShortcutRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    initNotificationActions();
  }, []);

  // First-run onboarding: open once automatically only on a fresh empty workspace.
  const onboardingCheckedRef = useRef(false);
  const mode = useHub((s) => s.mode);
  const connected = useHub((s) => s.connected);
  useEffect(() => {
    if (onboardingCheckedRef.current || mode !== 'live' || connected !== 'ws') return;
    onboardingCheckedRef.current = true;
    let seen = true;
    try {
      seen = Boolean(localStorage.getItem(ONBOARDING_SEEN_KEY));
    } catch {
      return;
    }
    if (shouldOpenWelcome({ mode, connected, seen, taskCount: useHub.getState().tasks.length })) {
      useHub.getState().setWelcomeOpen(true);
    }
  }, [mode, connected]);

  // Keep the Rust side (tray, menu, command errors) and the core on the UI language.
  useEffect(() => {
    if (inTauri()) void invoke('set_locale', { locale: coreLang }).catch(() => undefined);
  }, [coreLang]);
  useEffect(() => {
    // Push on (re)connect and on our own language change only; not when the core's locale differs, or two
    // clients with different languages would keep overwriting each other.
    const { send: due, nextKey } = shouldSendLocale(lastLocaleSentRef.current, connected, coreLang);
    lastLocaleSentRef.current = nextKey;
    if (!due) return;
    send({ c: 'settings.update', patch: { locale: coreLang } });
  }, [connected, coreLang, send]);

  useEffect(() => {
    if (!inTauri()) return;
    void invoke('tray_set_minimize', { enabled: minimizeToTray }).catch(() => undefined);
  }, [minimizeToTray]);

  useEffect(() => {
    if (!inTauri()) return;
    const effective = quickShortcut === undefined ? 'CommandOrControl+Alt+N' : quickShortcut;
    if (effective === lastShortcutRef.current) return;
    lastShortcutRef.current = effective;
    void invoke('shortcut_set', { shortcut: effective }).catch(() => undefined);
  }, [quickShortcut]);

  useEffect(() => {
    if (!inTauri()) return;
    const providerLines: string[] = [];
    let alert = false;
    for (const [prov, label] of [
      ['claude', 'Claude'],
      ['gemini', 'Gemini'],
    ] as const) {
      const w5 = quotas.find((q) => q.provider === prov && q.model === '*' && q.window === '5h' && !q.stale);
      const w7 = quotas.find((q) => q.provider === prov && q.model === '*' && q.window === '7d' && !q.stale);
      if ((w5 && w5.usedPct > 90) || (w7 && w7.usedPct > 90)) alert = true;
      const p5 = w5 ? `${Math.round(w5.usedPct)}%` : '—';
      const p7 = w7 ? `${Math.round(w7.usedPct)}%` : '—';
      providerLines.push(tr('tray.quotaLine', { label, p5, p7 }));
    }
    const activeTasks: string[] = [];
    for (const t of tasks) {
      if (t.status !== 'running') continue;
      const wf = workflows.find((w) => w.taskId === t.id && (w.status === 'running' || w.status === 'waiting_approval'));
      if (wf) {
        const cur = wf.steps[wf.step ?? 0];
        activeTasks.push(
          tr('tray.flowTask', {
            title: t.title,
            n: (wf.step ?? 0) + 1,
            total: wf.steps.length,
            step: cur ? stepLabel(cur) : tr('tray.stepFallback'),
          }),
        );
      } else {
        activeTasks.push(`${t.title} (${t.model.label})`);
      }
    }
    const payload = JSON.stringify({ quotas: providerLines, activeTasks, alert, locale });
    if (payload === lastPayloadRef.current) return;
    lastPayloadRef.current = payload;
    void invoke('tray_update', { quotas: providerLines, activeTasks, alert }).catch(() => undefined);
  }, [quotas, tasks, workflows, locale, tr]);

  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen('tray:pause-all', () => {
      const state = useHub.getState();
      for (const w of state.workflows.filter((x) => x.status === 'running')) send({ c: 'workflow.pause', taskId: w.taskId });
      for (const r of state.runs.filter((x) => x.status === 'running')) send({ c: 'run.cancel', runId: r.id });
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [send]);

  return null;
}

export function App() {
  const mascot = useMascotEnabled();
  const section = useHub((s) => s.section);
  const mapView = useHub((s) => s.mapView);
  const closePlan = useHub((s) => s.closePlan);
  const connected = useHub((s) => s.connected);
  const taskOpen = useHub((s) => Boolean(s.openTaskId));
  const diffOpen = useHub((s) => Boolean(s.diffTaskId));
  const previewOpen = useHub((s) => Boolean(s.filePreview));
  const arenaOpen = useHub((s) => Boolean(s.arenaTaskId));
  const doctorOpen = useHub((s) => s.doctorOpen);
  const welcomeOpen = useHub((s) => s.welcomeOpen);
  const starterOn = useHub((s) => Boolean(s.starterFor)) && !welcomeOpen;
  const tr = useT();
  return (
    <div className="flex h-full">
      <IconRail />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex min-h-0 flex-1 pb-5 pr-5">
          <ScreenErrorBoundary resetKey={`${section}:${mapView}`} onExit={section === 'map' && mapView === 'plan' ? closePlan : undefined}>
            <Suspense fallback={<p className="label-mono m-auto">{tr('app.loadingView')}</p>}>
              {inTauri() && connected !== 'ws' ? (
                <CoreGate />
              ) : connected === 'connecting' ? (
                <p className="label-mono m-auto">{tr('app.connectingCore')}</p>
              ) : section === 'map' ? (
                <MapScreen />
              ) : section === 'tasks' ? (
                <TasksScreen />
              ) : section === 'quotas' ? (
                <QuotasScreen />
              ) : section === 'settings' ? (
                <SettingsScreen />
              ) : section === 'workflows' ? (
                <WorkflowsScreen />
              ) : section === 'canvas' ? (
                <CanvasScreen />
              ) : section === 'worktrees' ? (
                <WorktreesScreen />
              ) : section === 'prs' ? (
                <PrsScreen />
              ) : section === 'achievements' ? (
                <AchievementsScreen />
              ) : (
                <ContextScreen />
              )}
            </Suspense>
          </ScreenErrorBoundary>
        </main>
      </div>
      {taskOpen && (
        <Suspense fallback={null}>
          <TaskDrawer />
        </Suspense>
      )}
      {diffOpen && (
        <Suspense fallback={null}>
          <DiffView />
        </Suspense>
      )}
      {previewOpen && (
        <Suspense fallback={null}>
          <FilePreview />
        </Suspense>
      )}
      {arenaOpen && (
        <Suspense fallback={null}>
          <ArenaView />
        </Suspense>
      )}
      {welcomeOpen && (
        <Suspense fallback={null}>
          <Welcome />
        </Suspense>
      )}
      {doctorOpen && (
        <Suspense fallback={null}>
          <DoctorModal />
        </Suspense>
      )}
      <CommandPalette />
      <TrayBridge />
      <PermissionPrompt />
      <SwitchNotice />
      <Toasts />
      <LumiFloating />
      {starterOn && (
        <Suspense fallback={null}>
          <StarterCard />
        </Suspense>
      )}
      {mascot && <LumiStyles />}
    </div>
  );
}
