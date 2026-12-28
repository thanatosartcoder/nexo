import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { starterActions } from './starterActions';
import { dockBox, sectionLift } from './lumiDock';
import { hasExploreBubble } from '../../state/lumiBubbles';

const focusNewTask = (): void => void setTimeout(() => document.getElementById('new-task')?.focus(), 20);

/** First-visit suggestions: three existing actions, one click each. Lazy: it only shows once per repo. */
export default function StarterCard() {
  const t = useT();
  const repo = useHub((s) => s.repoPath);
  const starterFor = useHub((s) => s.starterFor);
  const dismiss = useHub((s) => s.dismissStarter);
  const dock = useHub((s) => s.lumiDock);
  const mascot = useHub((s) => s.settings?.mascot !== false);
  // Only a drawer at its spot on the right takes Lumi's corner (not full screen, minimized or dragged away).
  const drawerOpen = useHub((s) => Boolean(s.openTaskId) && s.drawerAtRight);
  // "After the exploration": Lumi's bubbles come first, the card takes their place once they are gone.
  const exploring = useHub((s) => hasExploreBubble(s.lumiBubbles));
  const onPrs = useHub((s) => s.section === 'prs');
  const send = useHub((s) => s.send);
  const setSection = useHub((s) => s.setSection);
  if (!repo || starterFor !== repo || exploring) return null;

  // Same corner, margin and drawer offset as Lumi; one Lumi-height further in so it never covers her.
  const dk = mascot ? dock : { corner: 'br' as const, min: false };
  const box = dockBox(dk, drawerOpen);
  const lift = sectionLift(onPrs ? 'prs' : '', dk.corner, globalThis.innerHeight ?? 0);
  const place = { position: 'fixed', zIndex: 45, [box.edge]: box.edgeOffset + box.px + 8, [box.side]: box.sideOffset, width: 320, transform: lift ? `translateY(-${lift}px)` : undefined, transition: 'transform .5s ease-out' } as const;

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
    <div role="region" aria-label={t('starter.title')} style={place} className="rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]">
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
