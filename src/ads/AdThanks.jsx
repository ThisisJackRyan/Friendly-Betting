import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import GoProLink from '../phone/GoProLink';
import { prefersReducedMotion } from '../phone/createMotion';

export const AD_THANKS_LINE = 'Thanks for watching. That keeps Friendly free.';

// The thank-you after an interstitial. A fixed full-screen layer on
// document.body, so nothing under it moves. A tap anywhere continues; with
// autoContinueMs it also continues by itself. onContinue runs inside the tap's
// click handler, so a caller can open navigator.share from it. With no label
// there is no visible button: a transparent control covers the layer, named
// by the thank-you line, so it still takes focus and Enter or Space.
// It slides in like a pushed screen (.ad-thanks in phone.css) and, once it
// continues, slides out the same way for THANKS_EXIT_MS (see useThanksExit).
export const THANKS_EXIT_MS = 180;

export const thanksLayerStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 2147483000,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: 24,
  padding: 'calc(env(safe-area-inset-top) + 24px) calc(env(safe-area-inset-right) + 24px) calc(env(safe-area-inset-bottom) + 24px) calc(env(safe-area-inset-left) + 24px)',
  boxSizing: 'border-box',
  background: 'var(--page, #f6f7f2)',
  color: 'var(--ink, #203b2e)',
  fontFamily: 'inherit',
  textAlign: 'center',
  cursor: 'pointer',
};

// The exit's length lives here only; phone.css reads it as --thanks-exit.
const leavingLayerStyle = { ...thanksLayerStyle, '--thanks-exit': `${THANKS_EXIT_MS}ms` };

const line = {
  margin: 0,
  maxWidth: 320,
  fontSize: 22,
  fontWeight: 700,
  lineHeight: 1.3,
  letterSpacing: '-0.01em',
};

export const continueButtonStyle = {
  minHeight: 44,
  minWidth: 44,
  width: 'min(320px, 100%)',
  gap: 8,
};

export const coverButtonStyle = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  margin: 0,
  padding: 0,
  border: 0,
  background: 'transparent',
  cursor: 'pointer',
};

// Whether focus may go back to the page once a thank-you closes: only when
// nothing else has taken it since. Focus is on the body or nowhere (where it
// lands as the layer goes), on a node already removed, or still in the layer.
export function focusIsFree(doc = document) {
  const active = doc.activeElement;
  return !active || active === doc.body || !active.isConnected || Boolean(active.closest?.('[data-ad-thanks]'));
}

// Keeps a closed thank-you on screen while it slides out. onContinue still
// runs at once (inside the tap, for navigator.share); only the layer lingers,
// hidden from assistive tech, and it swallows taps so none lands on the Go Pro
// link or on a screen the user can't see yet. leave(thanks) starts the exit for the
// thank-you that was up; `leaving` is that thank-you until it is gone. With
// reduced motion there is no exit: the layer goes at once.
export function useThanksExit() {
  const [leaving, setLeaving] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const leave = useCallback((props) => {
    clearTimeout(timer.current);
    if (!props || prefersReducedMotion()) {
      setLeaving(null);
      return;
    }
    setLeaving(props);
    timer.current = setTimeout(() => setLeaving(null), THANKS_EXIT_MS);
  }, []);
  return [leaving, leave];
}

export default function AdThanks({ onContinue, autoContinueMs = 0, label, leaving = false }) {
  const button = useRef(null);
  const layer = useRef(null);
  const done = useRef(false);
  const finish = useRef(onContinue);
  finish.current = () => {
    if (done.current) return;
    done.current = true;
    // Let go of focus before the layer turns aria-hidden on its way out.
    if (layer.current?.contains(document.activeElement)) document.activeElement.blur();
    onContinue?.();
  };

  useEffect(() => {
    // On its way out it holds nothing: no timer and no focus (a key can't
    // reach the page under it). Taps on it do nothing: it has continued.
    if (leaving) {
      done.current = true;
      if (layer.current?.contains(document.activeElement)) document.activeElement.blur();
      return undefined;
    }
    button.current?.focus();
    const timer = autoContinueMs > 0 ? setTimeout(() => finish.current(), autoContinueMs) : null;
    // While it is up, focus stays on its one button: Tab, a click on the
    // page under it, or a script can't move focus behind the layer.
    const keep = (event) => {
      if (layer.current && !layer.current.contains(event.target)) button.current?.focus();
    };
    document.addEventListener('focusin', keep);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('focusin', keep);
    };
  }, [autoContinueMs, leaving]);

  const view = (
    <div
      ref={layer}
      role={leaving ? undefined : 'dialog'}
      aria-modal={leaving ? undefined : 'true'}
      aria-labelledby={leaving ? undefined : 'ad-thanks-line'}
      aria-hidden={leaving || undefined}
      className={leaving ? 'ad-thanks is-leaving' : 'ad-thanks'}
      style={leaving ? leavingLayerStyle : thanksLayerStyle}
      data-testid="ad-thanks"
      data-ad-thanks=""
      onClick={() => finish.current()}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        event.preventDefault();
        // Tab only moves between the layer's own controls: its button and,
        // when it's there, the Go Pro link.
        const controls = [...layer.current.querySelectorAll('button, a[href]')];
        const at = controls.indexOf(document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        const next = at < 0 ? button.current : controls[(at + step + controls.length) % controls.length];
        next?.focus();
      }}
    >
      {/* No box of its own, so the layout is the layer's. While it slides
          out its contents are inert: no focus, and a tap lands on the layer,
          which has already continued, never on a link or the page. */}
      <div style={{ display: 'contents' }} inert={leaving || undefined}>
        <p id={leaving ? undefined : 'ad-thanks-line'} style={line}>{AD_THANKS_LINE}</p>
        {/* Above the cover button, and its tap goes to /pro without continuing. */}
        <GoProLink className="ad-thanks-pro" onClick={(event) => event.stopPropagation()} />
        {/* The button's click bubbles to the layer, which continues once. */}
        {label ? (
          <button ref={button} type="button" className="cta press" style={continueButtonStyle}>
            {label}
          </button>
        ) : (
          <button ref={button} type="button" aria-label={AD_THANKS_LINE} style={coverButtonStyle} />
        )}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? view : createPortal(view, document.body);
}
