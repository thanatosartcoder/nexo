import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Loader2,
  RefreshCw,
  Sparkles,
  Stethoscope,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type { DoctorCheck, DoctorFixAction } from '@hub/shared';
import { describeMsg, useT, type MessageKey } from '../i18n';
import { version } from '../../package.json';
import { inTauri } from '../state/core';
import { buildDiagnostic } from '../state/diagnostic';
import { useHub } from '../state/store';
import { formatShortcutBadge, useSetupChecks } from '../state/setupChecks';
import { Pill, cx } from './primitives';

const CATEGORY_LABELS: Record<DoctorCheck['category'], MessageKey> = {
  cli: 'doctor.categories.cli',
  quota: 'doctor.categories.quota',
  storage: 'doctor.categories.storage',
  git: 'doctor.categories.git',
  ai: 'doctor.categories.ai',
};

/** Titles of the fixed checks; CLI checks carry their own proper name. */
const TITLE_KEYS: Record<string, MessageKey> = {
  git: 'doctor.git.title',
  claudeQuotaMonitor: 'doctor.claudeQuotaMonitor.title',
  folderPermissions: 'doctor.folderPermissions.title',
  sqlite: 'doctor.sqlite.title',
  repoWorktrees: 'doctor.repoWorktrees.title',
  'local.server': 'doctor.local.server.title',
  'local.opencode': 'doctor.local.opencode.title',
  'local.context': 'doctor.local.context.title',
  'routing.staleModels': 'doctor.routing.staleModels.title',
  browser: 'doctor.browser.title',
};

const FIX_KEYS: Record<DoctorFixAction, MessageKey> = {
  'install-statusline': 'doctor.fix.installStatusline',
  'clean-orphans': 'doctor.fix.cleanOrphans',
  'refresh-cli': 'doctor.fix.refreshCli',
  'install-browser': 'doctor.fix.installBrowser',
};

const CATEGORY_ORDER: DoctorCheck['category'][] = ['cli', 'ai', 'quota', 'storage', 'git'];

/**
 * Lazy-loaded Nexo Doctor + First-Run Onboarding modal (Plan 4, Fase 14.3).
 * Uses solid surface without backdrop-blur to avoid WKWebView flicker over the 3D map.
 */
