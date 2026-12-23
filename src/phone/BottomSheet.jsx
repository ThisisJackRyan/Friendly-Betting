'use client';

import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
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
const IN_MS = 400;
const OUT_MS = 240;
const RESIZE_MS = 320;
// Turning into the page (`become`): the sheet grows over the page's content
// while its own fades, then the new page comes in around the card they share.
const GROW_MS = 280;
const GROW_FADE_MS = 160;
const LAND_MS = 480;
const LIFT_FADE_MS = 240;
const WORDS_OUT_MS = 120;
const WORDS_IN_MS = 360;
// From the tap that opens the sheet or changes the step, buttons and the scrim
// ignore taps this long, so a double tap never lands on the confirm that comes
// up there, or closes it.
const OPEN_GUARD_MS = 300;
const SWAP_GUARD_MS = 500;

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

// `rect` as a clip of a full-screen layer. The bottom corners round apart from
// the top ones: a sheet ends square, a card round.
function clipTo(rect, layer, top, bottom) {
  const inset = [rect.top - layer.top, layer.right - rect.right, layer.bottom - rect.bottom, rect.left - layer.left]
    .map((side) => `${Math.max(0, side)}px`)
    .join(' ');
  return `inset(${inset} round ${top} ${top} ${bottom} ${bottom})`;
}

// The color behind a node: its own, or the nearest one under it.
function backdropOf(node) {
  for (let at = node; at; at = at.parentElement) {
    const color = window.getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') return color;
  }
  return '#fff';
}

// The sheet's own [data-lift] card, as a copy that stays put over everything
// while the sheet turns into the page.
function liftCard(sheet) {
  const card = sheet.querySelector('[data-lift]');
  if (!card) return null;
  const rect = card.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.className = 'sheet-layer sheet-lift';
  layer.setAttribute('aria-hidden', 'true');
  const box = document.createElement('div');
  box.className = 'settle';
  box.style.cssText = `position:absolute;left:${rect.left}px;top:${rect.top}px;width:${rect.width}px`;
  box.appendChild(card.cloneNode(true));
  layer.appendChild(box);
  document.body.appendChild(layer);
  card.style.visibility = 'hidden';
  return { layer, box, rect };
}

// The new page, from behind the sheet. Its [data-land] card starts where the
// lifted one is, and the two glide home as one, taking on its size, while the
// lifted one fades, its words first. The rest fades in around them. With no
// card to share, the whole page slides up instead.
function landPage(page, lift) {
  const card = lift && page.querySelector('[data-land]');
  if (!card) {
    lift?.layer.remove();
    // What shows until the page is back in place stays the page's color.
    const color = backdropOf(page);
    page.parentElement.animate([{ backgroundColor: color }, { backgroundColor: color }], { duration: LAND_MS });
    page.animate([
      { transform: `translateY(${Math.round(page.offsetHeight * 0.35)}px)`, opacity: 0 },
      { opacity: 1, offset: 0.5 },
      { transform: 'none', opacity: 1 },
    ], { duration: LAND_MS, easing: EASING });
    return;
  }
  const timing = { duration: LAND_MS, easing: EASING };
  for (let at = card; at !== page; at = at.parentElement) {
    [...at.parentElement.children].filter((node) => node !== at).forEach((node) => {
      node.animate([{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], timing);
    });
  }
  const { rect } = lift;
  const home = card.getBoundingClientRect();
  const x = rect.left - home.left;
  const y = rect.top - home.top;
  const radius = window.getComputedStyle(card).borderTopLeftRadius || '0px';
  const right = Math.max(0, home.width - rect.width);
  const bottom = Math.max(0, home.height - rect.height);
  card.animate([
    { transform: `translate(${x}px, ${y}px)`, clipPath: `inset(0px ${right}px ${bottom}px 0px round ${radius})` },
    { transform: 'none', clipPath: `inset(0px 0px 0px 0px round ${radius})` },
  ], timing);
  lift.box.animate([{ transform: 'none' }, { transform: `translate(${-x}px, ${-y}px)` }], { ...timing, fill: 'forwards' });
  const copy = lift.box.firstElementChild;
  // The old words go before the new ones come, so they never overlap, and keep
  // their lines while the card changes size.
  [...copy.children].forEach((node) => {
    node.style.width = `${node.offsetWidth}px`;
    node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: WORDS_OUT_MS, easing: 'ease-out', fill: 'forwards' });
  });
  [...card.children].forEach((node) => {
    node.animate([{ opacity: 0 }, { opacity: 0, offset: WORDS_OUT_MS / WORDS_IN_MS }, { opacity: 1 }], { duration: WORDS_IN_MS, easing: 'linear' });
  });
  lift.box.animate([{ opacity: 1 }, { opacity: 1, offset: WORDS_OUT_MS / LIFT_FADE_MS }, { opacity: 0 }], { duration: LIFT_FADE_MS, easing: 'linear', fill: 'forwards' })
    .onfinish = () => lift.layer.remove();
  copy.style.cssText += 'box-sizing:border-box;overflow:hidden';
  copy.animate([
    { width: `${rect.width}px`, height: `${rect.height}px`, borderRadius: window.getComputedStyle(copy).borderTopLeftRadius || '0px' },
    { width: `${home.width}px`, height: `${home.height}px`, borderRadius: radius },
  ], { ...timing, fill: 'forwards' });
  // A page in the background may never finish an animation.
  setTimeout(() => lift.layer.remove(), LAND_MS + 200);
}

