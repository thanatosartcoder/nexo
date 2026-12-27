import { Component, lazy, Suspense, useMemo, type ReactNode } from 'react';
import type { LocalModelFit, MachineInfo } from '@hub/shared';
import { useT } from '../i18n';
import { diskBar, fitBar, fitClass, ramBar } from '../state/machineVisual';
import type { ScreenMenu } from '../state/machineScreen';
import { cx } from './primitives';

// three and @react-three/* live in the lazy vendor-three chunk; never import them from here.
const MachineModel3D = lazy(() => import('./MachineModel3D'));

/** True when a WebGL context can be created; otherwise the 3D view falls back to text. */
function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') ?? c.getContext('webgl');
    // Give the probe context back right away: browsers cap live WebGL contexts.
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}

/** Shows `fallback` when the lazy import or the WebGL scene throws. */
export class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error) {
    console.warn('Machine 3D view unavailable:', error.message);
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Track plus filled part; widths are inline styles so no CSS is added. */
function Bar({ usedPct, children }: { usedPct: number; children?: ReactNode }) {
  return (
    <div aria-hidden className="relative mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface">
      <div className="absolute inset-y-0 left-0 bg-text-muted/40" style={{ width: `${usedPct}%` }} />
      {children}
    </div>
  );
}

/** The small coloured bar of a model card: estimated memory against total RAM, coloured by fit. */
export function ModelFitBar({ fit, totalRamGb }: { fit: LocalModelFit; totalRamGb: number }) {
  const b = fitBar(fit, totalRamGb);
  return (
    <div aria-hidden className="mt-2 h-1 w-full overflow-hidden rounded-full bg-surface">
      <div className={cx('h-full', b.className)} style={{ width: `${b.pct}%` }} />
    </div>
  );
}

/** 3D computer, RAM bar with a tick per model, and disk bar for "Your machine and models". */
export function MachineOverview({
  machine,
  fits,
  summary,
  menu,
  webglCheck = hasWebGL,
}: {
  machine: MachineInfo;
  fits: LocalModelFit[] | undefined;
  summary: string;
  /** Translated labels for the fake menu bar on the 3D screen. */
  menu?: ScreenMenu;
  /** WebGL detection; injectable for tests. */
  webglCheck?: () => boolean;
}) {
  const t = useT();
  const ram = useMemo(() => ramBar(machine, fits), [machine, fits]);
  const disk = diskBar(machine);
  const webgl = useMemo(webglCheck, [webglCheck]);
  const name = [machine.vendor, machine.model].filter(Boolean).join(' ') || machine.chip;
  // Stable across renders while the ids are the same, so the screen texture is not redrawn for nothing.
  const idsKey = (fits ?? []).filter((f) => !f.cloud).map((f) => f.id).join('\n');
  const modelIds = useMemo(() => (idsKey ? idsKey.split('\n') : undefined), [idsKey]);
  const textFallback = <p className="p-3 text-xs text-text-2">{summary}</p>;

  return (
    <div className="mt-3 grid items-center gap-4 sm:grid-cols-2">
      <div>
        <div className="relative overflow-hidden rounded-xl border border-line bg-bg-deep cursor-grab active:cursor-grabbing" style={{ height: 200 }}>
          {webgl ? (
            <ModelBoundary fallback={textFallback}>
              <Suspense fallback={textFallback}>
                <MachineModel3D machine={machine} label={t('settings.local.model3d', { name })} {...(menu ? { menu } : {})} {...(modelIds ? { modelIds } : {})} />
              </Suspense>
            </ModelBoundary>
          ) : (
            textFallback
          )}
        </div>
        {webgl && <p className="mt-1 text-[11px] text-text-muted">{t('settings.local.rotateHint')}</p>}
      </div>

      <div className="space-y-3">
        <p className="sr-only">{summary}</p>
        <div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-text-2">{t('settings.local.ramLabel')}</span>
            <span className="text-text-muted">{t('settings.local.ramUsed', { used: ram.usedGb, total: machine.totalRamGb })}</span>
          </div>
          <Bar usedPct={ram.usedPct}>
            {ram.ticks.map((k) => (
              <div key={k.id} className={cx('absolute inset-y-0 w-0.5', fitClass(k.fit))} style={{ left: `${Math.min(k.pct, 99.5)}%` }} />
            ))}
          </Bar>
          {ram.ticks.length > 0 && (
            <ul aria-label={t('settings.local.ramTicks')} className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-text-2">
              {ram.ticks.map((k) => (
                <li key={k.id} className="flex items-center gap-1">
                  <span aria-hidden className={cx('h-2 w-0.5', fitClass(k.fit))} />
                  <span className="font-mono">{k.id}</span>
                  <span className="text-text-muted">{`${k.needGb.toFixed(1)} GB`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        {disk && (
          <div>
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-text-2">{t('settings.local.diskLabel')}</span>
              <span className="text-text-muted">{t('settings.local.diskFree', { free: disk.freeGb, total: disk.totalGb })}</span>
            </div>
            <Bar usedPct={disk.usedPct} />
          </div>
        )}
      </div>
    </div>
  );
}
