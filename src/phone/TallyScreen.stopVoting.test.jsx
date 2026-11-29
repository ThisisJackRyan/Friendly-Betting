import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TallyScreen from './TallyScreen';
import VoteScreen from './VoteScreen';
import { saveBet, subscribeBet } from './api';
import { parseCloses } from './model';
import { toLocalInputValue } from './closeTime';
import { buildSettlement } from './settlement';
import { navigation } from 'next/navigation';

jest.mock('next/navigation');
jest.mock('next/link');
jest.mock('./ResultsMenu', () => () => null);

const mockAuth = { currentUser: null, listener: null };
const mockSignInAnonymously = jest.fn();

jest.mock('firebase/auth', () => ({
  onAuthStateChanged: jest.fn((_auth, onChange) => {
    mockAuth.listener = onChange;
    return () => {
      mockAuth.listener = null;
    };
  }),
  signInAnonymously: (...args) => mockSignInAnonymously(...args),
}));

jest.mock('../Config/firebase-config', () => ({
  get auth() {
    return mockAuth;
  },
  db: {},
}));

const openBet = {
  id: 'abc123',
  code: 'abc123',
  schemaVersion: 2,
  type: 'money-line',
  typeLabel: 'Money Line',
  question: 'Who is late',
  createdByName: 'Maya',
  createdByID: 'creator-1',
  status: 'open',
  winnerId: null,
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  votes: [],
};

// The bet every new listener starts on, and a way to push a live snapshot.
const mockLive = { bet: openBet, listeners: new Set() };

jest.mock('./api', () => ({
  subscribeBet: jest.fn((_code, onChange) => {
    mockLive.listeners.add(onChange);
    onChange(mockLive.bet);
    return () => mockLive.listeners.delete(onChange);
  }),
  hydrateBet: async (bet) => bet,
  saveBet: jest.fn(async (code) => code),
  settleBet: jest.fn(async () => {}),
  callOffBet: jest.fn(async () => {}),
  castVote: jest.fn(async () => {}),
  renameVote: jest.fn(async () => {}),
}));

jest.mock('./share', () => ({
  shareMessage: jest.fn(async () => 'copied'),
  hasShareSheet: jest.fn(() => false),
  openShareSheet: jest.fn(async () => 'aborted'),
}));

