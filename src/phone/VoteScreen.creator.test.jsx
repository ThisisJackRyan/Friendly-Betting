import { act, cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VoteScreen, { CREATOR_INVITE_CAPTION, CREATOR_SETTLED_CAPTION } from './VoteScreen';
import { CLOSED_LINE_CREATOR, MANAGE_BET_LABEL } from './useCreatorTools';
import { castVote, saveBet, settleBet, subscribeBet } from './api';
import { canShowInterstitial, preloadInterstitial, showInterstitial } from '../ads/adService';
import { markFreshBet } from './freshBet';
import { savedName, useIdentity } from './identity';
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
  savedName: jest.fn(() => 'Maya'),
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

// The creator's tools that live in the Manage bet sheet on this page.
function expectNoPageTools() {
  ['Pick the winner', 'Stop voting', 'Call off', 'Set close time', 'Change close time', 'Change', 'Reopen voting']
    .forEach((name) => expect(button(name)).not.toBeInTheDocument());
}

async function openSheet() {
  await userEvent.click(button(MANAGE_BET_LABEL));
  return screen.getByRole('dialog', { name: MANAGE_BET_LABEL });
}

const sheetRow = (name) => within(screen.getByRole('dialog', { name: MANAGE_BET_LABEL })).getByRole('button', { name });
const sheetRowNames = () => within(screen.getByRole('dialog', { name: MANAGE_BET_LABEL }))
  .getAllByRole('button').map((node) => node.textContent);

function expectNoCreatorTools() {
  ['Text the crew', 'Pick the winner', 'Stop voting', 'Call off', 'Set close time', 'Change close time', 'Reopen voting', 'Undo', 'Run it back', MANAGE_BET_LABEL]
    .forEach((name) => expect(button(name)).not.toBeInTheDocument());
}

beforeEach(() => {
  window.sessionStorage.clear();
  settleBet.mockClear();
  castVote.mockClear();
  saveBet.mockClear();
  savedName.mockReturnValue('Maya');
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
    const manage = button(MANAGE_BET_LABEL);
    expect(share).toHaveClass('cta');
    expect(manage).toHaveClass('secondary');
    expectNoPageTools();
    const choices = document.querySelector('.choices');
    expect(choices.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(share.compareDocumentPosition(manage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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

  test('with no close time: no close-time line on the page; Set close time in the sheet opens the editor', async () => {
    await show(creator, { ...openBet, closesAt: null });
    expect(screen.queryByText(/Picks close/)).not.toBeInTheDocument();
    await openSheet();
    await userEvent.click(sheetRow('Set close time'));
    const sheet = screen.getByRole('dialog', { name: MANAGE_BET_LABEL });
    expect(within(sheet).getByRole('group', { name: 'Closes' })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Save close time' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Remove close time' })).not.toBeInTheDocument();
    expect(within(sheet).getByText('No cutoff')).toBeInTheDocument();
    // Below 768px (jsdom), the field is not focused: no date wheel at once.
    expect(document.activeElement).not.toBe(sheet.querySelector('input[type="datetime-local"]'));
    // The editor's Cancel goes back to the rows.
    await userEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(sheetRow('Set close time')).toHaveFocus();
  });

  test('with a close time: the plain Picks close line, no Change link; Change close time in the sheet saves it', async () => {
    await show(creator, openBet);
    const line = screen.getByText(/Picks close/);
    expect(within(line).queryByRole('button')).toBeNull();
    expect(button('Change')).not.toBeInTheDocument();
    await openSheet();
    await userEvent.click(sheetRow('Change close time'));
    const sheet = screen.getByRole('dialog', { name: MANAGE_BET_LABEL });
    expect(within(sheet).getByRole('button', { name: 'Remove close time' })).toBeInTheDocument();
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save close time' }));
    expect(saveBet).toHaveBeenCalledWith('abc123', { closesAt: expect.any(Number) });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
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
    expect(share.compareDocumentPosition(button(MANAGE_BET_LABEL)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('.bet-facts')).toHaveTextContent('3 picks');
    expectNoPageTools();
    await openSheet();
    expect(sheetRowNames()).toEqual(['Pick the winner', 'Change close time', 'Stop voting', 'Call off', 'Cancel']);
    expectNoTallyLinks();
  });

  test('once picks close gets the creator line, the names, Pick the winner, Reopen voting and Call off', async () => {
    // A close time that passed on its own: a whole minute, as Create saves it.
    await show(creator, { ...openBet, closesAt: Math.floor(Date.now() / 60000) * 60000 - 60000 });
    expect(screen.getByText(CLOSED_LINE_CREATOR)).toBeInTheDocument();
    expect(screen.queryByText(CLOSED_HEADING)).not.toBeInTheDocument();
    expect(pickedBy()).toEqual(['Picked by Sam', 'Picked by Tyler']);
    const pick = button('Pick the winner');
    expect(pick).toHaveClass('cta');
    expect(pick.compareDocumentPosition(button(MANAGE_BET_LABEL)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button('Text the crew')).not.toBeInTheDocument();
    ['Stop voting', 'Call off', 'Reopen voting', 'Set close time', 'Change close time'].forEach((name) => expect(button(name)).not.toBeInTheDocument());
    await openSheet();
    // A close time that passed on its own counts as set.
    expect(sheetRowNames()).toEqual(['Reopen voting', 'Change close time', 'Call off', 'Cancel']);
    expectNoTallyLinks();
  });

  test('picks the winner on the bet page, from the Manage bet sheet', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    await userEvent.click(sheetRow('Pick the winner'));
    // The same sheet, on its next step.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    const picker = screen.getByRole('dialog', { name: 'Who won?' });
    await userEvent.click(within(picker).getByRole('button', { name: 'No' }));
    await userEvent.click(button('Settle & notify'));
    expect(settleBet).toHaveBeenCalledWith('abc123', 'b');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('a fresh settle shows the reveal with Undo, and Run it back in the More sheet', async () => {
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
    expect(button('Run it back')).not.toBeInTheDocument();
    await userEvent.click(button('More'));
    expect(within(screen.getByRole('dialog', { name: 'More' })).getByRole('button', { name: 'Run it back' })).toBeInTheDocument();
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

const noPicks = { ...openBet, votes: [] };
const ONE_PICK_LINE = 'One pick. No account needed.';

describe('the creator’s bet page layout', () => {
  test('open with 0 picks: no meta row, no helper line, no name field, Text the crew then Manage bet, no halo', async () => {
    await show(creator, noPicks);
    expect(screen.getByRole('heading', { name: 'What’s your call?' })).toBeInTheDocument();
    expect(document.querySelector('.bet-facts')).toBeNull();
    expect(screen.queryByText(ONE_PICK_LINE)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/your name/i)).not.toBeInTheDocument();
    const share = button('Text the crew');
    expect(share).toHaveClass('cta');
    expect(share).not.toHaveClass('cta-nudge');
    expect(document.querySelector('.is-nudge')).toBeNull();
    const manage = button(MANAGE_BET_LABEL);
    expect(manage).toHaveAttribute('aria-haspopup', 'dialog');
    expect(manage).toHaveClass('secondary');
    expect(manage).not.toHaveClass('cta');
    expectNoPageTools();
  });

  test('a voter on the same bet keeps the meta row, the helper line and the name field', async () => {
    await show(stranger, noPicks);
    expect(document.querySelector('.bet-facts')).toHaveTextContent('0 picks');
    expect(screen.getByText(ONE_PICK_LINE)).toBeInTheDocument();
    expect(screen.getByLabelText(/your name/i)).toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).not.toBeInTheDocument();
  });

  test('the meta row and helper line come back at 1 pick or more', async () => {
    await show(creator, { ...openBet, votes: [openBet.votes[0]] });
    expect(document.querySelector('.bet-facts')).toHaveTextContent('1 pick');
    expect(screen.getByText(ONE_PICK_LINE)).toBeInTheDocument();
  });

  test('the creator’s own pick at 0 picks saves with their account name and brings the meta row back', async () => {
    await show(creator, noPicks);
    await userEvent.click(button('Yes'));
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'creator-1', name: 'Maya', optionId: 'a' });
    expect(await screen.findByText(/you’re on/i)).toHaveTextContent('Yes');
    expect(document.querySelector('.bet-facts')).toHaveTextContent('1 pick');
    expect(button('Text the crew')).toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toBeInTheDocument();
  });

  test('a creator with no name on file gets the voter name field', async () => {
    savedName.mockReturnValue('');
    await show(creator, { ...noPicks, createdByName: 'Friend' });
    const field = screen.getByLabelText(/your name/i);
    expect(field).toHaveAttribute('placeholder', 'First name is fine');
    await userEvent.click(button('Yes'));
    expect(castVote).not.toHaveBeenCalled();
    await userEvent.type(field, 'Jo');
    await userEvent.click(button('Yes'));
    expect(castVote).toHaveBeenCalledWith('abc123', { voterId: 'creator-1', name: 'Jo', optionId: 'a' });
  });

  test('stopped by Stop voting: the sheet has Reopen voting and Call off, no Change close time or Pick the winner', async () => {
    // Stop voting stores Date.now(), never a whole minute.
    await show(creator, { ...openBet, closesAt: Date.now() - 60123 - (Date.now() % 60000 === 0 ? 1 : 0) });
    expect(screen.getByText(CLOSED_LINE_CREATOR)).toBeInTheDocument();
    expect(button('Text the crew')).not.toBeInTheDocument();
    await openSheet();
    expect(sheetRowNames()).toEqual(['Reopen voting', 'Call off', 'Cancel']);
    await userEvent.click(sheetRow('Reopen voting'));
    const sheet = screen.getByRole('dialog', { name: MANAGE_BET_LABEL });
    expect(within(sheet).getByRole('button', { name: 'Reopen voting' })).toBeInTheDocument();
  });
});

describe('the Manage bet sheet', () => {
  test('is a dialog named by its title, with no subtitle, and Cancel', async () => {
    await show(creator, withCreatorPick);
    const sheet = await openSheet();
    const title = within(sheet).getByRole('heading', { name: MANAGE_BET_LABEL });
    expect(sheet).toHaveAttribute('aria-labelledby', title.id);
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(sheet.querySelectorAll('p')).toHaveLength(0);
    expect(button(MANAGE_BET_LABEL)).toHaveAttribute('aria-expanded', 'true');
    expect(within(sheet).getByRole('button', { name: 'Call off' })).toHaveClass('manage-row-danger');
  });

  test('Escape closes it and focus goes back to Manage bet', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
  });

  test('a tap on the backdrop closes it, as does Cancel', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    // Past the double tap guard.
    await waitFor(() => expect(document.querySelector('[data-swapping]')).toBeNull());
    await userEvent.click(screen.getByTestId('sheet-scrim'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
    await openSheet();
    await userEvent.click(sheetRow('Cancel'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
  });

  test('keeps Tab inside', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    await userEvent.tab();
    expect(sheetRow('Pick the winner')).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(sheetRow('Cancel')).toHaveFocus();
    await userEvent.tab();
    expect(sheetRow('Pick the winner')).toHaveFocus();
  });

  test('Stop voting swaps the sheet to its confirm; Keep it closes it and goes back to Manage bet', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    const sheet = screen.getByRole('dialog', { name: MANAGE_BET_LABEL });
    await userEvent.click(sheetRow('Stop voting'));
    // One sheet all the way through, never a second one over it.
    expect(screen.getByRole('dialog')).toBe(sheet);
    const dialog = screen.getByRole('dialog', { name: 'Stop voting?' });
    expect(dialog).toHaveTextContent('Nobody can pick after this. You can still pick the winner or call it off.');
    expect(within(dialog).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    expect(within(dialog).getByRole('button', { name: 'Stop voting' })).toHaveClass('danger');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
  });

  test('Stop voting, confirmed, ends picks and focuses the green Pick the winner', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    await userEvent.click(sheetRow('Stop voting'));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Stop voting?' })).getByRole('button', { name: 'Stop voting' }));
    expect(saveBet).toHaveBeenCalledWith('abc123', { closesAt: expect.any(Number) });
    expect(await screen.findByText(CLOSED_LINE_CREATOR)).toBeInTheDocument();
    expect(button('Pick the winner')).toHaveFocus();
  });

  test('Call off swaps the sheet to the call-off confirm', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    await userEvent.click(sheetRow('Call off'));
    expect(screen.queryByRole('dialog', { name: MANAGE_BET_LABEL })).not.toBeInTheDocument();
    const dialog = screen.getByRole('dialog', { name: 'Call off this bet?' });
    expect(dialog).toHaveTextContent('Nobody wins this one.');
    await userEvent.keyboard('{Escape}');
    expect(button(MANAGE_BET_LABEL)).toHaveFocus();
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
    await openSheet();
    await userEvent.click(sheetRow('Pick the winner'));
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

  test('the creator’s Pick the winner in the Manage bet sheet goes through the settle ad gate, inside the tap', async () => {
    await show(creator, withCreatorPick);
    await openSheet();
    showInterstitial.mockImplementation(() => {
      // The ad is asked for from the row's own click, with the sheet on its way out.
      expect(showInterstitial).toHaveBeenCalledTimes(1);
      return Promise.resolve({ shown: false, skipped: true, reason: 'capped' });
    });
    await userEvent.click(sheetRow('Pick the winner'));
    expect(canShowInterstitial).toHaveBeenCalledWith('settle');
    expect(showInterstitial).toHaveBeenCalledWith({ placement: 'settle' });
    expect(screen.queryByRole('dialog', { name: MANAGE_BET_LABEL })).not.toBeInTheDocument();
    expect(await screen.findByRole('dialog', { name: 'Who won?' })).toBeInTheDocument();
  });

  test('once picks stop, the green Pick the winner goes through the settle ad gate', async () => {
    await show(creator, { ...withCreatorPick, closesAt: Date.now() - 60000 });
    await userEvent.click(button('Pick the winner'));
    expect(showInterstitial).toHaveBeenCalledWith({ placement: 'settle' });
    expect(await screen.findByText('Who won?')).toBeInTheDocument();
  });
});
