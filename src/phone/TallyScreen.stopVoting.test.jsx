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
    expect(button('Pick the winner')).toHaveClass('danger', 'press');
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
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    expect(screen.getByText('Closed')).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
    expect(button('Pick the winner')).toBeInTheDocument();
    expect(button('Call off')).toBeInTheDocument();
    expect(button('Set close time')).toBeInTheDocument();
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
    expect(screen.queryByText(CLOSED_LINE)).not.toBeInTheDocument();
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
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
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
    expect(await screen.findByText(CLOSED_LINE, undefined, { timeout: 3000 })).toBeInTheDocument();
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
    expect(screen.getByRole('alert')).toHaveTextContent('Pick a time in the future.');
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

  test('a future time on a stopped bet opens voting again', async () => {
    mockLive.bet = { ...openBet, closesAt: Date.now() - HOUR };
    await renderScreen();
    await signIn(creator);
    expect(screen.getByText(CLOSED_LINE)).toBeInTheDocument();
    await userEvent.click(button('Set close time'));
    expect(editorInput()).toHaveValue('');
    expect(button('Remove close time')).not.toBeInTheDocument();
    const value = toLocalInputValue(Date.now() + 2 * HOUR);
    fireEvent.change(editorInput(), { target: { value } });
    await userEvent.click(button('Save close time'));
    expect(saveBet).toHaveBeenCalledWith('abc123', { closesAt: parseCloses(value) });
    expect(screen.queryByText(CLOSED_LINE)).not.toBeInTheDocument();
    expect(button('Stop voting')).toBeInTheDocument();
  });

  test('Not yet closes the editor without a write', async () => {
    await renderScreen();
    await signIn(creator);
    await userEvent.click(button('Set close time'));
    await userEvent.click(button('Not yet'));
    expect(saveBet).not.toHaveBeenCalled();
    expect(button('Set close time')).toHaveFocus();
  });
});
