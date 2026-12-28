import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import type { Provider } from '@hub/shared';
import { providerColor } from '@hub/ui';

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

type PillVariant = 'cta' | 'glass' | 'gold' | 'warning';

const pillStyles: Record<PillVariant, string> = {
  // i18n-ignore: CSS class names, not text
  cta: 'bg-cta text-cta-text hover:bg-white font-medium',
  // i18n-ignore: CSS class names, not text
  glass: 'glass text-text hover:bg-glass-hover',
  // i18n-ignore: CSS class names, not text
  gold: 'bg-gold text-cta-text font-medium animate-[glow-pulse_1.8s_ease-in-out_infinite]',
  // i18n-ignore: CSS class names, not text
  warning: 'border border-warning/50 text-warning hover:bg-warning/10',
};

/** Rounded pill button. Visual height 36–44 px, hit area always ≥ 44 px. */
export function Pill({
  variant = 'glass',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: PillVariant }) {
  return (
    <button
      type="button"
      className={cx(
        'relative inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm transition-colors [&>svg]:shrink-0',
        'disabled:opacity-40 disabled:cursor-not-allowed',
        pillStyles[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Glass({ className, style, children }: { className?: string; style?: CSSProperties; children: ReactNode }) {
  return (
    <div className={cx('glass rounded-[var(--radius-card)]', className)} style={style}>{children}
    </div>
  );
}

/** Recognizable vector glyph per AI provider (Claude starburst, Gemini 4-point star, OpenCode nested square, Local chip). */
export function ProviderIcon({
  provider,
  size = 16,
  colored = true,
  className,
}: {
  provider: Provider;
  size?: number;
  colored?: boolean;
  className?: string;
}) {
  const fill = colored ? providerColor[provider] : 'currentColor';
  if (provider === 'claude') {
    // Claude iconic 12-ray organic starburst.
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={cx('shrink-0', className)}>
        <g stroke={fill} strokeWidth="2.1" strokeLinecap="round">
          <line x1="12" y1="2.4" x2="12" y2="8.2" />
          <line x1="12" y1="15.8" x2="12" y2="21.6" />
          <line x1="2.4" y1="12" x2="8.2" y2="12" />
          <line x1="15.8" y1="12" x2="21.6" y2="12" />
          <line x1="5.2" y1="5.2" x2="9.3" y2="9.3" />
          <line x1="14.7" y1="14.7" x2="18.8" y2="18.8" />
          <line x1="18.8" y1="5.2" x2="14.7" y2="9.3" />
          <line x1="9.3" y1="14.7" x2="5.2" y2="18.8" />
          <line x1="7.2" y1="3.4" x2="10.1" y2="8.6" />
          <line x1="13.9" y1="15.4" x2="16.8" y2="20.6" />
          <line x1="20.6" y1="7.2" x2="15.4" y2="10.1" />
          <line x1="8.6" y1="13.9" x2="3.4" y2="16.8" />
        </g>
        <circle cx="12" cy="12" r="2.2" fill={fill} />
      </svg>
    );
  }
  if (provider === 'gemini') {
    // Gemini iconic curved 4-point diamond star.
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={cx('shrink-0', className)}>
        <path
          d="M12 2C12.55 7.55 16.45 11.45 22 12C16.45 12.55 12.55 16.45 12 22C11.45 16.45 7.55 12.55 2 12C7.55 11.45 11.45 7.55 12 2Z"
          fill={fill}
        />
      </svg>
    );
  }
  if (provider === 'local') {
    // Local models: a chip with pins.
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={cx('shrink-0', className)}>
        <rect x="6" y="6" width="12" height="12" rx="2.4" stroke={fill} strokeWidth="2.1" />
        <rect x="10" y="10" width="4" height="4" rx="0.8" fill={fill} />
        <g stroke={fill} strokeWidth="2" strokeLinecap="round">
          <line x1="10" y1="2.8" x2="10" y2="6" />
          <line x1="14" y1="2.8" x2="14" y2="6" />
          <line x1="10" y1="18" x2="10" y2="21.2" />
          <line x1="14" y1="18" x2="14" y2="21.2" />
          <line x1="2.8" y1="10" x2="6" y2="10" />
          <line x1="2.8" y1="14" x2="6" y2="14" />
          <line x1="18" y1="10" x2="21.2" y2="10" />
          <line x1="18" y1="14" x2="21.2" y2="14" />
        </g>
      </svg>
    );
  }
  // OpenCode geometric nested frame mark.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className={cx('shrink-0', className)}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke={fill} strokeWidth="2.2" />
      <rect x="8.5" y="8.5" width="7" height="7" rx="1.6" fill={fill} />
    </svg>
  );
}

/** Tinted glass provider badge with the provider's vector mark. */
export function ProviderBadge({ provider, size = 28 }: { provider: Provider; size?: number }) {
  const c = providerColor[provider];
  const radius = Math.max(6, Math.round(size * 0.3));
  const iconSize = Math.max(11, Math.round(size * 0.62));
  return (
    <span
      aria-label={provider}
      className="inline-grid shrink-0 place-items-center"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: `color-mix(in srgb, ${c} 18%, transparent)`,
        border: `1px solid color-mix(in srgb, ${c} 38%, transparent)`,
      }}
    >
      <ProviderIcon provider={provider} size={iconSize} />
    </span>
  );
}

export function Count({ children }: { children: ReactNode }) {
  return (
    <span className="grid h-6 min-w-6 place-items-center rounded-full bg-surface-raised px-2 font-mono text-xs text-text-2">
      {children}
    </span>
  );
}

/** Switch with its label; whole row is the hit area (≥ 44 px). */
export function Toggle({ checked, label, onChange, disabled }: { checked: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4">
      <span className="text-sm text-text">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative h-7 w-12 shrink-0 rounded-full transition-colors', checked ? 'bg-cta' : 'bg-surface-raised')}
      >
        <span
          className={cx(
            'absolute top-1 h-5 w-5 rounded-full transition-[left]',
            checked ? 'left-6 bg-cta-text' : 'left-1 bg-text-muted',
          )}
        />
      </button>
    </label>
  );
}
