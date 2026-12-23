import fs from 'fs';
import path from 'path';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VoteScreen, { RENAME_RECONCILE_MS, RENAME_WAIT_MS } from './VoteScreen';
import TallyScreen from './TallyScreen';
import { castVote, readVoteName, renameVote, settleBet, subscribeBet } from './api';
import { NAME_BLOCKED, NAME_EDIT_COPY, NAME_PLACEHOLDER, NAME_REQUIRED } from './nameEditCopy';
import { rememberName, useIdentity } from './identity';
import { shareMessage } from './share';
import { navigation } from 'next/navigation';
import { buildSettlement } from './settlement';
import { renderWinnerCard } from './winnerCardImage';
import { saveResultText } from './resultTexts';
import { RESULT_TEXT_COPY } from './resultTextCopy';
import { PHONE_INVALID_ERROR, PHONE_OFFLINE_ERROR, phoneError } from './creatorSession';
import { CACHE_MISS_GRACE_MS } from './useLiveBet';
import { resetHiddenForTest } from './hiddenCreators';

// Every screen here waits behind the loader's 450ms hold (useMinHold) before
// its buttons show; under full-suite load that plus rendering can pass the
// default 1000ms findBy/waitFor wait. A test with a few such waits then needs
// more than Jest's 5s. Both for this file only.
configure({ asyncUtilTimeout: 3000 });
jest.setTimeout(20000);

jest.mock('next/navigation');
jest.mock('next/link');

const openBet = {
  id: 'abc123',
  code: 'abc123',
  schemaVersion: 2,
  type: 'money-line',
  typeLabel: 'Money Line',
  question: 'Who is late',
  createdByName: 'Maya',
  createdByID: 'user-1',
  status: 'open',
  stake: 'a coffee',
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  votes: [],
};

jest.mock('./api', () => ({
  subscribeBet: jest.fn((_code, onChange) => {
    onChange(openBet);
    return () => {};
  }),
  hydrateBet: async (bet) => bet,
  castVote: jest.fn(async () => {}),
  renameVote: jest.fn(async () => {}),
  readVoteName: jest.fn(async () => null),
  settleBet: jest.fn(async () => {}),
}));

jest.mock('./creatorAuth', () => ({
  sendPhoneCode: jest.fn(),
  verifyPhoneCode: jest.fn(),
  mountPhoneCheck: jest.fn(() => Promise.resolve()),
  releasePhoneCheck: jest.fn(),
}));

// The same uid as the creator, but no phone sign-in: a plain voter, with no
// creator tools.
const anonVoter = { uid: 'user-1', isAnonymous: true, providerData: [] };

const phoneCreator = {
  uid: 'user-1',
  phoneNumber: '+15551234567',
  providerData: [{ providerId: 'phone' }],
};

jest.mock('./identity', () => ({
  useIdentity: jest.fn(() => ({
    uid: 'user-1',
    phoneNumber: '+15551234567',
    providerData: [{ providerId: 'phone' }],
  })),
  rememberName: jest.fn(),
  savedName: () => 'Sam',
  creatorName: () => 'Sam',
}));

jest.mock('./resultTexts', () => ({
  ...jest.requireActual('./resultTexts'),
  saveResultText: jest.fn(async () => {}),
}));

jest.mock('./share', () => ({
  shareMessage: jest.fn(async () => 'copied'),
}));

// The header Results inbox keeps its own bet listeners (ResultsMenu.test.jsx);
// stub it so these tests only see the screen's own subscription.
jest.mock('./ResultsMenu', () => () => <span data-testid="results-menu" />);

beforeEach(() => {
  useIdentity.mockReturnValue(phoneCreator);
  subscribeBet.mockImplementation((_code, onChange) => {
    onChange(openBet);
    return () => {};
  });
  shareMessage.mockReset();
  shareMessage.mockResolvedValue('copied');
  castVote.mockClear();
  renderWinnerCard.mockClear();
  settleBet.mockReset();
  settleBet.mockResolvedValue(undefined);
});

function renderAt(path, element) {
  navigation.pathname = path;
  navigation.params = { code: path.split('/').pop() };
  return render(element);
}

test('a friend can report the bet or hide the creator’s bets; hidden bets don’t open until shown again', async () => {
  localStorage.removeItem('fb.hidden.v1');
  resetHiddenForTest();
  useIdentity.mockReturnValue({ uid: 'friend-1', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] });
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByRole('heading', { name: 'Who is late' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Report this bet' }).getAttribute('href')).toMatch(/^mailto:/);
  await userEvent.click(screen.getByRole('button', { name: 'Hide bets from Maya' }));
  await userEvent.click(screen.getByRole('button', { name: 'Hide bets' }));
  expect(await screen.findByRole('heading', { name: 'You hid bets from Maya' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Who is late' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Show their bets again' }));
  expect(await screen.findByRole('heading', { name: 'Who is late' })).toBeInTheDocument();
});

test('the creator sees no Report or Hide on their own bet', async () => {
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByRole('heading', { name: 'Who is late' })).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Report this bet' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Hide bets from/ })).not.toBeInTheDocument();
});

test('a shared link opens the vote screen and records a one-tap choice', async () => {
  // A friend on the link: the creator with a name on file has no name field.
  useIdentity.mockReturnValue({ uid: 'friend-1', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] });
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByRole('heading', { name: 'Who is late' })).toBeInTheDocument();
  expect(screen.queryByText(/place bet/i)).not.toBeInTheDocument();
  expect(NAME_PLACEHOLDER).toBe('First name is fine');
  expect(screen.getByLabelText(/your name/i)).toHaveAttribute('placeholder', 'First name is fine');
  expect(screen.getByRole('heading', { name: 'What’s your call?' })).toBeInTheDocument();
  expect(screen.queryByText('Pick a side. Make it official.')).not.toBeInTheDocument();
  // An open bet has only its type at the top, no status pill.
  expect(document.querySelector('.bet-card-top')).toHaveTextContent(/^Money Line$/);

  await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
  expect(castVote).toHaveBeenCalledWith('abc123', {
    voterId: 'friend-1',
    name: 'Sam',
    optionId: 'a',
  });
  expect(await screen.findByText(/you’re on/i)).toHaveTextContent('Yes');
  expect(screen.queryByRole('link', { name: 'See the picks' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send code' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Phone' })).not.toBeInTheDocument();
  expect(screen.queryByText(/we’ll text a code/i)).not.toBeInTheDocument();
  expect(screen.queryByLabelText(/^phone$/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
});

const textFriendsMessage = [
  'New bet:\nWho is late',
  'Stakes:\na coffee',
  'Pick your side:\nhttp://localhost/b/abc123',
].join('\n\n');

