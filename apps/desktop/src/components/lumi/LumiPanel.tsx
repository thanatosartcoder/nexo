import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Provider } from '@hub/shared';
import { providerColor } from '@hub/ui';
import { Lumi } from './Lumi';
import { ChecklistSection } from './ChecklistSection';
import { useLumiState } from './useLumiState';
import { useHub } from '../../state/store';
import { intlLocale, useT } from '../../i18n';
import { uiText } from '../../state/uiText';
import type { LumiCorner } from './lumiDock';
import type { LumiBubble } from '../../state/lumiBubbles';

/** Same window as the undo toast (Toasts.tsx LIFETIME.undo). */
export const LUMI_UNDO_MS = 8000;

const SWITCH_KEYS = new Set(['lumi.bubble.switched', 'lumi.bubble.switchedPlain']);
const isSwitch = (b: LumiBubble): boolean => typeof b.text === 'object' && !Array.isArray(b.text) && 'key' in b.text && SWITCH_KEYS.has(b.text.key);

/** The bubble whose switch the panel may still undo: the newest switch, within the undo window and not undone yet. */
export function undoable(history: LumiBubble[], undone: string[], now: number): { id: number; taskId: string } | undefined {
  const b = history.find(isSwitch);
  if (!b || b.target?.type !== 'task' || now - b.at >= LUMI_UNDO_MS || undone.includes(b.target.taskId)) return undefined;
  return { id: b.id, taskId: b.target.taskId };
}

/** Corner order of «Mover a otra esquina». */
const NEXT_CORNER: Record<LumiCorner, LumiCorner> = { br: 'bl', bl: 'tl', tl: 'tr', tr: 'br' };

const PANEL_W = 320;
const PANEL_GAP = 8;
const PANEL_MARGIN = 16;
const PANEL_MIN_H = 120;

export type PanelRect = { top: number; bottom: number; left: number; right: number };

/** Which side of the anchor has more room, and how tall the panel may be there (never past the window edge). */
export function panelPlacement(rect: Pick<PanelRect, 'top' | 'bottom'>, vh: number, pref: 'up' | 'down' = 'down'): { dir: 'up' | 'down'; maxH: number } {
  const above = rect.top;
  const below = vh - rect.bottom;
  const dir = above === below ? pref : above > below ? 'up' : 'down';
  const room = (dir === 'up' ? above : below) - PANEL_GAP - PANEL_MARGIN;
  return { dir, maxH: Math.max(PANEL_MIN_H, Math.round(room)) };
}

/** Px to nudge the panel along its alignment edge so it stays PANEL_MARGIN inside the window horizontally. */
export function panelShift(rect: Pick<PanelRect, 'left' | 'right'>, vw: number, align: 'left' | 'right'): number {
  const w = Math.min(PANEL_W, vw - 2 * PANEL_MARGIN);
  const left = align === 'left' ? rect.left : rect.right - w;
  const min = PANEL_MARGIN;
  const max = vw - PANEL_MARGIN - w;
  return Math.round(Math.min(Math.max(left, min), Math.max(min, max)) - left);
}

