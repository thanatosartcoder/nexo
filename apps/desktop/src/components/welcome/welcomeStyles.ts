/**
 * The welcome's own stylesheet, rendered as a <style> inside its lazy chunk: no global CSS, no new utility classes.
 * Every colour reads the active theme's variables, so a theme change in step 5 repaints it live.
 * Motion: transform and opacity only; prefers-reduced-motion turns every animation and transition off.
 */
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const SWING = 'cubic-bezier(.45,0,.55,1)';

const cascade = Array.from({ length: 8 }, (_, i) => `.nx-wl-rise>*:nth-child(${i + 2}){animation-delay:${((i + 1) * 0.12).toFixed(2)}s}`).join('');

export const WELCOME_CSS = `
.nx-wl-root{color:var(--color-text);font-family:var(--font-sans)}
.nx-wl-layer{position:absolute;inset:0;pointer-events:none}
.nx-wl-bg-in{animation:nx-wl-fade .8s ${EASE} both}
.nx-wl-glow{position:absolute;top:-260px;left:0;width:520px;height:520px;border-radius:50%;pointer-events:none;transition:transform 1.1s ${EASE}}
.nx-wl-stage{position:absolute;left:0;right:0;top:0;bottom:86px;display:flex;align-items:center;justify-content:center;padding:24px 32px;overflow:auto}
.nx-wl-scene{width:100%;max-width:880px;display:flex;flex-direction:column;align-items:center;gap:20px;text-align:center;animation:nx-wl-fade .6s ${EASE} both}
.nx-wl-rise{display:flex;flex-direction:column;align-items:center;gap:10px}
.nx-wl-rise>*{animation:nx-wl-rise .6s ${EASE} both}
${cascade}
.nx-wl-hero{position:relative;display:flex;align-items:center;justify-content:center;width:260px;height:220px}
.nx-wl-enter{animation:nx-wl-enter 1.2s ${EASE} both}
.nx-wl-float{animation:nx-wl-float 4s ${SWING} infinite}
.nx-wl-wave .lumi-body>g:nth-child(8)>path{transform-box:fill-box;transform-origin:0 0;animation:nx-wl-wave .5s ${SWING} 1.2s 6 alternate}
.nx-wl-halo{position:absolute;left:50%;top:50%;width:260px;height:260px;margin:-130px 0 0 -130px;border-radius:50%;pointer-events:none;background:radial-gradient(circle,color-mix(in srgb,var(--color-gold) 32%,transparent),transparent 62%);animation:nx-wl-breathe 4s ${SWING} infinite}
.nx-wl-t1{font-size:26px;font-weight:600;letter-spacing:-.01em;margin:0;color:var(--color-text)}
.nx-wl-sub{font-size:13.5px;line-height:1.55;margin:0;max-width:520px;color:var(--color-text-2)}
.nx-wl-h{font-size:17px;font-weight:600;margin:0;color:var(--color-text)}
.nx-wl-row{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;list-style:none;margin:0;padding:0}
.nx-wl-pill{display:inline-flex;align-items:center;gap:7px;padding:7px 12px;border-radius:999px;font-size:12px;font-weight:500;color:var(--color-text);background:var(--color-glass);border:1px solid var(--color-line);box-shadow:inset 0 1px 0 rgb(var(--glass-rgb) / .06);transition:background-color .3s,border-color .3s}
button.nx-wl-pill{cursor:pointer}
button.nx-wl-pill:hover{background:var(--color-glass-hover)}
.nx-wl-pill[aria-pressed=true]{background:rgb(var(--glass-rgb) / .16);border-color:var(--color-line-strong)}
.nx-wl-pill:disabled{opacity:.45;cursor:not-allowed}
.nx-wl-pill[data-ready=false]{border-style:dashed}
.nx-wl-dot{width:7px;height:7px;border-radius:4px;flex:none;background:var(--color-text-muted)}
.nx-wl-dot[data-on=true]{background:var(--color-gemini)}
.nx-wl-card{display:flex;flex-direction:column;gap:6px;text-align:left;padding:16px;border-radius:20px;background:var(--color-glass);border:1px solid var(--color-line)}
.nx-wl-card p{margin:0}
.nx-wl-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;width:100%}
.nx-wl-section{display:flex;flex-direction:column;align-items:flex-start;gap:10px;width:100%;text-align:left}
.nx-wl-divider{height:1px;width:100%;background:var(--color-line)}
.nx-wl-sw{width:34px;height:34px;border-radius:50%;border:2px solid transparent;cursor:pointer;box-shadow:inset 0 1px 0 rgb(255 255 255 / .15);transition:transform .25s,border-color .25s}
.nx-wl-sw[aria-pressed=true]{border-color:var(--color-text);transform:scale(1.12)}
.nx-wl-bubble{max-width:420px;padding:10px 14px;border-radius:14px;font-size:13px;line-height:1.5;text-align:left;color:var(--color-text);background:var(--color-panel-solid);border:1px solid var(--color-line-strong);box-shadow:var(--shadow-float)}
.nx-wl-foot{position:absolute;left:0;right:0;bottom:0;height:86px;display:flex;align-items:center;gap:14px;padding:0 26px}
.nx-wl-round{width:54px;height:54px;border-radius:50%;display:grid;place-items:center;flex:none;cursor:pointer;color:var(--color-text);background:var(--color-glass);border:1px solid var(--color-line-strong);box-shadow:var(--shadow-float);transition:background-color .2s}
.nx-wl-round:hover{background:rgb(var(--glass-rgb) / .12)}
.nx-wl-round[data-size=sm]{width:38px;height:38px}
.nx-wl-skip{font-size:12px;cursor:pointer;color:var(--color-text-muted);background:transparent;border:0;padding:6px}
.nx-wl-skip:hover{color:var(--color-text)}
.nx-wl-prog{display:flex;gap:6px;margin:0 auto;padding:0;list-style:none}
.nx-wl-seg{position:relative;width:22px;height:3px;border-radius:2px;overflow:hidden;background:var(--color-line-strong)}
.nx-wl-seg>i{position:absolute;inset:0;background:var(--color-text);transform-origin:0 50%;transform:scaleX(0);transition:transform .5s ${EASE}}
.nx-wl-seg[data-on=true]>i{transform:scaleX(1)}
.nx-wl-keep{animation:nx-wl-rise .6s ${EASE} .36s both}
.nx-wl-flying .nx-wl-stage{overflow:visible}
.nx-wl-root :focus-visible{outline:2px solid var(--color-text);outline-offset:2px}
.nx-wl-flying .nx-wl-scene>:not(.nx-wl-hero):not(.nx-wl-keep),.nx-wl-flying .nx-wl-bubble,.nx-wl-flying .nx-wl-foot,.nx-wl-flying .nx-wl-layer,.nx-wl-flying .nx-wl-halo{animation:none;opacity:0;transition:opacity .3s}
@keyframes nx-wl-fade{from{opacity:0}to{opacity:1}}
@keyframes nx-wl-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes nx-wl-enter{from{opacity:0;transform:translateY(60px) scale(.7)}to{opacity:1;transform:none}}
@keyframes nx-wl-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes nx-wl-wave{from{transform:rotate(0)}to{transform:rotate(-28deg)}}
@keyframes nx-wl-breathe{0%,100%{transform:scale(.92);opacity:.7}50%{transform:scale(1.06);opacity:1}}
@media (prefers-reduced-motion: reduce){.nx-wl-root,.nx-wl-root *{animation:none!important;transition:none!important}}
`;
