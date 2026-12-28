/** Anchor box in viewport coordinates (a DOMRect satisfies it). */
export interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface CardPlacement {
  left: number;
  top: number;
  dir: 'down' | 'up';
  /** Width after clamping to the viewport. */
  width: number;
  /** Room on the chosen side; the card scrolls past it. */
  maxHeight: number;
}

/**
 * Where a fixed-position card goes next to its anchor (Phase 23 §4.2). Same idea as LumiPanel's placement, kept
 * separate so the eager Lumi chunk is not touched: open below when the card fits there, otherwise on the side with
 * more room; `margin` is both the gap to the anchor and the minimum distance to the window edges.
 */
export function cardPlacement(
  anchor: AnchorRect,
  viewport: { width: number; height: number },
  card: { width: number; height: number },
  margin = 8,
): CardPlacement {
  const below = viewport.height - anchor.bottom - 2 * margin;
  const above = anchor.top - 2 * margin;
  const dir = card.height <= below || below >= above ? 'down' : 'up';
  const maxHeight = Math.max(0, Math.floor(dir === 'down' ? below : above));
  const height = Math.min(card.height, maxHeight);
  const width = Math.max(0, Math.min(card.width, viewport.width - 2 * margin));
  const maxLeft = viewport.width - margin - width;
  const left = Math.round(Math.min(Math.max(anchor.left, margin), Math.max(margin, maxLeft)));
  const top = Math.round(dir === 'down' ? anchor.bottom + margin : anchor.top - margin - height);
  return { left, top, dir, width, maxHeight };
}