function shiftOf(node) {
  const { transform } = window.getComputedStyle(node);
  if (!transform || transform === 'none' || typeof DOMMatrixReadOnly === 'undefined') return 0;
  return new DOMMatrixReadOnly(transform).m42;
}

// The app's one bottom sheet: Manage bet and each of its steps (the close
// time, Stop voting, Call off, Who won), the Account sheet with its Log out?,
// and every confirm (ConfirmDialog). It slides up over a fading scrim and
// closes on a swipe down, the scrim or Escape; from 768px it is a centered
// dialog. Every change of `step`, there or back, moves the same way: the sheet
// slides out with its old content and comes back in with the new, over a
// scrim that holds still.
//
// `holding` keeps the scrim up with the sheet away: Pick the winner tries an
// ad between the menu and its step, and that has to look like any other step.
//
// `busy` (a save in flight) keeps the sheet up until the outcome. Focus moves
// to the step's [data-autofocus] or the sheet itself, stays inside, and goes
// back to the opener on close. While it slides away the sheet is inert and
// the last content stays on it.
//
// ref.become(page): for a step that ends in a new page (Settle & notify). The
// sheet grows over `page`, the element that scrolls the page's content, and
// the promise resolves once it hides it: true then, or false at once with no
// motion. The caller changes the page and closes the sheet in one update, and
// the sheet's [data-lift] card glides to the page's [data-land] one. Keep it
// `busy` meanwhile.
export default function BottomSheet({ ref, open, step, holding = false, title, busy = false, onClose, children }) {
  const titleId = useId();
  const sheetRef = useRef(null);
  const scrimRef = useRef(null);
  const coverRef = useRef(null);
  const scrollRef = useRef(null);
  const contentRef = useRef(null);
  const drag = useRef(null);
  // What is on the sheet. `turn` counts steps shown, so each mounts fresh.
  const [view, setView] = useState({ present: false, step: '', turn: 0 });
  const show = (next) => setView((last) => ({ present: true, step: next, turn: last.turn + 1 }));
  const gone = () => setView((last) => ({ ...last, present: false, step: '' }));
  if (open && !view.present) show(step);
  const { present } = view;
  // Up with the step that was asked for, not on its way out.
  const live = open && present && view.step === step;
  const dimmed = present && (open || holding);
  const shown = useRef(null);
  if (live) shown.current = { title, children };
  // The latest props, for a slide that ends later.
  const latest = useRef(null);
  latest.current = { open, step, dimmed };

  // Where the sheet and the scrim are: `up` is where each is or is headed,
  // `still` once it is there. They move apart, so the scrim can hold.
  const sheetAt = useRef({ up: false, still: true, motion: null });
  const scrimAt = useRef({ up: false, still: true, motion: null });
  const turnAt = useRef(0);

  // The sheet is off screen: bring the next step in, or go once the scrim has
  // cleared too.
  const next = () => {
    if (sheetAt.current.up || !sheetAt.current.still) return;
    if (latest.current.open) show(latest.current.step);
    else if (!latest.current.dimmed && scrimAt.current.still) gone();
  };

  // Moves one of them from wherever it is, so a change of mind mid-slide never
  // jumps. Out, it stays hidden until it moves again.
  const travel = (node, at, up, from, to) => {
    at.motion?.cancel();
    node.style.transform = '';
    node.style.opacity = '';
    node.style.visibility = '';
    at.motion = null;
    at.up = up;
    at.still = false;
    const arrive = (motion) => {
      if (at.motion !== motion) return;
      at.still = true;
      if (up) return;
      node.style.visibility = 'hidden';
      next();
    };
    if (!canAnimate(node)) {
      arrive(null);
      return;
    }
    const motion = node.animate([from, to], { duration: up ? IN_MS : OUT_MS, easing: EASING, fill: up ? 'none' : 'forwards' });
    at.motion = motion;
    motion.onfinish = () => arrive(motion);
  };
  const moveSheet = (up, fresh = false) => {
    const sheet = sheetRef.current;
    const from = fresh ? hiddenFrame(sheet) : currentFrame(sheet);
    travel(sheet, sheetAt.current, up, from, up ? { transform: 'none', opacity: 1 } : hiddenFrame(sheet));
  };
  const moveScrim = (up, fresh = false) => {
    const scrim = scrimRef.current;
    const from = { opacity: fresh ? 0 : window.getComputedStyle(scrim).opacity };
    travel(scrim, scrimAt.current, up, from, { opacity: up ? 1 : 0 });
  };

  // The page the sheet has turned into, until it closes.
  const became = useRef(null);
  const lifted = useRef(null);
  useEffect(() => () => lifted.current?.layer.remove(), []);
  useImperativeHandle(ref, () => ({
    become: (page) => new Promise((resolve) => {
      const sheet = sheetRef.current;
      const cover = coverRef.current;
      if (!sheet || !page || !latest.current.open || !canAnimate(sheet)) {
        resolve(false);
        return;
      }
      const layer = cover.parentElement.getBoundingClientRect();
      const from = sheet.getBoundingClientRect();
      const to = page.getBoundingClientRect();
      const { borderTopLeftRadius: top, borderBottomLeftRadius: bottom, backgroundColor } = window.getComputedStyle(sheet);
      // A card's corners (the bet page from 768px) are its frame's.
      const frame = page.parentElement;
      const corner = Math.abs(frame.getBoundingClientRect().bottom - to.bottom) < 2
        ? window.getComputedStyle(frame).borderBottomLeftRadius || '0px'
        : '0px';
      lifted.current = liftCard(sheet);
      cover.style.display = 'block';
      const grow = { duration: GROW_MS, easing: EASING, fill: 'forwards' };
      const growing = cover.animate([
        { clipPath: clipTo(from, layer, top, bottom), backgroundColor },
        { clipPath: clipTo(to, layer, '0px', corner), backgroundColor: backdropOf(page) },
      ], grow);
      // Around a card that stays put, nothing else moves either.
      if (!lifted.current) {
        sheet.animate([{ transform: 'none' }, { transform: `translateY(${Math.min(to.top - from.top, 0) - 24}px)` }], grow);
      }
      sheet.animate([{ opacity: 1 }, { opacity: 0 }], { duration: GROW_FADE_MS, easing: 'ease-out', fill: 'forwards' });
      scrimRef.current.animate([{ opacity: 1 }, { opacity: 0 }], grow);
      // A page in the background may never finish an animation.
      let grown = false;
      const done = () => {
        if (grown) return;
        grown = true;
        became.current = page;
        resolve(true);
      };
      setTimeout(done, GROW_MS + 200);
      growing.onfinish = done;
    }),
  }), []);

  useLayoutEffect(() => {
    if (became.current && !open) {
      // In the same frame the sheet goes, once the caller's own effects have
      // put the new page in place (its scroll).
      const page = became.current;
      const lift = lifted.current;
      became.current = null;
      lifted.current = null;
      queueMicrotask(() => landPage(page, lift));
      gone();
      return;
    }
    if (!present) {
      sheetAt.current = { up: false, still: true, motion: null };
      scrimAt.current = { up: false, still: true, motion: null };
      return;
    }
    const fresh = turnAt.current !== view.turn;
    turnAt.current = view.turn;
    const { up: sheetUp } = sheetAt.current;
    if (dimmed !== scrimAt.current.up) moveScrim(dimmed, dimmed && scrimAt.current.still);
    if (live && (fresh || !sheetUp)) moveSheet(true, fresh);
    else if (!live && sheetUp) {
      drag.current = null;
      moveSheet(false);
    } else if (!live) next();
  }, [present, live, dimmed, view.turn, step]);

  // The page behind is inert while the scrim is up. A layout effect, so the
  // opener is saved before any step moves focus into the sheet.
  useLayoutEffect(() => (dimmed ? holdBackground(sheetRef.current) : undefined), [dimmed]);

  useEffect(() => {
    if (!live) return;
    const sheet = sheetRef.current;
    scrollRef.current.scrollTop = 0;
    const target = sheet.querySelector('[data-autofocus]');
    if (target) target.focus({ preventScroll: true });
    else if (!sheet.contains(document.activeElement)) sheet.focus({ preventScroll: true });
  }, [live, view.turn]);

  const guarded = useRef('');
  useLayoutEffect(() => {
    const from = guarded.current;
    if (!holding) guarded.current = open ? step : '';
    if (!open || from === step) return undefined;
    const layer = sheetRef.current;
    layer.dataset.swapping = '';
    const timer = setTimeout(() => { delete layer.dataset.swapping; }, from ? SWAP_GUARD_MS : OPEN_GUARD_MS);
    return () => {
      clearTimeout(timer);
      delete layer.dataset.swapping;
    };
  }, [open, step, holding]);

  // Disabled buttons drop focus; hold it on the sheet until the outcome.
  useEffect(() => {
    if (open && busy) sheetRef.current?.focus({ preventScroll: true });
  }, [open, busy]);

  // Within a step, the sheet eases to its new height when its content changes
  // size: a picked winner's preview, an error line. Each step starts over, so
  // one step's height never eases into another's.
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
      delete sheet.dataset.resizing;
    };
  }, [present, view.turn]);

  const close = () => {
    if (open && !busy) onClose();
  };

  // The second tap of a double tap lands here once the sheet has left from
  // under it: that is not a tap to close.
  const onScrimClick = () => {
    if (!('swapping' in sheetRef.current.dataset)) close();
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
  const settle = () => {
    moveSheet(true);
    moveScrim(true);
  };
  const onTouchStart = (event) => {
    // A second finger ends the swipe: back up.
    if (drag.current?.on) settle();
    drag.current = null;
    if (!live || busy || isDialogWidth() || event.touches.length > 1) return;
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
      // Caught while still sliding up: carry on from there, the scrim too.
      state.base = Math.max(0, shiftOf(sheetRef.current));
      state.dim = Number(window.getComputedStyle(scrimRef.current).opacity) || 1;
      sheetAt.current.motion?.cancel();
      scrimAt.current.motion?.cancel();
    }
    const elapsed = event.timeStamp - state.lastAt;
    if (elapsed > 0) state.speed = (clientY - state.lastY) / elapsed;
    state.lastY = clientY;
    state.lastAt = event.timeStamp;
    state.shift = Math.max(0, state.base + clientY - state.y);
    sheetRef.current.style.transform = `translateY(${state.shift}px)`;
    const height = sheetRef.current.offsetHeight;
    const left = (height - state.shift) / Math.max(1, height - state.base);
    scrimRef.current.style.opacity = String(state.dim * Math.min(1, Math.max(0, left)));
  };
  const onTouchEnd = (event) => {
    const state = drag.current;
    drag.current = null;
    if (!state?.on) return;
    const flick = state.shift > FLICK_PX && state.speed > FLICK_SPEED && event.timeStamp - state.lastAt < 100;
    if (event.type !== 'touchcancel' && !busy && (state.shift > SWIPE_CLOSE_PX || flick)) onClose();
    else settle();
  };

  if (!present) return null;

  return createPortal(
    <div className="sheet-layer" aria-hidden={live ? undefined : 'true'} data-closing={dimmed ? undefined : ''}>
      {/* A press here keeps focus in the sheet, so Escape still closes it. */}
      <div
        ref={scrimRef}
        className="sheet-scrim"
        aria-hidden="true"
        data-testid="sheet-scrim"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onScrimClick}
      />
      <div ref={coverRef} className="sheet-cover" aria-hidden="true" />
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        inert={!live}
        onKeyDown={onKeyDown}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <span className="sheet-handle" aria-hidden="true" />
        <div ref={scrollRef} className="sheet-scroll">
          <div ref={contentRef}>
            <div key={view.turn} className="sheet-step">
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

// A step that confirms something that can't be taken back. The way out
// takes focus on open. While the action is in flight both are disabled, so
// the outcome always lands here. `copy` is one line of text; `body` takes any
// content (a list) instead. `confirmClassName` swaps the red confirm for
// another button style.
export function SheetConfirm({
  copy,
  body = null,
  confirmLabel,
  confirmClassName = 'danger',
  busyLabel,
  cancelLabel = 'Keep it',
  busy,
  error,
  onConfirm,
  onCancel,
}) {
  return (
    <>
      {body ? <div className="sheet-copy">{body}</div> : <p className="sheet-copy">{copy}</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <SheetActions>
        <button type="button" className={`${confirmClassName} press`} disabled={busy} onClick={onConfirm}>
          {busy ? busyLabel : confirmLabel}
        </button>
        <button type="button" className="text-link sheet-cancel" data-autofocus disabled={busy} onClick={onCancel}>
          {cancelLabel}
        </button>
      </SheetActions>
    </>
  );
}
