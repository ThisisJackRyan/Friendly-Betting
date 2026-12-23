import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { runTransaction } from 'firebase/firestore';
import TallyScreen from './TallyScreen';
import { shareMessage } from './share';
import { requestResultTexts } from './resultTexts';
import { canShowInterstitial, showInterstitial } from '../ads/adService';
import { AD_THANKS_LINE } from '../ads/AdThanks';
import { showHouseAd } from '../ads/HouseAd';
import { capReason } from '../ads/caps';
import { AD_LIMITS } from '../ads/config';
import { buildSettlement } from './settlement';
import { navigation } from 'next/navigation';

// The settle ad on the tally: on the creator's tap on Pick the winner, before
// the winner picker opens (docs/ADS.md). Settle & notify, the reveal and Undo
// never wait on an ad. settleBet is the real one (src/phone/api.js) on a
// mocked Firestore transaction, so the result-text request it makes is the
// real call; the ad service is mocked, and a few tests hand it to the real
// one (src/ads/settleGate.test.js covers the gate).
jest.mock('next/navigation');
jest.mock('next/link');

const mockAuth = { currentUser: null, listener: null };
const mockLog = [];

jest.mock('firebase/auth', () => ({
  onAuthStateChanged: jest.fn((_auth, onChange) => {
    mockAuth.listener = onChange;
    return () => {
      mockAuth.listener = null;
    };
  }),
  signInAnonymously: jest.fn(async () => ({ user: mockAuth.currentUser })),
}));

jest.mock('../Config/firebase-config', () => ({
  get auth() {
    return mockAuth;
  },
  db: {},
}));

jest.mock('firebase/firestore', () => ({
  doc: (_db, collection, id) => ({ collection, id }),
  // The bet's vote docs (bets/{code}/votes): none here, the picks are in the array.
  collection: (_db, ...path) => ({ path: path.join('/') }),
  getDocs: jest.fn(async () => ({ docs: [] })),
  runTransaction: jest.fn(),
  serverTimestamp: () => ({ seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 }),
  deleteField: () => undefined,
}));

const openBet = {
  id: 'abc123',
  code: 'abc123',
  schemaVersion: 2,
  type: 'money-line',
  typeLabel: 'Money Line',
  question: 'Who is late',
  stake: '$5',
  createdByName: 'Maya',
  createdByID: 'creator-1',
  status: 'open',
  winnerId: null,
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  votes: [
    { voterId: 'creator-1', name: 'Maya', optionId: 'a' },
    { voterId: 'sam', name: 'Sam', optionId: 'b' },
  ],
};

const mockSnapshot = { push: null, first: null };
jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  subscribeBet: jest.fn((_code, onChange) => {
    mockSnapshot.push = onChange;
    onChange(mockSnapshot.first || openBet);
    return () => {
      mockSnapshot.push = null;
    };
  }),
}));

jest.mock('./resultTexts', () => ({
  ...jest.requireActual('./resultTexts'),
  requestResultTexts: jest.fn((code) => { mockLog.push(`texts:${code}`); }),
}));

const mockInClick = () => window.event?.type === 'click';
const shareCalls = [];
jest.mock('./share', () => ({
  shareMessage: jest.fn(),
  hasShareSheet: jest.fn(() => false),
  openShareSheet: jest.fn(),
}));

jest.mock('../ads/adService', () => ({
  canShowInterstitial: jest.fn(() => true),
  interstitialSkipReason: jest.fn(() => 'disabled'),
  showInterstitial: jest.fn(),
  preloadInterstitial: jest.fn(async () => {}),
}));

jest.mock('../ads/HouseAd', () => ({ showHouseAd: jest.fn() }));