/** Status popover: running tasks, top quota per provider and the latest Lumi bubbles. */
export function LumiPanel({
  onClose,
  anchor,
  placement = 'down',
  align = 'left',
}: {
  onClose: () => void;
  anchor?: RefObject<HTMLElement | null>;
  /** 'up' opens above the anchor (Lumi in a bottom corner), 'down' below it. */
  placement?: 'up' | 'down';
  /** Edge of the anchor the panel lines up with. */
  align?: 'left' | 'right';
}) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const { mood, agents, label } = useLumiState();
  const tasks = useHub((s) => s.tasks);
  const quotas = useHub((s) => s.quotas);
  const history = useHub((s) => s.lumiHistory);
  const undone = useHub((s) => s.lumiUndone);
  // Read once when the panel opens: a stale Undo disappears on reopen, no live timer needed.
  const [openedAt] = useState(Date.now);
  const openTask = useHub((s) => s.openTask);
  const send = useHub((s) => s.send);
  const lumiOpenTarget = useHub((s) => s.lumiOpenTarget);
  const running = useMemo(() => tasks.filter((x) => x.status === 'running'), [tasks]);
  const bars = useMemo(() => {
    const top = new Map<Provider, number>();
    for (const q of quotas) if (q.model === '*' && !q.stale) top.set(q.provider, Math.max(top.get(q.provider) ?? 0, q.usedPct));
    return [...top.entries()];
  }, [quotas]);
  const dock = useHub((s) => s.lumiDock);
  const setLumiDock = useHub((s) => s.setLumiDock);
  const undo = useMemo(() => undoable(history, undone, openedAt), [history, undone, openedAt]);

  // Measure Lumi's real on-screen rect (lift included) and pick the roomier side; re-measure on resize and when her lift settles.
  const [fit, setFit] = useState<{ dir: 'up' | 'down'; maxH: number; shift: number } | undefined>();
  useLayoutEffect(() => {
    const el = anchor?.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = { ...panelPlacement(r, window.innerHeight, placement), shift: panelShift(r, window.innerWidth, align) };
      setFit((f) => (f && f.dir === next.dir && f.maxH === next.maxH && f.shift === next.shift ? f : next));
    };
    measure();
    window.addEventListener('resize', measure);
    el.addEventListener('transitionend', measure);
    return () => {
      window.removeEventListener('resize', measure);
      el.removeEventListener('transitionend', measure);
    };
  }, [anchor, placement, align]);
  const dir = fit?.dir ?? placement;

  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !anchor?.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose, anchor]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={t('lumi.panel.title')}
      style={{
        [dir === 'up' ? 'bottom' : 'top']: 'calc(100% + 8px)',
        [align]: align === 'left' ? (fit?.shift ?? 0) : -(fit?.shift ?? 0),
        maxHeight: fit ? fit.maxH : '70vh',
        maxWidth: 'calc(100vw - 32px)',
      }}
      className="absolute z-40 w-80 overflow-y-auto rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
    >
      <div className="flex items-center gap-2 px-2 py-1">
        <Lumi size="md" mood={mood} agents={agents} label={label} />
        <p className="text-sm text-text">{label}</p>
      </div>
      <button
        type="button"
        onClick={() => {
          setLumiDock({ ...dock, corner: NEXT_CORNER[dock.corner] });
          onClose();
        }}
        className="flex h-9 w-full items-center rounded-[10px] px-3 text-left text-[13px] text-text-2 hover:bg-glass-hover"
      >
        {t('lumi.dock.move')}
      </button>
      <ChecklistSection onClose={onClose} />
      <p className="label-mono px-2 pt-2">{t('lumi.panel.running')}</p>
      {running.length === 0 && <p className="px-2 py-1 text-[13px] text-text-muted">{t('lumi.panel.none')}</p>}
      {running.map((x) => (
        <button
          key={x.id}
          type="button"
          onClick={() => {
            openTask(x.id);
            onClose();
          }}
          className="flex h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-text-2 hover:bg-glass-hover"
        >
          <span className="shrink-0 rounded-full" style={{ width: 8, height: 8, background: providerColor[x.model.provider] }} />
          <span className="min-w-0 flex-1 truncate">{x.title}</span>
          <span className="text-[12px] text-text-muted">{x.model.label}</span>
        </button>
      ))}
      {bars.length > 0 && <p className="label-mono px-2 pt-2">{t('lumi.panel.quotas')}</p>}
      {bars.map(([p, pct]) => (
        <div key={p} className="px-3 py-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-raised" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: providerColor[p] }} />
          </div>
        </div>
      ))}
      <p className="label-mono px-2 pt-2">{t('lumi.panel.history')}</p>
      {history.length === 0 && <p className="px-2 py-1 text-[13px] text-text-muted">{t('lumi.panel.none')}</p>}
      {history.map((b) => {
        const taskId = b.id === undo?.id ? undo.taskId : undefined;
        return (
          <div key={b.id} className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                lumiOpenTarget(b);
                onClose();
              }}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] px-3 text-left text-[13px] text-text-2 hover:bg-glass-hover"
            >
              <span className="shrink-0 font-mono text-[12px] text-text-muted">{new Date(b.at).toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit' })}</span>
              <span className="min-w-0 flex-1">{uiText(b.text)}</span>
            </button>
            {taskId && (
              <button type="button" onClick={() => send({ c: 'switch.undo', taskId })} className="h-9 rounded-full px-3 text-[12.5px] text-cta hover:bg-glass-hover">
                {t('common.undo')}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