test('the creator can close and settle from the tally', async () => {
  renderAt('/t/abc123', <TallyScreen />);
  expect(screen.getByRole('heading', { name: 'The picks' })).toBeInTheDocument();
  expect(await screen.findByText('Who is late')).toBeInTheDocument();
  const share = screen.getByRole('button', { name: 'Text the crew' });
  const close = screen.getByRole('button', { name: 'Pick the winner' });
  expect(share).toHaveClass('cta', 'press');
  expect(close).toHaveClass('secondary', 'press');
  expect(share.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(close);
  await userEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(settleBet).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Settle & notify' }));
  expect(settleBet).toHaveBeenCalledWith('abc123', 'b');
  expect(screen.getByRole('button', { name: 'Text the crew' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
});

test('anyone can share the text-friends message from the tally', async () => {
  useIdentity.mockReturnValue({ uid: 'guest' });
  renderAt('/t/abc123', <TallyScreen />);
  const share = await screen.findByRole('button', { name: 'Text the crew' });
  expect(screen.queryByRole('button', { name: 'Pick the winner' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Phone' })).not.toBeInTheDocument();
  expect(screen.queryByText('Who won?')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument();
  expect(screen.queryByText(/we’ll text a code/i)).not.toBeInTheDocument();
  await userEvent.click(share);
  expect(shareMessage).toHaveBeenCalledWith(textFriendsMessage);
  expect(await screen.findByText('Copied. Paste it into a text.')).toBeInTheDocument();
});

test('a manual share shows the message under the tally', async () => {
  shareMessage.mockResolvedValue('manual');
  renderAt('/t/abc123', <TallyScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Text the crew' }));
  expect(await screen.findByText('Copy the message below.')).toBeInTheDocument();
  expect(document.querySelector('.manual-message')).toHaveTextContent(textFriendsMessage, {
    normalizeWhitespace: false,
  });
});

function expectNeutralSkeleton() {
  const loader = screen.getByRole('status', { name: 'Loading' });
  expect(loader).toHaveTextContent(/^$/);
  expect(within(loader).queryByText(/friendly/i)).not.toBeInTheDocument();
  expect(loader.querySelector('.friendly-load-mark')).toBeNull();
  expect(loader.querySelector('.friendly-load-title')).toBeInTheDocument();
  expect(loader.querySelectorAll('.friendly-load-bar')).toHaveLength(3);
}

test('the loader skeleton is neutral grey with no brand green', () => {
  const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
  const loaderRules = css.match(/[^}]*\.friendly-load[^{]*\{[^}]*\}/g).join('\n');
  expect(loaderRules).not.toMatch(/#007a45/i);
  expect(loaderRules).not.toMatch(/#9dc9a4/i);
  expect(loaderRules).not.toMatch(/var\(--accent\)/);
  expect(css).not.toContain('.friendly-load-mark');
  expect(loaderRules).toMatch(/\.friendly-load-bar,\s*\.friendly-load-card \{[^}]*background: #e6e4e1;/);
});

test('tally shows the neutral loader instead of a loading line', () => {
  subscribeBet.mockImplementation(() => () => {});
  renderAt('/t/abc123', <TallyScreen />);
  expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  expectNeutralSkeleton();
  expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Text the crew' })).not.toBeInTheDocument();
});

test('the loader holds for at least 450ms before the tally appears', () => {
  jest.useFakeTimers();
  try {
    let publish = () => {};
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = () => onChange(openBet);
      return () => {};
    });
    renderAt('/t/abc123', <TallyScreen />);
    act(() => {
      publish();
    });
    expect(screen.queryByText('Who is late')).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(449);
    });
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

test('reduced motion keeps the tally loader static', () => {
  const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  expect(css).toContain('@keyframes friendly-load-pulse');
  expect(css).toContain('opacity: 0.4');
  expect(reduced).toContain('.friendly-load-title');
  expect(reduced).toContain('.friendly-load-bar');
  expect(reduced).toContain('.friendly-load-card');
  expect(reduced).toContain('animation: none');
});

test('live bar changes ease in, and hold still under reduced motion', () => {
  const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  expect(css).toMatch(/\.bar-fill \{[^}]*transition: width/);
  expect(reduced).toContain('.bar-fill');
  expect(reduced).toContain('transition: none');
});

test('vote shows the neutral loader instead of a loading line', () => {
  subscribeBet.mockImplementation(() => () => {});
  renderAt('/b/abc123', <VoteScreen />);
  expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
  expectNeutralSkeleton();
  expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
  expect(screen.queryByText('Who is late')).not.toBeInTheDocument();
});

test('the loader holds for at least 450ms before the vote appears', () => {
  jest.useFakeTimers();
  try {
    let publish = () => {};
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = () => onChange(openBet);
      return () => {};
    });
    renderAt('/b/abc123', <VoteScreen />);
    act(() => {
      publish();
    });
    expect(screen.queryByText('Who is late')).not.toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(449);
    });
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

function finishedBet(winnerId = 'a') {
  const bet = {
    ...openBet, stake: '$20 pot',
    votes: [
      { voterId: 'user-1', name: 'Jack', optionId: 'a' },
      { voterId: 'sam', name: 'Sam', optionId: 'b' },
    ],
  };
  return { ...bet, status: 'closed', winnerId, settledAt: 123, settlement: buildSettlement(bet, winnerId) };
}

test('the creator previews, confirms, and gets the committed result immediately', async () => {
  settleBet.mockResolvedValue(finishedBet('b'));
  renderAt('/t/abc123', <TallyScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Pick the winner' }));
  await userEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(screen.getByRole('region', { name: 'Result preview' })).toBeInTheDocument();
  expect(settleBet).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Settle & notify' }));
  expect(await screen.findByRole('heading', { name: 'Sam won.' })).toBeInTheDocument();
  // The creator voted Yes, so they get the lost variant and the way back in.
  expect(screen.getByRole('region', { name: 'Settled result' })).toHaveTextContent('Not your day. Get ’em next time.');
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  expect(screen.getByRole('link', { name: 'Start a bet' })).toHaveAttribute('href', '/new');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('button', { name: 'Pick the winner' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Share the result' }));
  expect(shareMessage).toHaveBeenCalledWith(expect.stringContaining('Winning pick:\nNo\n\nStakes:\n$20 pot\n'));
  expect(shareMessage).toHaveBeenCalledWith(expect.not.stringContaining('Make your call'));
});

test('the preview reads the creator\'s own unnamed solo win as the reveal will, with the stake line', async () => {
  subscribeBet.mockImplementation((_code, onChange) => {
    onChange({ ...openBet, stake: 'Lunch', votes: [{ voterId: 'user-1', name: '', optionId: 'a' }, { voterId: 'sam', name: 'Sam', optionId: 'b' }] });
    return () => {};
  });
  renderAt('/t/abc123', <TallyScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Pick the winner' }));
  await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
  const preview = screen.getByRole('region', { name: 'Result preview' });
  expect(within(preview).getByRole('heading', { level: 2 })).toHaveTextContent('You called it.');
  expect(preview).toHaveTextContent('Solo win. Lunch is on everyone else.');
  expect(preview).not.toHaveTextContent('A friend won');
  expect(preview).not.toHaveTextContent('Bragging rights, secured.');
  await userEvent.click(screen.getByRole('button', { name: 'No' }));
  expect(within(preview).getByRole('heading', { level: 2 })).toHaveTextContent('Sam won');
  expect(preview).toHaveTextContent('Lunch is on everyone else.');
});

test('failed settlement keeps the preview available and does not claim a result', async () => {
  settleBet.mockRejectedValue(new Error('Could not settle. Try again.'));
  renderAt('/t/abc123', <TallyScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Pick the winner' }));
  await userEvent.click(screen.getByRole('button', { name: 'No' }));
  await userEvent.click(screen.getByRole('button', { name: 'Settle & notify' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not settle. Try again.');
  expect(screen.getByRole('button', { name: 'Settle & notify' })).toBeEnabled();
  expect(screen.queryByRole('region', { name: 'Settled result' })).not.toBeInTheDocument();
});

test.each([
  ['a', 'You called it.'],
  ['b', 'Not your day. Get ’em next time.'],
])('a participant sees the %s outcome directly on the original invite link', async (winnerId, copy) => {
  subscribeBet.mockImplementation((_code, onChange) => { onChange(finishedBet(winnerId)); return () => {}; });
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByRole('region', { name: 'Settled result' })).toHaveTextContent(copy);
  expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Share the result' })).toBeInTheDocument();
});

test('an expired deadline is waiting for a result, never a winner notification', async () => {
  useIdentity.mockReturnValue(anonVoter);
  subscribeBet.mockImplementation((_code, onChange) => { onChange({ ...openBet, closesAt: 1 }); return () => {}; });
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByText('Picks are closed. The final call is coming.')).toBeInTheDocument();
  expect(document.querySelector('.bet-card-top .status')).toHaveTextContent('Closed');
  expect(screen.queryByRole('region', { name: 'Settled result' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share the result' })).not.toBeInTheDocument();
});

test('result sharing falls back to copyable final-result text', async () => {
  subscribeBet.mockImplementation((_code, onChange) => { onChange(finishedBet()); return () => {}; });
  shareMessage.mockResolvedValue('manual');
  renderAt('/b/abc123', <VoteScreen />);
  await userEvent.click(await screen.findByRole('button', { name: 'Share the result' }));
  expect(await screen.findByText('Copy this into the group chat.')).toBeInTheDocument();
  expect(document.querySelector('.manual-message')).toHaveTextContent('Bet settled: Who is late Winning pick: Yes Stakes: $20 pot');
});

describe('text me who won', () => {
  const flag = process.env.NEXT_PUBLIC_RESULT_TEXTS;
  const voter = { uid: 'anon-1', isAnonymous: true, providerData: [] };
  const votedBet = { ...openBet, votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a' }] };
  let publish;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_RESULT_TEXTS = '1';
    localStorage.clear();
    useIdentity.mockReturnValue(voter);
    saveResultText.mockReset();
    saveResultText.mockResolvedValue(undefined);
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = (bet) => act(() => onChange(bet));
      onChange(openBet);
      return () => {};
    });
  });

  afterEach(() => {
    if (flag === undefined) delete process.env.NEXT_PUBLIC_RESULT_TEXTS;
    else process.env.NEXT_PUBLIC_RESULT_TEXTS = flag;
  });

  const card = () => screen.queryByRole('heading', { name: RESULT_TEXT_COPY.heading });
  const field = () => screen.getByRole('textbox', { name: RESULT_TEXT_COPY.heading });

  async function renderVoted() {
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = (bet) => act(() => onChange(bet));
      onChange(votedBet);
      return () => {};
    });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByRole('heading', { name: RESULT_TEXT_COPY.heading })).toBeInTheDocument();
  }

  test('appears only after the pick is recorded, and voting stays one tap', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    await screen.findByRole('button', { name: 'Yes' });
    expect(card()).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(castVote).toHaveBeenCalledTimes(1);
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'anon-1', name: 'Sam', optionId: 'a' });
    expect(await screen.findByText(/you’re on/i)).toHaveTextContent('Yes');
    // A pending click is not a recorded vote.
    expect(card()).not.toBeInTheDocument();
    expect(saveResultText).not.toHaveBeenCalled();

    publish(votedBet);
    expect(card()).toBeInTheDocument();
    expect(field()).toHaveAttribute('type', 'tel');
    expect(field()).toHaveAttribute('inputmode', 'tel');
    expect(field()).toHaveAttribute('autocomplete', 'tel-national');
    expect(field()).toHaveAttribute('placeholder', '(555) 555-0100');
    expect(screen.getByText('+1')).toHaveClass('phone-cc');
    expect(screen.getByText(RESULT_TEXT_COPY.privacy)).toHaveClass('muted');
    const send = screen.getByRole('button', { name: 'Text me' });
    expect(send).toHaveClass('cta', 'press');
    expect(document.querySelectorAll('.result-text-card .cta')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'No thanks' })).not.toHaveClass('cta');
  });

  test('No thanks collapses the card for this bet and leaves the tally alone', async () => {
    await renderVoted();
    await userEvent.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(card()).not.toBeInTheDocument();
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(screen.queryByRole('link', { name: 'See the picks' })).not.toBeInTheDocument();
    expect(localStorage.getItem('fb.resultText.abc123')).toBe('skipped');
    expect(saveResultText).not.toHaveBeenCalled();
  });

  test('a skipped card stays hidden on revisit', async () => {
    localStorage.setItem('fb.resultText.abc123', 'skipped');
    subscribeBet.mockImplementation((_code, onChange) => { onChange(votedBet); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
  });

  test('Text me saves the number, shows Saving…, then the confirmation', async () => {
    let finish;
    saveResultText.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await renderVoted();
    await userEvent.type(field(), '2025550143');
    expect(field()).toHaveValue('(202) 555-0143');
    await userEvent.click(screen.getByRole('button', { name: 'Text me' }));
    expect(saveResultText).toHaveBeenCalledWith('abc123', '+12025550143');
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
    await act(async () => finish());
    expect(await screen.findByText('You’re set. We’ll text you who won.')).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
    expect(localStorage.getItem('fb.resultText.abc123')).toBe('saved');
    expect(document.body.textContent).not.toMatch(/555|0143/);
  });

  test('a revisit after saving shows the confirmation, not the field', async () => {
    localStorage.setItem('fb.resultText.abc123', 'saved');
    subscribeBet.mockImplementation((_code, onChange) => { onChange(votedBet); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(RESULT_TEXT_COPY.confirmed)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: RESULT_TEXT_COPY.heading })).not.toBeInTheDocument();
  });

  const textMe = () => screen.getByRole('button', { name: 'Text me' });

  async function failSave(rejection) {
    await renderVoted();
    await userEvent.type(field(), '2025550143');
    saveResultText.mockRejectedValueOnce(rejection);
    await userEvent.click(textMe());
    return screen.findByRole('alert');
  }

  test('a save error sits right under the phone field in the sign-in error style', async () => {
    const alert = await failSave(new Error('boom'));
    expect(alert.tagName).toBe('P');
    expect(alert).toHaveClass('form-error');
    expect(alert.previousElementSibling).toBe(field().closest('label.field'));
    expect(alert.nextElementSibling).toHaveTextContent(RESULT_TEXT_COPY.privacy);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveAttribute('aria-describedby', alert.id);
    expect(alert.id).not.toBe('');
  });

  test('editing the field clears the error', async () => {
    await failSave(new Error('boom'));
    await userEvent.type(field(), '1');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(field()).not.toHaveAttribute('aria-describedby');
  });

  test('bad numbers reuse the phone sign-in line', () => {
    expect(RESULT_TEXT_COPY.invalid).toBe('Enter a US phone number.');
    expect(RESULT_TEXT_COPY.invalid).toBe(PHONE_INVALID_ERROR);
    const authSlides = fs.readFileSync(path.join(__dirname, 'AuthSlides.jsx'), 'utf8');
    expect(authSlides).toContain('setError(PHONE_INVALID_ERROR)');
    expect(authSlides).not.toContain('Enter a US phone number.');
  });

  test('an invalid number shows the invalid line without calling the server', async () => {
    await renderVoted();
    await userEvent.type(field(), '1025550143');
    await userEvent.click(textMe());
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(PHONE_INVALID_ERROR);
    expect(alert).toHaveClass('form-error');
    expect(saveResultText).not.toHaveBeenCalled();
  });

  test('a server-rejected number shows the sign-in invalid line', async () => {
    const alert = await failSave(Object.assign(new Error('bad'), { code: 'invalid-phone' }));
    expect(alert.textContent).toBe(PHONE_INVALID_ERROR);
    expect(textMe()).toBeEnabled();
  });

  test('a network failure shows the sign-in offline line', async () => {
    expect(RESULT_TEXT_COPY.offline).toBe(PHONE_OFFLINE_ERROR);
    expect(phoneError({ code: 'auth/network-request-failed' }).message).toBe(RESULT_TEXT_COPY.offline);
    const alert = await failSave(Object.assign(new Error('Could not reach the server.'), { code: 'network' }));
    expect(alert.textContent).toBe('You\u2019re offline. Try again.');
  });

  test('a browser that reports offline shows the offline line', async () => {
    const onLine = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      const alert = await failSave(Object.assign(new Error('nope'), { code: 'save-failed' }));
      expect(alert.textContent).toBe(RESULT_TEXT_COPY.offline);
    } finally {
      onLine.mockRestore();
    }
  });

  test.each([
    ['a server failure', Object.assign(new Error('Could not save that number.'), { code: 'save-failed' })],
    ['a missing session', new Error('Still connecting. Try again.')],
  ])('%s shows the generic save line', async (_name, rejection) => {
    const alert = await failSave(rejection);
    expect(RESULT_TEXT_COPY.saveFailed).toBe('Couldn\u2019t save that number. Try again.');
    expect(alert.textContent).toBe('Couldn\u2019t save that number. Try again.');
    expect(textMe()).toBeEnabled();
  });

  test('a failed save leaves the recorded vote alone', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    publish(votedBet);
    expect(castVote).toHaveBeenCalledTimes(1);

    await userEvent.type(field(), '2025550143');
    saveResultText.mockRejectedValueOnce(new Error('boom'));
    await userEvent.click(textMe());
    expect(await screen.findByRole('alert')).toHaveTextContent(RESULT_TEXT_COPY.saveFailed);

    expect(castVote).toHaveBeenCalledTimes(1);
    expect(settleBet).not.toHaveBeenCalled();
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(screen.queryByRole('link', { name: 'See the picks' })).not.toBeInTheDocument();
    expect(localStorage.getItem('fb.resultText.abc123')).toBeNull();
  });

  test('No thanks still works after a failed save', async () => {
    await failSave(new Error('boom'));
    const skip = screen.getByRole('button', { name: 'No thanks' });
    expect(skip).toBeEnabled();
    await userEvent.click(skip);
    expect(card()).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(localStorage.getItem('fb.resultText.abc123')).toBe('skipped');
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(castVote).not.toHaveBeenCalled();
  });

  test.each([
    ['the flag is off', () => { delete process.env.NEXT_PUBLIC_RESULT_TEXTS; }],
    ['the voter is a local fallback id', () => { useIdentity.mockReturnValue({ uid: 'anon-1', isLocal: true }); }],
  ])('is never shown when %s', async (_name, setup) => {
    setup();
    subscribeBet.mockImplementation((_code, onChange) => { onChange(votedBet); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
  });

  test('is never shown on a settled bet', async () => {
    const settled = { ...votedBet, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(votedBet, 'a') };
    subscribeBet.mockImplementation((_code, onChange) => { onChange(settled); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByRole('region', { name: 'Settled result' })).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
    // A settled bet that wasn't called off keeps the creator's avatar and caption.
    const header = document.querySelector('.invite-line');
    expect(header.querySelector('.invite-avatar')).toHaveTextContent('M');
    expect(header.querySelector('.inviter')).toHaveTextContent('Maya');
    expect(header.querySelector('.invite-caption')).toHaveTextContent('settled this friendly wager');
  });

  test.each([
    ['status called-off', { status: 'called-off' }],
    ['calledOff flag', { calledOff: true }],
  ])('is never shown on a called-off bet (%s)', async (_label, patch) => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange({ ...votedBet, ...patch }); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByRole('region', { name: 'Settled result' })).toHaveTextContent('This bet was called off.');
    expect(card()).not.toBeInTheDocument();
  });

  test('an open bet keeps the creator avatar and caption', async () => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange(votedBet); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    const header = document.querySelector('.invite-line');
    expect(header.querySelector('.invite-avatar')).toHaveTextContent('M');
    expect(header.querySelector('.inviter')).toHaveTextContent('Maya');
    expect(header.querySelector('.invite-caption')).toHaveTextContent('has a friendly wager for you');
    expect(header).not.toHaveClass('invite-line--creator');
  });

  test('the tally never renders a saved number', async () => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange(votedBet); return () => {}; });
    renderAt('/t/abc123', <TallyScreen />);
    expect(await screen.findByText('Who is late')).toBeInTheDocument();
    expect(card()).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\+1|555|0143/);
  });
});

describe('live results after voting', () => {
  let feeds;
  const live = () => feeds.filter((feed) => !feed.unsubscribe.mock.calls.length);
  // meta mirrors subscribeBet's third argument; fromCache marks an offline miss.
  const push = async (bet, err, meta = { fromCache: false }) => {
    await act(async () => {
      live().forEach((feed) => feed.onChange(bet, err, meta));
    });
  };
  const counts = () => [...document.querySelectorAll('.bar-count')].map((node) => node.textContent);
  const widths = () => [...document.querySelectorAll('.bar-fill')].map((node) => node.style.width);
  const votes = [
    { voterId: 'user-1', name: 'Jack', optionId: 'a' },
    { voterId: 'sam', name: 'Sam', optionId: 'b' },
  ];
  const votedBet = { ...openBet, votes };

  beforeEach(() => {
    feeds = [];
    subscribeBet.mockImplementation((code, onChange) => {
      const feed = { code, onChange, unsubscribe: jest.fn() };
      feeds.push(feed);
      onChange(votedBet);
      return feed.unsubscribe;
    });
  });

  afterEach(() => {
    cleanup();
    feeds.forEach((feed) => expect(feed.unsubscribe).toHaveBeenCalledTimes(1));
    delete document.visibilityState;
  });

  test('counts and bars follow new picks, and unmount unsubscribes', async () => {
    const removed = jest.spyOn(document, 'removeEventListener');
    try {
      const { unmount } = renderAt('/b/abc123', <VoteScreen />);
      expect(await screen.findByText(/you’re on/i)).toHaveTextContent('Yes');
      expect(counts()).toEqual(['1 · 50%', '1 · 50%']);

      await push({ ...votedBet, votes: [...votes, { voterId: 'kim', name: 'Kim', optionId: 'b' }, { voterId: 'lee', name: 'Lee', optionId: 'b' }] });
      expect(counts()).toEqual(['1 · 25%', '3 · 75%']);
      expect(widths()).toEqual(['25%', '75%']);
      expect(feeds).toHaveLength(1);

      unmount();
      expect(feeds[0].unsubscribe).toHaveBeenCalledTimes(1);
      expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    } finally {
      removed.mockRestore();
    }
  });

  test('a snapshot error keeps the last results with no new error', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    await push(undefined, new Error('offline'));
    await push(null, undefined, { fromCache: true });
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(counts()).toEqual(['1 · 50%', '1 · 50%']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('This bet’s off the table.')).not.toBeInTheDocument();
  });

  test('a delete the server confirms shows the not-found screen live', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    await push(null);
    expect(screen.getByText('This bet’s off the table.')).toBeInTheDocument();
    expect(screen.getByText('It was deleted, or the link’s not quite right.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start a bet' })).toHaveAttribute('href', '/new');
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('coming back to the tab resubscribes and the settled result lands live', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toBeInTheDocument();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(feeds).toHaveLength(2);
    expect(live()).toEqual([feeds[1]]);

    await push({ ...votedBet, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(votedBet, 'a') });
    expect(screen.getByRole('region', { name: 'Settled result' })).toHaveTextContent('You called it.');
    expect(screen.queryByText('Final tally')).not.toBeInTheDocument();
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
    expect(document.querySelector('.bars, .voter-list')).toBeNull();
  });

  test('the You’re on view shows the tally with voter names', async () => {
    useIdentity.mockReturnValue(anonVoter);
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByText(/you’re on/i)).toHaveTextContent('Yes');
    const lists = [...document.querySelectorAll('.voted-in .voter-list')];
    expect(lists.map((list) => list.getAttribute('aria-label'))).toEqual(['Picked by Jack', 'Picked by Sam']);
    expect(screen.getByText('Your result lands here when your friend settles. Come back on this browser.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See the picks' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Text the crew' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pick the winner' })).not.toBeInTheDocument();
  });
});

