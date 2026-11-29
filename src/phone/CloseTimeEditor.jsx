'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { saveBet } from './api';
import { friendlyError, votingOpen } from './model';
import { CLOSE_TIME_COPY, toLocalInputValue, validateFutureCloses } from './closeTime';

// The creator sets, changes or removes an open bet's close time from the
// tally. Writes only closesAt, through saveBet. Once voting has stopped (Stop
// voting, or the close time passed) the same editor reopens voting with a new
// future time. onSaved(closesAt) lets the screen show the new time before the
// snapshot brings it. children (Call off) sit at the far end of the link row;
// the editor opens below the row.
const CloseTimeEditor = ({ bet, code, disabled = false, onSaved, children = null }) => {
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const trigger = useRef(null);
  const input = useRef(null);
  const wasOpen = useRef(false);

  const live = votingOpen(bet);
  const reopen = !live;
  const hasFutureTime = Boolean(bet?.closesAt) && live;

  useEffect(() => {
    if (open) input.current?.focus();
    else if (wasOpen.current) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const start = () => {
    setValue(hasFutureTime ? toLocalInputValue(bet.closesAt) : '');
    setError('');
    setOpen(true);
  };

  const write = async (closesAt) => {
    setBusy(true);
    setError('');
    try {
      await saveBet(code, { closesAt });
      onSaved?.(closesAt);
      setOpen(false);
    } catch (err) {
      // A refused reopen gets its own line, as Stop voting's does.
      if (reopen && err?.code === 'permission-denied') setError(CLOSE_TIME_COPY.reopenFailed);
      else setError(friendlyError(err, reopen ? CLOSE_TIME_COPY.reopenFailed : CLOSE_TIME_COPY.saveFailed));
    } finally {
      setBusy(false);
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

  let triggerLabel = CLOSE_TIME_COPY.set;
  if (reopen) triggerLabel = CLOSE_TIME_COPY.reopen;
  else if (hasFutureTime) triggerLabel = CLOSE_TIME_COPY.change;

  let saveLabel = reopen ? CLOSE_TIME_COPY.reopen : CLOSE_TIME_COPY.save;
  if (busy) saveLabel = reopen ? CLOSE_TIME_COPY.reopenBusy : CLOSE_TIME_COPY.saving;

  // datetime-local has no placeholder of its own: an overlay stands in while
  // the field is empty and not being edited, and the empty field's own text
  // (Chrome's mm/dd/yyyy) is hidden under it.
  const showPlaceholder = !value && !focused;

  return (
    <>
      <div className="tally-link-row">
        {!open && (
          <button
            ref={trigger}
            type="button"
            className="text-link close-time-toggle"
            disabled={disabled}
            onClick={start}
          >
            {triggerLabel}
          </button>
        )}
        {children}
      </div>
      {open && (
        <div className="close-time-editor">
          <div className="field">
            <label className="field-label" htmlFor={inputId}>{CLOSE_TIME_COPY.label}</label>
            <div className="close-time-input">
              <input
                ref={input}
                id={inputId}
                type="datetime-local"
                className={showPlaceholder ? 'is-empty' : undefined}
                value={value}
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
                <span className="close-time-placeholder" aria-hidden="true">
                  {CLOSE_TIME_COPY.placeholder}
                </span>
              )}
            </div>
          </div>
          {error && (
            <p id={errorId} className="form-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="cta press" disabled={busy || disabled} onClick={save}>
            {saveLabel}
          </button>
          {hasFutureTime && (
            <button type="button" className="text-link" disabled={busy || disabled} onClick={() => write(null)}>
              {CLOSE_TIME_COPY.clear}
            </button>
          )}
          <button type="button" className="text-link" disabled={busy} onClick={() => setOpen(false)}>
            {CLOSE_TIME_COPY.cancel}
          </button>
        </div>
      )}
    </>
  );
};

export default CloseTimeEditor;
