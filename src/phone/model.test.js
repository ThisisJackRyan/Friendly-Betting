import { buildDraft, closesHasPassed, closesInputValue, hasVote, statusLabel, tallyCounts, withOptimisticVote } from './model';

test('builds all three bet types', () => {
  const money = buildDraft('money-line', {
    question: 'Movie night?',
    optionA: '',
    optionB: '',
    stake: '  ',
  });
  expect(money.ok).toBe(true);
  expect(money.fields.options.map((option) => option.label)).toEqual(['Yes', 'No']);
  expect(money.fields.stake).toBe('');

  const line = buildDraft('over-under', {
    question: 'Rolls',
    line: '13.5',
    overLabel: 'Over',
    underLabel: 'Under',
  });
  expect(line.ok).toBe(true);
  expect(line.fields.line).toBe(13.5);
  expect(line.fields.typeLabel).toBe('Over-Under');

  const prop = buildDraft('prop', {
    question: 'Who is last?',
    propOptions: ['Maya', '', 'Sam', 'Ada'],
  });
  expect(prop.ok).toBe(true);
  expect(prop.fields.options).toHaveLength(3);

  expect(buildDraft('prop', { question: 'Who?', propOptions: ['Only'] }).ok).toBe(false);
  expect(buildDraft('over-under', { question: 'Rolls', line: '' }).ok).toBe(false);
  expect(buildDraft('money-line', { question: '  ' }).ok).toBe(false);
});

test('counts votes and marks settled bets closed', () => {
  const bet = {
    schemaVersion: 2,
    status: 'open',
    options: [
      { id: 'a', label: 'Yes' },
      { id: 'b', label: 'No' },
    ],
    votes: [
      { voterId: '1', optionId: 'a' },
      { voterId: '2', optionId: 'a' },
    ],
  };
  expect(tallyCounts(bet).map((row) => row.count)).toEqual([2, 0]);
  expect(statusLabel({ ...bet, status: 'closed', winnerId: 'a' })).toBe('Settled');
});

describe('withOptimisticVote', () => {
  const bet = {
    schemaVersion: 2,
    options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }],
    votes: [{ voterId: 'kim', name: 'Kim', optionId: 'b' }],
  };
  const mine = { voterId: 'me', name: 'Sam', optionId: 'a' };
  const counts = (value) => tallyCounts(value).map((row) => row.count);

  test('adds your pick to a bet that does not have it yet', () => {
    const shown = withOptimisticVote(bet, mine);
    expect(counts(shown)).toEqual([1, 1]);
    expect(bet.votes).toHaveLength(1);
    expect(counts(withOptimisticVote({ ...bet, votes: [] }, mine))).toEqual([1, 0]);
    expect(counts(withOptimisticVote({ ...bet, votes: undefined }, mine))).toEqual([1, 0]);
  });

  test('returns the server bet untouched once it records your pick', () => {
    const recorded = { ...bet, votes: [...bet.votes, { ...mine, at: 1 }] };
    expect(withOptimisticVote(recorded, mine)).toBe(recorded);
    expect(counts(recorded)).toEqual([1, 1]);
    expect(hasVote(recorded, mine)).toBe(true);
  });

  test('moves a changed pick instead of adding a second one', () => {
    const before = { ...bet, votes: [...bet.votes, { voterId: 'me', name: 'Sam', optionId: 'b' }] };
    expect(hasVote(before, mine)).toBe(false);
    const shown = withOptimisticVote(before, mine);
    expect(counts(shown)).toEqual([1, 1]);
    expect(shown.votes.filter((vote) => vote.voterId === 'me')).toEqual([mine]);
  });

  test('leaves missing bets and missing votes alone', () => {
    expect(withOptimisticVote(undefined, mine)).toBeUndefined();
    expect(withOptimisticVote(null, mine)).toBeNull();
    expect(withOptimisticVote(bet, null)).toBe(bet);
    expect(withOptimisticVote(bet, { optionId: 'a' })).toBe(bet);
    expect(hasVote(bet, null)).toBe(false);
  });
});

test('closesHasPassed: empty never passed; now or earlier has, later has not', () => {
  const now = new Date(2026, 10, 29, 12, 0).getTime();
  expect(closesHasPassed('', now)).toBe(false);
  expect(closesHasPassed(null, now)).toBe(false);
  expect(closesHasPassed('not a date', now)).toBe(false);
  expect(closesHasPassed('2026-11-29T11:59', now)).toBe(true);
  expect(closesHasPassed('2026-11-29T12:00', now)).toBe(true);
  expect(closesHasPassed('2026-11-29T12:01', now)).toBe(false);
});

test('closesInputValue formats local time as a datetime-local value', () => {
  expect(closesInputValue(new Date(2026, 0, 5, 7, 3).getTime())).toBe('2026-01-05T07:03');
  expect(closesInputValue(new Date(2026, 11, 31, 23, 59, 59).getTime())).toBe('2026-12-31T23:59');
});
