import { Loader2 } from 'lucide-react';
import type { BrowserLoginView, HubCommand, WorkflowView } from '@hub/shared';
import { describeMsg, useT } from '../i18n';
import { flowHoldKey, useSendHold } from '../state/sendHold';
import { useHub } from '../state/store';
import { Pill } from './primitives';

/**
 * A browser step waiting for the person (Fase 27): they log in by hand and confirm; nothing else starts it.
 * The only sender of `workflow.browserReady`: no autofocus and no shortcut, so it can't be confirmed by accident.
 */
export function BrowserLoginCard({ wf, live }: { wf: WorkflowView & { browserLogin: BrowserLoginView }; live: boolean }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const { held, hold } = useSendHold(flowHoldKey(wf));
  const login = wf.browserLogin;
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };
  return (
    <section aria-label={t('tasks.browser.loginTitle')} className="mt-2.5 flex flex-col gap-2 text-[12.5px]">
      <p role="status" className="text-[13px] text-text">{login.opening ? t('tasks.browser.opening') : t('tasks.browser.loginTitle')}</p>
      <p className="text-text-2">{t('tasks.browser.loginHint')}</p>
      {login.url && <p className="truncate font-mono text-[11.5px] text-text-2" title={login.url}>{login.url}</p>}
      {login.fromRepo && <p className="text-[12px] text-warning">{t('tasks.browser.fromRepo')}</p>}
      {login.hints && <p className="whitespace-pre-wrap break-words rounded-[12px] border border-line px-3 py-2 text-text">{login.hints}</p>}
      {login.reason && <p className="break-words text-[12px] text-warning">{t('tasks.browser.lastTime', { reason: describeMsg(login.reasonMsg, login.reason) })}</p>}
      <p className="text-[12px] text-text-muted">{t('tasks.browser.blockedSites')}</p>
      <Pill variant="cta" className="text-[13px]" disabled={!live || held || login.opening} onClick={() => act({ c: 'workflow.browserReady', workflowRunId: wf.id! })}>
        {(held || login.opening) && <Loader2 size={13} className="animate-spin" />}
        {t('tasks.browser.ready')}
      </Pill>
      <div className="flex flex-wrap gap-2">
        <Pill className="flex-1 text-[13px]" disabled={!live || held || login.opening} onClick={() => act({ c: 'workflow.browserOpen', workflowRunId: wf.id! })}>
          {t('tasks.browser.reopen')}
        </Pill>
        <Pill className="text-[13px]" disabled={!live || held} onClick={() => act({ c: 'workflow.cancel', taskId: wf.taskId })}>
          {t('common.cancel')}
        </Pill>
      </div>
    </section>
  );
}
