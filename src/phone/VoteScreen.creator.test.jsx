import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VoteScreen, { CREATOR_INVITE_CAPTION, CREATOR_SETTLED_CAPTION } from './VoteScreen';
import { CLOSED_LINE_CREATOR } from './useCreatorTools';
import { castVote, settleBet, subscribeBet } from './api';
import { canShowInterstitial, preloadInterstitial, showInterstitial } from '../ads/adService';
import { markFreshBet } from './freshBet';
import { useIdentity } from './identity';
import { buildSettlement } from './settlement';
import { navigation } from 'next/navigation';

// /b/{code} is the one bet link: voters pick and see the tally with names,
// and the creator gets the tally's tools on the same page.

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
  createdByID: 'creator-1',
  status: 'open',
  stake: 'a coffee',
  closesAt: Date.now() + 24 * 60 * 60 * 1000,
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  votes: [
    { voterId: 'sam', name: 'Sam', optionId: 'a' },
    { voterId: 'tyler', name: 'Tyler', optionId: 'b' },
  ],
};

const mockBet = { current: openBet };

jest.mock('./api', () => ({
  subscribeBet: jest.fn((_code, onChange) => {
    onChange(mockBet.current);
    return () => {};
  }),
  hydrateBet: async (bet) => bet,
  castVote: jest.fn(async () => {}),
  renameVote: jest.fn(async () => {}),
  readVoteName: jest.fn(async () => null),
  settleBet: jest.fn(async () => {}),
  saveBet: jest.fn(async () => {}),
  callOffBet: jest.fn(async () => {}),
  undoSettle: jest.fn(async () => {}),
}));

jest.mock('./identity', () => ({
  useIdentity: jest.fn(),
  rememberName: jest.fn(),
  savedName: () => 'Maya',
  creatorName: () => 'Maya',
}));

jest.mock('./share', () => ({
  shareMessage: jest.fn(async () => 'copied'),
  hasShareSheet: jest.fn(() => false),
  openShareSheet: jest.fn(),
}));

jest.mock('../ads/adService', () => ({
  canShowInterstitial: jest.fn(() => false),
  interstitialSkipReason: jest.fn(() => 'disabled'),
  showInterstitial: jest.fn(),
  preloadInterstitial: jest.fn(async () => {}),
}));

jest.mock('./ResultsMenu', () => () => <span data-testid="results-menu" />);

