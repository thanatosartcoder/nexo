import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { starterActions } from './starterActions';

const focusNewTask = (): void => void setTimeout(() => document.getElementById('new-task')?.focus(), 20);

/** First-visit suggestions: three existing actions, one click each. Lazy: it only shows once per repo. */
export default function StarterCard() {
  const t = useT();
  const repo = useHub((s) => s.repoPath);
  const starterFor = useHub((s) => s.starterFor);
  const dismiss = useHub((s) => s.dismissStarter);
  const dock = useHub((s) => s.lumiDock);
  const mascot = useHub((s) => s.settings?.mascot !== false);
  const send = useHub((s) => s.send);
  const setSection = useHub((s) => s.setSection);
  if (!repo || starterFor !== repo) return null;

  const bottom = !mascot || dock.corner[0] === 'b';
  const right = !mascot || dock.corner[1] === 'r';
  // Sits beside Lumi's corner, one Lumi-height further in.
  const place = { position: 'fixed', zIndex: 45, [bottom ? 'bottom' : 'top']: 96, [right ? 'right' : 'left']: 20, width: 320 } as const;

  const act = starterActions({
    send,
    focusNewTask,
    dismiss,
    isGenerating: () => useHub.getState().generating,
    setGenerating: (generating) => useHub.setState({ generating }),
    setSection,
  });
  const actions = [
    { key: 'task', go: act.firstTask },
    { key: 'flow', go: act.flow },
    { key: 'ticket', go: act.ticket },
  ] as const;
  const labels = {
    task: [t('starter.task'), t('starter.taskHint')],
    flow: [t('starter.flow'), t('starter.flowHint')],
    ticket: [t('starter.ticket'), t('starter.ticketHint')],
  } as const;

  return (
    <div role="dialog" aria-label={t('starter.title')} style={place} className="rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]">
      <div className="flex items-start justify-between gap-2 p-2">
        <p className="text-[13px] text-text">{t('starter.title')}</p>
        <button type="button" aria-label={t('starter.close')} onClick={dismiss} className="rounded-full text-[13px] text-text-2 hover:bg-glass-hover">
          <span aria-hidden>{'\u2715'}</span>
        </button>
      </div>
      {actions.map((a) => (
        <button key={a.key} type="button" onClick={a.go} className="flex w-full flex-col items-start gap-0.5 rounded-[var(--radius-card)] p-2 text-left hover:bg-glass-hover">
          <span className="text-[13px] text-text">{labels[a.key][0]}</span>
          <span className="text-[11px] text-text-2">{labels[a.key][1]}</span>
        </button>
      ))}
    </div>
  );
}