const creator = { uid: 'creator-1', phoneNumber: '+15551234567', providerData: [{ providerId: 'phone' }] };
const shownResult = { shown: true, skipped: false, reason: 'shown' };
const skippedResult = (reason) => ({ shown: false, skipped: true, reason });
const thanks = () => screen.queryByRole('dialog', { name: AD_THANKS_LINE });
const revealRegion = () => screen.queryByRole('region', { name: 'Settled result' });
const undoButton = () => screen.queryByRole('button', { name: 'Undo' });
const undoCount = () => document.querySelector('.undo-settle-count');
const pickWinner = () => screen.queryByRole('button', { name: 'Pick the winner' });
const picker = () => screen.queryByText('Who won?');
const CAPS_KEY = 'fb.ads.caps.v1';
const adsFlag = process.env.NEXT_PUBLIC_ADS_ENABLED;
let stored;

beforeEach(() => {
  mockAuth.currentUser = creator;
  navigation.pathname = '/t/abc123';
  navigation.params = { code: 'abc123' };
  window.sessionStorage.clear();
  mockLog.length = 0;
  shareCalls.length = 0;
  stored = JSON.parse(JSON.stringify(openBet));
  mockSnapshot.first = null;
  runTransaction.mockReset().mockImplementation(async (_db, run) => {
    const tx = {
      get: jest.fn(async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(stored)) })),
      update: jest.fn((_ref, patch) => { stored = { ...stored, ...patch }; }),
    };
    const out = await run(tx);
    mockLog.push('saved');
    return out;
  });
  requestResultTexts.mockClear();
  shareMessage.mockReset().mockImplementation(async (text) => {
    shareCalls.push({ text, inClick: mockInClick() });
    return 'copied';
  });
  window.localStorage.clear();
  showHouseAd.mockReset().mockResolvedValue(undefined);
  canShowInterstitial.mockReset().mockReturnValue(true);
  showInterstitial.mockReset().mockImplementation(async () => {
    mockLog.push('ad');
    return shownResult;
  });
});

afterEach(async () => {
  await act(async () => {});
  jest.useRealTimers();
  if (adsFlag === undefined) delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  else process.env.NEXT_PUBLIC_ADS_ENABLED = adsFlag;
});

async function renderTally() {
  jest.useFakeTimers();
  try {
    render(
      <div className="phone">
        <TallyScreen />
      </div>,
    );
    act(() => {
      jest.advanceTimersByTime(450);
    });
  } finally {
    jest.useRealTimers();
  }
  await act(async () => {
    mockAuth.listener?.(creator);
  });
}

const tap = (element) => act(async () => { fireEvent.click(element); });
const settle = () => act(async () => {});
// A second at a time, so each countdown tick renders and schedules the next.
async function advance(ms) {
  for (let left = ms; left > 0; left -= 1000) {
    await act(async () => { jest.advanceTimersByTime(Math.min(1000, left)); });
  }
}

const pushSettled = () => act(async () => { mockSnapshot.push?.({ ...stored }); });

// Pick the winner, through the thank-you if an ad showed.
async function openPicker() {
  await tap(pickWinner());
  if (thanks()) await tap(screen.getByText(AD_THANKS_LINE));
}

// Pick No, then Settle & notify.
async function settleNo() {
  await tap(screen.getByRole('button', { name: 'No' }));
  await tap(screen.getByRole('button', { name: 'Settle & notify' }));
}

// The stale screen: the tally still shows the bet open, but it was settled
// on No already (another of the creator's tabs), so settleBet hands that
// settle back. Two minutes ago, past the Undo window.
const longAgo = () => ({ seconds: Math.floor(Date.now() / 1000) - 120, nanoseconds: 0 });
function alreadySettled(settledAt = longAgo()) {
  stored = { ...JSON.parse(JSON.stringify(openBet)), status: 'closed', winnerId: 'b', settlement: buildSettlement(openBet, 'b'), settledAt };
}

// The real ad service and caps (web, house ad mocked) in place of the mock.
function useRealAdService({ enabled = true } = {}) {
  if (enabled) process.env.NEXT_PUBLIC_ADS_ENABLED = '1';
  else delete process.env.NEXT_PUBLIC_ADS_ENABLED;
  const real = jest.requireActual('../ads/adService');
  real.__resetAdsForTests();
  canShowInterstitial.mockImplementation(real.canShowInterstitial);
  showInterstitial.mockImplementation(real.showInterstitial);
}