const anon = { uid: 'anon-1', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
const creator = { uid: 'creator-1', phoneNumber: '+15551234567', providerData: [{ providerId: 'phone' }] };
const otherPhone = { uid: 'creator-9', phoneNumber: '+15550000000', providerData: [{ providerId: 'phone' }] };

const HOUR = 60 * 60 * 1000;
const CLOSED_LINE = 'Picks are closed. The final call is coming.';
const CREATOR_CLOSED_LINE = 'Picks are closed. Pick the winner when you know.';

beforeEach(() => {
  mockLive.bet = openBet;
  mockLive.listeners.clear();
  mockAuth.currentUser = null;
  mockSignInAnonymously.mockReset();
  mockSignInAnonymously.mockImplementation(async () => {
    mockAuth.currentUser = anon;
    return { user: anon };
  });
  saveBet.mockReset();
  saveBet.mockImplementation(async (code) => code);
  subscribeBet.mockClear();
  navigation.pathname = '/t/abc123';
  navigation.params = { code: 'abc123' };
  window.sessionStorage.clear();
});

async function signIn(user) {
  mockAuth.currentUser = user;
  await act(async () => {
    mockAuth.listener(user);
  });
}

async function renderScreen(ui = <TallyScreen />) {
  jest.useFakeTimers();
  try {
    render(<div className="phone">{ui}</div>);
    act(() => {
      jest.advanceTimersByTime(450);
    });
  } finally {
    jest.useRealTimers();
  }
  await act(async () => {});
}

async function push(bet) {
  mockLive.bet = bet;
  await act(async () => {
    mockLive.listeners.forEach((onChange) => onChange(bet));
  });
}

const button = (name) => screen.queryByRole('button', { name });

describe('Stop voting', () => {
  test('the creator sees it on an open bet, next to Pick the winner and Call off', async () => {
    await renderScreen();
    await signIn(creator);
    expect(button('Stop voting')).toBeInTheDocument();
    expect(button('Pick the winner')).toHaveClass('cta', 'press');
    expect(button('Stop voting')).toHaveClass('secondary', 'press');
    expect(button('Call off')).toBeInTheDocument();
    expect(button('Set close time')).toBeInTheDocument();
    expect(button(/close & settle/i)).not.toBeInTheDocument();
  });

  test('nobody else sees it, or the close-time editor', async () => {
    await renderScreen();
    await signIn(anon);
    expect(screen.getByText('Who is late')).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Set close time')).not.toBeInTheDocument();
    await signIn(otherPhone);
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Set close time')).not.toBeInTheDocument();
  });

  test('confirming writes only closesAt as now, and the bet shows closed with the winner still to pick', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Stop voting'));
    const dialog = screen.getByRole('dialog', { name: 'Stop voting?' });
    expect(within(dialog).getByText('Nobody can pick after this. You can still pick the winner or call it off.')).toBeInTheDocument();
    expect(saveBet).not.toHaveBeenCalled();

    const before = Date.now();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Stop voting' }));
    const after = Date.now();
    expect(saveBet).toHaveBeenCalledTimes(1);
    const [code, fields] = saveBet.mock.calls[0];
    expect(code).toBe('abc123');
    expect(Object.keys(fields)).toEqual(['closesAt']);
    expect(fields.closesAt).toBeGreaterThanOrEqual(before);
    expect(fields.closesAt).toBeLessThanOrEqual(after);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(CREATOR_CLOSED_LINE)).toBeInTheDocument();
    expect(screen.queryByText(CLOSED_LINE)).not.toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
    expect(button('Pick the winner')).toHaveFocus();
    expect(button('Call off')).toBeInTheDocument();
    expect(button('Reopen voting')).toBeInTheDocument();
    expect(button('Set close time')).not.toBeInTheDocument();
  });

  test('Keep it writes nothing', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Stop voting'));
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(saveBet).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button('Stop voting')).toHaveFocus();
  });

  test('a failed write keeps the dialog up with its own error', async () => {
    saveBet.mockRejectedValue(Object.assign(new Error('nope'), { code: 'permission-denied' }));
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Stop voting'));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Stop voting' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t stop voting. Try again.');
    expect(screen.queryByText(CREATOR_CLOSED_LINE)).not.toBeInTheDocument();
  });

  test('is gone on a settled or called-off bet', async () => {
    mockLive.bet = { ...openBet, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(openBet, 'a') };
    await renderScreen();
    await signIn(creator);
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Set close time')).not.toBeInTheDocument();
    await push({ ...openBet, status: 'closed', calledOff: true });
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Set close time')).not.toBeInTheDocument();
  });

  test('a bet past its close time shows closed, with Pick the winner and Call off still there', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() - 1000 };
    await renderScreen();
    await signIn(creator);
    expect(screen.getByText(CREATOR_CLOSED_LINE)).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Reopen voting')).toBeInTheDocument();
    expect(button('Pick the winner')).toBeInTheDocument();
    expect(button('Call off')).toBeInTheDocument();
  });

  test('a stop from another device flips the open tally live', async () => {
    await renderScreen();
    await signIn(anon);
    expect(button('Text the crew')).toBeInTheDocument();
    await push({ ...openBet, closesAt: Date.now() - 1 });
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
  });

  test('the tally flips to closed when the close time passes, with no new snapshot', async () => {
    await renderScreen();
    await signIn(creator);
    // Armed after the fake-timer render, so the screen's timer is a real one.
    await push({ ...openBet, closesAt: Date.now() + 500 });
    expect(button('Stop voting')).toBeInTheDocument();
    expect(await screen.findByText(CREATOR_CLOSED_LINE, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
  });
});

describe('the vote screen', () => {
  beforeEach(() => {
    navigation.pathname = '/b/abc123';
  });

  test('shows the closed state once voting is stopped', async () => {
    await renderScreen(<VoteScreen />);
    await signIn(anon);
    expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
    await push({ ...openBet, closesAt: Date.now() - 1 });
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
  });
});

