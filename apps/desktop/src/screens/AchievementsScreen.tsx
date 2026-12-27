import { useMemo, useState } from 'react';
import { Award, Building2, Crown, Eye, Flame, Gift, Lock, Moon, Plane, RadioTower, ShieldCheck, Sparkles, Trees, Trophy } from 'lucide-react';
import { RANKS } from '@hub/gamification';
import type { AchievementView, CosmeticId, CosmeticView, WeeklyGoalView } from '@hub/shared';
import { color } from '@hub/ui';
import { Glass, Pill, Toggle, cx } from '../components/primitives';
import { EmptyState } from '../components/EmptyState';
import { useHub } from '../state/store';
import { fmt, useT } from '../i18n';
import {
  achievementDescription,
  achievementName,
  cosmeticDescription,
  cosmeticName,
  goalDescription,
  goalName,
  rankName,
  rankUnlocks,
  xpLabel,
} from '../state/gameLabels';

const COSMETIC_ICON: Record<CosmeticId, typeof Trophy> = {
  statue: Award,
  park: Trees,
  drone: Plane,
  watchtower: RadioTower,
  golden_helmet: ShieldCheck,
  night_mode: Moon,
  exclusive_template: Sparkles,
  crown: Crown,
};

type Filter = 'all' | 'unlocked' | 'progress';

