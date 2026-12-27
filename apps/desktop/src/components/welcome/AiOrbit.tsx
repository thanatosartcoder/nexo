import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import type { Provider } from '@hub/shared';
import { providerColor } from '@hub/ui';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { KNOWN_CLIS, readyProviders } from './welcomeLogic';
import { PRESETS, presetOf, priorityPreset } from './priorityPreset';
import { reducedMotion, revealDelays } from './sceneTiming';

/** Where each provider's pill sits around Lumi (mockup layout). */
const SPOTS: Record<Provider, CSSProperties> = {
  claude: { left: '4%', top: '14%' },
  gemini: { right: '4%', top: '10%' },
  opencode: { left: '2%', top: '68%' },
  local: { right: '2%', top: '62%' },
} as Record<Provider, CSSProperties>;

interface Item {
  provider: Provider;
  name: string;
  ready: boolean;
  /** What a missing one needs: install, sign in, or (the local AI) set up. */
  need?: 'install' | 'signIn' | 'setUp';
}

/**
 * Step 3: Lumi on her halo with the AIs around her. Ready ones appear first, one every ORBIT_GAP_MS, and each lights
 * a tentacle in its colour as it appears; missing ones get a dashed pill with their action. Below, the priority preset.
 * Reduced motion shows everything at once.
 */
export function AiOrbit({ lumi, onConnect, onSetUpLocal }: { lumi?: (agents: Provider[]) => ReactNode; onConnect?: () => void; onSetUpLocal?: () => void }) {
  const t = useT();
  const cliTools = useHub((s) => s.cliTools);
  const localConfigured = useHub((s) => Boolean(s.settings?.local?.baseUrl));
  const table = useHub((s) => s.settings?.table);
  const send = useHub((s) => s.send);

  const ready = useMemo(() => readyProviders(cliTools, localConfigured), [cliTools, localConfigured]);
  const items = useMemo<Item[]>(() => {
    const all: Item[] = KNOWN_CLIS.map((k) => {
      const c = cliTools.find((x) => x.id === k.id);
      const on = ready.includes(k.provider);
      return { provider: k.provider, name: c?.label ?? k.id, ready: on, ...(on ? {} : { need: c?.installed ? 'signIn' : 'install' }) } as Item;
    });
    all.push({ provider: 'local', name: t('welcome.ais.local'), ready: localConfigured, ...(localConfigured ? {} : { need: 'setUp' as const }) });
    return [...all.filter((x) => x.ready), ...all.filter((x) => !x.ready)];
  }, [cliTools, ready, localConfigured, t]);

  const [reduced] = useState(reducedMotion);
  const [shown, setShown] = useState(() => (reduced ? Number.POSITIVE_INFINITY : 0));
  useEffect(() => {
    if (reduced) return;
    const timers = revealDelays(items.length).map((ms, i) => setTimeout(() => setShown((s) => Math.max(s, i + 1)), ms));
    return () => timers.forEach(clearTimeout);
  }, [items.length, reduced]);

  const lit = useMemo(() => items.slice(0, shown).filter((x) => x.ready).map((x) => x.provider), [items, shown]);
  const presets = useMemo(() => PRESETS.map((k) => ({ k, table: priorityPreset(k, ready, table) })), [ready, table]);
  const pressed = useMemo(() => presetOf(table, ready), [table, ready]);
  const canPreset = presets.every((p) => p.table !== null);

  return (
    <>
      <div className="nx-wl-rise">
        <div className="label-mono">{t('welcome.ais.tag')}</div>
        <h2 id="welcome-title" className="nx-wl-t1">
          {t('welcome.ais.title')}
        </h2>
        <p className="nx-wl-sub">{ready.length ? t('welcome.ais.body') : t('welcome.ais.none')}</p>
      </div>
      <div className="nx-wl-orbit">
        <div className="nx-wl-hero">
          <div aria-hidden className="nx-wl-halo" />
          <div className="nx-wl-float" style={{ position: 'relative' }}>
            {lumi?.(lit)}
          </div>
        </div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {items.map((x, i) => {
            const on = i < shown;
            const label = x.ready ? t('welcome.ais.ready', { name: x.name }) : t(`welcome.ais.${x.need!}`, { name: x.name });
            const dot = <span aria-hidden className="nx-wl-dot" style={x.ready && on ? { background: providerColor[x.provider] } : undefined} />;
            return (
              <li key={x.provider} data-in={on} aria-hidden={on ? undefined : true} className="nx-wl-ai" style={SPOTS[x.provider]}>
                {x.ready ? (
                  <span data-ready="true" className="nx-wl-pill">
                    {dot}
                    {label}
                  </span>
                ) : (
                  <button type="button" data-ready="false" tabIndex={on ? undefined : -1} className="nx-wl-pill" onClick={x.need === 'setUp' ? onSetUpLocal : onConnect}>
                    {dot}
                    {label}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {canPreset && (
        <div className="nx-wl-rise">
          <div className="label-mono">{t('welcome.ais.prio.label')}</div>
          <div role="group" aria-label={t('welcome.ais.prio.label')} className="nx-wl-row" style={{ gap: 6 }}>
            {presets.map(({ k, table: preset }) => (
              <button
                key={k}
                type="button"
                data-preset={k}
                aria-pressed={pressed === k}
                className="nx-wl-pill"
                onClick={() => preset && send({ c: 'settings.update', patch: { table: preset } })}
              >
                {t(`welcome.ais.prio.${k}`)}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