describe('the close-time editor', () => {
  const editorInput = () => screen.getByLabelText('Closes');

  test('rejects a past time with an inline error and writes nothing', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    expect(editorInput()).toHaveFocus();
    fireEvent.change(editorInput(), { target: { value: toLocalInputValue(Date.now() - HOUR) } });
    await userEvent.click(button('Save close time'));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a time that hasn’t passed yet.');
    expect(editorInput()).toHaveAttribute('aria-invalid', 'true');
    expect(saveBet).not.toHaveBeenCalled();
  });

  test('an empty value is refused too', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    await userEvent.click(button('Save close time'));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a date and time.');
    expect(saveBet).not.toHaveBeenCalled();
  });

  test('saves a future time, writing only closesAt', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    const value = toLocalInputValue(Date.now() + 24 * HOUR);
    fireEvent.change(editorInput(), { target: { value } });
    await userEvent.click(button('Save close time'));
    expect(saveBet).toHaveBeenCalledWith('abc123', { closesAt: parseCloses(value) });
    expect(screen.queryByLabelText('Closes')).not.toBeInTheDocument();
    expect(screen.getByText(/^Picks close /)).toBeInTheDocument();
    expect(button('Change close time')).toHaveFocus();
  });

  test('Change close time starts on the current time and can remove it', async () => {
    const closesAt = new Date(Date.now() + 48 * HOUR).setSeconds(0, 0);
    mockLive.bet = { ...openBet, closesAt };
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Change close time'));
    expect(editorInput()).toHaveValue(toLocalInputValue(closesAt));
    await userEvent.click(button('Remove close time'));
    expect(saveBet).toHaveBeenCalledWith('abc123', { closesAt: null });
    expect(screen.queryByText(/^Picks close /)).not.toBeInTheDocument();
    expect(button('Set close time')).toBeInTheDocument();
  });

  test('Cancel closes the editor without a write', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    expect(button('Not yet')).not.toBeInTheDocument();
    await userEvent.click(button('Cancel'));
    expect(saveBet).not.toHaveBeenCalled();
    expect(button('Set close time')).toHaveFocus();
  });

  test('shows No cutoff while empty and not focused, and hides it once there is a value', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    // Focused on open: the field's own segments show, not the placeholder.
    expect(editorInput()).toHaveFocus();
    expect(screen.queryByText('No cutoff')).not.toBeInTheDocument();
    fireEvent.blur(editorInput());
    expect(screen.getByText('No cutoff')).toBeInTheDocument();
    expect(editorInput()).toHaveClass('is-empty');
    fireEvent.change(editorInput(), { target: { value: toLocalInputValue(Date.now() + HOUR) } });
    expect(screen.queryByText('No cutoff')).not.toBeInTheDocument();
    expect(editorInput()).not.toHaveClass('is-empty');
  });

  test('Change close time starts with a value, so no placeholder', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() + 48 * HOUR };
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Change close time'));
    fireEvent.blur(editorInput());
    expect(screen.queryByText('No cutoff')).not.toBeInTheDocument();
  });
});

describe('the creator layout', () => {
  const linkRow = () => document.querySelector('.tally-link-row');

  test('open: Pick the winner, then Stop voting, then one row with the close-time link and Call off', async () => {
    await renderScreen();
    await signIn(creator);
    const pick = button('Pick the winner');
    const stop = button('Stop voting');
    const row = linkRow();
    expect(pick.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = within(row).getAllByRole('button');
    expect(links.map((el) => el.textContent)).toEqual(['Set close time', 'Call off']);
    expect(links[1]).toHaveClass('text-link', 'tally-call-off');
  });

  test('with a future close time the row reads Change close time', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() + 48 * HOUR };
    await renderScreen();
    await signIn(creator);
    expect(within(linkRow()).getAllByRole('button').map((el) => el.textContent)).toEqual(['Change close time', 'Call off']);
  });

  test('stopped: Pick the winner, no Stop voting, and the row has Reopen voting and Call off', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() - HOUR };
    await renderScreen();
    await signIn(creator);
    expect(button('Stop voting')).not.toBeInTheDocument();
    const actions = document.querySelector('.tally-creator-actions');
    expect(actions.querySelectorAll('.cta, .secondary')).toHaveLength(1);
    expect(button('Pick the winner')).toHaveClass('cta');
    expect(within(linkRow()).getAllByRole('button').map((el) => el.textContent)).toEqual(['Reopen voting', 'Call off']);
  });

  test('the open editor sits below the link row, which keeps Call off', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    const editor = document.querySelector('.close-time-editor');
    expect(linkRow().compareDocumentPosition(editor) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(linkRow()).getByRole('button', { name: 'Call off' })).toBeInTheDocument();
  });

  test('Pick the winner still opens the settle picker', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Pick the winner'));
    expect(screen.getByText('Who won?')).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Call off')).not.toBeInTheDocument();
  });
});