describe('Pick the winner with no ad to try', () => {
  test('the picker opens synchronously inside the tap, with no ad call (flag off, Pro, capped)', async () => {
    canShowInterstitial.mockReturnValue(false);
    await renderTally();
    act(() => { fireEvent.click(pickWinner()); });
    expect(picker()).toBeInTheDocument();
    expect(canShowInterstitial).toHaveBeenCalledWith('settle');
    expect(showInterstitial).not.toHaveBeenCalled();
    expect(thanks()).not.toBeInTheDocument();
  });

  test('with the real ad service and the flag off: synchronous, and no caps touched', async () => {
    useRealAdService({ enabled: false });
    await renderTally();
    act(() => { fireEvent.click(pickWinner()); });
    expect(picker()).toBeInTheDocument();
    expect(showInterstitial).not.toHaveBeenCalled();
    expect(showHouseAd).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(CAPS_KEY)).toBeNull();
  });

  test('a throwing precheck opens the picker', async () => {
    canShowInterstitial.mockImplementation(() => { throw new Error('boom'); });
    await renderTally();
    act(() => { fireEvent.click(pickWinner()); });
    expect(picker()).toBeInTheDocument();
    expect(showInterstitial).not.toHaveBeenCalled();
  });
});

describe('Pick the winner with an ad', () => {
  test('ad shown: no picker while it is up, then the thank-you, then the picker after 1.5 s', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    await renderTally();
    jest.useFakeTimers();
    await tap(pickWinner());
    expect(showInterstitial).toHaveBeenCalledWith({ placement: 'settle' });
    expect(picker()).not.toBeInTheDocument();
    expect(pickWinner()).toBeDisabled();
    await act(async () => { close(shownResult); });
    expect(thanks()).toBeInTheDocument();
    // No new copy: the only control is named by the thank-you line.
    expect(within(thanks()).getByRole('button')).toHaveAccessibleName(AD_THANKS_LINE);
    expect(within(thanks()).getByRole('button')).toHaveTextContent('');
    expect(picker()).not.toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(1499); });
    expect(thanks()).toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(thanks()).not.toBeInTheDocument();
    expect(picker()).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Who won?' })).toBeInTheDocument();
    // Nothing settled: the creator still picks.
    expect(runTransaction).not.toHaveBeenCalled();
    expect(revealRegion()).not.toBeInTheDocument();
  });

  test('a tap on the thank-you opens the picker and puts focus on the first choice', async () => {
    await renderTally();
    await tap(pickWinner());
    expect(within(thanks()).getByRole('button')).toHaveFocus();
    await tap(screen.getByText(AD_THANKS_LINE));
    expect(thanks()).not.toBeInTheDocument();
    expect(picker()).toBeInTheDocument();
    // Focus goes in once the thank-you has slid out, not under it.
    expect(screen.getByRole('button', { name: 'Yes' })).not.toHaveFocus();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Yes' })).toHaveFocus());
  });

  test('focus the user has put somewhere else is left there as the thank-you closes', async () => {
    const elsewhere = document.createElement('input');
    document.body.appendChild(elsewhere);
    await renderTally();
    await tap(pickWinner());
    const active = jest.spyOn(document, 'activeElement', 'get').mockReturnValue(elsewhere);
    try {
      await tap(screen.getByText(AD_THANKS_LINE));
      expect(picker()).toBeInTheDocument();
      active.mockRestore();
      expect(screen.getByRole('button', { name: 'Yes' })).not.toHaveFocus();
    } finally {
      active.mockRestore();
      elsewhere.remove();
    }
  });

  test.each(['disabled', 'pro', 'capped', 'interval', 'busy', 'timeout', 'error', 'not-loaded'])(
    'an ad skipped as %s opens the picker, with no thank-you',
    async (reason) => {
      showInterstitial.mockResolvedValue(skippedResult(reason));
      await renderTally();
      await tap(pickWinner());
      expect(showInterstitial).toHaveBeenCalledWith({ placement: 'settle' });
      expect(thanks()).not.toBeInTheDocument();
      expect(picker()).toBeInTheDocument();
    },
  );

  test('timeout fails open: an ad that resolves timeout after 3 s opens the picker', async () => {
    showInterstitial.mockImplementation(() => new Promise((resolve) => {
      setTimeout(() => resolve(skippedResult('timeout')), AD_LIMITS.timeoutMs);
    }));
    await renderTally();
    jest.useFakeTimers();
    await tap(pickWinner());
    await act(async () => { jest.advanceTimersByTime(AD_LIMITS.timeoutMs - 1); });
    expect(picker()).not.toBeInTheDocument();
    await act(async () => { jest.advanceTimersByTime(1); });
    expect(thanks()).not.toBeInTheDocument();
    expect(picker()).toBeInTheDocument();
  });

  test('a throwing ad service opens the picker', async () => {
    showInterstitial.mockRejectedValue(new Error('boom'));
    await renderTally();
    await tap(pickWinner());
    expect(picker()).toBeInTheDocument();
    expect(thanks()).not.toBeInTheDocument();
  });

  test('double taps while the ad is in flight start one ad', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    await renderTally();
    const button = pickWinner();
    await tap(button);
    await tap(button);
    // Even a tap the disabled attribute misses is ignored.
    await act(async () => { button.disabled = false; fireEvent.click(button); });
    expect(showInterstitial).toHaveBeenCalledTimes(1);
    expect(picker()).not.toBeInTheDocument();
    await act(async () => { close(skippedResult('timeout')); });
    expect(picker()).toBeInTheDocument();
  });

  test('leaving the tally during the ad: no thank-you, no picker, nothing left behind', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await renderTally();
      await tap(pickWinner());
      cleanup();
      await act(async () => { close(shownResult); });
      expect(thanks()).not.toBeInTheDocument();
      expect(document.body).toBeEmptyDOMElement();
      expect(error).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });

  test('leaving the tally during the ad that then skips: nothing opens', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    await renderTally();
    await tap(pickWinner());
    cleanup();
    await act(async () => { close(skippedResult('timeout')); });
    expect(document.body).toBeEmptyDOMElement();
  });

  test('leaving the tally during the thank-you: it goes away with the screen and its timer is cleared', async () => {
    await renderTally();
    jest.useFakeTimers();
    await tap(pickWinner());
    expect(thanks()).toBeInTheDocument();
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const clear = jest.spyOn(global, 'clearTimeout');
    cleanup();
    expect(thanks()).not.toBeInTheDocument();
    expect(clear).toHaveBeenCalled();
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(document.body).toBeEmptyDOMElement();
    expect(error).not.toHaveBeenCalled();
    clear.mockRestore();
    error.mockRestore();
  });

  test('settled elsewhere while the ad is up: no picker, the reveal instead', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    await renderTally();
    await tap(pickWinner());
    alreadySettled();
    await pushSettled();
    await act(async () => { close(shownResult); });
    await tap(screen.getByText(AD_THANKS_LINE));
    expect(picker()).not.toBeInTheDocument();
    expect(revealRegion()).toHaveTextContent('No won');
  });

  test('called off elsewhere while the ad is up: no picker', async () => {
    let close;
    showInterstitial.mockImplementation(() => new Promise((resolve) => { close = resolve; }));
    await renderTally();
    await tap(pickWinner());
    await act(async () => { mockSnapshot.push?.({ ...openBet, status: 'called-off', calledOff: true }); });
    await act(async () => { close(skippedResult('timeout')); });
    expect(picker()).not.toBeInTheDocument();
  });

  test('while the ad is loading, Text the crew is disabled and shares nothing', async () => {
    showInterstitial.mockImplementation(() => new Promise(() => {}));
    await renderTally();
    await tap(pickWinner());
    const invite = screen.getByRole('button', { name: 'Text the crew' });
    expect(invite).toBeDisabled();
    await act(async () => { invite.disabled = false; fireEvent.click(invite); });
    expect(shareMessage).not.toHaveBeenCalled();
    expect(shareCalls).toHaveLength(0);
  });

  test('while the ad is loading, Wanna vote? stays in place but is inert', async () => {
    mockSnapshot.first = { ...openBet, votes: [{ voterId: 'sam', name: 'Sam', optionId: 'b' }] };
    stored = { ...stored, votes: mockSnapshot.first.votes };
    showInterstitial.mockImplementation(() => new Promise(() => {}));
    await renderTally();
    const link = () => screen.getByRole('link', { name: 'Wanna vote?' });
    expect(link()).not.toHaveAttribute('aria-disabled');
    await tap(pickWinner());
    expect(link()).toHaveAttribute('aria-disabled', 'true');
    expect(link()).toHaveAttribute('tabindex', '-1');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    await act(async () => { link().dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
  });

  test('with the real ad service: the settle ad shows once a session, then the picker opens synchronously', async () => {
    useRealAdService();
    await renderTally();
    await tap(pickWinner());
    expect(showHouseAd).toHaveBeenCalledTimes(1);
    expect(thanks()).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(CAPS_KEY)).counts).toEqual({ settle: 1 });
    await tap(screen.getByText(AD_THANKS_LINE));
    expect(picker()).toBeInTheDocument();
    await tap(screen.getByRole('button', { name: 'Not yet' }));
    // Capped now: the next tap opens the picker inside it.
    act(() => { fireEvent.click(pickWinner()); });
    expect(picker()).toBeInTheDocument();
    expect(showHouseAd).toHaveBeenCalledTimes(1);
  });
});

