import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useHub } from '../../state/store';
import { AnchorActiveContext, anchorStyles } from './anchorStyles';
import { isLoginLike } from './Avatar';
import { cardPlacement, type CardPlacement } from './cardPlacement';
import { createHoverIntent, type HoverIntent } from './hoverIntent';
import { POPOVER, PROFILE_CARD_WIDTH, ProfileCard } from './ProfileCard';

export interface ProfileAnchorProps {
  login: string;
  isBot?: boolean;
  /** Set false inside another interactive element (e.g. the list row button) to avoid nested tab stops; hover still works. */
  focusable?: boolean;
  children: ReactNode;
}

/** Keyboard focus only: a mouse click that focuses the anchor should not skip the hover delay. */
function isKeyboardFocus(el: EventTarget): boolean {
  try {
    return (el as Element).matches(':focus-visible');
  } catch {
    return true;
  }
}

const samePlacement = (a: CardPlacement | null, b: CardPlacement) =>
  !!a && a.left === b.left && a.top === b.top && a.dir === b.dir && a.width === b.width && a.maxHeight === b.maxHeight;

/**
 * Wraps an avatar plus `@login` and shows the profile card (Phase 23 §4.2): 250 ms after the pointer enters,
 * at once on keyboard focus; closes 150 ms after the pointer leaves (the card counts as part of the anchor),
 * on blur, on Esc and when anything outside the card scrolls. The first open requests the profile. ArrowDown on a
 * focused anchor moves focus to the card's `@login` link; Esc from inside the card returns focus to the anchor.
 * Hover, keyboard focus or an open card highlight the anchor at once (underline, strong text, avatar ring).
 */
export function ProfileAnchor({ login, isBot, focusable = true, children }: ProfileAnchorProps) {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const intentRef = useRef<HoverIntent | null>(null);
  intentRef.current ??= createHoverIntent(setOpen);
  const intent = intentRef.current;
  const anchorRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const loadGhProfile = useHub((s) => s.loadGhProfile);

  useEffect(() => () => intent.dispose(), [intent]);
  useEffect(() => {
    if (open) loadGhProfile(login, isBot);
  }, [open, login, isBot, loadGhProfile]);

  const onFocus = (e: FocusEvent) => {
    if (!isKeyboardFocus(e.target)) return;
    if (e.target === anchorRef.current) setFocusVisible(true);
    intent.focus();
  };
  const onBlur = (e: FocusEvent) => {
    if (e.target === anchorRef.current) setFocusVisible(false);
    intent.blur();
  };
  const onEnter = () => {
    setHovered(true);
    intent.enter();
  };
  const onLeave = () => {
    setHovered(false);
    intent.leave();
  };
  const active = hovered || open || focusVisible;

  // Not a user login (team `org/slug`, git name): plain layout, no card, no profile request.
  if (!isLoginLike(login)) return <span style={anchorStyles(false, false)}>{children}</span>;
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' || e.target !== anchorRef.current || !intent.isOpen()) return;
    const link = cardRef.current?.querySelector('a');
    if (!link) return;
    e.preventDefault();
    link.focus();
  };

  return (
    <span
      ref={anchorRef}
      data-login={login}
      data-bot={isBot ? '' : undefined}
      tabIndex={focusable ? 0 : undefined}
      aria-haspopup="dialog"
      aria-expanded={focusable ? open : undefined}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      style={anchorStyles(active)}
    >
      <AnchorActiveContext.Provider value={active}>{children}</AnchorActiveContext.Provider>
      {open && <HoverCard anchor={anchorRef} cardRef={cardRef} login={login} isBot={isBot} intent={intent} />}
    </span>
  );
}

/**
 * Portal to `document.body` with `position: fixed`, so no scrolling ancestor clips it. It is measured before paint
 * (anchor rect + the card's natural height) and again on window resize and when its content changes (skeleton →
 * data). Rather than following the anchor on scroll, any scroll outside the card closes it.
 */
function HoverCard({
  anchor,
  cardRef: ref,
  login,
  isBot,
  intent,
}: {
  anchor: RefObject<HTMLSpanElement | null>;
  cardRef: RefObject<HTMLDivElement | null>;
  login: string;
  isBot?: boolean;
  intent: HoverIntent;
}) {
  const entry = useHub((s) => s.ghProfiles[login]);
  const viewer = useHub((s) => s.prViewerLogin);
  const isViewer = !!viewer && viewer.toLowerCase() === login.toLowerCase();
  const [pos, setPos] = useState<CardPlacement | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const a = anchor.current;
      const el = ref.current;
      if (!a || !el) return;
      const next = cardPlacement(a.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, { width: PROFILE_CARD_WIDTH, height: el.scrollHeight });
      setPos((p) => (samePlacement(p, next) ? p : next));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [anchor, entry]);

  useEffect(() => {
    const onScroll = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) intent.close();
    };
    // Capture phase while open, so this Esc only closes the card and never reaches the PR-screen dialogs too.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !intent.isOpen()) return;
      e.stopPropagation();
      e.preventDefault();
      if (ref.current?.contains(document.activeElement)) anchor.current?.focus();
      intent.close();
    };
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [intent, anchor, ref]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={login}
      className={POPOVER}
      style={{
        position: 'fixed',
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        width: pos?.width ?? PROFILE_CARD_WIDTH,
        maxHeight: pos?.maxHeight,
        marginTop: 0,
        overflowY: 'auto',
        visibility: pos ? undefined : 'hidden',
      }}
      onPointerEnter={intent.enter}
      onPointerLeave={intent.leave}
      // The anchor may sit inside the list row <button>; React bubbles portal clicks through it.
      onClick={(e) => e.stopPropagation()}
    >
      {/* The card is a React child of the anchor: reset the context so its own avatar has no ring. */}
      <AnchorActiveContext.Provider value={false}>
        <ProfileCard login={login} isBot={isBot} entry={entry} isViewer={isViewer} />
      </AnchorActiveContext.Provider>
    </div>,
    document.body,
  );
}
