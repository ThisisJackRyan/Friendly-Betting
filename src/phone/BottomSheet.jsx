'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { holdBackground } from '../platform/modalBackground';
import { prefersReducedMotion } from './createMotion';

// A downward drag past this many pixels, or a quick flick, closes the sheet.
const SWIPE_CLOSE_PX = 80;
const FLICK_PX = 24;
const FLICK_SPEED = 0.5;
// Movement under this is still a tap.
const DRAG_SLOP_PX = 6;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// One curve for every move: quick off the mark, a long soft landing.
const EASING = 'cubic-bezier(0.32, 0.72, 0, 1)';
const OPEN_MS = 420;
const CLOSE_MS = 280;
const RESIZE_MS = 320;
// After a step change its buttons ignore taps this long, so a double tap on a
// menu row never lands on the confirm that slid in under it.
const SWAP_GUARD_MS = 400;

// No Web Animations (jsdom, old browsers) or reduced motion: every change is
// instant.
function canAnimate(node) {
  return typeof node?.animate === 'function' && !prefersReducedMotion();
}

function isDialogWidth() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 768px)').matches;
}

// Off screen: below the bottom edge (its shadow too), or for the centered
// dialog from 768px, faded and a touch lower.
function hiddenFrame(sheet) {
  return isDialogWidth()
    ? { transform: 'translateY(12px) scale(0.98)', opacity: 0 }
    : { transform: `translateY(${sheet.offsetHeight + 56}px)`, opacity: 1 };
}

// Where it is right now, mid-move or under a finger.
function currentFrame(node) {
  const { transform, opacity } = window.getComputedStyle(node);
  return { transform, opacity };
}

function shiftOf(node) {
  const { transform } = window.getComputedStyle(node);
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0;
  return new DOMMatrixReadOnly(transform).m42;
}

