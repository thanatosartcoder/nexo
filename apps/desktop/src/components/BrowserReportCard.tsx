import { useState } from 'react';
import { ImageIcon } from 'lucide-react';
import type { BrowserCheck, BrowserReport } from '@hub/shared';
import { useT } from '../i18n';
import { useHub } from '../state/store';

const TONE = { pass: 'text-gemini', fail: 'text-danger', blocked: 'text-warning' } as const;
const LABEL = { pass: 'tasks.browser.pass', fail: 'tasks.browser.fail', blocked: 'tasks.browser.blocked' } as const;

function Check({ runId, check }: { runId: string; check: BrowserCheck }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const [open, setOpen] = useState(false);
  const file = check.screenshot;
  const shot = useHub((s) => (file ? s.browserShots[`${runId}/${file}`] : undefined));
  const toggle = () => {
    // Asked again after a failed read, so reopening retries.
    if (!open && file && !shot) send({ c: 'browser.shot', runId, file });
    setOpen(!open);
  };
  return (
    <li className="flex flex-col gap-0.5">
      <div className="flex items-center gap-2">
        <span className={`font-mono text-[11px] ${TONE[check.result]}`}>{t(LABEL[check.result])}</span>
        <span className="min-w-0 flex-1 break-words text-text">{check.criterion}</span>
        {file && (
          <button type="button" aria-expanded={open} aria-label={t('tasks.browser.shot', { criterion: check.criterion })} title={t('tasks.browser.shot', { criterion: check.criterion })} onClick={toggle} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
            <ImageIcon size={14} />
          </button>
        )}
      </div>
      {check.note && <p className="whitespace-pre-wrap break-words text-[12px] text-text-2">{check.note}</p>}
      {open && shot === null && <p className="text-[12px] text-text-muted">{t('tasks.browser.shotMissing')}</p>}
      {open && shot && <img src={`data:image/${/\.png$/i.test(file!) ? 'png' : 'jpeg'};base64,${shot}`} alt={check.criterion} className="w-full rounded-[12px] border border-line" />}
    </li>
  );
}

/** What the agent saw in the app, one line per acceptance criterion (Fase 27). `active`: its run has not ended. */
export function BrowserReportCard({ report, active }: { report: BrowserReport; active?: boolean }) {
  const t = useT();
  return (
    <section aria-label={t('tasks.browser.reportTitle')} className="flex flex-col gap-2 rounded-[16px] border border-line p-3.5 text-[12.5px]">
      <span className="label-mono">{t('tasks.browser.reportTitle')}</span>
      <p className="truncate font-mono text-[11.5px] text-text-muted" title={report.url}>{report.url}</p>
      {report.fromRepo && <p className="text-[12px] text-warning">{t('tasks.browser.fromRepo')}</p>}
      {report.checks.length === 0 ? (
        <p className="text-text-muted">{t(active ? 'tasks.browser.checking' : 'tasks.browser.noReport')}</p>
      ) : (
        <>
          {report.summary && <p className="whitespace-pre-wrap break-words text-text-2">{report.summary}</p>}
          <ul className="flex flex-col gap-2">
            {report.checks.map((c, i) => (
              <Check key={`${report.runId}/${i}`} runId={report.runId} check={c} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
