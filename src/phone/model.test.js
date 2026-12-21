import { buildDraft, choiceLabels, closesHasPassed, closesInputValue, hasVote, PROP_MAX_OPTIONS, TYPE_META, statusLabel, tallyCounts, withOptimisticVote } from './model';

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
  expect(buildDraft('over-under', { question: 'Rolls', line: '   ' }).ok).toBe(false);
  expect(buildDraft('money-line', { question: '  ' }).ok).toBe(false);
});

test('props take up to ten options', () => {
  const labels = (count) => Array.from({ length: count }, (_, index) => `Option ${index + 1}`);
  const ids = (count) => Array.from({ length: count }, (_, index) => `p${index}`);
  expect(PROP_MAX_OPTIONS).toBe(10);
  expect(TYPE_META.prop.hint).toBe('2 to 10 options');

  for (const count of [7, 8, 9, 10]) {
    const draft = buildDraft('prop', { question: 'When?', propOptions: labels(count) });
    expect(draft.ok).toBe(true);
    expect(draft.fields.options.map((option) => option.id)).toEqual(ids(count));
    expect(draft.fields.options[count - 1].label).toBe(`Option ${count}`);
  }
  expect(ids(10)).toEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);

  expect(buildDraft('prop', { question: 'When?', propOptions: labels(11) })).toEqual({
    ok: false,
    error: 'Props can have up to ten options.',
  });
  // Blank rows don't count toward the cap.
  expect(buildDraft('prop', { question: 'When?', propOptions: [...labels(10), '', ' '] }).ok).toBe(true);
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

describe('buildDraft content filter', () => {
  const { buildDraft: build } = jest.requireActual('./model');
  const { BLOCKED_COPY } = jest.requireActual('./contentFilter');

  test('a blocked word in the question, a choice or the stake stops the draft', () => {
    expect(build('money-line', { question: 'Send nudes?' })).toEqual({ ok: false, error: BLOCKED_COPY });
    expect(build('prop', { question: 'Who wins?', propOptions: ['Sam', 'p0rn'] })).toEqual({ ok: false, error: BLOCKED_COPY });
    expect(build('over-under', { question: 'Home by?', line: 'p0rn o clock' })).toEqual({ ok: false, error: BLOCKED_COPY });
  });

  test('a blocked stake doesn’t stop the draft: Create checks it on the stake step', () => {
    const { stakeBlocked } = jest.requireActual('./model');
    expect(build('money-line', { question: 'Who wins?', stake: 'kys' }).ok).toBe(true);
    expect(stakeBlocked('kys')).toBe(true);
    expect(stakeBlocked('Coffee')).toBe(false);
  });

  test('a friendly bet goes through, stake kept', () => {
    const draft = build('money-line', { question: 'Will Alex break 90?', stake: 'Coffee on the loser' });
    expect(draft.ok).toBe(true);
    expect(draft.fields.stake).toBe('Coffee on the loser');
  });
});

test('an over-under line takes text and is shown as typed', () => {
  const draft = (line) => buildDraft('over-under', { question: 'Home by?', line });
  expect(draft('  8 pm ').fields.line).toBe('8 pm');
  expect(draft('13.50').fields.line).toBe('13.50');
  expect(draft('1e3').fields.line).toBe('1e3');
  expect(draft('-2').fields.line).toBe(-2);
  expect(draft('7').fields.line).toBe(7);
  const bet = { type: 'over-under', ...draft('8 pm').fields };
  expect(choiceLabels(bet)).toEqual(['Over 8 pm', 'Under 8 pm']);
  expect(choiceLabels({ type: 'over-under', line: 13.5, options: bet.options })).toEqual(['Over 13.5', 'Under 13.5']);
});
