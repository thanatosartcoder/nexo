import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { useHub } from '../state/store';
import { Pill, ProviderBadge } from './primitives';
import { describeMsg, useT } from '../i18n';

/**
 * Subscription switch warning (SPEC §7.4 / §12.3): origin badge shrinks and dims,
 * three particles travel, the destination pops, and a 6 s bar drains. The core
 * switches on its own when the countdown ends.
 */
export function SwitchNotice() {
  const t = useT();
  const proposal = useHub((s) => s.proposal);
  const send = useHub((s) => s.send);
  const tasks = useHub((s) => s.tasks);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!proposal) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((proposal.autoAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [proposal]);

  if (!proposal) return null;
  const task = tasks.find((x) => x.id === proposal.taskId);
  const totalMs = Math.max(0, proposal.autoAt - Date.now());

  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-50 flex justify-center">
      <div
        role="alertdialog"
        aria-labelledby="switch-title"
        aria-describedby="switch-desc"
        className="glass pointer-events-auto w-[520px] overflow-hidden rounded-[var(--radius-canvas)] !bg-[rgb(36_27_21/0.85)]"
      >
        <div className="flex items-center gap-5 p-5">
          <div className="relative flex w-[132px] shrink-0 items-center justify-between">
            <span className="animate-[shrink-fade_900ms_ease-out_forwards]">
              <ProviderBadge provider={proposal.from.provider} size={40} />
            </span>
            <span className="absolute left-10 top-1/2 -translate-y-1/2" aria-hidden>
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="absolute h-1.5 w-1.5 rounded-full bg-cta opacity-0"
                  style={{
                    ['--dist' as string]: '44px',
                    animation: `travel 900ms ease-in-out ${200 + i * 150}ms 2 both`,
                  }}
                />
              ))}
            </span>
            <span className="animate-[pop_500ms_cubic-bezier(.2,.9,.3,1.3)_900ms_both]">
              <ProviderBadge provider={proposal.to.provider} size={40} />
            </span>
          </div>
          <div className="min-w-0">
            <p className="label-mono">{t('switchNotice.title', { left })}</p>
            <h2 id="switch-title" className="mt-1 text-[15px] font-medium text-text">
              {describeMsg(proposal.reasonMsg, proposal.reason).replace(/\.+$/, '')}.
            </h2>
            <p id="switch-desc" className="mt-1 text-[13px] leading-relaxed text-text-2">
              {t('switchNotice.body', { task: task?.title ?? proposal.taskId, model: proposal.to.label })}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-5 pb-4">
          <Pill variant="cta" onClick={() => send({ c: 'switch.confirm', taskId: proposal.taskId })} autoFocus>
            {t('switchNotice.confirm')} <ArrowRight size={15} />
          </Pill>
          <Pill onClick={() => send({ c: 'switch.cancel', taskId: proposal.taskId })}>{t('switchNotice.stay')}</Pill>
        </div>
        <div className="h-1 bg-line">
          <div
            key={proposal.autoAt}
            className="h-full origin-left bg-warning"
            style={{ animation: `drain ${totalMs}ms linear forwards` }}
          />
        </div>
      </div>
    </div>
  );
}
