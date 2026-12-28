import type { CSSProperties, ReactNode } from 'react';
import { Bot } from 'lucide-react';
import type { GhProfile } from '@hub/shared';
import { fmt, useT } from '../../i18n';
import { uiText, type UiText } from '../../state/uiText';
import { Avatar } from './Avatar';
import { ContributionGraph } from './ContributionGraph';
import { formatDuration, formatPercent } from './profileFormat';

/** Same surface as PromptPicker's popover (copied verbatim so no new utility classes are generated). */
export const POPOVER = 'absolute top-full z-50 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2 shadow-2xl animate-[menu-in_.11s_ease-out]';

/** Fits the 370 px contribution graph at its natural size inside the padding. */
export const PROFILE_CARD_WIDTH = 400;

export interface ProfileEntry {
  profile?: GhProfile;
  error?: UiText;
  loading: boolean;
}

export interface ProfileCardProps {
  login: string;
  isBot?: boolean;
  /** The store's `ghProfiles[login]`; undefined before the first request. */
  entry?: ProfileEntry;
  /** The signed-in user's own card: a 0 total there is genuinely empty, so the grid stays. */
  isViewer?: boolean;
}

const NOT_FOUND_CODE = 'pr.profileNotFound';

const BOX = (w: number | string, h: number): CSSProperties => ({ width: w, height: h, borderRadius: 6, background: 'var(--color-surface-raised)' });
const ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 };
const SECTION: CSSProperties = { borderTop: '1px solid var(--color-line)', marginTop: 10, paddingTop: 10 };
const PAD: CSSProperties = { padding: 4 };

/** True when the core answered «user not found» (coded msg) or answered with neither profile nor error. */
export function isNotFound(entry: ProfileEntry | undefined): boolean {
  if (!entry || entry.loading || entry.profile) return false;
  if (!entry.error) return true;
  return typeof entry.error === 'object' && !Array.isArray(entry.error) && 'msg' in entry.error && entry.error.msg?.code === NOT_FOUND_CODE;
}

function Skeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} style={PAD}>
      <div style={ROW}>
        <div style={{ ...BOX(48, 48), borderRadius: '50%', flexShrink: 0 }} />
        <div style={{ flex: 1, display: 'grid', gap: 6 }}>
          <div style={BOX('60%', 12)} />
          <div style={BOX('40%', 10)} />
        </div>
      </div>
      <div style={{ ...BOX('100%', 77), marginTop: 12 }} />
      <div style={{ ...BOX('70%', 10), marginTop: 10 }} />
    </div>
  );
}

function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div className="text-sm font-semibold text-text">{value}</div>
      <div className="truncate text-xs text-text-muted">{label}</div>
    </div>
  );
}

