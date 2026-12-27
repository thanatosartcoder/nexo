import { useEffect, useState, type CSSProperties } from 'react';
import { isNamespaceLoaded, loadNamespace, useT } from '../../i18n';
import { pickAndAddRepo } from '../../state/core';
import { CHECKLIST, type ChecklistItem } from '../../state/checklist';
import { useHub } from '../../state/store';
import { useMascotEnabled } from './useMascot';

const R = 18;
const CIRC = 2 * Math.PI * R;
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10 };

/** Lumi's «Primeros pasos»: six things checked off by really doing them, each pending one a shortcut to where it is done. */
export function ChecklistSection({ onClose }: { onClose: () => void }) {
  const t = useT();
  const enabled = useMascotEnabled();
  const done = useHub((s) => s.checklist.done);
  const dismissed = useHub((s) => s.checklist.dismissed);
  const [ready, setReady] = useState(() => isNamespaceLoaded('checklist'));
  useEffect(() => {
    if (ready) return;
    let live = true;
    // On failure show the keys rather than no section.
    const ok = () => live && setReady(true);
    loadNamespace('checklist').then(ok, ok);
    return () => {
      live = false;
    };
  }, [ready]);
  if (!enabled || dismissed || !ready) return null;

  const st = useHub.getState;
  const go: Record<ChecklistItem, () => void> = {
    ai: () => st().openSettings('providers'),
    repo: () => void pickAndAddRepo(st().send),
    task: () => {
      st().setSection('tasks');
      setTimeout(() => document.getElementById('new-task')?.focus(), 20);
    },
    merge: () => st().setSection('tasks'),
    flow: () => st().setSection('workflows'),
    rule: () => {
      st().setSection('context');
      st().setContextTab('rules');
    },
  };
  const n = done.length;
  const all = n >= CHECKLIST.length;

  return (
    <div style={{ padding: '8px 8px 4px' }}>
      <div style={ROW}>
        <svg width="44" height="44" viewBox="0 0 44 44" role="progressbar" aria-valuenow={n} aria-valuemin={0} aria-valuemax={CHECKLIST.length} aria-label={t('checklist.progress', { n })}>
          <circle cx="22" cy="22" r={R} fill="none" strokeWidth="4" stroke="var(--color-line-strong)" />
          <circle
            cx="22"
            cy="22"
            r={R}
            fill="none"
            strokeWidth="4"
            stroke="var(--color-gemini)"
            strokeLinecap="round"
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC * (1 - n / CHECKLIST.length)}
            transform="rotate(-90 22 22)"
            style={{ transition: 'stroke-dashoffset .6s' }}
          />
          <text x="22" y="26" textAnchor="middle" fontSize="10.5" fill="var(--color-text)" fontFamily="var(--font-mono, monospace)">
            {`${n}/${CHECKLIST.length}`}
          </text>
        </svg>
        <div>
          <p className="label-mono">{t('checklist.tag')}</p>
          <p className="text-sm text-text">{t('checklist.title')}</p>
        </div>
      </div>
      <ul style={{ margin: '6px 0 0', padding: 0, listStyle: 'none' }}>
        {CHECKLIST.map((i) => {
          const isDone = done.includes(i);
          return (
            <li key={i} data-done={isDone} style={{ ...ROW, minHeight: 40 }}>
              <span
                aria-hidden
                style={{
                  width: 18,
                  height: 18,
                  flexShrink: 0,
                  borderRadius: 9,
                  textAlign: 'center',
                  fontSize: 11,
                  lineHeight: '18px',
                  border: '1px solid var(--color-line-strong)',
                  ...(isDone ? { background: 'var(--color-gemini)', borderColor: 'var(--color-gemini)', color: 'var(--color-cta-text)' } : null),
                }}
              >
                {isDone ? '\u2713' : ''}
              </span>
              <span style={{ flex: 1, minWidth: 0, opacity: isDone ? 0.6 : 1 }}>
                <span className="text-[13px] text-text-2" style={isDone ? { textDecoration: 'line-through' } : undefined}>
                  {t(`checklist.${i}.label`)}
                </span>
                <span className="text-[12px] text-text-muted" style={{ display: 'block' }}>
                  {t(`checklist.${i}.hint`)}
                </span>
              </span>
              {!isDone && (
                <button
                  type="button"
                  onClick={() => {
                    go[i]();
                    if (i !== 'repo') onClose();
                  }}
                  className="rounded-full px-3 text-[12.5px] text-cta hover:bg-glass-hover"
                  style={{ minHeight: 32 }}
                >
                  {t(`checklist.${i}.go`)} ›
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {all && (
        <div style={{ ...ROW, justifyContent: 'space-between', padding: '6px 0' }}>
          <p className="text-[13px] text-text">{t('checklist.done')}</p>
          <button type="button" onClick={() => st().dismissChecklist()} className="rounded-full px-3 text-[12.5px] text-cta hover:bg-glass-hover" style={{ minHeight: 32 }}>
            {t('checklist.hide')}
          </button>
        </div>
      )}
    </div>
  );
}
