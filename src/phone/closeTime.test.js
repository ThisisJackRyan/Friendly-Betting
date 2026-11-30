import { CLOSE_TIME_COPY, closedOnSchedule, toLocalInputValue, validateFutureCloses } from './closeTime';
import { parseCloses } from './model';

describe('toLocalInputValue', () => {
  test('formats epoch ms as a local datetime-local value', () => {
    const ms = new Date(2026, 10, 30, 17, 5).getTime();
    expect(toLocalInputValue(ms)).toBe('2026-11-30T17:05');
  });

  test('pads single-digit months, days, hours and minutes', () => {
    expect(toLocalInputValue(new Date(2027, 0, 2, 3, 4).getTime())).toBe('2027-01-02T03:04');
  });

  test('round-trips through parseCloses to the minute', () => {
    const ms = new Date(2026, 11, 7, 9, 30).getTime();
    expect(parseCloses(toLocalInputValue(ms))).toBe(ms);
  });

  test('no time is an empty value', () => {
    expect(toLocalInputValue(null)).toBe('');
    expect(toLocalInputValue(undefined)).toBe('');
    expect(toLocalInputValue('')).toBe('');
    expect(toLocalInputValue(Number.NaN)).toBe('');
  });
});

describe('validateFutureCloses', () => {
  const now = new Date(2026, 10, 29, 12, 0).getTime();

  test('a future time passes with its epoch ms', () => {
    const value = '2026-11-30T17:00';
    expect(validateFutureCloses(value, now)).toEqual({ closesAt: parseCloses(value), error: '' });
  });

  test('a past time is refused', () => {
    expect(validateFutureCloses('2026-11-28T17:00', now)).toEqual({ closesAt: null, error: CLOSE_TIME_COPY.pastError });
  });

  test('exactly now is refused', () => {
    expect(validateFutureCloses(toLocalInputValue(now), now).error).toBe(CLOSE_TIME_COPY.pastError);
  });

  test('an empty or unreadable value is refused', () => {
    expect(validateFutureCloses('', now).error).toBe(CLOSE_TIME_COPY.invalidError);
    expect(validateFutureCloses('   ', now).error).toBe(CLOSE_TIME_COPY.invalidError);
    expect(validateFutureCloses('not a date', now).error).toBe(CLOSE_TIME_COPY.invalidError);
  });

  test('the copy has no em dashes', () => {
    Object.values(CLOSE_TIME_COPY).forEach((line) => expect(line).not.toMatch(/\u2014/));
  });
});

describe('closedOnSchedule', () => {
  const now = Date.UTC(2026, 10, 29, 18, 30, 15, 250);
  const minute = Date.UTC(2026, 10, 29, 17, 0);

  test('a past close time on a whole minute closed on schedule', () => {
    expect(closedOnSchedule({ status: 'open', closesAt: minute }, now)).toBe(true);
  });

  test('a past close time off the minute was Stop voting', () => {
    expect(closedOnSchedule({ status: 'open', closesAt: minute + 1234 }, now)).toBe(false);
  });

  test('a future, missing or odd close time is not closed on schedule', () => {
    expect(closedOnSchedule({ status: 'open', closesAt: minute + 2 * 60 * 60 * 1000 }, now)).toBe(false);
    expect(closedOnSchedule({ status: 'open', closesAt: null }, now)).toBe(false);
    expect(closedOnSchedule({ status: 'open' }, now)).toBe(false);
    expect(closedOnSchedule({ status: 'open', closesAt: String(minute) }, now)).toBe(false);
    expect(closedOnSchedule(null, now)).toBe(false);
  });

  test('a settled or called off bet never counts', () => {
    expect(closedOnSchedule({ status: 'closed', winnerId: 'a', closesAt: minute }, now)).toBe(false);
    expect(closedOnSchedule({ status: 'called-off', closesAt: minute }, now)).toBe(false);
  });
});
