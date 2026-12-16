import { useHub } from './store';

export type SoundCue = 'workflowFinished' | 'approvalPending' | 'permissionRequested';

let audioCtx: AudioContext | undefined;

function getContext(): AudioContext | undefined {
  if (typeof window === 'undefined') return undefined;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return undefined;
  if (!audioCtx) audioCtx = new Ctor();
  if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => undefined);
  return audioCtx;
}

interface ToneSpec {
  freq: number;
  start: number;
  duration: number;
  gain: number;
  type?: OscillatorType;
}

const CUES: Record<SoundCue, ToneSpec[]> = {
  // Warm, subtle ascending triad chime for completed workflow.
  workflowFinished: [
    { freq: 523.25, start: 0, duration: 0.14, gain: 0.055, type: 'sine' },
    { freq: 659.25, start: 0.08, duration: 0.16, gain: 0.055, type: 'sine' },
    { freq: 783.99, start: 0.16, duration: 0.24, gain: 0.06, type: 'sine' },
  ],
  // Gentle two-tone amber nudge for human approval.
  approvalPending: [
    { freq: 440, start: 0, duration: 0.14, gain: 0.05, type: 'triangle' },
    { freq: 554.37, start: 0.12, duration: 0.2, gain: 0.055, type: 'sine' },
  ],
  // Crisp soft double-tap for live command permission request.
  permissionRequested: [
    { freq: 587.33, start: 0, duration: 0.09, gain: 0.05, type: 'sine' },
    { freq: 739.99, start: 0.09, duration: 0.13, gain: 0.055, type: 'sine' },
  ],
};

/**
 * Plays a short, subtle synthesized sound via Web Audio API (Plan 4, Fase 14.2).
 * Zero audio asset files; respects `settings.notifications.sounds !== false`.
 */
export function playSound(cue: SoundCue, opts?: { force?: boolean }): void {
  if (!opts?.force) {
    const soundsPref = useHub.getState().settings?.notifications?.sounds;
    if (soundsPref === false) return;
  }
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime + 0.01;
  for (const t of CUES[cue]) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = t.type ?? 'sine';
      osc.frequency.setValueAtTime(t.freq, now + t.start);

      gain.gain.setValueAtTime(0.0001, now + t.start);
      gain.gain.exponentialRampToValueAtTime(t.gain, now + t.start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + t.start + t.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + t.start);
      osc.stop(now + t.start + t.duration + 0.02);
    } catch {
      // Ignore AudioContext playback errors in headless/restricted environments.
    }
  }
}