describe('Settle & notify never shows an ad', () => {
  test('ads allowed: the reveal right after the save, with the full 30s Undo, and no ad from the settle', async () => {
    showInterstitial.mockResolvedValue(skippedResult('capped'));
    await renderTally();
    jest.useFakeTimers();
    await openPicker();
    expect(showInterstitial).toHaveBeenCalledTimes(1);
    mockLog.length = 0;
    await settleNo();
    await settle();
    expect(showInterstitial).toHaveBeenCalledTimes(1);
    expect(thanks()).not.toBeInTheDocument();
    expect(mockLog).toEqual(['saved', 'texts:abc123']);
    expect(stored).toMatchObject({ status: 'closed', winnerId: 'b' });
    expect(revealRegion()).toHaveTextContent('No won');
    expect(undoButton()).toBeEnabled();
    expect(undoCount()).toHaveTextContent('30s');
    await advance(10000);
    expect(undoCount()).toHaveTextContent('20s');
    await advance(25000);
    expect(undoButton()).not.toBeInTheDocument();
    expect(showInterstitial).toHaveBeenCalledTimes(1);
    expect(revealRegion()).toHaveTextContent('No won');
  });

  test('the snapshot landing first: one reveal and Undo as soon as the save resolves', async () => {
    let saved;
    runTransaction.mockImplementation((_db, run) => new Promise((resolve) => { saved = () => resolve(run({
      get: async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(stored)) }),
      update: (_ref, patch) => { stored = { ...stored, ...patch }; },
    })); }));
    await renderTally();
    await openPicker();
    await settleNo();
    expect(screen.getByRole('button', { name: 'Settling…' })).toBeDisabled();
    await act(async () => { saved(); });
    await pushSettled();
    expect(thanks()).not.toBeInTheDocument();
    expect(screen.getAllByRole('region', { name: 'Settled result' })).toHaveLength(1);
    expect(undoCount()).toHaveTextContent('30s');
  });

  test('with motion: a snapshot during the save changes nothing until the sheet covers the page', async () => {
    const slides = [];
    Element.prototype.animate = function animate() {
      const slide = { node: this, onfinish: null, cancel: () => {} };
      slides.push(slide);
      return slide;
    };
    const finish = () => act(async () => { slides.splice(0).forEach((slide) => slide.onfinish?.()); });
    try {
      let saved;
      runTransaction.mockImplementation(async (_db, run) => {
        const result = await run({
          get: async () => ({ exists: () => true, data: () => JSON.parse(JSON.stringify(stored)) }),
          update: (_ref, patch) => { stored = { ...stored, ...patch }; },
        });
        await new Promise((resolve) => { saved = resolve; });
        return result;
      });
      await renderTally();
      await openPicker();
      await finish();
      await settleNo();
      await waitFor(() => expect(saved).toBeDefined());
      await pushSettled();
      expect(screen.getByRole('button', { name: 'Settling…' })).toBeInTheDocument();
      expect(revealRegion()).not.toBeInTheDocument();
      await act(async () => { saved(); });
      expect(slides.map((slide) => slide.node.className)).toContain('sheet-cover');
      expect(revealRegion()).not.toBeInTheDocument();
      await finish();
      expect(revealRegion()).toHaveTextContent('No won');
      expect(picker()).not.toBeInTheDocument();
      expect(undoButton()).toBeEnabled();
    } finally {
      delete Element.prototype.animate;
    }
  });

  test('a stale screen settling one already saved, past its window: the reveal, no Undo, and no ad', async () => {
    canShowInterstitial.mockReturnValue(false);
    alreadySettled();
    await renderTally();
    await openPicker();
    canShowInterstitial.mockReturnValue(true);
    await settleNo();
    await settle();
    expect(showInterstitial).not.toHaveBeenCalled();
    expect(thanks()).not.toBeInTheDocument();
    expect(revealRegion()).toHaveTextContent('No won');
    expect(undoButton()).not.toBeInTheDocument();
  });

  test('Undo, then Pick the winner again: the ad is capped, the picker opens, and the settle is as before', async () => {
    useRealAdService();
    await renderTally();
    await openPicker();
    await settleNo();
    await settle();
    expect(showHouseAd).toHaveBeenCalledTimes(1);
    await tap(undoButton());
    expect(revealRegion()).not.toBeInTheDocument();
    act(() => { fireEvent.click(pickWinner()); });
    expect(picker()).toBeInTheDocument();
    await settleNo();
    await settle();
    expect(revealRegion()).toHaveTextContent('No won');
    expect(undoCount()).toHaveTextContent('30s');
    expect(showHouseAd).toHaveBeenCalledTimes(1);
    expect(capReason('settle')).not.toBe('');
  });

  test('Share the result is never opened by the ad flow; it still takes its own tap', async () => {
    await renderTally();
    await openPicker();
    await settleNo();
    await settle();
    expect(revealRegion()).toBeInTheDocument();
    expect(shareMessage).not.toHaveBeenCalled();
    await tap(screen.getByRole('button', { name: 'Share the result' }));
    expect(shareCalls).toHaveLength(1);
    expect(shareCalls[0].inClick).toBe(true);
    expect(shareCalls[0].text).toContain('Winning pick:\nNo\n');
  });

  test('a failed save keeps the error, and no ad', async () => {
    runTransaction.mockRejectedValue(new Error('Only the creator can settle this bet.'));
    canShowInterstitial.mockReturnValue(false);
    await renderTally();
    await openPicker();
    canShowInterstitial.mockReturnValue(true);
    await settleNo();
    await settle();
    expect(screen.getByRole('alert')).toHaveTextContent('Only the creator can settle this bet.');
    expect(showInterstitial).not.toHaveBeenCalled();
    expect(requestResultTexts).not.toHaveBeenCalled();
    expect(revealRegion()).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Settle & notify' })).toBeEnabled();
  });

  test('the result texts are requested once per settle', async () => {
    await renderTally();
    await openPicker();
    await settleNo();
    await settle();
    expect(requestResultTexts).toHaveBeenCalledTimes(1);
    expect(requestResultTexts).toHaveBeenCalledWith('abc123');
  });
});
