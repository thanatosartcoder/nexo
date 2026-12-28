import { useEffect } from 'react';
import { useHub, type Toast } from '../state/store';
import { Pill } from './primitives';
import { useT } from '../i18n';
import { uiText } from '../state/uiText';
import { useMascotEnabled } from './lumi/useMascot';
import { toastLift } from './lumi/lumiDock';

const LIFETIME: Record<Toast['kind'], number> = { xp: 1800, undo: 8000, info: 5000, warn: 8000, error: 8000 };

function ToastItem({ toast }: { toast: Toast }) {
  const dismiss = useHub((s) => s.dismissToast);
  const send = useHub((s) => s.send);
  const t = useT();
  useEffect(() => {
    const id = setTimeout(() => dismiss(toast.id), LIFETIME[toast.kind]);
    return () => clearTimeout(id);
  }, [toast, dismiss]);

  if (toast.kind === 'xp') {
    return (
      <div className="animate-[rise-fade_1800ms_ease-out_forwards] self-end font-mono text-2xl font-medium text-gold drop-shadow-[0_2px_12px_rgb(235_199_122/0.5)]">
        {uiText(toast.text)}
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid py-2.5 pl-4 pr-2.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
    >
      <p className={`max-w-[340px] text-[13px] ${toast.kind === 'error' ? 'text-danger' : toast.kind === 'warn' ? 'text-warning' : 'text-text-2'}`}>{uiText(toast.text)}</p>
      {toast.kind === 'undo' && toast.taskId && (
        <Pill
          variant="cta"
          className="h-9 text-[12.5px]"
          onClick={() => {
            send({ c: 'switch.undo', taskId: toast.taskId! });
            dismiss(toast.id);
          }}
        >
          {t('common.undo')}
        </Pill>
      )}
      {toast.actionLabel && toast.onAction && (
        <Pill
          variant="cta"
          className="h-9 text-[12.5px]"
          onClick={() => {
            toast.onAction?.();
            dismiss(toast.id);
          }}
        >
          {uiText(toast.actionLabel)}
        </Pill>
      )}
    </div>
  );
}

export function Toasts() {
  const toasts = useHub((s) => s.toasts);
  const mascot = useMascotEnabled();
  const dock = useHub((s) => s.lumiDock);
  // Only a drawer at its spot on the right takes Lumi's corner (not full screen, minimized or dragged away).
  const drawerOpen = useHub((s) => Boolean(s.openTaskId) && s.drawerAtRight);
  const cityVisible = useHub((s) => s.section === 'map' && s.mapView === 'city');
  const lifted = useHub((s) => s.section === 'prs');
  const bubble = useHub((s) => Boolean(s.lumiBubbles.current));
  // Lumi (or her bubble) floats in the bottom-right corner by default: lift the stack above them.
  const lift = toastLift({ mascot, dock, drawerOpen, cityVisible, bubble, lifted });
  return (
    <div aria-live="polite" style={lift ? { bottom: lift } : undefined} className="pointer-events-none fixed bottom-6 right-6 z-50 flex flex-col gap-2 [&>*]:pointer-events-auto">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
