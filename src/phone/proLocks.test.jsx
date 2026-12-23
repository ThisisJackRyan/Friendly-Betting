import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ResultActions from './ResultActions';
import { MyBetsList } from './MyBets';
import EntitlementSync from './EntitlementSync';
import { saveBet, subscribeMyBets } from './api';
import { fetchEntitlement, subscribeEntitlement } from './entitlementApi';
import { __resetEntitlementForTests } from './useEntitlement';
import { buildSettlement } from './settlement';
import { navigation } from 'next/navigation';

// Pro-only features (UX spec, section 11): Run it back and head-to-head stats
// (the Friends filter on My bets). With the paywall on and no Pro, the control
// keeps its look plus a small outlined Pro chip, and a tap opens the Pro
// sheet on that feature's row. Paywall off or a Pro member: as before.

// The Pro sheet's name: its headline, with the no-break space before ads.
const SHEET = 'All the bets. None of the\u00A0ads.';

jest.mock('next/navigation');
jest.mock('next/link');
jest.mock('./api', () => ({
  subscribeMyBets: jest.fn(),
  deleteBet: jest.fn(),
  saveBet: jest.fn(async () => 'new123'),
}));
jest.mock('./identity', () => {
  const maya = { uid: 'creator-1', displayName: 'Maya', providerData: [{ providerId: 'phone' }] };
  return {
    useIdentity: () => maya,
    useSignedInUser: () => maya,
    creatorName: () => 'Maya',
  };
});
jest.mock('./creatorAuth', () => ({ signOutCreator: jest.fn() }));
jest.mock('./FriendlyLoader', () => ({ __esModule: true, default: () => null, useMinHold: () => true }));

const MAYA = { uid: 'creator-1', displayName: 'Maya', providerData: [{ providerId: 'phone' }] };
const open = {
  id: 'old123', code: 'old123', schemaVersion: 2, type: 'money-line', typeLabel: 'Money Line',
  question: 'Who is late', stake: '$5', createdByName: 'Maya', createdByID: 'creator-1',
  status: 'open', winnerId: null,
  options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }],
  votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a' }],
};
const SETTLED = { ...open, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(open, 'a') };
const PRO = { plan: 'pro', source: 'mock', expiresAt: null };
const ROW_3 = 'Run it back in one tap';
const ROW_4 = 'Head-to-head stats with friends';

const saved = process.env.NEXT_PUBLIC_PRO_PAYWALL;

function setup({ paywall = true, pro = false } = {}) {
  if (paywall) process.env.NEXT_PUBLIC_PRO_PAYWALL = '1';
  else delete process.env.NEXT_PUBLIC_PRO_PAYWALL;
  subscribeEntitlement.mockImplementation((_uid, onChange) => {
    onChange(pro ? PRO : null);
    return () => {};
  });
}

async function show(element) {
  render(<><EntitlementSync />{element}</>);
  await act(async () => {});
}

// Renders into an app root like the real one, so the sheet (portaled to the
// body) can make it inert.
async function showInRoot(element) {
  const root = document.createElement('div');
  root.id = 'root';
  document.body.appendChild(root);
  render(<><EntitlementSync />{element}</>, { container: root });
  await act(async () => {});
  return root;
}

const highlighted = () => Array.from(document.querySelectorAll('.pro-benefits li.is-highlighted')).map((li) => li.textContent);
const chip = (control) => control.querySelector('.pro-lock-chip');

beforeEach(() => {
  __resetEntitlementForTests();
  subscribeEntitlement.mockReset();
  fetchEntitlement.mockResolvedValue(null);
  saveBet.mockClear();
  navigation.push.mockReset();
  subscribeMyBets.mockImplementation((_uid, onChange) => {
    onChange([SETTLED]);
    return () => {};
  });
});

afterEach(() => {
  if (saved === undefined) delete process.env.NEXT_PUBLIC_PRO_PAYWALL;
  else process.env.NEXT_PUBLIC_PRO_PAYWALL = saved;
});