export function DoctorModal() {
  const t = useT();
  const open = useHub((s) => s.doctorOpen);
  const tab = useHub((s) => s.doctorTab);
  const report = useHub((s) => s.doctorReport);
  const loading = useHub((s) => s.doctorLoading);
  const closeDoctor = useHub((s) => s.closeDoctor);
  const runDoctor = useHub((s) => s.runDoctor);
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  const tasks = useHub((s) => s.tasks);
  const flows = useHub((s) => s.flows);
  const setSection = useHub((s) => s.setSection);
  const openSettings = useHub((s) => s.openSettings);

  const [activeTab, setActiveTab] = useState<'doctor' | 'onboarding'>(tab);
  const [fixing, setFixing] = useState<string | undefined>();
  const [copiedId, setCopiedId] = useState<string | undefined>();
  const [diagnostic, setDiagnostic] = useState<string | undefined>();

  useEffect(() => {
    setActiveTab(tab);
  }, [tab]);

  useEffect(() => setDiagnostic(undefined), [open, activeTab]);

  useEffect(() => {
    if (!loading) setFixing(undefined);
  }, [loading, report]);

  useEffect(() => {
    if (!open) return;
    try {
      localStorage.setItem('nexo:onboarding-seen', '1');
    } catch {
      // Ignore storage errors.
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeDoctor();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeDoctor]);

  const grouped = useMemo(() => {
    const checks = report?.checks ?? [];
    return CATEGORY_ORDER.map((cat) => ({
      category: cat,
      items: checks.filter((c) => c.category === cat),
    })).filter((g) => g.items.length > 0);
  }, [report]);

  const triggerFix = (action: DoctorFixAction, checkId: string) => {
    if (mode !== 'live') return;
    setFixing(checkId);
    useHub.setState({ doctorLoading: true });
    send({ c: 'doctor.fix', action });
  };

  const copyCommand = (id: string, cmd: string) => {
    void navigator.clipboard?.writeText(cmd).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? undefined : prev)), 1600);
  };

  const prepareDiagnostic = async () => {
    if (!report) return;
    const status = inTauri() ? await invoke<{ logTail: string[] }>('core_status').catch(() => undefined) : undefined;
    const { cliTools, repos } = useHub.getState();
    setDiagnostic(buildDiagnostic({ version, report, cliTools, log: status?.logTail ?? [], repos }));
  };

  // Live onboarding completion state
  const { aiReady, statusLineCheck, statusLineOk, quickShortcut, shortcutActive } = useSetupChecks();
  const hasTasksOrFlows = tasks.length > 0 || flows.some((f) => f.source === 'saved');

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('doctor.aria')}
      onMouseDown={(e) => e.target === e.currentTarget && closeDoctor()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg-deep/75 p-4"
    >
      <div className="flex max-h-[85vh] w-full max-w-[680px] flex-col overflow-hidden rounded-[22px] border border-line-strong bg-panel-solid shadow-2xl animate-[menu-in_.11s_ease-out]">
        <header className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-[12px] border border-line bg-surface text-cta">
              {activeTab === 'doctor' ? <Stethoscope size={17} /> : <Compass size={17} />}
            </span>
            <div>
              <h2 className="text-[16px] font-medium text-text">
                {activeTab === 'doctor' ? t('doctor.title') : t('doctor.guideTitle')}
              </h2>
              <p className="text-xs text-text-muted">
                {activeTab === 'doctor'
                  ? t('doctor.subtitle')
                  : t('doctor.guideSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-full border border-line bg-surface p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('doctor')}
                className={cx(
                  'rounded-full px-3 py-1 transition-colors',
                  activeTab === 'doctor' ? 'bg-cta text-cta-text font-medium' : 'text-text-muted hover:text-text',
                )}
              >
                {t('doctor.tabDoctor')}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('onboarding')}
                className={cx(
                  'rounded-full px-3 py-1 transition-colors',
                  activeTab === 'onboarding' ? 'bg-cta text-cta-text font-medium' : 'text-text-muted hover:text-text',
                )}
              >
                {t('doctor.tabGuide')}
              </button>
            </div>
            <button
              type="button"
              onClick={closeDoctor}
              aria-label={t('doctor.closeAria')}
              className="grid h-8 w-8 place-items-center rounded-full text-text-muted transition-colors hover:bg-glass-hover hover:text-text"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {activeTab === 'doctor' ? (
            mode !== 'live' ? (
              <p className="py-8 text-center text-sm text-text-muted">
                {t('doctor.offline')}
              </p>
            ) : diagnostic !== undefined ? (
              <div className="space-y-3">
                <p className="text-xs text-text-muted">{t('doctor.diagnostic.hint')}</p>
                <textarea
                  readOnly
                  aria-label={t('doctor.diagnostic.open')}
                  rows={16}
                  spellCheck={false}
                  value={diagnostic}
                  className="w-full rounded-[14px] border border-line bg-surface p-4 font-mono text-[12.5px] leading-relaxed text-text-2 focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <Pill variant="cta" className="h-8 text-xs" onClick={() => copyCommand('diagnostic', diagnostic)}>
                    {copiedId === 'diagnostic' ? <Check size={12} /> : <Copy size={12} />}
                    {copiedId === 'diagnostic' ? t('doctor.diagnostic.copied') : t('doctor.diagnostic.copy')}
                  </Pill>
                  <Pill className="h-8 text-xs" onClick={() => setDiagnostic(undefined)}>
                    {t('doctor.diagnostic.back')}
                  </Pill>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    {report ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-gemini/40 px-2.5 py-0.5 text-gemini">
                          <CheckCircle2 size={12} /> {t('doctor.okCount', { n: report.summary.ok })}
                        </span>
                        {report.summary.warn > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 px-2.5 py-0.5 text-warning">
                            <AlertTriangle size={12} /> {t('doctor.warnings', { n: report.summary.warn })}
                          </span>
                        )}
                        {report.summary.error > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-danger/40 px-2.5 py-0.5 text-danger">
                            <XCircle size={12} /> {t('doctor.errors', { n: report.summary.error })}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-text-muted">{t('doctor.analyzing')}</span>
                    )}
                  </div>
                  <Pill className="h-8 text-xs" disabled={loading} onClick={runDoctor}>
                    <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                    {loading ? t('doctor.rechecking') : t('doctor.recheck')}
                  </Pill>
                </div>

                {loading && !report ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-text-muted">
                    <Loader2 size={16} className="animate-spin" />
                    {t('doctor.reviewing')}
                  </div>
                ) : (
                  grouped.map((group) => (
                    <section key={group.category} className="rounded-[16px] border border-line bg-surface/60 p-3.5">
                      <h3 className="label-mono mb-2 px-1">{t(CATEGORY_LABELS[group.category])}</h3>
                      <ul className="divide-y divide-line">
                        {group.items.map((check) => {
                          const Icon =
                            check.status === 'ok'
                              ? CheckCircle2
                              : check.status === 'warn'
                                ? AlertTriangle
                                : XCircle;
                          const iconColor =
                            check.status === 'ok'
                              ? 'text-gemini'
                              : check.status === 'warn'
                                ? 'text-warning'
                                : 'text-danger';
                          const isFixingThis = fixing === check.id && loading;
                          const titleKey = TITLE_KEYS[check.code];
                          const title = check.name ?? (titleKey ? t(titleKey) : (check.title ?? check.code));
                          const detail = describeMsg(check.detailMsg, check.detail ?? '');
                          const fixLabel = check.fixAction
                            ? FIX_KEYS[check.fixAction]
                              ? t(FIX_KEYS[check.fixAction], check.fixParams)
                              : (check.fixLabel ?? '')
                            : '';
                          return (
                            <li key={check.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <Icon size={16} className={cx('mt-0.5 shrink-0', iconColor)} />
                                <div className="min-w-0">
                                  <p className="text-[13.5px] font-medium text-text">{title}</p>
                                  <p className="mt-0.5 text-xs text-text-muted">{check.version ? t('doctor.versionDetail', { version: check.version, detail }) : detail}</p>
                                  {check.command && (
                                    <button
                                      type="button"
                                      onClick={() => copyCommand(check.id, check.command!)}
                                      className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel-solid px-2 py-1 font-mono text-[11px] text-text-2 transition-colors hover:border-line-strong hover:text-text"
                                    >
                                      <Terminal size={11} className="text-text-muted" />
                                      <span>{check.command}</span>
                                      {copiedId === check.id ? (
                                        <Check size={11} className="text-gemini" />
                                      ) : (
                                        <Copy size={11} className="text-text-muted" />
                                      )}
                                    </button>
                                  )}
                                </div>
                              </div>

                              {check.fixAction && (
                                <Pill
                                  variant="cta"
                                  className="h-8 shrink-0 text-xs"
                                  disabled={loading}
                                  onClick={() => triggerFix(check.fixAction!, check.id)}
                                >
                                  {isFixingThis ? <Loader2 size={12} className="animate-spin" /> : <Wrench size={12} />}
                                  {fixLabel}
                                </Pill>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))
                )}
              </div>
            )
          ) : (
            <div className="space-y-3">
              <OnboardingStep
                done={aiReady}
                step={1}
                title={t('doctor.step1.title')}
                description={t('doctor.step1.description')}
                actionLabel={aiReady ? t('doctor.step1.viewStatus') : t('doctor.step1.review')}
                onAction={() => setActiveTab('doctor')}
              />

              <OnboardingStep
                done={statusLineOk}
                step={2}
                title={t('doctor.step2.title')}
                description={t('doctor.step2.description')}
                actionLabel={statusLineCheck?.fixAction ? t('doctor.step2.install') : t('doctor.step2.check')}
                onAction={() => {
                  if (statusLineCheck?.fixAction) {
                    setActiveTab('doctor');
                    triggerFix(statusLineCheck.fixAction, statusLineCheck.id);
                  } else {
                    setActiveTab('doctor');
                    runDoctor();
                  }
                }}
              />

              <OnboardingStep
                done={shortcutActive}
                step={3}
                title={t('doctor.step3.title', { shortcut: formatShortcutBadge(quickShortcut, t('doctor.shortcutOff')) })}
                description={t('doctor.step3.description')}
                actionLabel={inTauri() ? t('doctor.step3.tryIt') : t('doctor.step3.configure')}
                onAction={() => {
                  if (inTauri()) {
                    void invoke('quick_capture_open').catch(() => undefined);
                  } else {
                    closeDoctor();
                    openSettings('general');
                  }
                }}
              />

              <OnboardingStep
                done={hasTasksOrFlows}
                step={4}
                title={t('doctor.step4.title')}
                description={t('doctor.step4.description')}
                actionLabel={t('doctor.step4.action')}
                onAction={() => {
                  closeDoctor();
                  setSection('workflows');
                  if (mode === 'live') {
                    useHub.setState({ generating: true });
                    send({ c: 'flow.generateFromRepo' });
                  }
                }}
              />

              <div className="flex items-center justify-between rounded-[14px] border border-line bg-surface px-4 py-3 text-xs text-text-muted">
                <span className="flex items-center gap-2">
                  <Sparkles size={14} className="text-cta" />
                  {t('doctor.guideHint')}
                </span>
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-text-muted">
          <span className="truncate font-mono text-[11px]">{report?.repoPath ?? ''}</span>
          <div className="flex shrink-0 items-center gap-2">
            {activeTab === 'doctor' && mode === 'live' && report && diagnostic === undefined && (
              <Pill className="h-8 text-xs" onClick={() => void prepareDiagnostic()}>
                <Copy size={12} /> {t('doctor.diagnostic.open')}
              </Pill>
            )}
            <Pill className="h-8 text-xs" onClick={closeDoctor}>
              {t('common.close')}
            </Pill>
          </div>
        </footer>
      </div>
    </div>
  );
}

function OnboardingStep({
  done,
  step,
  title,
  description,
  actionLabel,
  onAction,
}: {
  done: boolean;
  step: number;
  title: string;
  description: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div
      className={cx(
        'flex flex-wrap items-center justify-between gap-3 rounded-[16px] border p-4 transition-colors',
        // i18n-ignore scanner false positive: class names, no text
        done ? 'border-gemini/30 bg-surface/50' : 'border-line bg-surface',
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cx(
            'grid h-7 w-7 shrink-0 place-items-center rounded-full font-mono text-xs font-medium',
            // i18n-ignore scanner false positive: class names, no text
            done ? 'bg-gemini/20 text-gemini' : 'border border-line-strong text-text-2',
          )}
        >
          {done ? <Check size={14} /> : step}
        </span>
        <div className="min-w-0">
          <p className="text-[13.5px] font-medium text-text">{title}</p>
          <p className="mt-0.5 text-xs text-text-muted">{description}</p>
        </div>
      </div>
      <Pill variant={done ? 'glass' : 'cta'} className="h-8 shrink-0 text-xs" onClick={onAction}>
        {actionLabel}
      </Pill>
    </div>
  );
}
