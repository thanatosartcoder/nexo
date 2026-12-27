/**
 * The welcome's own stylesheet, rendered as a <style> inside its lazy chunk: no global CSS, no new utility classes.
 * Every colour reads the active theme's variables, so a theme change in step 5 repaints it live.
 * Motion: transform and opacity only; prefers-reduced-motion turns every animation and transition off.
 */
import { STORY_MS } from './stories';

const EASE = 'cubic-bezier(.2,.8,.2,1)';
const POP = 'cubic-bezier(.2,.9,.2,1)';
const SWING = 'cubic-bezier(.45,0,.55,1)';

const introRise = Array.from({ length: 9 }, (_, i) => `.nx-wl-intro .nx-wl-rise>*:nth-child(${i + 1}){animation-delay:${(3.1 + i * 0.12).toFixed(2)}s}`).join('');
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
.nx-wl-prog{position:relative}
.nx-wl-spark{position:absolute;left:0;top:-5.5px;width:14px;height:14px;pointer-events:none;list-style:none;filter:drop-shadow(0 0 5px var(--logo-a));transition:transform .8s ${EASE}}
.nx-wl-spark>svg{display:block;width:14px;height:14px}
.nx-wl-ilogo{position:absolute;inset:0;pointer-events:none;z-index:1}
.nx-wl-iknot{position:absolute;left:50%;top:50%;width:200px;height:200px;margin:-100px 0 0 -100px;animation:nx-wl-knotaway .6s 2.3s cubic-bezier(.4,0,1,1) forwards}
.nx-wl-iknot path{stroke-dasharray:100}
.nx-wl-k1,.nx-wl-k2,.nx-wl-k3{stroke-dashoffset:100}
.nx-wl-k1{animation:nx-wl-draw .7s .1s ease-out forwards}
.nx-wl-k2{animation:nx-wl-draw .7s .45s ease-out forwards}
.nx-wl-k3{animation:nx-wl-draw .35s .95s ease-out forwards}
.nx-wl-ispark{transform-box:fill-box;transform-origin:center;opacity:0;transform:scale(0);animation:nx-wl-ignite .45s 1.2s cubic-bezier(.2,1.6,.4,1) forwards,nx-wl-sparkjump .7s 1.9s cubic-bezier(.5,0,.2,1) forwards}
.nx-wl-iflash{position:absolute;left:50%;top:50%;width:300px;height:300px;margin:-150px 0 0 -150px;border-radius:50%;background:radial-gradient(circle,rgb(var(--bg-glow-rgb) / .6),transparent 60%);opacity:0;transform:scale(.3);animation:nx-wl-flash .9s 2.2s ease-out forwards}
.nx-wl-intro .nx-wl-enter{animation:nx-wl-lumiin .8s 2.4s cubic-bezier(.2,1.4,.4,1) both}
.nx-wl-intro .nx-wl-wave .lumi-body>g:nth-child(8)>path{animation-delay:3.2s}
.nx-wl-intro .nx-wl-rise>*{animation-delay:3.1s}
${introRise}
.nx-wl-intro-skip .nx-wl-enter,.nx-wl-intro-skip .nx-wl-rise>*{animation:none}
.nx-wl-intro-skip .nx-wl-ilogo{display:none}
.nx-wl-intro-skip .nx-wl-wave .lumi-body>g:nth-child(8)>path{animation-delay:0s}
.nx-wl-seg{position:relative;width:22px;height:3px;border-radius:2px;overflow:hidden;background:var(--color-line-strong)}
.nx-wl-seg>i{position:absolute;inset:0;background:var(--color-text);transform-origin:0 50%;transform:scaleX(0);transition:transform .5s ${EASE}}
.nx-wl-seg[data-on=true]>i{transform:scaleX(1)}
.nx-wl-keep{animation:nx-wl-rise .6s ${EASE} .36s both}
.nx-wl-stories{display:flex;gap:5px;width:100%}
.nx-wl-stories>i{position:relative;flex:1;height:3px;border-radius:2px;overflow:hidden;background:var(--color-line-strong)}
.nx-wl-stories>i>b{position:absolute;inset:0;background:var(--color-text);transform-origin:0 50%;transform:scaleX(0)}
.nx-wl-stories>i[data-s=done]>b{transform:scaleX(1)}
.nx-wl-stories>i[data-s=cur]>b{transform:scaleX(1);animation:nx-wl-fill ${STORY_MS}ms linear both}
.nx-wl-feat{display:flex;gap:26px;align-items:center;width:100%;text-align:left}
.nx-wl-vign{position:relative;flex:0 0 300px;height:270px;border-radius:20px;overflow:hidden;background:color-mix(in srgb,var(--color-bg-deep) 55%,transparent);border:1px solid var(--color-line)}
.nx-wl-v{position:absolute;inset:0;animation:nx-wl-fade .5s ${EASE} both}
.nx-wl-v>*{position:absolute}
.nx-wl-half{position:absolute;top:0;bottom:0;width:50%;z-index:2;padding:0;border:0;background:transparent;cursor:pointer}
.nx-wl-ftext{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:8px}
.nx-wl-ftext p{margin:0}
.nx-wl-swap{display:flex;flex-direction:column;align-items:flex-start;gap:10px;animation:nx-wl-swap .35s ${EASE} both}
.nx-wl-cap{left:0;right:0;text-align:center}
.nx-wl-street{bottom:34px;left:18px;right:18px;height:6px;border-radius:3px;background:rgb(var(--glass-rgb) / .12)}
.nx-wl-iso{position:absolute;bottom:40px;width:30px;border-radius:4px 4px 1px 1px;background:linear-gradient(180deg,var(--color-text-2),var(--color-bg-glow));transform-origin:50% 100%;animation:nx-wl-grow 1.4s ${POP} both}
.nx-wl-worker{left:30px;bottom:38px;width:8px;height:8px;border-radius:4px;background:var(--color-claude);animation:nx-wl-walk 3s ${SWING} infinite alternate}
.nx-wl-lane{left:22px;right:22px;height:44px;border-radius:12px;background:rgb(var(--glass-rgb) / .05);border:1px solid var(--color-line)}
.nx-wl-lane>b{position:absolute;left:12px;right:12px;top:28px;height:6px;border-radius:3px;transform-origin:0 50%;animation:nx-wl-lane 3s ${SWING} infinite}
.nx-wl-lane>span{position:absolute;left:12px;top:7px}
.nx-wl-node{top:106px;width:40px;height:40px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:600;color:var(--color-bg)}
.nx-wl-baton{top:118px;left:52px;width:16px;height:16px;border-radius:8px;background:var(--color-gold);box-shadow:0 0 14px var(--color-gold);animation:nx-wl-baton 3s cubic-bezier(.6,0,.4,1) infinite}
.nx-wl-ring{left:50%;top:50%;width:200px;height:200px;margin:-100px 0 0 -100px;border-radius:50%;border:1px dashed var(--color-line-strong);animation:nx-wl-spin 14s linear infinite}
.nx-wl-ring>i{position:absolute;width:12px;height:12px;border-radius:6px;background:var(--color-text-2)}
.nx-wl-core{left:50%;top:50%;width:54px;height:54px;margin:-27px 0 0 -27px;border-radius:50%;background:radial-gradient(circle at 35% 30%,var(--color-text),var(--color-bg-glow));box-shadow:0 0 30px color-mix(in srgb,var(--color-gold) 50%,transparent);animation:nx-wl-breathe 4s ${SWING} infinite}
.nx-wl-fbox{top:110px;width:56px;height:40px;border-radius:10px;display:grid;place-items:center;overflow:hidden;font-size:9px;color:var(--color-text-2);background:rgb(var(--glass-rgb) / .05);border:1px solid var(--color-line-strong)}
.nx-wl-fbox>i{position:absolute;inset:0;background:color-mix(in srgb,var(--color-gemini) 22%,transparent);box-shadow:inset 0 0 0 1px var(--color-gemini);opacity:0;animation:nx-wl-lit 3.6s linear infinite}
.nx-wl-fbox>span{position:relative}
.nx-wl-ticket{left:30px;top:70px;width:110px;height:70px;border-radius:10px;background:rgb(var(--glass-rgb) / .08);border:1px solid var(--color-line-strong);animation:nx-wl-ticket 3.5s ${SWING} infinite}
.nx-wl-ticket>span{position:absolute;left:10px;top:10px}
.nx-wl-pop{animation:nx-wl-pop .5s ${POP} both}
.nx-wl-orbit{position:relative;width:100%;max-width:640px;height:280px;flex:none}
.nx-wl-orbit>.nx-wl-hero{position:absolute;left:50%;top:50%;margin:-110px 0 0 -130px}
.nx-wl-ai{position:absolute;white-space:nowrap;transition:opacity .6s ${POP},transform .6s ${POP}}
.nx-wl-ai[data-in=false]{opacity:0;transform:scale(.6);pointer-events:none}
.nx-wl-stat{display:flex;flex-direction:column;gap:2px}
.nx-wl-stat b{font-size:26px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--color-text)}
.nx-wl-ideas{display:flex;flex-direction:column;gap:9px;width:100%;max-width:560px;margin:0;padding:0;list-style:none}
.nx-wl-idea{display:flex;align-items:center;gap:12px;width:100%;padding:13px 16px;border-radius:16px;text-align:left;font:inherit;font-size:13.5px;cursor:pointer;color:var(--color-text);background:var(--color-glass);border:1px solid var(--color-line);transition:transform .25s ${EASE},background-color .25s}
.nx-wl-idea:hover{background:var(--color-glass-hover);transform:translateX(4px)}
.nx-wl-idea small{display:block;margin-top:2px;font-size:11px;color:var(--color-text-muted)}
.nx-wl-idea>i{margin-left:auto;font-style:normal;color:var(--color-text-muted)}
@media (max-width:720px){.nx-wl-feat{flex-direction:column}}
.nx-wl-flying .nx-wl-stage{overflow:visible}
.nx-wl-root :focus-visible{outline:2px solid var(--color-text);outline-offset:2px}
.nx-wl-flying .nx-wl-scene>:not(.nx-wl-hero):not(.nx-wl-keep):not(.nx-wl-orbit),.nx-wl-flying .nx-wl-ai,.nx-wl-flying .nx-wl-bubble,.nx-wl-flying .nx-wl-foot,.nx-wl-flying .nx-wl-layer,.nx-wl-flying .nx-wl-halo{animation:none;opacity:0;transition:opacity .3s}
@keyframes nx-wl-fade{from{opacity:0}to{opacity:1}}
@keyframes nx-wl-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes nx-wl-enter{from{opacity:0;transform:translateY(60px) scale(.7)}to{opacity:1;transform:none}}
@keyframes nx-wl-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes nx-wl-wave{from{transform:rotate(0)}to{transform:rotate(-28deg)}}
@keyframes nx-wl-breathe{0%,100%{transform:scale(.92);opacity:.7}50%{transform:scale(1.06);opacity:1}}
@keyframes nx-wl-fill{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@keyframes nx-wl-swap{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes nx-wl-grow{from{transform:scaleY(0)}to{transform:scaleY(1)}}
@keyframes nx-wl-walk{from{transform:translateX(0)}to{transform:translateX(210px)}}
@keyframes nx-wl-lane{0%{transform:scaleX(0)}70%,100%{transform:scaleX(1)}}
@keyframes nx-wl-baton{0%,20%{transform:translateX(0)}50%,70%{transform:translateX(84px)}100%{transform:translateX(168px)}}
@keyframes nx-wl-spin{to{transform:rotate(360deg)}}
@keyframes nx-wl-lit{0%,40%,100%{opacity:0}8%,28%{opacity:1}}
@keyframes nx-wl-ticket{0%,15%{transform:none;opacity:1}55%,100%{transform:translate(130px,40px) scale(.6);opacity:0}}
@keyframes nx-wl-pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
@keyframes nx-wl-draw{to{stroke-dashoffset:0}}
@keyframes nx-wl-ignite{to{opacity:1;transform:scale(1)}}
@keyframes nx-wl-sparkjump{0%{opacity:1;transform:scale(1)}60%{opacity:1;transform:translateY(-6px) scale(1.8)}100%{opacity:0;transform:translateY(4px) scale(3)}}
@keyframes nx-wl-flash{0%{opacity:0;transform:scale(.3)}30%{opacity:1}100%{opacity:0;transform:scale(1.3)}}
@keyframes nx-wl-knotaway{to{opacity:0;transform:scale(.6) translateY(-30px)}}
@keyframes nx-wl-lumiin{from{opacity:0;transform:scale(.2)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion: reduce){.nx-wl-root,.nx-wl-root *{animation:none!important;transition:none!important}}
`;
