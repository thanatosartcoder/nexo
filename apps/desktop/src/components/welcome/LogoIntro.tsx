/**
 * Step 1 opening (~2.4 s): the big knot draws itself stroke by stroke, its spark lights and jumps, a flash in the theme
 * glow blooms, and the knot lifts away as Lumi arrives (her entrance lives in welcomeStyles under .nx-wl-intro).
 * Purely decorative: the greeting and Lumi are already in the DOM underneath.
 */
const SPARK = 'M18 15.1L18.8 17.2L20.9 18L18.8 18.8L18 20.9L17.2 18.8L15.1 18L17.2 17.2Z';

export function LogoIntro() {
  return (
    <div aria-hidden className="nx-wl-ilogo">
      <i className="nx-wl-iflash" />
      <svg className="nx-wl-iknot" viewBox="0 0 36 36" fill="none">
        <defs>
          <linearGradient id="nx-wl-gold" x1="14" y1="6" x2="32" y2="30" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="var(--logo-a)" />
            <stop offset="100%" stopColor="var(--logo-b)" />
          </linearGradient>
        </defs>
        <path className="nx-wl-k1" pathLength={100} d="M5.5 9.5V26.5L22.5 18L5.5 9.5Z" stroke="var(--color-text)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        <path className="nx-wl-k2" pathLength={100} d="M30.5 9.5V26.5L13.5 18L30.5 9.5Z" stroke="url(#nx-wl-gold)" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        <path className="nx-wl-k3" pathLength={100} d="M15.2 18.85L30.5 26.5" stroke="url(#nx-wl-gold)" strokeWidth="1.6" strokeLinecap="round" />
        <path className="nx-wl-ispark" d={SPARK} fill="var(--logo-a)" />
      </svg>
    </div>
  );
}
