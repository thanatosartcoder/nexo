export const OPEN_DELAY_MS = 350;
export const CLOSE_DELAY_MS = 150;

export interface HoverIntent {
  /** Pointer entered the anchor or the card. */
  enter(): void;
  /** Pointer left the anchor or the card; ignored while it holds keyboard focus. */
  leave(): void;
  /** Keyboard focus: opens at once. */
  focus(): void;
  /** Focus left: closes after the close delay unless the pointer is over it or focus comes back. */
  blur(): void;
  /** Esc, scroll: closes at once. */
  close(): void;
  /** Clears every timer (unmount). */
  dispose(): void;
  isOpen(): boolean;
}

interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Open/close timing for the profile hover card (Phase 23 §4.2): 350 ms to open on hover, 150 ms to close after
 * leaving, instant on focus, Esc and scroll. At most one timer is pending, and none while idle.
 */
export function createHoverIntent(onChange: (open: boolean) => void, timers: Timers = realTimers): HoverIntent {
  let open = false;
  let timer: unknown;
  const cancel = () => {
    if (timer !== undefined) timers.clear(timer);
    timer = undefined;
  };
  const setOpen = (next: boolean) => {
    cancel();
    if (open === next) return;
    open = next;
    onChange(next);
  };
  const later = (next: boolean, ms: number) => {
    cancel();
    if (open === next) return;
    timer = timers.set(() => {
      timer = undefined;
      setOpen(next);
    }, ms);
  };
  // Hover and keyboard focus each hold the card open: leaving with focus inside (or blurring while hovered) keeps it.
  let hovered = false;
  let focused = false;
  return {
    enter: () => {
      hovered = true;
      later(true, OPEN_DELAY_MS);
    },
    leave: () => {
      hovered = false;
      if (focused) return;
      later(false, CLOSE_DELAY_MS);
    },
    focus: () => {
      focused = true;
      setOpen(true);
    },
    blur: () => {
      focused = false;
      if (hovered) return;
      later(false, CLOSE_DELAY_MS);
    },
    close: () => {
      hovered = false;
      focused = false;
      setOpen(false);
    },
    dispose: cancel,
    isOpen: () => open,
  };
}