/** Card body; plain React text only (no HTML or markdown from GitHub). */
export function ProfileCard({ login, isBot, entry, isViewer }: ProfileCardProps) {
  const t = useT();
  const p = entry?.profile;

  if (isBot || p?.isBot) {
    return (
      <div style={{ ...ROW, ...PAD }}>
        <span style={{ display: 'inline-flex', width: 32, height: 32, borderRadius: '50%', alignItems: 'center', justifyContent: 'center', background: 'var(--color-surface-raised)', flexShrink: 0 }}>
          <Bot size={18} className="text-text-2" />
        </span>
        <div style={{ minWidth: 0 }}>
          <div className="truncate text-sm font-semibold text-text">{p?.name ?? login}</div>
          <div className="text-xs text-text-muted">{t('prs.profile.bot')}</div>
        </div>
      </div>
    );
  }

  if (!entry || (entry.loading && !p)) return <Skeleton label={t('prs.profile.loading')} />;
  if (isNotFound(entry)) return <p className="text-xs text-text-2" style={PAD}>{t('prs.profile.notFound')}</p>;
  if (!p) return <p className="text-xs text-danger" style={PAD}>{entry.error ? uiText(entry.error) : t('prs.profile.notFound')}</p>;

  const a = p.activity;
  const va = p.visibleActivity;
  const extras = [a?.medianMergeHours !== undefined ? { label: t('prs.profile.medianMerge'), value: formatDuration(a.medianMergeHours) } : undefined, a?.ciGreenRate !== undefined ? { label: t('prs.profile.ciGreen'), value: formatPercent(a.ciGreenRate) } : undefined].filter(
    (x): x is { label: string; value: string } => Boolean(x),
  );
  const facts = [p.company, p.location].filter(Boolean).join(' · ');

  return (
    <div style={PAD}>
      <div style={{ ...ROW, alignItems: 'flex-start', gap: 10 }}>
        <Avatar login={p.login} size={48} name={p.name} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="truncate text-sm font-semibold text-text">{p.name ?? p.login}</div>
          <a href={p.url} target="_blank" rel="noreferrer" title={t('prs.profile.openOnGitHub')} className="truncate text-xs text-text-2 hover:underline" style={{ display: 'block' }}>
            @{p.login}
          </a>
          {facts && <div className="truncate text-xs text-text-muted">{facts}</div>}
        </div>
      </div>
      {p.bio && (
        <p className="text-xs text-text-2" style={{ marginTop: 8, overflowWrap: 'anywhere' }}>
          {p.bio}
        </p>
      )}
      <div className="text-xs text-text-muted" style={{ display: 'flex', gap: 12, marginTop: 8 }}>
        <span>{t('prs.profile.followers', { n: p.followers })}</span>
        <span>{t('prs.profile.repos', { n: p.publicRepos })}</span>
      </div>

      {p.contributions && p.contributions.total === 0 && !isViewer ? (
        va && va.total > 0 ? (
          // GitHub hides this user's calendar (private repos); show what the viewer can see instead.
          <div style={SECTION}>
            <div style={{ overflowX: 'auto' }}>
              <ContributionGraph weeks={va.weeks} />
            </div>
            <p className="text-xs text-text-2" style={{ marginTop: 6 }}>
              {t(va.truncated ? 'prs.profile.visibleAtLeast' : 'prs.profile.visibleYear', { n: va.total })}
            </p>
            <p className="text-xs text-text-muted" style={{ marginTop: 2, fontSize: 11 }}>
              {[t('prs.profile.visiblePrs', { n: va.sources.prs }), t('prs.profile.visibleCommits', { n: va.sources.commits }), t('prs.profile.visibleReviews', { n: va.sources.reviews })].join(' · ')}
            </p>
          </div>
        ) : (
          // Other users' calendars only count public work: 0 usually means private repos or hidden contributions.
          <p className="text-xs text-text-muted" style={SECTION}>
            {t('prs.profile.contributionsHidden')}
          </p>
        )
      ) : p.contributions && (
        <div style={SECTION}>
          <div style={{ overflowX: 'auto' }}>
            <ContributionGraph weeks={p.contributions.weeks} />
          </div>
          <p className="text-xs text-text-2" style={{ marginTop: 6 }}>
            {t('prs.profile.contributionsYear', { n: p.contributions.total })}
          </p>
        </div>
      )}

      {a && (
        <div style={SECTION}>
          <p className="label-mono">{t('prs.profile.inRepo')}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 6 }}>
            <Stat value={fmt.number(a.opened)} label={t('prs.profile.opened')} />
            <Stat value={fmt.number(a.merged)} label={t('prs.profile.merged')} />
            <Stat value={fmt.number(a.reviewed)} label={t('prs.profile.reviewed')} />
          </div>
          {extras.length > 0 && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, marginTop: 8 }}>
                {extras.map((x) => (
                  <Stat key={x.label} value={x.value} label={x.label} />
                ))}
              </div>
              <p className="text-xs text-text-muted" style={{ marginTop: 4 }}>
                {t('prs.profile.sample', { n: a.sample })}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