// The bet's one bottom sheet: Manage bet and each of its steps (the close
// time, Stop voting, Call off, Who won). It slides up over a fading scrim and
// closes on a swipe down, the scrim or Escape; from 768px it is a centered
// dialog. A new `step` swaps the content inside the same sheet, which grows
// or shrinks to fit, so moving from the menu to a step never closes one sheet
// to open another. `home` is the step the others come from, so the way back
// moves the other way.
//
// `busy` (a save in flight) keeps the sheet up until the outcome. Focus moves
// to the step's [data-autofocus] or the sheet itself, stays inside, and goes
// back to the opener on close. While it slides away the sheet is inert, the
// page is live again, and the last content stays on it.
export default function BottomSheet({ open, step, home = '', title, busy = false, onClose, children }) {
  const titleId = useId();
  const sheetRef = useRef(null);
  const scrimRef = useRef(null);
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const moves = useRef([]);
  const drag = useRef(null);
  // `turn` counts steps shown, so each one mounts fresh, even the same step
  // opened again while it was still sliding away.
  const [view, setView] = useState({ present: false, open: false, step: '', enter: '', turn: 0 });
  if (open && (!view.open || view.step !== step)) {
    const swap = step === home ? 'back' : 'forward';
    setView({ present: true, open: true, step, enter: view.present ? swap : '', turn: view.turn + 1 });
  } else if (!open && view.open) {
    setView({ ...view, open: false });
  }
  const { present } = view;
  const shown = useRef(null);
  if (open) shown.current = { title, children };

  // Slides (or fades) the sheet and its scrim to open or closed from wherever
  // they are, so a change of mind mid-move never jumps. False: no motion.
  const move = (to, fresh) => {
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    const from = fresh ? [hiddenFrame(sheet), { opacity: 0 }] : [currentFrame(sheet), { opacity: window.getComputedStyle(scrim).opacity }];
    moves.current.forEach((animation) => animation.cancel());
    moves.current = [];
    sheet.style.transform = '';
    scrim.style.opacity = '';
    if (!canAnimate(sheet)) return false;
    const opening = to === 'open';
    const end = opening ? { transform: 'none', opacity: 1 } : hiddenFrame(sheet);
    const timing = { duration: opening ? OPEN_MS : CLOSE_MS, easing: EASING, fill: opening ? 'none' : 'forwards' };
    moves.current = [
      sheet.animate([from[0], end], timing),
      scrim.animate([from[1], { opacity: opening ? 1 : 0 }], timing),
    ];
    return true;
  };

  const wasOpen = useRef(false);
  const wasPresent = useRef(false);
  useLayoutEffect(() => {
    const fresh = !wasPresent.current;
    wasPresent.current = present;
    if (!present || wasOpen.current === open) return;
    wasOpen.current = open;
    drag.current = null;
    if (open) {
      move('open', fresh);
      return;
    }
    const gone = () => setView((last) => ({ ...last, present: false, open: false, step: '', enter: '' }));
    if (move('closed', false)) moves.current[0].onfinish = gone;
    else gone();
  }, [open, present]);

  // The page behind is inert while the sheet is up. A layout effect, so the
  // opener is saved before any step moves focus into the sheet.
  useLayoutEffect(() => (open && present ? holdBackground(sheetRef.current) : undefined), [open, present]);

  useEffect(() => {
    if (!open || !present) return;
    const sheet = sheetRef.current;
    scrollRef.current.scrollTop = 0;
    const target = sheet.querySelector('[data-autofocus]');
    if (target) target.focus({ preventScroll: true });
    else if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
  }, [open, present, view.turn]);

  useLayoutEffect(() => {
    if (!open || !view.enter) return undefined;
    const sheet = sheetRef.current;
    sheet.dataset.swapping = '';
    const clear = () => { delete sheet.dataset.swapping; };
    const timer = setTimeout(clear, SWAP_GUARD_MS);
    return () => {
      clearTimeout(timer);
      clear();
    };
  }, [open, view.enter, view.turn]);

  // Disabled buttons drop focus; hold it on the sheet until the outcome.
  useEffect(() => {
    if (open && busy) sheetRef.current?.focus({ preventScroll: true });
  }, [open, busy]);

  // The sheet eases to its new height whenever its content changes size: a
  // new step, a picked winner's preview, an error line.
  useLayoutEffect(() => {
    if (!present || typeof ResizeObserver === 'undefined') return undefined;
    const sheet = sheetRef.current;
    const scroller = scrollRef.current;
    const content = contentRef.current;
    let height = sheet.offsetHeight;
    let inner = content.offsetHeight;
    let resize = null;
    // What a choice just added (the result preview), when it is taller than
    // the sheet can grow.
    const reveal = () => {
      delete sheet.dataset.resizing;
      if (!sheet.querySelector('[data-reveal]')) return;
      scroller.scrollTo?.({ top: scroller.scrollHeight, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    };
    const observer = new ResizeObserver(() => {
      const from = resize?.playState === 'running' ? sheet.offsetHeight : height;
      resize?.cancel();
      resize = null;
      delete sheet.dataset.resizing;
      height = sheet.offsetHeight;
      const grew = content.offsetHeight > inner + 1;
      inner = content.offsetHeight;
      // Already as tall as it gets: only the content moves.
      if (Math.abs(height - from) < 2 || !canAnimate(sheet)) {
        if (grew) reveal();
        return;
      }
      sheet.dataset.resizing = '';
      resize = sheet.animate([{ height: `${from}px` }, { height: `${height}px` }], { duration: RESIZE_MS, easing: EASING });
      resize.onfinish = () => {
        if (grew) reveal();
        else delete sheet.dataset.resizing;
      };
    });
    observer.observe(content);
    return () => {
      observer.disconnect();
      resize?.cancel();
    };
  }, [present]);

  const close = () => {
    if (open && !busy) onClose();
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    // Keep focus inside the sheet.
    const items = [...sheetRef.current.querySelectorAll(FOCUSABLE)];
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === sheetRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  // Swipe down: the sheet follows the finger and the scrim clears with it.
  // On the content, only from the top of its scroll, so a scroll is never a
  // close; the handle always works.
  // Written straight to the elements: no render per touch move.
  const onTouchStart = (event) => {
    // A second finger ends the swipe: back up.
    if (drag.current?.on) move('open', false);
    drag.current = null;
    if (!open || busy || isDialogWidth() || event.touches.length > 1) return;
    if (scrollRef.current.scrollTop > 0 && scrollRef.current.contains(event.target)) return;
    const { clientX, clientY } = event.touches[0];
    drag.current = { x: clientX, y: clientY, base: 0, shift: 0, speed: 0, lastY: clientY, lastAt: event.timeStamp, on: false };
  };
  const onTouchMove = (event) => {
    const state = drag.current;
    if (!state) return;
    const { clientX, clientY } = event.touches[0];
    const dy = clientY - state.y;
    if (!state.on) {
      const dx = Math.abs(clientX - state.x);
      if (Math.max(dx, Math.abs(dy)) < DRAG_SLOP_PX) return;
      // Sideways, or up into the content's own scroll: not a swipe down.
      if (dy <= 0 || dx > dy) {
        drag.current = null;
        return;
      }
      state.on = true;
      state.y = clientY;
      // Caught while still sliding up: carry on from there.
      state.base = Math.max(0, shiftOf(sheetRef.current));
      moves.current.forEach((animation) => animation.cancel());
      moves.current = [];
    }
    const elapsed = event.timeStamp - state.lastAt;
    if (elapsed > 0) state.speed = (clientY - state.lastY) / elapsed;
    state.lastY = clientY;
    state.lastAt = event.timeStamp;
    state.shift = Math.max(0, state.base + clientY - state.y);
    sheetRef.current.style.transform = `translateY(${state.shift}px)`;
    scrimRef.current.style.opacity = String(Math.max(0, 1 - state.shift / (sheetRef.current.offsetHeight || 1)));
  };
  const onTouchEnd = (event) => {
    const state = drag.current;
    drag.current = null;
    if (!state?.on) return;
    const flick = state.shift > FLICK_PX && state.speed > FLICK_SPEED && event.timeStamp - state.lastAt < 100;
    if (event.type !== 'touchcancel' && !busy && (state.shift > SWIPE_CLOSE_PX || flick)) onClose();
    else move('open', false);
  };

  if (!present) return null;

  return createPortal(
    <div className="sheet-layer" aria-hidden={open ? undefined : 'true'} data-closing={open ? undefined : ''}>
      <div ref={scrimRef} className="sheet-scrim" aria-hidden="true" data-testid="sheet-scrim" onClick={close} />
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        inert={!open}
        onKeyDown={onKeyDown}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <span className="sheet-handle" aria-hidden="true" />
        <div ref={scrollRef} className="sheet-scroll">
          <div ref={contentRef}>
            <div key={view.turn} className="sheet-step" data-enter={view.enter || undefined}>
              <h2 id={titleId} className="sheet-title">{shown.current.title}</h2>
              {shown.current.children}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// The buttons that end every step: the main one, then the quiet way out.
// They stay in view under content too long for the screen.
export function SheetActions({ children }) {
  return <div className="sheet-actions">{children}</div>;
}

// A step that confirms something the creator can't take back. The way out
// takes focus on open. While the action is in flight both are disabled, so
// the outcome always lands here.
export function SheetConfirm({ copy, confirmLabel, busyLabel, cancelLabel = 'Keep it', busy, error, onConfirm, onCancel }) {
  return (
    <>
      <p className="sheet-copy">{copy}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <SheetActions>
        <button type="button" className="danger press" disabled={busy} onClick={onConfirm}>
          {busy ? busyLabel : confirmLabel}
        </button>
        <button type="button" className="text-link sheet-cancel" data-autofocus disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
      </SheetActions>
    </>
  );
}
