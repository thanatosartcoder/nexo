import type { Object3D } from 'three';

export interface LabelEntry {
  obj: Object3D;
  /** Label pill DOM node; its opacity is driven by LabelCollider (no React renders). */
  el: HTMLElement | null;
  anchorY: number;
  chars: number;
  priority: number;
  always: boolean;
}

/** Live label anchors of the mounted buildings, read by LabelCollider every rendered frame. */
export const labelRegistry = new Map<string, LabelEntry>();