describe('the closed line', () => {
  test('the creator is told to pick the winner; everyone else that the call is coming', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() - HOUR };
    await renderScreen();
    await signIn(creator);
    expect(screen.getByText(CREATOR_CLOSED_LINE)).toBeInTheDocument();
    expect(screen.queryByText(CLOSED_LINE)).not.toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    await signIn(otherPhone);
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    expect(screen.queryByText(CREATOR_CLOSED_LINE)).not.toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    await signIn(anon);
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
  });

  test('neither shows on a settled bet', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() - HOUR, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(openBet, 'a') };
    await renderScreen();
    await signIn(creator);
    expect(screen.queryByText(CREATOR_CLOSED_LINE)).not.toBeInTheDocument();
    expect(screen.queryByText(CLOSED_LINE)).not.toBeInTheDocument();
  });
});

describe('Reopen voting', () => {
  const editorInput = () => screen.getByLabelText('Closes');
  const stopped = () => ({ ...openBet, closesAt: Date.now() - HOUR });

  test('opens the editor empty, with Reopen voting and no Remove close time', async () => {
    mockLive.bet = stopped();
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Reopen voting'));
    expect(editorInput()).toHaveFocus();
    expect(editorInput()).toHaveValue('');
    expect(button('Reopen voting')).toHaveClass('cta');
    expect(button('Save close time')).not.toBeInTheDocument();
    expect(button('Remove close time')).not.toBeInTheDocument();
    expect(button('Cancel')).toBeInTheDocument();
  });

  test('a past time or an empty value is refused, with nothing written', async () => {
    mockLive.bet = stopped();
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Reopen voting'));
    await userEvent.click(button('Reopen voting'));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a date and time.');
    fireEvent.change(editorInput(), { target: { value: toLocalInputValue(Date.now() - HOUR) } });
    await userEvent.click(button('Reopen voting'));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a time that hasn’t passed yet.');
    expect(saveBet).not.toHaveBeenCalled();
  });

  test('a future time writes only closesAt and opens voting again', async () => {
    mockLive.bet = stopped();
    let finish;
    saveBet.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await renderScreen();
    await signIn(creator);
    expect(screen.getByText(CREATOR_CLOSED_LINE)).toBeInTheDocument();
    await userEvent.click(button('Reopen voting'));
    const value = toLocalInputValue(Date.now() + 2 * HOUR);
    fireEvent.change(editorInput(), { target: { value } });
    await userEvent.click(button('Reopen voting'));
    expect(button('Reopening…')).toBeDisabled();
    expect(saveBet).toHaveBeenCalledTimes(1);
    const [code, fields] = saveBet.mock.calls[0];
    expect(code).toBe('abc123');
    expect(fields).toEqual({ closesAt: parseCloses(value) });
    await act(async () => finish('abc123'));
    expect(screen.queryByLabelText('Closes')).not.toBeInTheDocument();
    expect(screen.queryByText(CREATOR_CLOSED_LINE)).not.toBeInTheDocument();
    expect(screen.getByText(/^Picks close /)).toBeInTheDocument();
    expect(button('Stop voting')).toBeInTheDocument();
    expect(button('Change close time')).toHaveFocus();
  });

  test('a failed reopen shows its own error and keeps the editor', async () => {
    mockLive.bet = stopped();
    saveBet.mockRejectedValue(Object.assign(new Error('nope'), { code: 'permission-denied' }));
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Reopen voting'));
    fireEvent.change(editorInput(), { target: { value: toLocalInputValue(Date.now() + HOUR) } });
    await userEvent.click(button('Reopen voting'));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t reopen voting. Try again.');
    expect(editorInput()).toBeInTheDocument();
    expect(screen.getByText(CREATOR_CLOSED_LINE)).toBeInTheDocument();
  });

  test('a failure with no message falls back to the reopen line too', async () => {
    mockLive.bet = stopped();
    saveBet.mockRejectedValue(new Error(''));
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Reopen voting'));
    fireEvent.change(editorInput(), { target: { value: toLocalInputValue(Date.now() + HOUR) } });
    await userEvent.click(button('Reopen voting'));
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t reopen voting. Try again.');
  });

  test('Cancel goes back to the Reopen voting link', async () => {
    mockLive.bet = stopped();
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Reopen voting'));
    await userEvent.click(button('Cancel'));
    expect(saveBet).not.toHaveBeenCalled();
    expect(button('Reopen voting')).toHaveFocus();
  });

  test('is not offered on a called-off bet', async () => {
    mockLive.bet = { ...stopped(), status: 'closed', calledOff: true };
    await renderScreen();
    await signIn(creator);
    expect(button('Reopen voting')).not.toBeInTheDocument();
  });
});