const creator = { uid: 'creator-1', phoneNumber: '+15551234567', providerData: [{ providerId: 'phone' }] };
const voter = { uid: 'sam', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
const stranger = { uid: 'zed', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
const stamp = (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 });
const withCreatorPick = { ...openBet, votes: [...openBet.votes, { voterId: 'creator-1', name: 'Maya', optionId: 'a' }] };

const button = (name) => screen.queryByRole('button', { name });
const pickedBy = () => [...document.querySelectorAll('.voter-list')].map((list) => list.getAttribute('aria-label'));
const CLOSED_HEADING = 'Picks are closed. The final call is coming.';

async function show(user, bet) {
  useIdentity.mockReturnValue(user);
  mockBet.current = bet;
  navigation.pathname = '/b/abc123';
  navigation.params = { code: 'abc123' };
  jest.useFakeTimers();
  try {
    render(<VoteScreen />);
    act(() => {
      jest.advanceTimersByTime(450);
    });
  } finally {
    jest.useRealTimers();
  }
  await act(async () => {});
}

function expectNoTallyLinks() {
  expect(screen.queryByRole('link', { name: 'Wanna vote?' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'See the picks' })).not.toBeInTheDocument();
}

function expectNoCreatorTools() {
  ['Text the crew', 'Pick the winner', 'Stop voting', 'Call off', 'Set close time', 'Change close time', 'Reopen voting', 'Undo', 'Run it back']
    .forEach((name) => expect(button(name)).not.toBeInTheDocument());
}

beforeEach(() => {
  window.sessionStorage.clear();
  settleBet.mockClear();
});

afterEach(cleanup);

describe('a voter', () => {
  test('who picked sees the tally with voter names and no creator tools', async () => {
    await show(voter, openBet);
    expect(screen.getByText(/you’re on/i)).toHaveTextContent('Yes');
    const voted = document.querySelector('.voted-in');
    expect(within(voted).getAllByRole('list').map((list) => list.getAttribute('aria-label'))).toEqual(['Picked by Sam', 'Picked by Tyler']);
    expectNoCreatorTools();
    expectNoTallyLinks();
  });

  test('who never picked sees the closed heading and the tally with voter names once picks close', async () => {
    await show(stranger, { ...openBet, closesAt: Date.now() - 60000 });
    expect(screen.getByText(CLOSED_HEADING)).toBeInTheDocument();
    expect(screen.queryByText(CLOSED_LINE_CREATOR)).not.toBeInTheDocument();
    expect(pickedBy()).toEqual(['Picked by Sam', 'Picked by Tyler']);
    expectNoCreatorTools();
    expectNoTallyLinks();
  });

  test('who never picked on an open bet gets the vote, not the tally or the tools', async () => {
    await show(stranger, openBet);
    expect(screen.getByRole('heading', { name: 'What’s your call?' })).toBeInTheDocument();
    expect(screen.queryByText('The group’s picks')).not.toBeInTheDocument();
    expect(pickedBy()).toEqual([]);
    expectNoCreatorTools();
  });
});

describe('the creator', () => {
  test('who has not picked gets the vote, then the tools, and no tally', async () => {
    await show(creator, openBet);
    expect(screen.getByRole('heading', { name: 'What’s your call?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Yes' })).toBeInTheDocument();
    expect(screen.queryByText('The group’s picks')).not.toBeInTheDocument();
    expect(document.querySelector('.bars')).toBeNull();
    expect(pickedBy()).toEqual([]);
    const share = button('Text the crew');
    const pick = button('Pick the winner');
    expect(share).toBeInTheDocument();
    expect(pick).toHaveClass('secondary');
    expect(button('Stop voting')).toBeInTheDocument();
    expect(button('Call off')).toBeInTheDocument();
    expect(button('Change close time')).toBeInTheDocument();
    const choices = document.querySelector('.choices');
    expect(choices.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(share.compareDocumentPosition(pick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expectNoTallyLinks();
  });

  test('sees their own invite header, not the voter invite', async () => {
    await show(creator, openBet);
    const header = document.querySelector('.invite-line');
    expect(header.querySelector('.invite-avatar')).toHaveTextContent(/^M$/);
    expect(header.querySelector('.inviter')).toBeNull();
    expect(header.querySelector('.invite-caption')).toHaveTextContent(CREATOR_INVITE_CAPTION);
    expect(CREATOR_INVITE_CAPTION).toBe('You started this friendly wager');
    expect(header).not.toHaveTextContent('Maya');
    expect(header).toHaveTextContent(/^M\s*You started this friendly wager$/);
    expect(screen.queryByText(/has a friendly wager for you/)).not.toBeInTheDocument();
    expect(screen.queryByText('Your friendly wager')).not.toBeInTheDocument();
  });

  test('header keeps a min-height, so the title does not move without the name', () => {
    // jsdom has no layout; the screenshots measure the real height.
    const css = require('fs').readFileSync(require('path').join(__dirname, 'phone.css'), 'utf8');
    const rule = css.match(/\n\.invite-line \{([^}]*)\}/);
    expect(rule && rule[1]).toMatch(/min-height:\s*\d+px/);
  });

  test('vote header reserves the Results button height, so the title holds still after a pick', () => {
    // ResultsMenu renders nothing until a pick is remembered; then its 44px
    // button would grow the header. jsdom has no layout, so check the CSS.
    const css = require('fs').readFileSync(require('path').join(__dirname, 'phone.css'), 'utf8');
    const button = css.match(/\n\.header-results \{([^}]*)\}/)[1];
    expect(button).toMatch(/min-height:\s*44px/);
    const rules = [...css.matchAll(/\n\s*\.vote-header \{([^}]*)\}/g)].map((m) => m[1]);
    expect(rules.length).toBeGreaterThanOrEqual(2);
    rules.forEach((body) => {
      const padding = body.match(/padding:\s*([^;]+);/)?.[1];
      if (!padding) return;
      const minHeight = body.match(/min-height:\s*calc\(([^;]+)\);/)?.[1];
      expect(minHeight).toBeDefined();
      // Button, vertical padding, and the 1px bottom border.
      const sum = (expr) => [...expr.matchAll(/(\d+)px/g)].reduce((total, m) => total + Number(m[1]), 0);
      // Split the shorthand on spaces outside calc() and env().
      const parts = [''];
      let depth = 0;
      [...padding.trim()].forEach((ch) => {
        if (ch === '(') depth += 1;
        if (ch === ')') depth -= 1;
        if (ch === ' ' && depth === 0) parts.push('');
        else parts[parts.length - 1] += ch;
      });
      const [top, , bottom = top] = parts;
      expect(sum(minHeight)).toBe(44 + sum(top) + sum(bottom) + 1);
      expect(minHeight.includes('safe-area-inset-top')).toBe(padding.includes('safe-area-inset-top'));
    });
  });

  test('header caption takes the name line style when there is no name', async () => {
    await show(creator, openBet);
    expect(document.querySelector('.invite-line')).toHaveClass('invite-line--creator');
    // jsdom has no computed styles; compare the CSS rules instead.
    const css = require('fs').readFileSync(require('path').join(__dirname, 'phone.css'), 'utf8');
    const decl = (selector, prop) => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // The last rule that sets the property wins, as in the cascade.
      const bodies = [...css.matchAll(new RegExp(`\\n${escaped} \\{([^}]*)\\}`, 'g'))]
        .map((m) => m[1])
        .filter((b) => new RegExp(`(?:^|;|\\s)${prop}:`).test(b));
      const body = bodies.length ? [null, bodies[bodies.length - 1]] : null;
      const value = body && body[1].match(new RegExp(`(?:^|;|\\s)${prop}:\\s*([^;]+);`));
      return value && value[1].trim();
    };
    for (const prop of ['font-size', 'font-weight', 'color']) {
      expect(decl('.invite-line--creator .invite-caption', prop)).toBe(decl('.inviter', prop));
      expect(decl('.inviter', prop)).toBeTruthy();
    }
    // The voter caption stays muted and small.
    expect(decl('.invite-caption', 'font-size')).toBe('10px');
    expect(decl('.invite-caption', 'color')).toBe('var(--muted)');
  });

  test('sees their own settled header, while a voter keeps the voter caption', async () => {
    const settled = {
      ...withCreatorPick,
      status: 'closed',
      winnerId: 'a',
      settledAt: stamp(Date.now() - 5000),
      settlement: buildSettlement(withCreatorPick, 'a'),
    };
    await show(creator, settled);
    expect(document.querySelector('.invite-caption')).toHaveTextContent(CREATOR_SETTLED_CAPTION);
    expect(CREATOR_SETTLED_CAPTION).toBe('You settled this friendly wager');
    expect(document.querySelector('.invite-avatar')).toHaveTextContent(/^M$/);
    expect(document.querySelector('.inviter')).toBeNull();
    expect(document.querySelector('.invite-line')).not.toHaveTextContent('Maya');
    cleanup();
    await show(voter, settled);
    expect(document.querySelector('.inviter')).toHaveTextContent(/^Maya$/);
    expect(document.querySelector('.invite-caption')).toHaveTextContent('settled this friendly wager');
    expect(document.querySelector('.invite-caption')).not.toHaveTextContent(CREATOR_SETTLED_CAPTION);
  });

  test('with no close time gets Set close time, which opens the editor', async () => {
    await show(creator, { ...openBet, closesAt: null });
    await userEvent.click(button('Set close time'));
    expect(button('Save close time')).toBeInTheDocument();
  });

  test('who has picked gets the voted block with names, then the tools', async () => {
    await show(creator, withCreatorPick);
    const voted = document.querySelector('.voted-in');
    expect(within(voted).getByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(within(voted).getAllByRole('list').map((list) => list.getAttribute('aria-label'))).toEqual(['Picked by Sam and Maya', 'Picked by Tyler']);
    // The creator settles it themselves: no "when your friend settles".
    expect(screen.queryByText(/when your friend settles/)).not.toBeInTheDocument();
    const share = button('Text the crew');
    expect(voted.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button('Pick the winner')).toBeInTheDocument();
    expect(button('Stop voting')).toBeInTheDocument();
    expect(button('Call off')).toBeInTheDocument();
    expectNoTallyLinks();
  });

  test('once picks close gets the creator line, the names, Pick the winner, Reopen voting and Call off', async () => {
    await show(creator, { ...openBet, closesAt: Date.now() - 60000 });
    expect(screen.getByText(CLOSED_LINE_CREATOR)).toBeInTheDocument();
    expect(screen.queryByText(CLOSED_HEADING)).not.toBeInTheDocument();
    expect(pickedBy()).toEqual(['Picked by Sam', 'Picked by Tyler']);
    expect(button('Pick the winner')).toHaveClass('cta');
    expect(button('Reopen voting')).toBeInTheDocument();
    expect(button('Call off')).toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
    expect(button('Stop voting')).not.toBeInTheDocument();
    expectNoTallyLinks();
  });

  test('picks the winner on the bet page', async () => {
    await show(creator, withCreatorPick);
    await userEvent.click(button('Pick the winner'));
    const picker = document.querySelector('.settle');
    await userEvent.click(within(picker).getByRole('button', { name: 'No' }));
    await userEvent.click(button('Settle & notify'));
    expect(settleBet).toHaveBeenCalledWith('abc123', 'b');
  });

  test('a fresh settle shows the reveal with Undo and Run it back', async () => {
    const settled = {
      ...withCreatorPick,
      status: 'closed',
      winnerId: 'a',
      settledAt: stamp(Date.now()),
      settlement: buildSettlement(withCreatorPick, 'a'),
    };
    await show(creator, settled);
    expect(screen.getByRole('region', { name: 'Settled result' })).toBeInTheDocument();
    expect(within(document.querySelector('.reveal-wrap')).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    expect(button('Run it back')).toBeInTheDocument();
    expect(button('Pick the winner')).not.toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
    expectNoTallyLinks();
  });

  test('a voter on the same settled bet gets neither Undo nor Run it back', async () => {
    const settled = {
      ...withCreatorPick,
      status: 'closed',
      winnerId: 'a',
      settledAt: stamp(Date.now()),
      settlement: buildSettlement(withCreatorPick, 'a'),
    };
    await show(voter, settled);
    expect(screen.getByRole('region', { name: 'Settled result' })).toBeInTheDocument();
    expectNoCreatorTools();
  });
});

// The settle ad is only on the creator's Pick the winner. A bettor's vote,
// tally and reveal never reach the ad service, even with ads allowed.
describe('ads on the bet page', () => {
  beforeEach(() => {
    canShowInterstitial.mockClear().mockReturnValue(true);
    preloadInterstitial.mockClear();
    showInterstitial.mockReset().mockResolvedValue({ shown: false, skipped: true, reason: 'capped' });
    castVote.mockClear();
  });
  afterEach(() => {
    canShowInterstitial.mockReturnValue(false);
  });

  test('a bettor voting, on the tally, and on the closed and settled bet: no ad call', async () => {
    await show(stranger, openBet);
    await userEvent.click(screen.getByRole('button', { name: 'Yes' }));
    expect(castVote).toHaveBeenCalledTimes(1);
    await act(async () => {});
    cleanup();
    await show(voter, openBet);
    cleanup();
    await show(voter, { ...openBet, closesAt: Date.now() - 60000 });
    cleanup();
    await show(voter, { ...openBet, status: 'closed', winnerId: 'a', settlement: buildSettlement(openBet, 'a'), settledAt: stamp(Date.now() - 5000) });
    expect(screen.getByRole('region', { name: 'Settled result' })).toBeInTheDocument();
    expect(canShowInterstitial).not.toHaveBeenCalled();
    expect(showInterstitial).not.toHaveBeenCalled();
    expect(preloadInterstitial).not.toHaveBeenCalled();
  });

  test('the creator’s open or picks-closed bet preloads the settle ad, once per bet', async () => {
    await show(creator, withCreatorPick);
    expect(preloadInterstitial.mock.calls).toEqual([['settle']]);
    await userEvent.click(button('Pick the winner'));
    expect(preloadInterstitial).toHaveBeenCalledTimes(1);
    cleanup();
    preloadInterstitial.mockClear();
    await show(creator, { ...withCreatorPick, closesAt: Date.now() - 60000 });
    expect(preloadInterstitial.mock.calls).toEqual([['settle']]);
  });

  test('right after Create the creator’s bet page preloads the invite ad instead', async () => {
    markFreshBet('abc123');
    await show(creator, openBet);
    expect(preloadInterstitial.mock.calls).toEqual([['invite']]);
  });

  test('right after Create with the invite ad capped, it preloads the settle ad', async () => {
    canShowInterstitial.mockImplementation((placement) => placement !== 'invite');
    markFreshBet('abc123');
    await show(creator, openBet);
    expect(preloadInterstitial.mock.calls).toEqual([['settle']]);
  });

  test('the creator’s settled or called off bet preloads nothing', async () => {
    await show(creator, { ...withCreatorPick, status: 'closed', winnerId: 'a', settlement: buildSettlement(withCreatorPick, 'a'), settledAt: stamp(Date.now() - 5000) });
    expect(screen.getByRole('region', { name: 'Settled result' })).toBeInTheDocument();
    cleanup();
    await show(creator, { ...withCreatorPick, status: 'closed', calledOff: true, settledAt: stamp(Date.now() - 5000) });
    expect(preloadInterstitial).not.toHaveBeenCalled();
  });

  test('the creator’s Pick the winner on the bet page goes through the settle ad gate', async () => {
    await show(creator, withCreatorPick);
    await userEvent.click(button('Pick the winner'));
    expect(canShowInterstitial).toHaveBeenCalledWith('settle');
    expect(showInterstitial).toHaveBeenCalledWith({ placement: 'settle' });
    expect(screen.getByText('Who won?')).toBeInTheDocument();
  });
});
