'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalBackground } from '../platform/modalBackground';
import { CLOSE_TIME_COPY } from './closeTime';

// A downward drag past this many pixels closes the sheet (as AccountSheet).
const SWIPE_CLOSE_PX = 80;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

// The creator's Manage bet sheet on the bet page (useCreatorTools with
// `manage`). The Account sheet's pattern: a bottom sheet below 768px (grab
// handle, swipe down, scrim or Escape to close), a centered dialog from
// 768px. Focus stays inside and goes back to Manage bet on close. `children`
// are the rows, or the close-time editor in their place.
export default function ManageBetSheet({ title, showCancel = true, onClose, children }) {
  const titleId = useId();
  const sheetRef = useRef(null);
  const drag = useRef(null);
  const [mounted, setMounted] = useState(false);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    setMounted(true);
  }, []);

  useModalBackground(sheetRef, mounted);

  useEffect(() => {
    if (mounted) sheetRef.current?.focus();
  }, [mounted]);

  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    // Keep focus inside the sheet.
    const items = [...sheetRef.current.querySelectorAll(FOCUSABLE)].filter((node) => node !== sheetRef.current);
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

  // Swipe down: the sheet follows the finger and closes past the threshold.
  // Only from the top of the sheet's scroll, so a scroll is never a close.
  const onTouchStart = (event) => {
    if (sheetRef.current?.scrollTop > 0) return;
    drag.current = { y: event.touches[0].clientY, dy: 0 };
  };
  const onTouchMove = (event) => {
    if (!drag.current) return;
    const dy = Math.max(0, event.touches[0].clientY - drag.current.y);
    drag.current.dy = dy;
    setOffset(dy);
  };
  const onTouchEnd = () => {
    if (!drag.current) return;
    const { dy } = drag.current;
    drag.current = null;
    setOffset(0);
    if (dy > SWIPE_CLOSE_PX) onClose();
  };

  if (!mounted) return null;

  return createPortal(
    <div className="push-sheet-layer manage-sheet-layer">
      <div className="push-sheet-scrim" aria-hidden="true" data-testid="manage-sheet-scrim" onClick={onClose} />
      <div
        ref={sheetRef}
        tabIndex={-1}
        className="push-sheet account-sheet manage-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={offset ? { transform: `translateY(${offset}px)`, transition: 'none' } : undefined}
        onKeyDown={onKeyDown}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <span className="account-sheet-handle" aria-hidden="true" />
        <h2 id={titleId} className="push-sheet-title manage-sheet-title">{title}</h2>
        {children}
        {showCancel && (
          <button type="button" className="manage-sheet-cancel press" onClick={onClose}>
            {CLOSE_TIME_COPY.cancel}
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
