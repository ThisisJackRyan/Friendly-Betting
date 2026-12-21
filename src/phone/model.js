import { BLOCKED_COPY, hasBlockedContent } from './contentFilter';

// The most options a prop bet can have. firestore.rules checks a listed
// bet's options one index at a time up to index 9, so keep this at 10 or less.
export const PROP_MAX_OPTIONS = 10;
export const PROP_TOO_MANY = 'Props can have up to ten options.';

export const TYPE_META = {
  'money-line': {
    label: 'Money Line',
    hint: 'Two sides',
  },
  'over-under': {
    label: 'Over-Under',
    hint: 'Over or under a line',
  },
  prop: {
    label: 'Prop',
    hint: '2 to 10 options',
  },
};

export const TYPE_ORDER = ['money-line', 'over-under', 'prop'];

export function buildDraft(type, input) {
  const meta = TYPE_META[type];
  if (!meta) return { ok: false, error: 'Pick a bet type.' };

  const question = (input.question || '').trim();
  if (!question) return { ok: false, error: 'Add a question.' };

  let options = [];
  let line = null;

  if (type === 'money-line') {
    options = [
      { id: 'a', label: (input.optionA || '').trim() || 'Yes' },
      { id: 'b', label: (input.optionB || '').trim() || 'No' },
    ];
  } else if (type === 'over-under') {
    // The line is text, like 13.5 or 8 pm, shown as typed. A plain number
    // (one that reads back the same) is still saved as a number, as before.
    const raw = String(input.line ?? '').trim();
    if (raw === '') {
      return { ok: false, error: 'Add a line.' };
    }
    const lineNumber = Number(raw);
    options = [
      { id: 'over', label: (input.overLabel || '').trim() || 'Over' },
      { id: 'under', label: (input.underLabel || '').trim() || 'Under' },
    ];
    line = Number.isFinite(lineNumber) && String(lineNumber) === raw ? lineNumber : raw;
  } else {
    const labels = (input.propOptions || [])
      .map((value) => String(value || '').trim())
      .filter(Boolean);
    if (labels.length < 2) return { ok: false, error: 'Add at least two options.' };
    if (labels.length > PROP_MAX_OPTIONS) return { ok: false, error: PROP_TOO_MANY };
    options = labels.map((label, index) => ({ id: `p${index}`, label }));
  }

  // The stake is checked on its own step (stakeBlocked), so a blocked stake
  // never stops the details step, where it can't be fixed.
  const stake = (input.stake || '').trim();
  if (hasBlockedContent(question, options.map((option) => option.label), line === null ? '' : String(line))) {
    return { ok: false, error: BLOCKED_COPY };
  }

  return {
    ok: true,
    fields: {
      schemaVersion: 2,
      type,
      typeLabel: meta.label,
      question,
      stake,
      closesAt: input.closesAt || null,
      options,
      line,
    },
  };
}

// True when the stake has a blocked word. Create checks it when the bet is
// made, on the stake step.
export function stakeBlocked(stake) {
  return hasBlockedContent(stake);
}

export function questionOf(bet) {
  return (bet?.question || bet?.bet || '').trim();
}

export function typeLabelOf(bet) {
  if (!bet) return '';
  if (bet.typeLabel) return bet.typeLabel;
  if (bet.type === 'Over Under') return 'Over-Under';
  if (bet.type && TYPE_META[bet.type]) return TYPE_META[bet.type].label;
  return bet.type || 'Bet';
}

export function optionVoteLabel(bet, option) {
  if (!option) return '';
  const isLine = bet?.type === 'over-under' || bet?.type === 'Over Under';
  if (isLine && bet.line !== null && bet.line !== undefined && bet.line !== '') {
    return `${option.label} ${bet.line}`;
  }
  return option.label;
}

export function choiceLabels(bet) {
  return (bet?.options || []).map((option) => optionVoteLabel(bet, option));
}

// Create's close-time field starts empty, so a new bet has no close time
// until its creator picks one.
export const DEFAULT_CLOSES = '';

export function parseCloses(value) {
  if (!value) return null;
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return null;
  return time;
}

// True when the close-time field holds a time at or before `now`. An empty
// field is no close time, so it never counts as passed. Create checks this
// itself: buildDraft also runs on render and on the details step.
export function closesHasPassed(value, now = Date.now()) {
  const time = parseCloses(value);
  return time != null && time <= now;
}

// A local time as a datetime-local value (yyyy-MM-ddTHH:mm), for its `min`.
export function closesInputValue(ts) {
  const date = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatCloses(ts) {
  if (!ts) return '';
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ts));
}

// Open/closed/settled/called-off logic lives in betStatus.js.
export { statusLabel, votingOpen } from './betStatus';

export function voteFor(bet, voterId) {
  if (!bet || !voterId || !Array.isArray(bet.votes)) return null;
  return bet.votes.find((vote) => vote.voterId === voterId) || null;
}

// True once the bet's votes record this voter on this option.
export function hasVote(bet, vote) {
  const recorded = voteFor(bet, vote?.voterId);
  return Boolean(recorded) && recorded.optionId === vote.optionId;
}

// The bet as the voter should see it right after casting `vote`: their prior
// entry (if any) replaced by the new pick. Returns the bet untouched when
// there's no vote, no bet, or the bet already records this exact pick, so a
// server snapshot that includes the vote is never double counted.
export function withOptimisticVote(bet, vote) {
  if (!bet || !vote?.voterId || !vote.optionId || hasVote(bet, vote)) return bet;
  const votes = Array.isArray(bet.votes) ? bet.votes : [];
  return {
    ...bet,
    votes: [
      ...votes.filter((item) => item.voterId !== vote.voterId),
      { voterId: vote.voterId, name: vote.name || '', optionId: vote.optionId },
    ],
  };
}

export function tallyCounts(bet) {
  const options = bet?.options || [];
  const votes = Array.isArray(bet?.votes) ? bet.votes : [];
  const usingVotes = bet?.schemaVersion === 2 || votes.length > 0;
  return options.map((option) => {
    let count = 0;
    if (usingVotes) {
      count = votes.filter((vote) => vote.optionId === option.id).length;
    } else if (option.id === 'over') {
      count = Number(bet.over) || 0;
    } else if (option.id === 'under') {
      count = Number(bet.under) || 0;
    }
    return { ...option, count };
  });
}

export function winnerLabel(bet) {
  if (!bet?.winnerId) return '';
  const match = (bet.options || []).find((option) => option.id === bet.winnerId);
  return match ? optionVoteLabel(bet, match) : '';
}

export function friendlyError(err, fallback) {
  if (err?.code === 'permission-denied') {
    return 'Saving was blocked. Try again in a moment.';
  }
  return err?.message || fallback;
}