test('the vote screen header carries the Results menu', async () => {
  renderAt('/b/abc123', <VoteScreen />);
  expect(within(await screen.findByRole('banner')).getByTestId('results-menu')).toBeInTheDocument();
});

describe('your own pick counts once castVote saves it', () => {
  let feeds;
  let settle;
  const live = () => feeds.filter((feed) => !feed.unsubscribe.mock.calls.length);
  const push = async (bet, err, meta = { fromCache: false }) => {
    await act(async () => {
      live().forEach((feed) => feed.onChange(bet, err, meta));
    });
  };
  const counts = () => [...document.querySelectorAll('.bar-count')].map((node) => node.textContent);
  const widths = () => [...document.querySelectorAll('.bar-fill')].map((node) => node.style.width);
  const mine = { voterId: 'user-1', name: 'Sam', optionId: 'a' };
  const vote = async () => {
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
  };

  beforeEach(() => {
    // A plain voter, so no creator tools are in the way.
    useIdentity.mockReturnValue(anonVoter);
    feeds = [];
    subscribeBet.mockImplementation((code, onChange) => {
      const feed = { code, onChange, unsubscribe: jest.fn() };
      feeds.push(feed);
      onChange(openBet);
      return feed.unsubscribe;
    });
    castVote.mockImplementation(() => new Promise((resolve, reject) => {
      settle = { resolve, reject };
    }));
  });

  afterEach(() => {
    cleanup();
    castVote.mockImplementation(async () => {});
  });

  test('the results view shows your pick before any snapshot has it', async () => {
    await vote();
    await act(async () => settle.resolve());
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(counts()).toEqual(['1 · 100%', '0 · 0%']);
    expect(widths()).toEqual(['100%', '0%']);
    expect(screen.queryByText('0 · 0%', { selector: '.mine .bar-count' })).not.toBeInTheDocument();
  });

  test('a pick is not shown as made until castVote resolves', async () => {
    await vote();
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
    expect(counts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Yes' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'No' })).toBeDisabled();

    await act(async () => settle.resolve());
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(screen.queryByRole('button', { name: 'No' })).not.toBeInTheDocument();
  });

  test.each([
    ['resolves', () => settle.resolve()],
    ['fails', () => settle.reject(new Error('This bet is closed.'))],
  ])('the browser is asked to hold the tab while the pick saves, until castVote %s', async (_label, finish) => {
    const add = jest.spyOn(window, 'addEventListener');
    const remove = jest.spyOn(window, 'removeEventListener');
    try {
      await vote();
      const added = add.mock.calls.filter(([type]) => type === 'beforeunload');
      expect(added).toHaveLength(1);
      const handler = added[0][1];
      const event = new Event('beforeunload', { cancelable: true });
      handler(event);
      expect(event.defaultPrevented).toBe(true);
      expect(remove.mock.calls.some(([type, fn]) => type === 'beforeunload' && fn === handler)).toBe(false);

      await act(async () => finish());
      expect(remove.mock.calls.some(([type, fn]) => type === 'beforeunload' && fn === handler)).toBe(true);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  test('leaving the screen mid-save drops the beforeunload hold', async () => {
    const remove = jest.spyOn(window, 'removeEventListener');
    try {
      await vote();
      cleanup();
      expect(remove.mock.calls.some(([type]) => type === 'beforeunload')).toBe(true);
    } finally {
      remove.mockRestore();
    }
  });

  test('a snapshot with your pick is used as-is, never double counted', async () => {
    await vote();
    await act(async () => settle.resolve());
    await push({ ...openBet, votes: [mine] });
    expect(counts()).toEqual(['1 · 100%', '0 · 0%']);
    await push({ ...openBet, votes: [mine, { voterId: 'kim', name: 'Kim', optionId: 'b' }] });
    expect(counts()).toEqual(['1 · 50%', '1 · 50%']);
  });

  test('another pick landing first adds to yours', async () => {
    await vote();
    await push({ ...openBet, votes: [{ voterId: 'kim', name: 'Kim', optionId: 'b' }] });
    await act(async () => settle.resolve());
    expect(counts()).toEqual(['1 · 50%', '1 · 50%']);
    expect(widths()).toEqual(['50%', '50%']);
    await push({ ...openBet, votes: [{ voterId: 'kim', name: 'Kim', optionId: 'b' }, mine] });
    expect(counts()).toEqual(['1 · 50%', '1 · 50%']);
  });

  test('a failed pick shows the usual error and brings the buttons back', async () => {
    await vote();
    await act(async () => settle.reject(new Error('This bet is closed.')));
    expect(screen.getByRole('alert')).toHaveTextContent('This bet is closed.');
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
    expect(counts()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Yes' })).toBeEnabled();

    // A later pick that lands still counts only once.
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await act(async () => settle.resolve());
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('No');
    expect(counts()).toEqual(['0 · 0%', '1 · 100%']);
  });

  test('a failed pick with no message keeps the fallback line', async () => {
    await vote();
    await act(async () => settle.reject({}));
    expect(screen.getByRole('alert')).toHaveTextContent('Your pick didn’t stick. Give it another go.');
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
  });

  test('a failed pick shows its error once, under the choices and above the footnote', async () => {
    await vote();
    await act(async () => settle.reject(new Error('Saving was blocked. Try again in a moment.')));
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    const [alert] = alerts;
    expect(alert).toHaveTextContent('Saving was blocked. Try again in a moment.');
    const choices = document.querySelector('.choices');
    const footnote = screen.getByText('One pick. No account needed.');
    expect(choices.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(alert.compareDocumentPosition(footnote) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the error stays, once, when the bet closes under it', async () => {
    await vote();
    await act(async () => settle.reject(new Error('Saving was blocked. Try again in a moment.')));
    await push({ ...openBet, closesAt: Date.now() - 1000 });
    expect(screen.getByText('Picks are closed. The final call is coming.')).toBeInTheDocument();
    expect(document.querySelector('.choices')).not.toBeInTheDocument();
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent('Saving was blocked. Try again in a moment.');
  });

  test('a snapshot error or offline miss keeps your pick and the last tally', async () => {
    await vote();
    await push({ ...openBet, votes: [{ voterId: 'kim', name: 'Kim', optionId: 'b' }] });
    await act(async () => settle.resolve());
    await push(undefined, new Error('offline'));
    await push(null, undefined, { fromCache: true });
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(counts()).toEqual(['1 · 50%', '1 · 50%']);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('a delete the server confirms still shows the not-found screen', async () => {
    await vote();
    await push(null);
    expect(screen.getByText('This bet’s off the table.')).toBeInTheDocument();
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
  });
});

test('a mistyped code shows the not-found screen with a way to start a bet', async () => {
  subscribeBet.mockImplementation((_code, onChange) => {
    onChange(null, undefined, { fromCache: false });
    return () => {};
  });
  renderAt('/b/nope99', <VoteScreen />);
  expect(await screen.findByText('This bet’s off the table.')).toBeInTheDocument();
  expect(screen.getByText('It was deleted, or the link’s not quite right.')).toBeInTheDocument();
  const start = screen.getByRole('link', { name: 'Start a bet' });
  expect(start).toHaveAttribute('href', '/new');
  expect(start).toHaveClass('cta');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

describe.each([
  ['status called-off', { status: 'called-off' }],
  ['calledOff flag', { calledOff: true }],
  // What Call off writes.
  ['closed + calledOff', { status: 'closed', calledOff: true, settledAt: 1 }],
])('a called-off bet (%s) on the vote page', (_label, patch) => {
  const anon = { uid: 'anon-1', isAnonymous: true, providerData: [] };

  beforeEach(() => {
    useIdentity.mockReturnValue(anon);
    const bet = { ...openBet, ...patch, closesAt: Date.now() + 86400000 };
    subscribeBet.mockImplementation((_code, onChange) => { onChange(bet); return () => {}; });
  });

  test('blocks voting and shows the called-off reveal', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    const region = await screen.findByRole('region', { name: 'Settled result' });
    expect(region).toHaveTextContent('This bet was called off.');
    expect(region).toHaveTextContent('Nobody won this one.');
    // No invite header at all: the result card alone carries the message.
    expect(document.querySelector('.invite-line')).toBeNull();
    expect(document.querySelector('.invite-avatar')).toBeNull();
    expect(screen.getAllByText('This bet was called off.')).toHaveLength(1);
    expect(screen.getAllByText('Nobody won this one.')).toHaveLength(1);
    expect(screen.queryByText('settled this friendly wager')).not.toBeInTheDocument();
    expect(screen.queryByText('Maya')).not.toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    // No options, no name field, nothing to submit.
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'No' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'What’s your call?' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/your name/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Picks close/)).not.toBeInTheDocument();
    expect(screen.queryByText('Picks are closed. The final call is coming.')).not.toBeInTheDocument();
    // Nothing to share: no text, no image, and no winner card drawn.
    expect(screen.queryByRole('button', { name: 'Share the result' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share as image' })).not.toBeInTheDocument();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    expect(renderWinnerCard).not.toHaveBeenCalled();
    expect(castVote).not.toHaveBeenCalled();
  });

  test('a voter who already picked sees the reveal, not their pick', async () => {
    const bet = { ...openBet, ...patch, votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a' }] };
    subscribeBet.mockImplementation((_code, onChange) => { onChange(bet); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByRole('region', { name: 'Settled result' })).toHaveTextContent('This bet was called off.');
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
  });

  test('calling it off live takes the options away', async () => {
    let publish;
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = (bet) => act(() => onChange(bet));
      onChange(openBet);
      return () => {};
    });
    renderAt('/b/abc123', <VoteScreen />);
    expect(await screen.findByRole('button', { name: 'Yes' })).toBeInTheDocument();
    publish({ ...openBet, ...patch });
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Settled result' })).toHaveTextContent('This bet was called off.');
  });
});

test('a settle undone live takes Share as image away and the options come back', async () => {
  useIdentity.mockReturnValue({ uid: 'anon-1', isAnonymous: true, providerData: [] });
  const settled = { ...openBet, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(openBet, 'a') };
  let publish;
  subscribeBet.mockImplementation((_code, onChange) => {
    publish = (bet) => act(() => onChange(bet));
    onChange(settled);
    return () => {};
  });
  renderAt('/b/abc123', <VoteScreen />);
  expect(await screen.findByRole('button', { name: 'Share as image' })).toBeInTheDocument();
  publish(openBet);
  expect(screen.queryByRole('region', { name: 'Settled result' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share the result' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share as image' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
});

// The Share as image card is drawn for whoever is looking: only the creator's
// own card may speak as the creator ("I").
describe('the winner card follows the viewer', () => {
  const { winnerCardText } = jest.requireActual('./winnerCard');
  const settle = (votes) => {
    const bet = { ...openBet, votes };
    return { ...bet, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(bet, 'a') };
  };
  // openBet's creator is user-1, here a winner who skipped their name.
  const BETS = [
    ['solo', settle([{ voterId: 'user-1', name: '', optionId: 'a' }, { voterId: 'anon-2', name: 'Zed', optionId: 'b' }]), 'I called it.'],
    ['with Maya', settle([{ voterId: 'maya', name: 'Maya', optionId: 'a' }, { voterId: 'user-1', name: '', optionId: 'a' }, { voterId: 'anon-2', name: 'Zed', optionId: 'b' }]), 'Maya & I won.'],
  ];
  const CREATOR_LINES = ['I called it.', '& I won.', '& I won.'];
  const VIEWERS = [
    ['a voter who lost', { uid: 'anon-2', isAnonymous: true, providerData: [] }],
    ['a voter who won', { uid: 'maya', isAnonymous: true, providerData: [] }],
    ['a logged-out visitor', null],
  ];
  const SCREENS = [['/b/', VoteScreen], ['/t/', TallyScreen]];

  async function drawnCard() {
    expect(await screen.findByRole('button', { name: 'Share the result' })).toBeInTheDocument();
    // Drawn when the page is idle (whenIdle), so wait for the draw rather than
    // a fixed time. Under a loaded full-suite run the draw can outlast the
    // file's 3s asyncUtilTimeout, so this wait gets its own 10s budget.
    await waitFor(() => expect(renderWinnerCard).toHaveBeenCalled(), { timeout: 10000 });
    expect(renderWinnerCard).toHaveBeenCalledTimes(1);
    const [[drawnBet, viewerId]] = renderWinnerCard.mock.calls;
    return { viewerId, text: winnerCardText(drawnBet, viewerId) };
  }

  describe.each(SCREENS)('on %s', (prefix, Screen) => {
    describe.each(BETS)('an unnamed creator %s', (_bet, bet) => {
      test.each(VIEWERS)('%s never gets the creator\'s I', async (_viewer, user) => {
        useIdentity.mockReturnValue(user);
        subscribeBet.mockImplementation((_code, onChange) => { onChange(bet); return () => {}; });
        renderAt(`${prefix}abc123`, <Screen />);
        const { viewerId, text } = await drawnCard();
        expect(viewerId).toBe(user ? user.uid : null);
        expect(text.headline).toBe(winnerCardText(bet).headline);
        const all = Object.values(text).join('\n');
        CREATOR_LINES.forEach((line) => expect(all).not.toContain(line));
      });
    });

    test.each(BETS)('the creator\'s own card, %s, still says I', async (_bet, bet, headline) => {
      useIdentity.mockReturnValue(phoneCreator);
      subscribeBet.mockImplementation((_code, onChange) => { onChange(bet); return () => {}; });
      renderAt(`${prefix}abc123`, <Screen />);
      const { viewerId, text } = await drawnCard();
      expect(viewerId).toBe('user-1');
      expect(text.headline).toBe(headline);
    });
  });
});

describe('adding or editing a name after picking', () => {
  const voter = { uid: 'anon-1', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
  let publish;
  let current;

  beforeEach(() => {
    useIdentity.mockReturnValue(voter);
    renameVote.mockReset();
    current = openBet;
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = (bet) => { current = bet; act(() => onChange(bet)); };
      onChange(current);
      return () => {};
    });
    // The snapshot follows each write, like Firestore does.
    castVote.mockImplementation(async (_code, vote) => {
      publish({ ...current, votes: [...current.votes.filter((v) => v.voterId !== vote.voterId), vote] });
    });
    renameVote.mockImplementation(async (_code, voterId, name) => {
      publish({ ...current, votes: current.votes.map((v) => (v.voterId === voterId ? { ...v, name } : v)) });
    });
  });

  afterEach(() => {
    castVote.mockImplementation(async () => {});
  });

  const pickedAs = (name) => ({ ...openBet, votes: [{ voterId: 'anon-1', name, optionId: 'a' }] });

  // Picks made before a name was required can still be nameless.
  test('shows on a nameless pick, and saving changes the name but not the side', async () => {
    current = pickedAs('');
    renderAt('/b/abc123', <VoteScreen />);
    const add = await screen.findByRole('button', { name: NAME_EDIT_COPY.add });
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/your name/i)).not.toBeInTheDocument();
    await userEvent.click(add);
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('placeholder', 'First name is fine');
    expect(input).toHaveFocus();
    await userEvent.type(input, '  John ');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));

    expect(renameVote).toHaveBeenCalledWith('abc123', 'anon-1', 'John');
    expect(castVote).not.toHaveBeenCalled();
    expect(current.votes).toEqual([{ voterId: 'anon-1', name: 'John', optionId: 'a' }]);
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    const edit = screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('John') });
    expect(edit).toHaveAccessibleName('Edit your name, currently John');
    expect(edit).toHaveTextContent(NAME_EDIT_COPY.edit);
    expect(edit).toHaveFocus();
  });

  test.each([
    ['blank', ''],
    ['whitespace only', '   '],
  ])('a %s name stops the pick, says why, and focuses the field', async (_label, typed) => {
    rememberName.mockClear();
    renderAt('/b/abc123', <VoteScreen />);
    const field = await screen.findByLabelText(/your name/i);
    expect(field).toHaveAttribute('aria-required', 'true');
    expect(field).not.toHaveAttribute('required');
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('optional')).not.toBeInTheDocument();
    await userEvent.clear(field);
    if (typed) await userEvent.type(field, typed);
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));

    expect(castVote).not.toHaveBeenCalled();
    expect(rememberName).not.toHaveBeenCalled();
    const prompt = screen.getByText(NAME_REQUIRED);
    expect(prompt).toHaveAttribute('id', 'voter-name-error');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', 'voter-name-error');
    expect(field).toHaveAccessibleDescription(NAME_REQUIRED);
    expect(field).toHaveFocus();
    // Still on the pick, with nothing saving.
    expect(screen.getByRole('button', { name: 'Yes' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'No' })).toBeEnabled();
    expect(screen.queryByText(/you’re on/i)).not.toBeInTheDocument();

    // Any keystroke clears the red state and the note, even a lone space.
    await userEvent.type(field, ' ');
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(field).not.toHaveAttribute('aria-describedby');
    // Tapping a side with it still blank brings the prompt back.
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(castVote).not.toHaveBeenCalled();
    expect(screen.getByText(NAME_REQUIRED)).toBeInTheDocument();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', 'voter-name-error');
    await userEvent.type(field, ' Jo ');
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(field).not.toHaveAttribute('aria-describedby');

    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(castVote).toHaveBeenCalledTimes(1);
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'anon-1', name: 'Jo', optionId: 'a' });
    expect(rememberName).toHaveBeenCalledWith('Jo');
    expect(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Jo') })).toBeInTheDocument();
  });

  test('a typed name is trimmed and goes out with the pick', async () => {
    rememberName.mockClear();
    renderAt('/b/abc123', <VoteScreen />);
    const field = await screen.findByLabelText(/your name/i);
    await userEvent.clear(field);
    await userEvent.type(field, '  Riley  ');
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'anon-1', name: 'Riley', optionId: 'b' });
    expect(rememberName).toHaveBeenCalledWith('Riley');
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
  });

  test('a name with a blocked word never goes out, and says why', async () => {
    rememberName.mockClear();
    castVote.mockClear();
    renderAt('/b/abc123', <VoteScreen />);
    const field = await screen.findByLabelText(/your name/i);
    await userEvent.clear(field);
    await userEvent.type(field, 'p0rn king');
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    expect(castVote).not.toHaveBeenCalled();
    expect(rememberName).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_BLOCKED);
    expect(field).toHaveFocus();
  });

  test('editing a name to one with a blocked word never saves, and says why', async () => {
    current = pickedAs('Sam');
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    await userEvent.clear(input);
    await userEvent.type(input, 'kys');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
    expect(renameVote).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_BLOCKED);
    expect(input).toHaveFocus();
  });

  test('editing a name to blank never saves, and keeps the old name', async () => {
    current = pickedAs('Sam');
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    expect(input).toHaveAttribute('aria-required', 'true');
    await userEvent.clear(input);
    await userEvent.type(input, '   ');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));

    expect(renameVote).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(NAME_REQUIRED);
    expect(input).toHaveFocus();
    expect(current.votes[0]).toEqual({ voterId: 'anon-1', name: 'Sam', optionId: 'a' });

    // Enter submits the same form and is blocked the same way.
    await userEvent.type(input, '{Enter}');
    expect(renameVote).not.toHaveBeenCalled();

    // A single typed character, even a space, clears the red state and note.
    await userEvent.type(input, ' ');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
    // Save with it still blank shows the prompt again.
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
    expect(renameVote).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(NAME_REQUIRED);
    await userEvent.type(input, 'x');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.cancel }));
    expect(screen.queryByText(NAME_REQUIRED)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') })).toBeInTheDocument();
  });

  test('a nameless pick cannot save a blank name either', async () => {
    current = pickedAs('');
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.add }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    const save = screen.getByRole('button', { name: NAME_EDIT_COPY.save });
    expect(save).toBeDisabled();
    // Spaces alone are still no name: Save stays off, Enter does nothing.
    await userEvent.type(input, '  ');
    expect(save).toBeDisabled();
    await userEvent.type(input, '{Enter}');
    expect(renameVote).not.toHaveBeenCalled();
    await userEvent.type(input, 'Lee');
    expect(save).toBeEnabled();
    await userEvent.click(save);
    expect(renameVote).toHaveBeenCalledWith('abc123', 'anon-1', 'Lee');
  });

  // The live region sits right after the field's label, always mounted, so
  // the note is announced as it appears even when focus does not move.
  const statusFor = (input) => input.closest('label.field').nextElementSibling;
  const expectEmptyStatus = (status) => {
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).toHaveTextContent('');
    expect(status).toBeEmptyDOMElement();
  };

  test('the pick screen name note lives in an always-mounted polite status', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    const field = await screen.findByLabelText(/your name/i);
    const status = statusFor(field);
    expectEmptyStatus(status);
    expect(screen.getAllByRole('status')).toContain(status);

    await userEvent.clear(field);
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(statusFor(field)).toBe(status);
    expect(status).toHaveTextContent(NAME_REQUIRED);
    const note = screen.getByText(NAME_REQUIRED);
    expect(status).toContainElement(note);
    expect(note).toHaveClass('form-error', 'field-error');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAttribute('aria-describedby', note.id);
    expect(document.getElementById(field.getAttribute('aria-describedby'))).toHaveTextContent(NAME_REQUIRED);
    expect(field).toHaveAccessibleDescription(NAME_REQUIRED);

    // A second blank tap puts a fresh note node in, so it is announced again.
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    const again = screen.getByText(NAME_REQUIRED);
    expect(again).not.toBe(note);
    expect(status).toContainElement(again);
    expect(field).toHaveAttribute('aria-describedby', again.id);

    await userEvent.type(field, 'J');
    expect(statusFor(field)).toBe(status);
    expectEmptyStatus(status);
    expect(field).not.toHaveAttribute('aria-invalid');
    expect(field).not.toHaveAttribute('aria-describedby');
    expect(castVote).not.toHaveBeenCalled();
  });

  test('the name edit note lives in an always-mounted polite status', async () => {
    current = pickedAs('Sam');
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    const status = statusFor(input);
    expectEmptyStatus(status);
    expect(screen.getAllByRole('status')).toContain(status);

    await userEvent.clear(input);
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
    expect(renameVote).not.toHaveBeenCalled();
    expect(statusFor(input)).toBe(status);
    expect(status).toHaveTextContent(NAME_REQUIRED);
    const note = screen.getByText(NAME_REQUIRED);
    expect(status).toContainElement(note);
    expect(note).toHaveClass('form-error', 'field-error');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', note.id);
    expect(document.getElementById(input.getAttribute('aria-describedby'))).toHaveTextContent(NAME_REQUIRED);
    expect(input).toHaveAccessibleDescription(NAME_REQUIRED);

    // Enter with it still blank re-prompts with a fresh node.
    await userEvent.type(input, '{Enter}');
    const again = screen.getByText(NAME_REQUIRED);
    expect(again).not.toBe(note);
    expect(status).toContainElement(again);

    await userEvent.type(input, 'J');
    expect(statusFor(input)).toBe(status);
    expectEmptyStatus(status);
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  // Autofill and some mobile blur commits can put a name in the input
  // without React onChange updating `name` before the pick is tapped.
  // choose() reads the input itself, so the pick still carries the name.
  test('a name already in the field goes out with the pick even if React has not seen the change yet', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    const field = await screen.findByLabelText(/your name/i);
    await userEvent.clear(field);
    field.value = 'Alex';
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Yes' }));
    });
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'anon-1', name: 'Alex', optionId: 'a' });
    expect(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Alex') })).toBeInTheDocument();
  });

  test('both name inputs stop at 30 characters', async () => {
    renderAt('/b/abc123', <VoteScreen />);
    const first = await screen.findByLabelText(/your name/i);
    expect(first).toHaveAttribute('maxLength', '30');
    await userEvent.clear(first);
    await userEvent.type(first, 'x'.repeat(40));
    expect(first).toHaveValue('x'.repeat(30));
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'anon-1', name: 'x'.repeat(30), optionId: 'a' });

    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('x'.repeat(30)) }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    expect(input).toHaveAttribute('maxLength', '30');
    await userEvent.clear(input);
    await userEvent.type(input, 'y'.repeat(40));
    expect(input).toHaveValue('y'.repeat(30));
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
    expect(renameVote).toHaveBeenCalledWith('abc123', 'anon-1', 'y'.repeat(30));
  });

  test('prefills the current name, and cancel leaves it alone', async () => {
    current = pickedAs('Sam');
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    expect(input).toHaveValue('Sam');
    // Nothing to save until it changes.
    expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeDisabled();
    await userEvent.type(input, 'my');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.cancel }));
    expect(renameVote).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') })).toBeInTheDocument();
  });

  test('a refused save shows an error and keeps the old name', async () => {
    current = pickedAs('Sam');
    renameVote.mockImplementation(async () => {
      throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    await userEvent.clear(input);
    await userEvent.type(input, 'John');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
    expect(current.votes[0]).toEqual({ voterId: 'anon-1', name: 'Sam', optionId: 'a' });
    expect(input).toHaveValue('John');
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.cancel }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') })).toBeInTheDocument();
  });

  describe('a slow save', () => {
    let user;
    const renamedTo = (bet, name) => ({ ...bet, votes: bet.votes.map((v) => (v.voterId === 'anon-1' ? { ...v, name } : v)) });

    beforeEach(() => {
      jest.useFakeTimers();
      user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      rememberName.mockClear();
      readVoteName.mockReset();
      readVoteName.mockImplementation(async () => 'Sam');
      current = pickedAs('Sam');
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function saveAs(name) {
      renderAt('/b/abc123', <VoteScreen />);
      act(() => jest.advanceTimersByTime(500));
      await user.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
      const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
      await user.clear(input);
      await user.type(input, name);
      await user.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
      expect(screen.getByRole('button', { name: NAME_EDIT_COPY.saving })).toBeDisabled();
      return input;
    }

    test('the snapshot showing the new name ends Saving… even if the write never answers', async () => {
      renameVote.mockImplementation(() => new Promise(() => {}));
      await saveAs('John');

      publish(renamedTo(current, 'John'));
      const edit = await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('John') });
      expect(edit).toHaveFocus();
      expect(screen.queryByRole('button', { name: NAME_EDIT_COPY.saving })).not.toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(rememberName).toHaveBeenCalledWith('John');

      act(() => jest.advanceTimersByTime(20000));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('with no answer and no snapshot, Saving… ends with the save error', async () => {
      let land = () => {};
      renameVote.mockImplementation(() => new Promise((resolve) => {
        land = resolve;
      }));
      const input = await saveAs('John');

      act(() => jest.advanceTimersByTime(9000));
      expect(screen.getByRole('button', { name: NAME_EDIT_COPY.saving })).toBeDisabled();
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
      expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeEnabled();
      expect(input).toBeEnabled();
      expect(input).toHaveValue('John');
      expect(rememberName).not.toHaveBeenCalled();

      // A success after that still lands, and the form closes on it.
      await act(async () => {
        land();
      });
      expect(rememberName).toHaveBeenCalledWith('John');
      publish(renamedTo(current, 'John'));
      expect(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('John') })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('a refused save ends Saving… with the save error', async () => {
      let refuse = () => {};
      renameVote.mockImplementation(() => new Promise((_resolve, reject) => {
        refuse = reject;
      }));
      await saveAs('John');
      await act(async () => {
        refuse(new Error('This bet is closed.'));
      });
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
      expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeEnabled();
      expect(rememberName).not.toHaveBeenCalled();
    });

    test('a write that answers before any snapshot closes the form', async () => {
      let land = () => {};
      renameVote.mockImplementation(() => new Promise((resolve) => {
        land = resolve;
      }));
      await saveAs('John');
      await act(async () => {
        land();
      });
      expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('John') })).toHaveFocus();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(rememberName).toHaveBeenCalledWith('John');
    });

    test('a snapshot that only lands after the time out still remembers the name', async () => {
      renameVote.mockImplementation(() => new Promise(() => {}));
      await saveAs('John');
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
      expect(rememberName).not.toHaveBeenCalled();

      publish(renamedTo(current, 'John'));
      expect(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('John') })).toBeInTheDocument();
      expect(rememberName).toHaveBeenCalledTimes(1);
      expect(rememberName).toHaveBeenCalledWith('John');
      // The pick field for the next bet starts from it too.
      publish(renamedTo(current, 'John'));
      expect(rememberName).toHaveBeenCalledTimes(1);
    });

    test('a late snapshot or answer for an older name never replaces a newer saved one', async () => {
      const lands = [];
      renameVote.mockImplementation(() => new Promise((resolve) => {
        lands.push(resolve);
      }));
      const input = await saveAs('John');
      await act(async () => {
        jest.advanceTimersByTime(10000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);

      await user.clear(input);
      await user.type(input, 'Jo');
      await user.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));
      await act(async () => {
        lands[1]();
      });
      expect(rememberName).toHaveBeenLastCalledWith('Jo');
      publish(renamedTo(current, 'Jo'));
      expect(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Jo') })).toBeInTheDocument();

      // The first save's snapshot and answer arrive last.
      publish(renamedTo(current, 'John'));
      await act(async () => {
        lands[0]();
      });
      expect(rememberName.mock.calls).toEqual([['Jo']]);
    });

    describe('the server is checked before a slow or dropped save fails', () => {
      const dropped = () => Object.assign(new Error('Connection failed.'), { code: 'unavailable' });

      test('timed out, and the server has the new name: the form closes with no error', async () => {
        renameVote.mockImplementation(() => new Promise(() => {}));
        readVoteName.mockImplementation(async () => 'John');
        await saveAs('John');
        await act(async () => {
          jest.advanceTimersByTime(RENAME_WAIT_MS);
        });
        expect(readVoteName).toHaveBeenCalledWith('abc123', 'anon-1');
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('John') })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(rememberName).toHaveBeenCalledWith('John');
      });

      test('timed out, and the server still has the old name: the save error, Save enabled', async () => {
        renameVote.mockImplementation(() => new Promise(() => {}));
        const input = await saveAs('John');
        await act(async () => {
          jest.advanceTimersByTime(RENAME_WAIT_MS);
        });
        expect(readVoteName).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeEnabled();
        expect(input).toHaveValue('John');
        expect(rememberName).not.toHaveBeenCalled();
      });

      test('a network error, and the server has the new name: a success', async () => {
        renameVote.mockImplementation(async () => {
          throw dropped();
        });
        readVoteName.mockImplementation(async () => 'John');
        await saveAs('John');
        await act(async () => {});
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.editLabel('John') })).toBeInTheDocument();
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(rememberName).toHaveBeenCalledWith('John');
      });

      test('a network error, and the server check fails: the save error', async () => {
        renameVote.mockImplementation(async () => {
          throw dropped();
        });
        readVoteName.mockImplementation(async () => {
          throw dropped();
        });
        await saveAs('John');
        await act(async () => {});
        expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeEnabled();
      });

      test('a refused save is not checked', async () => {
        renameVote.mockImplementation(async () => {
          throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
        });
        await saveAs('John');
        await act(async () => {});
        expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
        expect(readVoteName).not.toHaveBeenCalled();
      });

      test('a hung save and a hung check: Saving… ends by RENAME_WAIT_MS + RENAME_RECONCILE_MS', async () => {
        renameVote.mockImplementation(() => new Promise(() => {}));
        readVoteName.mockImplementation(() => new Promise(() => {}));
        await saveAs('John');
        await act(async () => {
          jest.advanceTimersByTime(RENAME_WAIT_MS + RENAME_RECONCILE_MS - 1);
        });
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.saving })).toBeDisabled();
        await act(async () => {
          jest.advanceTimersByTime(1);
        });
        expect(screen.getByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
        expect(screen.getByRole('button', { name: NAME_EDIT_COPY.save })).toBeEnabled();
        expect(rememberName).not.toHaveBeenCalled();
      });
    });

    test('leaving the page mid-save clears the save timer', async () => {
      renameVote.mockImplementation(() => new Promise(() => {}));
      await saveAs('John');
      const before = jest.getTimerCount();
      cleanup();
      expect(jest.getTimerCount()).toBeLessThan(before);
      await act(async () => {
        jest.advanceTimersByTime(20000);
      });
      expect(rememberName).not.toHaveBeenCalled();
    });

    test('leaving the page mid-save updates nothing after unmount', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      try {
        let land = () => {};
        renameVote.mockImplementation(() => new Promise((resolve) => {
          land = resolve;
        }));
        await saveAs('John');
        cleanup();
        await act(async () => {
          land();
          jest.advanceTimersByTime(20000);
        });
        expect(error).not.toHaveBeenCalled();
      } finally {
        error.mockRestore();
      }
    });
  });

  test('not offered once picks are closed or the bet is settled', async () => {
    current = { ...pickedAs('Sam'), status: 'closed', winnerId: 'a' };
    current = { ...current, settlement: buildSettlement(current, 'a') };
    renderAt('/b/abc123', <VoteScreen />);
    await screen.findByRole('heading', { name: 'Who is late' });
    expect(screen.queryByRole('button', { name: /name/i })).not.toBeInTheDocument();
  });
});

