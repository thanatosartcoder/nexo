import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '../../i18n';
import { inTauri } from '../../state/core';
import { useHub } from '../../state/store';
import { COUNT_MS, cityBars, countAt, reducedMotion, sceneLead } from './sceneTiming';

/** Counters that climb to their targets on requestAnimationFrame for COUNT_MS, then stop (at once with reduced motion). */
function useCountUp(targets: readonly number[]): number[] {
  const key = targets.join(',');
  const [reduced] = useState(reducedMotion);
  // The spark only has to be waited for on the first start, not on every data change.
  const started = useRef(false);
  const [vals, setVals] = useState<number[]>(() => targets.map((n) => (reduced ? n : 0)));
  useEffect(() => {
    const goal = key ? key.split(',').map(Number) : [];
    if (reduced || typeof requestAnimationFrame !== 'function') {
      setVals(goal);
      return;
    }
    let raf = 0;
    let t0: number | undefined;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const tick = (now: number) => {
      t0 ??= now;
      const elapsed = now - t0;
      setVals(goal.map((n) => countAt(n, elapsed)));
      if (elapsed < COUNT_MS) raf = requestAnimationFrame(tick);
    };
    // One-shot wait for the progress spark to arrive, cleared on unmount.
    wait = setTimeout(() => {
      raf = requestAnimationFrame(tick);
    }, started.current ? 0 : sceneLead(false));
    started.current = true;
    return () => {
      if (wait) clearTimeout(wait);
      cancelAnimationFrame(raf);
    };
  }, [key, reduced]);
  return vals;
}

const CITY_H = 180;

/** Step 4: the repo's biggest modules rise as a mini city, with animated counters; or the folder picker (§12.2). */
export function MiniCity({ onPick }: { onPick?: () => void }) {
  const t = useT();
  const repos = useHub((s) => s.repos);
  const mode = useHub((s) => s.mode);
  const buildings = useHub((s) => s.buildings);
  const languages = useHub((s) => s.repoLanguages);
  const testCmd = useHub((s) => s.detectedTestCommand);
  const repo = repos.find((r) => r.active) ?? repos[0];
  const bars = useMemo(() => cityBars(buildings), [buildings]);
  const top = useMemo(() => (languages.length ? languages.reduce((m, x) => (x.pct > m.pct ? x : m)) : undefined), [languages]);
  const targets = useMemo(() => [buildings.length, Math.round(top?.pct ?? 0)], [buildings.length, top]);
  const [modules, pct] = useCountUp(targets);
  const [reduced] = useState(reducedMotion);
  const canPick = inTauri() && mode === 'live';

  if (!repo) {
    return (
      <div className="nx-wl-rise">
        <div className="label-mono">{t('welcome.repo.tag')}</div>
        <h2 id="welcome-title" className="nx-wl-t1">
          {t('welcome.repo.title')}
        </h2>
        <p className="nx-wl-sub">{t('welcome.repo.body')}</p>
        <div>
          <button type="button" className="nx-wl-pill" disabled={!canPick} onClick={onPick}>
            {t('welcome.repo.pick')}
          </button>
        </div>
      </div>
    );
  }

  const step = bars.length ? Math.min(30, 296 / bars.length) : 30;
  return (
    <div className="nx-wl-feat">
      <div className="nx-wl-vign" role="img" aria-label={t('welcome.repo.city', { name: repo.name })} style={{ flexBasis: 330 }}>
        <div className="nx-wl-street" style={{ position: 'absolute' }} />
        {bars.map((b, k) => (
          <div
            key={b.module}
            data-building={b.module}
            className="nx-wl-iso"
            style={{ left: 17 + k * step, width: step - 8, height: Math.round(24 + b.h * (CITY_H - 24)), animationDelay: `${b.delay + sceneLead(reduced)}ms` }}
          />
        ))}
      </div>
      <div className="nx-wl-ftext nx-wl-rise" style={{ alignItems: 'flex-start' }}>
        <div className="label-mono">{t('welcome.repo.tag')}</div>
        <h2 id="welcome-title" className="nx-wl-t1">
          {repo.name}
        </h2>
        <div style={{ display: 'flex', gap: 26, marginTop: 8 }}>
          <div className="nx-wl-stat">
            <b aria-hidden>{modules}</b>
            <span className="sr-only">{buildings.length}</span>
            <span className="label-mono">{t('welcome.repo.modules')}</span>
          </div>
          {top && (
            <div className="nx-wl-stat">
              <b aria-hidden>{`${pct}%`}</b>
              <span className="sr-only">{`${Math.round(top.pct)}%`}</span>
              <span className="label-mono">{top.name}</span>
            </div>
          )}
        </div>
        <div className="nx-wl-divider" style={{ margin: '6px 0' }} />
        <div className="nx-wl-row" style={{ justifyContent: 'flex-start', gap: 6 }}>
          <span className="nx-wl-pill" data-tests={Boolean(testCmd)}>
            <span aria-hidden className="nx-wl-dot" data-on={Boolean(testCmd)} />
            {testCmd ? t('welcome.repo.tests', { cmd: testCmd }) : t('welcome.repo.noTests')}
          </span>
          <button type="button" className="nx-wl-pill" disabled={!canPick} onClick={onPick}>
            {t('welcome.repo.change')}
          </button>
        </div>
      </div>
    </div>
  );
}
