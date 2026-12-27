import { useEffect, useState } from 'react';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { FEATURE_IDS, chipList, type FeatureId } from './welcomeLogic';
import { STORY_MS, nextStory, storyAuto } from './stories';
import { reducedMotion } from './sceneTiming';

const N = FEATURE_IDS.length;
/** Branch names and CLI initials are code, not prose: they read the same in every language. */
const BRANCHES = ['hub/login', 'hub/tests', 'hub/docs'] as const;
const NODES = [
  { label: 'CC', color: 'var(--color-claude)' },
  { label: 'AG', color: 'var(--color-gemini)' },
  { label: 'OC', color: 'var(--color-blueprint)' },
] as const;
const TICKET = 'JIRA-142';
const LANE_COLORS = ['var(--color-gemini)', 'var(--color-claude)', 'var(--color-blueprint)'] as const;
const CITY_HEIGHTS = [70, 120, 56, 150, 90, 64] as const;
const ORBIT_DOTS = [
  { left: 94, top: -6 },
  { right: -6, top: 94, background: 'var(--color-claude)' },
  { left: 94, bottom: -6, background: 'var(--color-gemini)' },
  { left: -6, top: 94, background: 'var(--color-blueprint)' },
] as const;
const FLOW_BOXES = ['plan', 'code', 'tests', 'review'] as const;

/** One small animated scene per feature (spec §13.2 step 2). Transform and opacity only. */
function Vignette({ id }: { id: FeatureId }) {
  const t = useT();
  if (id === 'city') {
    return (
      <div className="nx-wl-v" data-vignette={id}>
        <div className="nx-wl-street" />
        {CITY_HEIGHTS.map((h, k) => (
          <div key={k} className="nx-wl-iso" style={{ left: 34 + k * 40, height: h, animationDelay: `${k * 0.15}s` }} />
        ))}
        <div className="nx-wl-worker" />
      </div>
    );
  }
  if (id === 'worktrees') {
    return (
      <div className="nx-wl-v" data-vignette={id}>
        {BRANCHES.map((b, k) => (
          <div key={b} className="nx-wl-lane" style={{ top: 46 + k * 58 }}>
            <span className="label-mono">{b}</span>
            <b style={{ background: LANE_COLORS[k], animationDelay: `${k * 0.6}s` }} />
          </div>
        ))}
      </div>
    );
  }
  if (id === 'router') {
    return (
      <div className="nx-wl-v" data-vignette={id}>
        {NODES.map((n, k) => (
          <div key={n.label} className="nx-wl-node" style={{ left: 40 + k * 84, background: n.color }}>
            {n.label}
          </div>
        ))}
        <div className="nx-wl-baton" />
        <span className="label-mono nx-wl-cap" style={{ bottom: 46 }}>
          {t('welcome.stories.handoff')}
        </span>
      </div>
    );
  }
  if (id === 'context') {
    return (
      <div className="nx-wl-v" data-vignette={id}>
        <div className="nx-wl-ring">
          {ORBIT_DOTS.map((d, k) => (
            <i key={k} style={d} />
          ))}
        </div>
        <div className="nx-wl-core" />
        <span className="label-mono nx-wl-cap" style={{ bottom: 20 }}>
          {t('welcome.stories.context')}
        </span>
      </div>
    );
  }
  if (id === 'flows') {
    return (
      <div className="nx-wl-v" data-vignette={id}>
        {FLOW_BOXES.map((k, i) => (
          <div key={k} className="nx-wl-fbox" style={{ left: 16 + i * 66 }}>
            <i style={{ animationDelay: `${i * 0.9}s` }} />
            <span>{t(`welcome.stories.${k}`)}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="nx-wl-v" data-vignette={id}>
      <div className="nx-wl-ticket">
        <span className="label-mono">{TICKET}</span>
      </div>
      <span className="nx-wl-pill nx-wl-pop" style={{ right: 24, top: 100, animationDelay: '1.2s' }}>
        <span aria-hidden className="nx-wl-dot" data-on="true" />
        {t('welcome.stories.taskCreated')}
      </span>
      <span className="nx-wl-pill nx-wl-pop" style={{ right: 24, top: 150, animationDelay: '2s' }}>
        <span aria-hidden className="nx-wl-dot" style={{ background: 'var(--color-danger)' }} />
        {t('welcome.stories.ciFailed')}
      </span>
    </div>
  );
}

/**
 * Step 2: the features as stories. Each one auto-advances after STORY_MS while this step is mounted (the welcome
 * remounts each step, so leaving the step clears the timer); with reduced motion nothing advances on its own.
 * The scene's right half goes forward and its left half back, like the arrow keys.
 */
export function FeatureStories() {
  const t = useT();
  const [i, setI] = useState(0);
  const [reduced] = useState(reducedMotion);
  // Hover or focus inside the stories pauses them; any manual change ends the auto-advance for good.
  const [paused, setPaused] = useState(false);
  const [manual, setManual] = useState(false);
  const id = FEATURE_IDS[i]!;
  const auto = storyAuto({ i, n: N, paused, reduced, manual });
  const go = (dir: 1 | -1) => {
    setManual(true);
    setI((x) => nextStory(x, dir, N));
  };

  useEffect(() => {
    if (!auto) return;
    const timer = setTimeout(() => setI((x) => nextStory(x, 1, N)), STORY_MS);
    return () => clearTimeout(timer);
  }, [i, auto]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      // Not while typing in a field, nor with the command palette open on top.
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (useHub.getState().paletteOpen || el?.closest('input,textarea,[contenteditable]')) return;
      e.preventDefault();
      setManual(true);
      setI((x) => nextStory(x, e.key === 'ArrowRight' ? 1 : -1, N));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div
      className="nx-wl-rise"
      style={{ width: '100%', gap: 20 }}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPaused(false);
      }}
    >
      <h2 id="welcome-title" className="sr-only">
        {t('welcome.features.title')}
      </h2>
      <div className="nx-wl-stories" aria-hidden>
        {FEATURE_IDS.map((f, k) => (
          // The current segment remounts on each story so its fill animation starts over.
          <i key={k === i ? `cur-${i}` : f} data-s={k < i ? 'done' : k === i ? 'cur' : 'todo'}>
            <b style={paused || manual ? { animationPlayState: 'paused' } : undefined} />
          </i>
        ))}
      </div>
      <div className="nx-wl-feat">
        <div className="nx-wl-vign">
          <Vignette key={i} id={id} />
          <button type="button" className="nx-wl-half" style={{ left: 0 }} aria-label={t('welcome.stories.prev')} onClick={() => go(-1)} />
          <button type="button" className="nx-wl-half" style={{ right: 0 }} aria-label={t('welcome.stories.next')} onClick={() => go(1)} />
        </div>
        <div className="nx-wl-ftext">
          <span className="label-mono">{`0${i + 1} / 0${N}`}</span>
          <p className="nx-wl-t1" style={{ fontSize: 22 }} aria-live={auto ? 'off' : 'polite'}>
            <span key={i} className="nx-wl-swap" style={{ display: 'inline-flex' }}>
              {t(`welcome.features.${id}.title`)}
            </span>
          </p>
          <div key={i} className="nx-wl-swap">
            <p className="nx-wl-sub">{t(`welcome.features.${id}.body`)}</p>
            <span className="nx-wl-row" style={{ justifyContent: 'flex-start', gap: 6 }}>
              {chipList(t(`welcome.features.${id}.chips`)).map((c) => (
                <span key={c} className="nx-wl-pill" style={{ padding: '4px 10px', fontSize: 11 }}>
                  {c}
                </span>
              ))}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
