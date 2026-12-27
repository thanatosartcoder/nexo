import type { RefObject } from 'react';
import type { Object3D } from 'three';

export interface LabelEntry {
  obj: Object3D;
  /** Ref to the label pill; drei Html mounts it asynchronously, so it is read at use time (never cached). */
  el: RefObject<HTMLElement | null>;
  anchorY: number;
  chars: number;
  priority: number;
  always: boolean;
}

/** Live label anchors of the mounted buildings, read by LabelCollider every rendered frame. */
export const labelRegistry = new Map<string, LabelEntry>();
