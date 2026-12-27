// Mounted once in App when the mascot is enabled. A React <style>, not global CSS, so the CSS budget is untouched.
const CSS = `
@keyframes lumi-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes lumi-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes lumi-sway{0%,100%{transform:rotate(-6deg)}50%{transform:rotate(6deg)}}
@keyframes lumi-shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-1.5px)}75%{transform:translateX(1.5px)}}
@keyframes lumi-rise{0%{transform:translateY(0);opacity:0}30%{opacity:1}100%{transform:translateY(-18px);opacity:0}}
.lumi .lumi-blink{transform-box:fill-box;transform-origin:center;animation:lumi-blink 4s infinite}
.lumi-idle .lumi-body,.lumi-working .lumi-body,.lumi-success .lumi-body{animation:lumi-bob 3.2s ease-in-out infinite}
.lumi-error .lumi-body{animation:lumi-shake .35s linear infinite}
.lumi .lumi-tentacle-active{transform-box:fill-box;transform-origin:50% 0%;animation:lumi-sway 1.8s ease-in-out infinite}
.lumi .lumi-rise{animation:lumi-rise 2.4s ease-out infinite}
@media (prefers-reduced-motion: reduce){.lumi *,.lumi{animation:none!important}}
`;
export function LumiStyles() {
  return <style>{CSS}</style>;
}
