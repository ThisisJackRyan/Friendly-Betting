import { useEffect, useState } from 'react';
import { isFinished } from './betStatus';
import { closesInputValue, parseCloses } from './model';

// The creator's close-time controls on an open bet (Stop voting and the
// close-time editor on the tally). Kept apart from Create's close-time field.

export const CLOSE_TIME_COPY = {
  stop: 'Stop voting',
  stopTitle: 'Stop voting?',
  stopCopy: 'Nobody can pick after this. You can still pick the winner or call it off.',
  stopBusy: 'Stopping…',
  stopFailed: 'Couldn’t stop voting. Try again.',
  set: 'Set close time',
  change: 'Change close time',
  // The visible text of Change next to Picks close; change is its name.
  changeShort: 'Change',
  label: 'Closes',
  save: 'Save close time',
  saving: 'Saving…',
  clear: 'Remove close time',
  cancel: 'Cancel',
  placeholder: 'No cutoff',
  reopen: 'Reopen voting',
  reopenBusy: 'Reopening…',
  reopenFailed: 'Couldn’t reopen voting. Try again.',
  pastError: 'Pick a time that hasn’t passed yet.',
  invalidError: 'Pick a date and time.',
  saveFailed: 'Couldn’t save the close time. Try again.',
};

// Epoch ms as a datetime-local value in local time ("2026-11-30T17:00"), or
// '' for no time.
export function toLocalInputValue(ms) {
  if (ms == null || ms === '' || !Number.isFinite(Number(ms))) return '';
  const date = new Date(Number(ms));
  if (Number.isNaN(date.getTime())) return '';
  return closesInputValue(date.getTime());
}

// A datetime-local value checked for the editor: { closesAt } for a time
// after now, or { error } for anything else. An empty value is an error too;
// clearing goes through its own button.
export function validateFutureCloses(value, now = Date.now()) {
  if (!value || !String(value).trim()) return { closesAt: null, error: CLOSE_TIME_COPY.invalidError };
  const closesAt = parseCloses(value);
  if (closesAt == null) return { closesAt: null, error: CLOSE_TIME_COPY.invalidError };
  if (closesAt <= now) return { closesAt: null, error: CLOSE_TIME_COPY.pastError };
  return { closesAt, error: '' };
}

const MINUTE_MS = 60 * 1000;

// True when a bet's close time passed on its own rather than by Stop voting.
// Create and this editor store a datetime-local value (no seconds), so a set
// close time always lands on a whole minute; Stop voting stores Date.now(),
// which almost never does. A finished bet never counts.
export function closedOnSchedule(bet, now = Date.now()) {
  if (!bet || isFinished(bet)) return false;
  const at = bet.closesAt;
  return typeof at === 'number' && at > 0 && at <= now && at % MINUTE_MS === 0;
}

// setTimeout's longest delay; a later close time waits in steps.
const MAX_DELAY = 2 ** 31 - 1;

// Re-renders the caller once closesAt passes, so a screen left open flips to
// closed at the cutoff without waiting on a snapshot. Snapshots (Stop voting,
// a changed close time) re-render on their own; this only covers the clock.
export function useCloseTick(closesAt) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const at = Number(closesAt);
    if (!closesAt || !Number.isFinite(at)) return undefined;
    let timer;
    const arm = () => {
      const wait = at - Date.now();
      if (wait < 0) return;
      timer = setTimeout(() => {
        if (Date.now() >= at) setTick((n) => n + 1);
        else arm();
      }, Math.min(wait + 50, MAX_DELAY));
    };
    arm();
    return () => clearTimeout(timer);
  }, [closesAt]);
}