function Bar({ value, max, tone = color.gold }: { value: number; max: number; tone?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-[rgb(255_236_214/0.08)]" aria-hidden>
      <div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${pct}%`, background: tone }} />
    </div>
  );
}

function PlayerCard() {
  const t = useT();
  const p = useHub((s) => s.game.player);
  const rank = RANKS.find((r) => r.id === p.rank) ?? RANKS[0]!;
  const next = RANKS.find((r) => r.fromLevel > p.level);
  const size = p.levelSize ?? 500;
  const into = p.levelXp ?? p.xp % size;
  return (
    <Glass className="flex items-center gap-6 p-6">
      <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full border-2 border-gold/60">
        <div className="text-center">
          <p className="font-mono text-3xl text-gold">{p.level}</p>
          <p className="label-mono -mt-0.5">{t('achievements.level')}</p>
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-3">
          <h2 className="text-2xl font-light text-text">{rankName(rank.id, rank.name)}</h2>
          <span className="text-sm text-text-muted">{rankUnlocks(rank.id, rank.unlocks)}</span>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <div className="flex-1">
            <Bar value={into} max={size} />
          </div>
          <span className="font-mono text-xs text-text-2">
            {into} / {size} XP
          </span>
        </div>
        <p className="mt-2 text-xs text-text-muted">
          {t('achievements.xpTotal', { xp: p.xp })}
          {next
            ? ` · ${t('achievements.nextRank', { name: rankName(next.id, next.name), level: next.fromLevel, unlocks: rankUnlocks(next.id, next.unlocks).toLowerCase() })}`
            : ` · ${t('achievements.maxRank')}`}
        </p>
      </div>
      <div className="shrink-0 text-center">
        <Flame size={22} className={cx('mx-auto', p.streakDays ? 'text-warning' : 'text-text-muted')} />
        <p className="mt-1 font-mono text-xl text-text">{p.streakDays}</p>
        <p className="label-mono">{t('achievements.streak', { n: p.streakDays })}</p>
      </div>
    </Glass>
  );
}

function GoalRow({ goal }: { goal: WeeklyGoalView }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const unit = goal.unit ?? '';
  return (
    <li className="flex items-center gap-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-[14px] text-text">
          {/* i18n-ignore XP is the same in both languages */}
          {goalName(goal.id, goal.name)} <span className="font-mono text-xs text-gold">+{goal.xp} XP</span>
        </p>
        <p className="mt-0.5 text-xs text-text-muted">{goalDescription(goal.id, goal.description)}</p>
        <div className="mt-2 flex items-center gap-3">
          <div className="flex-1">
            {/* Quota goals show the use against 100 %; past the target the bar turns red. */}
            <Bar
              value={goal.progress}
              max={goal.lowerIsBetter ? 100 : goal.target}
              tone={goal.lowerIsBetter && goal.progress >= goal.target ? color.danger : color.gemini}
            />
          </div>
          <span className="w-32 text-right font-mono text-[11px] text-text-2">
            {goal.lowerIsBetter ? t('achievements.goalMeta', { progress: goal.progress, unit, target: goal.target }) : `${goal.progress} / ${goal.target}`}
          </span>
        </div>
      </div>
      {goal.claimedAt ? (
        <span className="label-mono w-36 text-center !text-gemini">{t('achievements.claimed')}</span>
      ) : goal.done ? (
        <Pill variant="gold" className="w-36" onClick={() => send({ c: 'game.claim', goalId: goal.id, week: goal.week })}>
          <Gift size={16} /> {t('achievements.claim')}
        </Pill>
      ) : (
        <span className="label-mono w-36 text-center">{t('achievements.inProgress')}</span>
      )}
    </li>
  );
}

function AchievementCard({ a, active, onClick }: { a: AchievementView; active: boolean; onClick: () => void }) {
  useT();
  const Icon = COSMETIC_ICON[a.cosmetic] ?? Trophy;
  const unlocked = !!a.unlockedAt;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cx(
        'glass flex min-h-[132px] flex-col items-start gap-2 rounded-[var(--radius-card)] p-4 text-left transition-colors hover:bg-glass-hover',
        active && 'ring-1 ring-cta/60',
      )}
    >
      <span
        className={cx('grid h-10 w-10 place-items-center rounded-[12px]', unlocked ? 'bg-gold/15 text-gold' : 'bg-surface-raised text-text-muted')}
      >
        {unlocked ? <Icon size={20} /> : <Lock size={18} />}
      </span>
      <p className={cx('text-[14px]', unlocked ? 'text-text' : 'text-text-2')}>{achievementName(a.id, a.name)}</p>
      <div className="mt-auto w-full">
        <Bar value={a.progress} max={a.target} tone={unlocked ? color.gold : 'var(--color-text-2)'} />
        <p className="mt-1 font-mono text-[11px] text-text-muted">
          {a.progress} / {a.target}
        </p>
      </div>
    </button>
  );
}

function Detail({ a, cosmetic }: { a: AchievementView; cosmetic?: CosmeticView }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const Icon = COSMETIC_ICON[a.cosmetic] ?? Trophy;
  return (
    <Glass className="p-5">
      <p className="label-mono">{t('achievements.badge')}</p>
      <h3 className="mt-1 text-xl font-light text-text">{achievementName(a.id, a.name)}</h3>
      <p className="mt-1 text-sm text-text-2">{achievementDescription(a.id, a.description)}</p>
      <p className="mt-2 text-xs text-text-muted">
        {a.unlockedAt ? t('achievements.unlockedOn', { date: fmt.date(a.unlockedAt) }) : t('achievements.progressOf', { progress: a.progress, target: a.target })}
      </p>
      {cosmetic && (
        <div className="mt-5 border-t border-line pt-4">
          <p className="label-mono">{t('achievements.reward')}</p>
          <div className="mt-2 flex items-center gap-3">
            <span className={cx('grid h-10 w-10 place-items-center rounded-[12px]', cosmetic.unlocked ? 'bg-gold/15 text-gold' : 'bg-surface-raised text-text-muted')}>
              <Icon size={20} />
            </span>
            <div>
              <p className="text-sm text-text">{cosmeticName(cosmetic.id, cosmetic.name)}</p>
              <p className="text-xs text-text-muted">{cosmeticDescription(cosmetic.id, cosmetic.description)}</p>
            </div>
          </div>
          {cosmetic.unlocked ? (
            <div className="mt-3">
              <Toggle label={t('achievements.equipped')} checked={cosmetic.equipped} onChange={(v) => send({ c: 'cosmetic.equip', id: cosmetic.id, equipped: v })} />
            </div>
          ) : (
            <p className="mt-3 text-xs text-text-muted">{t('achievements.unlocksWith')}</p>
          )}
        </div>
      )}
    </Glass>
  );
}

export function AchievementsScreen() {
  const t = useT();
  const game = useHub((s) => s.game);
  const mode = useHub((s) => s.mode);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, setSelected] = useState<string>();
  const list = useMemo(
    () =>
      game.achievements.filter((a) => (filter === 'unlocked' ? !!a.unlockedAt : filter === 'progress' ? !a.unlockedAt : true)),
    [game.achievements, filter],
  );
  const current = game.achievements.find((a) => a.id === selected) ?? game.achievements.find((a) => a.unlockedAt) ?? game.achievements[0];
  const unlockedCount = game.achievements.filter((a) => a.unlockedAt).length;

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-4 pb-8">
        <div className="flex items-baseline justify-between px-1">
          <h1 className="text-3xl font-light tracking-tight text-text">{t('achievements.title')}</h1>
          <p className="text-xs text-text-muted">
            {t('achievements.subtitle')}
          </p>
        </div>
        {mode === 'simulated' && <p className="px-1 text-xs text-warning">{t('achievements.simulated')}</p>}

        <PlayerCard />

        <div className="grid grid-cols-[1fr_320px] gap-4">
          <Glass className="p-5">
            <div className="flex items-baseline justify-between">
              <h2 className="text-lg font-light text-text">{t('achievements.weekGoals')}</h2>
              <span className="label-mono">{game.goals.at(-1)?.week}</span>
            </div>
            <ul className="mt-1 divide-y divide-line">
              {game.goals.map((g) => (
                <GoalRow key={`${g.id}:${g.week}`} goal={g} />
              ))}
            </ul>
          </Glass>
          <Glass className="p-5">
            <h2 className="text-lg font-light text-text">{t('achievements.recentXp')}</h2>
            {game.recent.length ? (
              <ul className="mt-2 space-y-2">
                {game.recent.slice(0, 7).map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-[13px]">
                    <span className="min-w-0 truncate text-text-2">
                      {xpLabel(r.kind, r.label ?? '')}
                      {r.module && <span className="text-text-muted"> · {r.module}</span>}
                    </span>
                    <span className="font-mono text-gold">+{r.amount}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-text-muted">{t('achievements.recentEmpty')}</p>
            )}
          </Glass>
        </div>

        <div className="flex items-center justify-between px-1 pt-2">
          <h2 className="flex items-center gap-2 text-lg font-light text-text">
            <Building2 size={18} className="text-text-muted" /> {t('achievements.heading')} <span className="font-mono text-sm text-text-muted">{unlockedCount}/{game.achievements.length}</span>
          </h2>
          <div className="flex gap-1" role="group" aria-label={t('achievements.filterAria')}>
            {(
              [
                ['all', 'achievements.filterAll'],
                ['unlocked', 'achievements.filterUnlocked'],
                ['progress', 'achievements.filterProgress'],
              ] as const
            ).map(([id, label]) => (
              <Pill key={id} aria-pressed={filter === id} variant={filter === id ? 'cta' : 'glass'} className="h-10 text-[13px]" onClick={() => setFilter(id)}>
                {t(label)}
              </Pill>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-[1fr_320px] items-start gap-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {list.map((a) => (
              <AchievementCard key={a.id} a={a} active={current?.id === a.id} onClick={() => setSelected(a.id)} />
            ))}
            {!list.length &&
              (unlockedCount === 0 ? (
                <div className="col-span-full">
                  <EmptyState pose="trophy" title={t('empty.achievements')} />
                </div>
              ) : (
                <p className="col-span-full py-6 text-center text-sm text-text-muted">{t('achievements.empty')}</p>
              ))}
          </div>
          {current && <Detail a={current} cosmetic={game.cosmetics.find((c) => c.id === current.cosmetic)} />}
        </div>
        <p className="flex items-center gap-1.5 px-1 text-xs text-text-muted">
          <Eye size={13} /> {t('achievements.mapNote')}
        </p>
      </div>
    </div>
  );
}
