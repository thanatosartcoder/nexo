import { describe, expect, it, vi } from 'vitest';
import { celebrateClose, type CloseDeps, type Overlay } from './logoClose';
import { FLY_MS } from './welcomeLogic';

const rect = (left: number, top: number) => ({ left, top, width: 30, height: 30 });

function setup(over: Partial<CloseDeps> = {}) {
  const logoAnim = vi.fn((_k: Keyframe[], _o: KeyframeAnimationOptions) => ({ finished: Promise.resolve() }));
  const overlays: { kind: string; o: Overlay & { removed: boolean; resolve: (fail?: boolean) => void }; opts?: KeyframeAnimationOptions }[] = [];
  const deps: CloseDeps = {
    reduced: () => false,
    logo: () => ({ getBoundingClientRect: () => rect(0, 0), animate: logoAnim }),
    spawn: (kind) => {
      let resolve!: (fail?: boolean) => void;
      let reject!: () => void;
      const finished = new Promise<unknown>((res, rej) => {
        resolve = () => res(undefined);
        reject = () => rej(new Error('cancel'));
      });
      const o = {
        removed: false,
        animate: (_k: Keyframe[], opts: KeyframeAnimationOptions) => {
          rec.opts = opts;
          return { finished };
        },
        remove() {
          o.removed = true;
        },
        resolve: (fail?: boolean) => (fail ? reject() : resolve()),
      };
      const rec: (typeof overlays)[number] = { kind, o };
      overlays.push(rec);
      return o;
    },
    ...over,
  };
  return { deps, logoAnim, overlays };
}

describe('celebrateClose', () => {
  it('pulses the logo twice with a ring and no spark when nothing flew', () => {
    const { deps, logoAnim, overlays } = setup();
    celebrateClose(false, null, deps);
    expect(logoAnim).toHaveBeenCalledTimes(1);
    const [frames, opts] = logoAnim.mock.calls[0]!;
    expect(opts).toMatchObject({ iterations: 2, delay: 0 });
    expect(frames.every((f) => Object.keys(f).every((k) => k === 'transform' || k === 'offset'))).toBe(true);
    expect(overlays.map((x) => x.kind)).toEqual(['ring']);
  });
  it('flies a spark and waits for the landing when Lumi flew', () => {
    const { deps, logoAnim, overlays } = setup();
    celebrateClose(true, { getBoundingClientRect: () => rect(200, 100) }, deps);
    expect(overlays.map((x) => x.kind)).toEqual(['spark', 'ring']);
    expect(logoAnim.mock.calls[0]![1]).toMatchObject({ delay: FLY_MS });
  });
  it('does nothing with reduced motion', () => {
    const { deps, logoAnim, overlays } = setup({ reduced: () => true });
    celebrateClose(true, { getBoundingClientRect: () => rect(1, 1) }, deps);
    expect(logoAnim).not.toHaveBeenCalled();
    expect(overlays).toHaveLength(0);
  });
  it('does nothing without a logo element', () => {
    const { deps, overlays } = setup({ logo: () => null });
    celebrateClose(true, { getBoundingClientRect: () => rect(1, 1) }, deps);
    expect(overlays).toHaveLength(0);
  });
  it('removes its overlays when the animation ends or is cancelled', async () => {
    const { deps, overlays } = setup();
    celebrateClose(true, { getBoundingClientRect: () => rect(5, 5) }, deps);
    overlays[0]!.o.resolve();
    overlays[1]!.o.resolve(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(overlays.every((x) => x.o.removed)).toBe(true);
  });
});