describe('Run it back', () => {
  const more = () => screen.getByRole('button', { name: 'More' });
  const button = () => screen.getByRole('button', { name: /^Run it back/ });
  // The settled bet with its More sheet open, where Run it back is a row.
  async function showRow() {
    await show(<ResultActions bet={SETTLED} code="old123" user={MAYA} />);
    await userEvent.click(more());
  }

  test('locked: a Pro chip, and a tap opens the sheet on row 3 without saving', async () => {
    setup();
    await showRow();
    expect(chip(button())).toHaveTextContent(/^Pro$/);
    expect(button()).toHaveTextContent(/^Run it backPro$/);
    await userEvent.click(button());
    expect(screen.getByRole('dialog', { name: SHEET })).toBeInTheDocument();
    expect(highlighted()).toEqual([ROW_3]);
    expect(saveBet).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(more()).toHaveFocus();
  });

  test('paywall off: no chip, it runs it back as today', async () => {
    setup({ paywall: false });
    await showRow();
    expect(chip(button())).toBeNull();
    await userEvent.click(button());
    expect(saveBet).toHaveBeenCalledTimes(1);
    expect(navigation.push).toHaveBeenCalledWith('/b/new123');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('a Pro member: no chip, it runs it back', async () => {
    setup({ pro: true });
    await showRow();
    expect(chip(button())).toBeNull();
    await userEvent.click(button());
    expect(saveBet).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // The lock said Pro, but the server says it ended (the lock had not caught
  // up): the save is refused with pro-required.
  test('the server refuses a lapsed Pro: the line, then Go Pro opens the sheet on row 3', async () => {
    setup({ pro: true });
    // A fresh read finds the plan ended, as the server did.
    fetchEntitlement.mockResolvedValue({ plan: 'pro', source: 'mock', expiresAt: Date.now() - 1000 });
    saveBet.mockRejectedValueOnce(Object.assign(new Error('Couldn’t save this bet. Try again.'), { code: 'pro-required' }));
    await showRow();
    await userEvent.click(button());
    expect(fetchEntitlement).toHaveBeenCalledWith('creator-1');
    expect(screen.getByRole('alert')).toHaveTextContent(/^Your Pro ended, so Run it back is locked\.$/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Go Pro' }));
    expect(screen.getByRole('dialog', { name: SHEET })).toBeInTheDocument();
    expect(highlighted()).toEqual([ROW_3]);
    expect(saveBet).toHaveBeenCalledTimes(1);
  });

  test('the server can\'t check Pro: the line, then Try again saves again', async () => {
    setup({ pro: true });
    saveBet.mockRejectedValueOnce(Object.assign(new Error('Couldn’t save this bet. Try again.'), { code: 'not-configured' }));
    await showRow();
    await userEvent.click(button());
    expect(screen.getByRole('alert')).toHaveTextContent(/^Couldn’t check Pro right now\. Try again in a bit\.$/);
    expect(screen.queryByRole('button', { name: 'Go Pro' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(saveBet).toHaveBeenCalledTimes(2);
    expect(navigation.push).toHaveBeenCalledWith('/b/new123');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('head-to-head stats (Friends on My bets)', () => {
  const filters = () => screen.getByRole('group', { name: 'Filter bets by status' });
  const friends = () => within(filters()).getByRole('button', { name: /^Friends/ });

  test('locked: a Pro chip, and a tap opens the sheet on row 4 without showing the stats', async () => {
    setup();
    await show(<MyBetsList user={MAYA} />);
    expect(chip(friends())).toHaveTextContent(/^Pro$/);
    await userEvent.click(friends());
    expect(screen.getByRole('dialog', { name: SHEET })).toBeInTheDocument();
    expect(highlighted()).toEqual([ROW_4]);
    expect(friends()).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Head to head')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Maybe later' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(friends()).toHaveFocus();
  });

  test('the other filters stay free', async () => {
    setup();
    await show(<MyBetsList user={MAYA} />);
    for (const name of ['All', 'Open', 'Closed', 'Settled']) {
      const filter = within(filters()).getByRole('button', { name: new RegExp(`^${name}`) });
      expect(chip(filter)).toBeNull();
    }
    await userEvent.click(within(filters()).getByRole('button', { name: /^Settled/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test.each([
    ['paywall off', { paywall: false }],
    ['a Pro member', { pro: true }],
  ])('%s: no chip, the stats open', async (_label, options) => {
    setup(options);
    await show(<MyBetsList user={MAYA} />);
    expect(chip(friends())).toBeNull();
    await userEvent.click(friends());
    expect(friends()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Head to head')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('the page behind is inert while the sheet is up, and focus goes back to Friends after a restore', async () => {
    setup();
    fetchEntitlement.mockResolvedValue(PRO);
    const root = await showInRoot(<MyBetsList user={MAYA} />);
    expect(root).not.toHaveAttribute('inert');
    await userEvent.click(friends());
    const sheet = screen.getByRole('dialog', { name: SHEET });
    expect(root.contains(sheet)).toBe(false);
    expect(root).toHaveAttribute('inert');
    expect(sheet).toHaveFocus();
    expect(within(sheet).getByRole('button', { name: 'Coming soon' })).toBeDisabled();

    await userEvent.click(within(sheet).getByRole('button', { name: 'Restore purchase' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Back to my bets' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(root).not.toHaveAttribute('inert');
    expect(friends()).toHaveFocus();
  });

  test.each([
    ['the X', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Maybe later', () => userEvent.click(screen.getByRole('button', { name: 'Maybe later' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ])('closed with %s: the page is live again and focus is back on Friends', async (_label, closeIt) => {
    setup();
    const root = await showInRoot(<MyBetsList user={MAYA} />);
    await userEvent.click(friends());
    expect(root).toHaveAttribute('inert');
    await closeIt();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(root).not.toHaveAttribute('inert');
    expect(friends()).toHaveFocus();
  });
});

// Every Restore purchase entry point is the Pro sheet's own link; each shows
// Restoring… (disabled, aria-busy) from the tap until the answer.
describe.each([
  ['My bets (Friends)', () => <MyBetsList user={MAYA} />, () => within(screen.getByRole('group', { name: 'Filter bets by status' })).getByRole('button', { name: /^Friends/ })],
  ['Run it back', () => <ResultActions bet={SETTLED} code="old123" user={MAYA} />, async () => {
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    return screen.getByRole('button', { name: /^Run it back/ });
  }],
])('Restore purchase from %s', (_label, element, opener) => {
  test('Restoring… while the read is out, then Nothing to restore on this account.', async () => {
    setup();
    let answer;
    fetchEntitlement.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    await show(element());
    await userEvent.click(await opener());
    const sheet = screen.getByRole('dialog', { name: SHEET });
    await userEvent.click(within(sheet).getByRole('button', { name: 'Restore purchase' }));
    const busy = within(sheet).getByRole('button', { name: 'Restoring…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer(null));
    expect(await within(sheet).findByRole('status')).toHaveTextContent('Nothing to restore on this account.');
    expect(within(sheet).getByRole('button', { name: 'Restore purchase' })).toBeEnabled();
  });
});
