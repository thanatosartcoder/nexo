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
import { inTauri } from '../state/core';
import { useHub } from '../state/store';
import { Pill, cx } from './primitives';

const CATEGORY_LABELS: Record<DoctorCheck['category'], string> = {
  cli: 'CLIs y autenticación',
  quota: 'Cuotas y telemetría local',
  storage: 'Almacenamiento y SQLite',
  git: 'Git y worktrees',
};

const CATEGORY_ORDER: DoctorCheck['category'][] = ['cli', 'quota', 'storage', 'git'];

function formatShortcutBadge(raw?: string): string {
  const s = raw === undefined ? 'CommandOrControl+Alt+N' : raw;
  if (!s) return 'Desactivado';
  return s
    .replace(/CommandOrControl/gi, '⌘')
    .replace(/Shift/gi, '⇧')
    .replace(/Alt|Option/gi, '⌥')
    .replace(/Control/gi, '⌃')
    .replace(/\+/g, '');
}

/**
 * Lazy-loaded Nexo Doctor + First-Run Onboarding modal (Plan 4, Fase 14.3).
 * Uses solid surface without backdrop-blur to avoid WKWebView flicker over the 3D map.
 */
export function DoctorModal() {
  const open = useHub((s) => s.doctorOpen);
  const tab = useHub((s) => s.doctorTab);
  const report = useHub((s) => s.doctorReport);
  const loading = useHub((s) => s.doctorLoading);
  const closeDoctor = useHub((s) => s.closeDoctor);
  const runDoctor = useHub((s) => s.runDoctor);
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  const cliTools = useHub((s) => s.cliTools);
  const tasks = useHub((s) => s.tasks);
  const flows = useHub((s) => s.flows);
  const quickShortcut = useHub((s) => s.settings?.quickCaptureShortcut);
  const setSection = useHub((s) => s.setSection);

  const [activeTab, setActiveTab] = useState<'doctor' | 'onboarding'>(tab);
  const [fixing, setFixing] = useState<string | undefined>();
  const [copiedId, setCopiedId] = useState<string | undefined>();

  useEffect(() => {
    setActiveTab(tab);
  }, [tab]);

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
      label: CATEGORY_LABELS[cat],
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

  // Live onboarding completion state
  const aiReady = useMemo(
    () => cliTools.some((t) => (t.id === 'claude-code' || t.id === 'antigravity' || t.id === 'opencode') && t.installed && t.authenticated !== false),
    [cliTools],
  );
  const statusLineCheck = useMemo(() => report?.checks.find((c) => c.id === 'quota:statusline'), [report]);
  const statusLineOk = statusLineCheck?.status === 'ok';
  const hasTasksOrFlows = tasks.length > 0 || flows.some((f) => f.source === 'saved');
  const shortcutActive = quickShortcut !== '';

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Nexo Doctor y guía de inicio"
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
                {activeTab === 'doctor' ? 'Nexo Doctor' : 'Puesta a punto rápida'}
              </h2>
              <p className="text-xs text-text-muted">
                {activeTab === 'doctor'
                  ? 'Diagnóstico de CLIs, cuotas de Claude, SQLite y worktrees en 1 clic.'
                  : 'Deja tu entorno listo en menos de un minuto.'}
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
                Doctor
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('onboarding')}
                className={cx(
                  'rounded-full px-3 py-1 transition-colors',
                  activeTab === 'onboarding' ? 'bg-cta text-cta-text font-medium' : 'text-text-muted hover:text-text',
                )}
              >
                Guía
              </button>
            </div>
            <button
              type="button"
              onClick={closeDoctor}
              aria-label="Cerrar diagnóstico"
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
                Doctor solo está disponible cuando Nexo está conectado al orquestador local.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    {report ? (
                      <>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-gemini/40 px-2.5 py-0.5 text-gemini">
                          <CheckCircle2 size={12} /> {report.summary.ok} OK
                        </span>
                        {report.summary.warn > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/40 px-2.5 py-0.5 text-warning">
                            <AlertTriangle size={12} /> {report.summary.warn} {report.summary.warn === 1 ? 'aviso' : 'avisos'}
                          </span>
                        )}
                        {report.summary.error > 0 && (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-danger/40 px-2.5 py-0.5 text-danger">
                            <XCircle size={12} /> {report.summary.error} {report.summary.error === 1 ? 'error' : 'errores'}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-text-muted">Analizando entorno local…</span>
                    )}
                  </div>
                  <Pill className="h-8 text-xs" disabled={loading} onClick={runDoctor}>
                    <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
                    {loading ? 'Comprobando…' : 'Volver a comprobar'}
                  </Pill>
                </div>

                {loading && !report ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-text-muted">
                    <Loader2 size={16} className="animate-spin" />
                    Revisando CLIs, statusLine, SQLite y worktrees…
                  </div>
                ) : (
                  grouped.map((group) => (
                    <section key={group.category} className="rounded-[16px] border border-line bg-surface/60 p-3.5">
                      <h3 className="label-mono mb-2 px-1">{group.label}</h3>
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
                          return (
                            <li key={check.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-1">
                              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <Icon size={16} className={cx('mt-0.5 shrink-0', iconColor)} />
                                <div className="min-w-0">
                                  <p className="text-[13.5px] font-medium text-text">{check.title}</p>
                                  <p className="mt-0.5 text-xs text-text-muted">{check.detail}</p>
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
                                  {check.fixLabel ?? 'Reparar'}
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
                title="Conecta al menos un CLI de IA (Claude, Antigravity u OpenCode)"
                description="Nexo ejecuta tus suscripciones oficiales locales sin tocar tokens OAuth."
                actionLabel={aiReady ? 'Ver estado' : 'Revisar en Doctor'}
                onAction={() => setActiveTab('doctor')}
              />

              <OnboardingStep
                done={statusLineOk}
                step={2}
                title="Activa el monitor de cuota de Claude (statusLine)"
                description="Permite ver en tiempo real tus ventanas de 5 h y 7 d sin gastar tokens extra."
                actionLabel={statusLineCheck?.fixAction ? 'Instalar en 1 clic' : 'Comprobar en Doctor'}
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
                title={`Captura tareas desde cualquier app con ${formatShortcutBadge(quickShortcut)}`}
                description="Abre la mini-ventana flotante desde tu editor o navegador para crear tareas al vuelo."
                actionLabel={inTauri() ? 'Probar captura rápida' : 'Configurar en Ajustes'}
                onAction={() => {
                  if (inTauri()) {
                    void invoke('quick_capture_open').catch(() => undefined);
                  } else {
                    closeDoctor();
                    setSection('settings');
                  }
                }}
              />

              <OnboardingStep
                done={hasTasksOrFlows}
                step={4}
                title="Crea tu primera tarea o genera un flujo desde CLAUDE.md"
                description="Pega un enlace de Jira / GitHub Issues o deja que Nexo proponga un flujo a medida de tu repo."
                actionLabel="Generar flujo desde CLAUDE.md"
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
                  Puedes abrir esta guía o Doctor en cualquier momento con ⌘K o desde los puntos de CLI abajo a la izquierda.
                </span>
              </div>
            </div>
          )}
        </div>

        <footer className="flex items-center justify-between border-t border-line px-5 py-3 text-xs text-text-muted">
          <span className="truncate font-mono text-[11px]">{report?.repoPath ?? ''}</span>
          <Pill className="h-8 text-xs" onClick={closeDoctor}>
            Cerrar
          </Pill>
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
        done ? 'border-gemini/30 bg-surface/50' : 'border-line bg-surface',
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span
          className={cx(
            'grid h-7 w-7 shrink-0 place-items-center rounded-full font-mono text-xs font-medium',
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
