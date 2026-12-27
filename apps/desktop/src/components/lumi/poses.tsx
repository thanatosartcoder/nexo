import type { LumiPose } from './types';

/** Props Lumi holds at lg size. Drawn in front of the tentacles, inside the 100x90 viewBox. */
export function PoseAccessory({ pose }: { pose: LumiPose }) {
  switch (pose) {
    case 'notebook':
      return (
        <g data-pose="notebook">
          <rect x="68" y="62" width="16" height="20" rx="1.5" fill="#f2e6c8" />
          <g stroke="#8a7a52" strokeWidth="1" strokeLinecap="round">
            <path d="M71 68 h10" />
            <path d="M71 72 h10" />
            <path d="M71 76 h6" />
          </g>
        </g>
      );
    case 'fishing':
      return (
        <g data-pose="fishing">
          <path d="M80 70 L94 30" stroke="#8a6a3c" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          <path d="M94 30 V62" stroke="#e9eefc" strokeWidth=".7" fill="none" />
          <g fill="#ffb36b">
            <ellipse cx="94" cy="66" rx="4" ry="2.6" />
            <path d="M98 66 l4 -3 v6z" />
          </g>
        </g>
      );
    case 'sandcastle':
      return (
        <g data-pose="sandcastle" fill="#e3c27a">
          <rect x="66" y="72" width="22" height="10" />
          <rect x="64" y="64" width="8" height="18" />
          <rect x="82" y="64" width="8" height="18" />
          <path d="M64 64 h2 v-2 h2 v2 h2 v-2 h2 v2 h-8z M82 64 h2 v-2 h2 v2 h2 v-2 h2 v2 h-8z" />
        </g>
      );
    case 'drawing':
      return (
        <g data-pose="drawing" fill="none" stroke="#141a24" strokeOpacity=".6" strokeWidth="2" strokeLinecap="round">
          <path d="M66 80 q8 -12 14 -2 t14 -6" />
        </g>
      );
    case 'reading':
      return (
        <g data-pose="reading" fill="#e9eefc">
          <path d="M50 78 L36 72 L50 66 L64 72 Z" />
          <path d="M50 84 L36 78 L50 72 L64 78 Z" opacity=".75" />
        </g>
      );
    case 'trophy':
      return (
        <g data-pose="trophy" fill="#ffd27a">
          <path d="M72 58 h14 v6 q0 8 -7 8 q-7 0 -7 -8z" />
          <rect x="77" y="72" width="4" height="6" />
          <rect x="73" y="78" width="12" height="3" rx="1" />
        </g>
      );
    default:
      return null;
  }
}
