'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { saveBet } from './api';
import { SheetActions } from './BottomSheet';
import { closesInputValue, friendlyError, votingOpen } from './model';
import { CLOSE_TIME_COPY, closedOnSchedule, toLocalInputValue, validateFutureCloses } from './closeTime';

// Phones get the empty field to tap, not focus in it: iOS would pop the date
// wheel straight away. Guarded for jsdom and the server, which have no
// matchMedia; they count as phones.
function focusesInput() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return Boolean(window.matchMedia('(min-width: 768px)').matches);
  } catch {
    return false;
  }
}

// The creator sets, changes or removes an open bet's close time, in the bet's
// bottom sheet (BottomSheet). Writes only closesAt, through saveBet. Once voting has stopped (Stop
// voting, or the close time passed) the same editor reopens voting with a new
// future time. onSaved(closesAt) lets the screen show the new time before the
// snapshot brings it, onClose runs after a save or Cancel, and onBusy(busy)
// holds the sheet up while a save is in flight.
const CloseTimeEditor = ({ bet, code, disabled = false, onBusy, onSaved, onClose }) => {
  const inputId = useId();
  const errorId = useId();
  const live = votingOpen(bet);
  const hasFutureTime = Boolean(bet?.closesAt) && live;
  const [reopen] = useState(!live);
  // A close time that passed on its own can be removed too, which reopens
  // voting; a bet ended by Stop voting only reopens with a new time.
  const [pastSchedule] = useState(() => !live && closedOnSchedule(bet));
  const [value, setValue] = useState(() => (hasFutureTime ? toLocalInputValue(bet.closesAt) : ''));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const group = useRef(null);
  const input = useRef(null);

  useEffect(() => {
    // preventScroll: the sheet may still be sliding in from off screen.
    (focusesInput() ? input : group).current?.focus({ preventScroll: true });
  }, []);

  const write = async (closesAt) => {
    setBusy(true);
    onBusy?.(true);
    setError('');
    try {
      await saveBet(code, { closesAt });
      onSaved?.(closesAt);
      onClose?.();
    } catch (err) {
      // A refused reopen gets its own line, as Stop voting's does.
      if (reopen && err?.code === 'permission-denied') setError(CLOSE_TIME_COPY.reopenFailed);
      else setError(friendlyError(err, reopen ? CLOSE_TIME_COPY.reopenFailed : CLOSE_TIME_COPY.saveFailed));
      setBusy(false);
    } finally {
      onBusy?.(false);
    }
  };

  const save = () => {
    if (busy) return;
    const checked = validateFutureCloses(value);
    if (checked.error) {
      setError(checked.error);
      return;
    }
    write(checked.closesAt);
  };

  let saveLabel = reopen ? CLOSE_TIME_COPY.reopen : CLOSE_TIME_COPY.save;
  if (busy) saveLabel = reopen ? CLOSE_TIME_COPY.reopenBusy : CLOSE_TIME_COPY.saving;

  // datetime-local has no placeholder of its own: Create's No cutoff overlay
  // (.closes-placeholder) stands in while the field is empty and not being
  // edited, and data-empty hides the empty field's own mm/dd/yyyy under it.
  const showPlaceholder = !value && !focused;

  return (
    <div ref={group} className="close-time-editor" role="group" aria-label={CLOSE_TIME_COPY.label} tabIndex={-1}>
      <div className="field">
        <label className="field-label" htmlFor={inputId}>{CLOSE_TIME_COPY.label}</label>
        <span className="closes-control">
          <input
            ref={input}
            id={inputId}
            type="datetime-local"
            className="closes-input"
            value={value}
            min={closesInputValue(Date.now())}
            data-empty={value ? undefined : 'true'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errorId : undefined}
            disabled={busy}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError('');
            }}
          />
          {showPlaceholder && (
            <span className="closes-placeholder" aria-hidden="true">
              {CLOSE_TIME_COPY.placeholder}
            </span>
          )}
        </span>
      </div>
      {error && (
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      )}
      <SheetActions>
        <button type="button" className="cta press" disabled={busy || disabled} onClick={save}>
          {saveLabel}
        </button>
        {(reopen ? pastSchedule : hasFutureTime) && (
          <button type="button" className="text-link" disabled={busy || disabled} onClick={() => write(null)}>
            {CLOSE_TIME_COPY.clear}
          </button>
        )}
        <button type="button" className="text-link sheet-cancel close-time-cancel" disabled={busy} onClick={() => onClose?.()}>
          {CLOSE_TIME_COPY.cancel}
        </button>
      </SheetActions>
    </div>
  );
};

export default CloseTimeEditor;
