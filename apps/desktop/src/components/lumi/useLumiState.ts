import { useEffect, useMemo, useState } from 'react';
import type { Provider } from '@hub/shared';
import type { LumiMood } from './types';
import { useHub } from '../../state/store';
import { allChainsExhausted, lumiMood, tentacleAgents } from '../../state/lumi';
import { useT } from '../../i18n';

/** Mood, lit tentacles and aria label for Lumi, from stable store selectors. */
export function useLumiState(): { mood: LumiMood; agents: Provider[]; label: string } {
  const t = useT();
  const tasks = useHub((s) => s.tasks);
  const routePreview = useHub((s) => s.routePreview);
  const flash = useHub((s) => s.lumiFlash);
  const [now, setNow] = useState(() => Date.now());
  // One timeout at the end of the flash: the mood only changes then. No timer once it has passed.
  useEffect(() => {
    setNow(Date.now());
    if (!flash || flash.until <= Date.now()) return;
    const id = setTimeout(() => setNow(Date.now()), flash.until - Date.now() + 20);
    return () => clearTimeout(id);
  }, [flash]);
  const agents = useMemo(() => tentacleAgents(tasks), [tasks]);
  const exhausted = useMemo(() => allChainsExhausted(routePreview), [routePreview]);
  const mood = lumiMood({ running: agents.length, flash, exhausted, now });
  return { mood, agents, label: t(`lumi.aria.${mood}`, { n: agents.length }) };
}