describe('a friend’s cold first load', () => {
  let feeds;
  const latest = () => feeds[feeds.length - 1];
  const send = (bet, err, meta) => act(() => {
    latest().onChange(bet, err, meta);
  });
  const wait = (ms) => act(() => {
    jest.advanceTimersByTime(ms);
  });
  const cacheMiss = { fromCache: true };
  const server = { fromCache: false };

  beforeEach(() => {
    jest.useFakeTimers();
    feeds = [];
    subscribeBet.mockImplementation((code, onChange) => {
      const feed = { code, onChange, unsubscribe: jest.fn() };
      feeds.push(feed);
      return feed.unsubscribe;
    });
    renderAt('/b/abc123', <VoteScreen />);
  });

  afterEach(() => {
    cleanup();
    jest.useRealTimers();
  });

  test('a slow first load that answers inside the grace window shows the bet, not the error', () => {
    send(null, undefined, cacheMiss);
    wait(CACHE_MISS_GRACE_MS - 1);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    send(openBet, undefined, server);
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText('This bet’s off the table.')).not.toBeInTheDocument();
    expect(feeds).toHaveLength(1);
  });

  test('a first load that times out is retried once silently, then shows the bet', () => {
    send(null, undefined, cacheMiss);
    wait(CACHE_MISS_GRACE_MS);
    expect(feeds).toHaveLength(2);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    send(openBet, undefined, server);
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('a first load that errors is retried once silently, then shows the bet', () => {
    wait(450);
    send(undefined, Object.assign(new Error('unavailable'), { code: 'unavailable' }));
    expect(feeds).toHaveLength(2);
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    send(openBet, undefined, server);
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('a bet the server says is missing still shows not-found right away', () => {
    wait(450);
    send(null, undefined, cacheMiss);
    send(null, undefined, server);
    expect(screen.getByText('This bet’s off the table.')).toBeInTheDocument();
    expect(screen.getByText('It was deleted, or the link’s not quite right.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(feeds).toHaveLength(1);
  });

  test('a load that keeps failing still ends in the existing error', () => {
    send(null, undefined, cacheMiss);
    wait(CACHE_MISS_GRACE_MS);
    send(null, undefined, cacheMiss);
    wait(CACHE_MISS_GRACE_MS - 1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    wait(1);
    expect(feeds).toHaveLength(2);
    expect(screen.getByText('This bet’s off the table.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not open this bet.');
  });

  test('two errors in a row still end in the existing error', () => {
    wait(450);
    send(undefined, new Error('unavailable'));
    send(undefined, new Error('unavailable'));
    expect(feeds).toHaveLength(2);
    expect(screen.getByText('This bet’s off the table.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Could not open this bet.');
  });
});

describe('a pick or rename that came in after the close time', () => {
  const voter = { uid: 'anon-1', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
  const LATE = 'Picks closed before yours went in.';
  const late = () => Object.assign(new Error(LATE), { code: 'picks-closed' });
  const refused = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  // This phone's clock still has a minute to go; the server has passed it.
  // Made fresh for each test: one built when the file loads has passed its
  // close time by the time later tests run (the file takes over a minute
  // under load), and the page then opens already closed.
  let closingBet;
  beforeEach(() => {
    closingBet = { ...openBet, closesAt: Date.now() + 60 * 1000 };
  });

  // The late line, where it must be: right under the closed heading, before
  // the bars, announced as a status in plain ink (not the error style).
  // The note sits in an always-mounted live region (the wrapper), which is
  // the one announcing it; the note itself has no role.
  const expectLateUnderHeading = () => {
    const note = screen.getByText(LATE);
    expect(note).toHaveClass('late-pick-note');
    expect(note).not.toHaveClass('form-error');
    expect(note).not.toHaveAttribute('role');
    expect(note).not.toHaveAttribute('aria-live');
    const region = note.parentElement;
    expect(region).toHaveClass('late-pick-status');
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    const heading = screen.getByText('Picks are closed. The final call is coming.');
    expect(heading.nextElementSibling).toBe(region);
    expect(region.nextElementSibling).toHaveClass('bars');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    return note;
  };

  beforeEach(() => {
    useIdentity.mockReturnValue(voter);
    renameVote.mockReset();
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = jest.fn();
  });

  afterEach(() => {
    castVote.mockImplementation(async () => {});
    renameVote.mockImplementation(async () => {});
    delete Element.prototype.scrollIntoView;
  });

  test('a late pick shows the line and the closed state, with no retry', async () => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange(closingBet); return () => {}; });
    castVote.mockImplementation(async () => { throw late(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));

    await screen.findByText(LATE);
    const note = expectLateUnderHeading();
    // Scrolled into view, smoothly when motion is allowed (jsdom: no matchMedia).
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(Element.prototype.scrollIntoView.mock.contexts[0]).toBe(note);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'No' })).not.toBeInTheDocument();
    // The pill says Closed, though this phone's clock still has a minute.
    expect(document.querySelector('.bet-card-top .status')).toHaveTextContent('Closed');
    expect(document.querySelector('.bet-card-top .status')).toHaveClass('closed');
    expect(screen.queryByRole('heading', { name: 'What’s your call?' })).not.toBeInTheDocument();
    expect(screen.queryByText(/try again|another go/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/saving was blocked/i)).not.toBeInTheDocument();
    expect(castVote).toHaveBeenCalledTimes(1);
  });

  test('the live region is there, empty and out of the layout, whenever picks are closed', async () => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange({ ...openBet, closesAt: 1 }); return () => {}; });
    renderAt('/b/abc123', <VoteScreen />);
    const heading = await screen.findByText('Picks are closed. The final call is coming.');
    const region = heading.nextElementSibling;
    expect(region).toHaveClass('late-pick-status');
    expect(region).toHaveAttribute('role', 'status');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toBeEmptyDOMElement();
    expect(region.nextElementSibling).toHaveClass('bars');
    // Empty, it takes no space (phone.css).
    const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
    expect(css).toMatch(/\.phone \.late-pick-status:empty \{[^}]*position: absolute;[^}]*height: 1px;[^}]*\}/);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  test('on a late refusal the region mounts empty first, then the note goes in', async () => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange(closingBet); return () => {}; });
    castVote.mockImplementation(async () => { throw late(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    const heading = await screen.findByText('Picks are closed. The final call is coming.');
    const region = heading.nextElementSibling;
    expect(region).toHaveClass('late-pick-status');
    expect(region).toBeEmptyDOMElement();
    const note = await screen.findByText(LATE);
    // The same region, now holding the note.
    expect(heading.nextElementSibling).toBe(region);
    expect(note.parentElement).toBe(region);
    expect(Element.prototype.scrollIntoView.mock.contexts[0]).toBe(note);
  });

  test('with reduced motion the late line scrolls into view without animation', async () => {
    const previous = window.matchMedia;
    window.matchMedia = jest.fn((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));
    try {
      subscribeBet.mockImplementation((_code, onChange) => { onChange(closingBet); return () => {}; });
      castVote.mockImplementation(async () => { throw late(); });
      renderAt('/b/abc123', <VoteScreen />);
      await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
      await screen.findByText(LATE);
      expectLateUnderHeading();
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'center' });
    } finally {
      window.matchMedia = previous;
    }
  });

  test('without scrollIntoView (older engines) the late line still shows', async () => {
    delete Element.prototype.scrollIntoView;
    subscribeBet.mockImplementation((_code, onChange) => { onChange(closingBet); return () => {}; });
    castVote.mockImplementation(async () => { throw late(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
    await screen.findByText(LATE);
    expectLateUnderHeading();
  });

  test.each([
    ['no close time', openBet],
    ['a close time far ahead', { ...openBet, closesAt: Date.now() + 60 * 60 * 1000 }],
  ])('any other refused pick (%s) keeps the blocked line and the choices', async (_label, bet) => {
    subscribeBet.mockImplementation((_code, onChange) => { onChange(bet); return () => {}; });
    castVote.mockImplementation(async () => { throw refused(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));

    const blocked = await screen.findByRole('alert');
    expect(blocked).toHaveTextContent('Saving was blocked. Try again in a moment.');
    // Its old place and style: the error line after the choices.
    expect(blocked).toHaveClass('form-error');
    expect(blocked.closest('.voted-in')).toBeNull();
    expect(document.querySelector('.choices').compareDocumentPosition(blocked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('.late-pick-note')).toBeNull();
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(screen.queryByText(LATE)).not.toBeInTheDocument();
    expect(screen.queryByText('Picks are closed. The final call is coming.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes' })).toBeEnabled();
  });

  test('a late rename shows the line, closes the name form, and keeps the pick', async () => {
    const picked = { ...closingBet, votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a' }] };
    subscribeBet.mockImplementation((_code, onChange) => { onChange(picked); return () => {}; });
    renameVote.mockImplementation(async () => { throw late(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    await userEvent.clear(input);
    await userEvent.type(input, 'John');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));

    // No closed heading for a voter who already picked, so the line keeps
    // the error spot and style.
    const line = await screen.findByRole('alert');
    expect(line).toHaveTextContent(LATE);
    expect(line).toHaveClass('form-error');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(document.querySelector('.late-pick-note')).toBeNull();
    expect(screen.queryByText('Picks are closed. The final call is coming.')).not.toBeInTheDocument();
    expect(screen.queryByText(NAME_EDIT_COPY.saveError)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: NAME_EDIT_COPY.label })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /edit your name/i })).not.toBeInTheDocument();
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(screen.queryByText(/try again|another go/i)).not.toBeInTheDocument();
  });

  test('Stop voting while the page is open: a pick that loses the race shows the line and the closed state', async () => {
    let publish = () => {};
    subscribeBet.mockImplementation((_code, onChange) => {
      publish = (bet) => act(() => onChange(bet));
      onChange(openBet);
      return () => {};
    });
    // The creator's clock is 30s ahead of this phone's: their "now" is still
    // ahead here, so the page stays open until the server refuses the pick.
    castVote.mockImplementation(async () => { throw late(); });
    renderAt('/b/abc123', <VoteScreen />);
    await screen.findByRole('button', { name: 'Yes' });
    publish({ ...openBet, closesAt: Date.now() + 30 * 1000 });
    expect(screen.getByRole('button', { name: 'Yes' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));

    await screen.findByText(LATE);
    expectLateUnderHeading();
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    expect(screen.queryByText(/try again|another go/i)).not.toBeInTheDocument();
  });

  test('Stop voting flips an open page to closed at the cutoff with no new snapshot', () => {
    jest.useFakeTimers();
    try {
      subscribeBet.mockImplementation((_code, onChange) => {
        onChange({ ...openBet, closesAt: Date.now() + 2000 });
        return () => {};
      });
      renderAt('/b/abc123', <VoteScreen />);
      act(() => { jest.advanceTimersByTime(500); });
      expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
      expect(screen.queryByText('Picks are closed. The final call is coming.')).not.toBeInTheDocument();
      act(() => { jest.advanceTimersByTime(1600); });
      expect(screen.getByText('Picks are closed. The final call is coming.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
      expect(screen.queryByText(LATE)).not.toBeInTheDocument();
      expect(castVote).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('after a late refusal, a later snapshot', () => {
    let publish;
    const CLOSED = 'Picks are closed. The final call is coming.';
    // The page goes late-closed against a close time a minute out by this
    // phone's clock.
    const goLate = async () => {
      subscribeBet.mockImplementation((_code, onChange) => {
        publish = (bet) => act(() => onChange(bet));
        onChange(closingBet);
        return () => {};
      });
      castVote.mockImplementation(async () => { throw late(); });
      renderAt('/b/abc123', <VoteScreen />);
      await userEvent.click(await screen.findByRole('button', { name: 'Yes' }));
      await screen.findByText(LATE);
      expect(screen.getByText(CLOSED)).toBeInTheDocument();
    };
    const expectOpenAgain = () => {
      expect(screen.queryByText(CLOSED)).not.toBeInTheDocument();
      expect(screen.queryByText(LATE)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'What’s your call?' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Yes' })).toBeEnabled();
      expect(document.querySelector('.bet-card-top .status')).toBeNull();
    };
    const expectStillClosed = () => {
      expect(screen.getByText(CLOSED)).toBeInTheDocument();
      expect(screen.getByText(LATE)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
      expect(document.querySelector('.bet-card-top .status')).toHaveTextContent('Closed');
    };

    test('reopened (close time moved an hour out) clears the closed state and the line', async () => {
      await goLate();
      publish({ ...closingBet, closesAt: Date.now() + 60 * 60 * 1000 });
      expectOpenAgain();
    });

    test('close time removed clears it too', async () => {
      await goLate();
      publish({ ...closingBet, closesAt: null });
      expectOpenAgain();
    });

    test('a Stop voting snapshot (close time about now) landing after the refusal keeps it closed', async () => {
      await goLate();
      publish({ ...closingBet, closesAt: Date.now() + 5 * 1000 });
      expectStillClosed();
      // Remembered: the creator removing the close time after that reopens.
      publish({ ...closingBet, closesAt: null });
      expectOpenAgain();
    });

    test('an unrelated snapshot (a new pick) keeps it closed', async () => {
      await goLate();
      publish({ ...closingBet, votes: [{ voterId: 'anon-7', name: 'Lee', optionId: 'b' }] });
      expectStillClosed();
    });

    test('a settled snapshot shows the result, not the choices', async () => {
      await goLate();
      publish({ ...closingBet, closesAt: null, status: 'closed', winnerId: 'a' });
      expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
      expect(screen.queryByText(LATE)).not.toBeInTheDocument();
    });
  });

  test('any other refused rename keeps the name form and its own error', async () => {
    const picked = { ...openBet, votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a' }] };
    subscribeBet.mockImplementation((_code, onChange) => { onChange(picked); return () => {}; });
    renameVote.mockImplementation(async () => { throw refused(); });
    renderAt('/b/abc123', <VoteScreen />);
    await userEvent.click(await screen.findByRole('button', { name: NAME_EDIT_COPY.editLabel('Sam') }));
    const input = screen.getByRole('textbox', { name: NAME_EDIT_COPY.label });
    await userEvent.clear(input);
    await userEvent.type(input, 'John');
    await userEvent.click(screen.getByRole('button', { name: NAME_EDIT_COPY.save }));

    expect(await screen.findByRole('alert')).toHaveTextContent(NAME_EDIT_COPY.saveError);
    expect(screen.queryByText(LATE)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: NAME_EDIT_COPY.label })).toBeInTheDocument();
  });
});

test('a blocked-name note clears as soon as the voter edits the name', async () => {
  useIdentity.mockReturnValue({ uid: 'friend-2', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] });
  renderAt('/b/abc123', <VoteScreen />);
  const field = await screen.findByLabelText(/your name/i);
  await userEvent.clear(field);
  await userEvent.type(field, 'kys');
  await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
  expect(screen.getByRole('alert')).toHaveTextContent(NAME_BLOCKED);
  await userEvent.clear(field);
  await userEvent.type(field, 'Kai');
  expect(screen.queryByText(NAME_BLOCKED)).not.toBeInTheDocument();
});
