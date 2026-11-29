'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { saveBet } from './api';
import { friendlyError, votingOpen } from './model';
import { CLOSE_TIME_COPY, toLocalInputValue, validateFutureCloses } from './closeTime';

// The creator sets, changes or removes an open bet's close time from the
// tally. Writes only closesAt, through saveBet. A future time on a bet whose
// voting was stopped opens voting again. onSaved(closesAt) lets the screen
// show the new time before the snapshot brings it.
const CloseTimeEditor = ({ bet, code, disabled = false, onSaved }) => {
  const inputId = useId();
  const errorId = useId();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const trigger = useRef(null);
  const input = useRef(null);
  const wasOpen = useRef(false);

  const live = votingOpen(bet);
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
      setError(friendlyError(err, CLOSE_TIME_COPY.saveFailed));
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

  if (!open) {
    return (
      <button
        ref={trigger}
        type="button"
        className="text-link close-time-toggle"
        disabled={disabled}
        onClick={start}
      >
        {hasFutureTime ? CLOSE_TIME_COPY.change : CLOSE_TIME_COPY.set}
      </button>
    );
  }

  return (
    <div className="close-time-editor">
      <label className="field" htmlFor={inputId}>
        <span className="field-label">{CLOSE_TIME_COPY.label}</span>
        <input
          ref={input}
          id={inputId}
          type="datetime-local"
          value={value}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? errorId : undefined}
          disabled={busy}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError('');
          }}
        />
      </label>
      {error && (
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="cta press" disabled={busy || disabled} onClick={save}>
        {busy ? CLOSE_TIME_COPY.saving : CLOSE_TIME_COPY.save}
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
  );
};

export default CloseTimeEditor;
