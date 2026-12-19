import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BetSafetyLinks, HiddenBet, reportHref, useHiddenCreator } from './BetSafety';
import { isHiddenCreator, resetHiddenForTest } from './hiddenCreators';
import { LEGAL } from '../legal/legalConfig';

const BET = { createdByID: 'creator-1', createdByName: 'Sam' };

function Probe({ id }) {
  return <p>{useHiddenCreator(id) ? 'hidden' : 'shown'}</p>;
}

beforeEach(() => {
  localStorage.clear();
  resetHiddenForTest();
});

test('Report this bet emails the contact address with the bet’s link', () => {
  render(<BetSafetyLinks bet={BET} code="ab12" />);
  const link = screen.getByRole('link', { name: 'Report this bet' });
  const href = link.getAttribute('href');
  expect(href).toBe(reportHref('ab12'));
  expect(href.startsWith(`mailto:${LEGAL.contactEmail}?`)).toBe(true);
  expect(decodeURIComponent(href)).toContain('https://www.friendly-bets.com/b/ab12');
});

test('Hide bets asks first, then hides that creator here', async () => {
  render(
    <>
      <BetSafetyLinks bet={BET} code="ab12" />
      <Probe id="creator-1" />
    </>,
  );
  expect(screen.getByText('shown')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Hide bets from Sam' }));
  expect(screen.getByRole('dialog', { name: 'Hide bets from Sam?' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(isHiddenCreator('creator-1')).toBe(false);
  await userEvent.click(screen.getByRole('button', { name: 'Hide bets from Sam' }));
  await userEvent.click(screen.getByRole('button', { name: 'Hide bets' }));
  expect(isHiddenCreator('creator-1')).toBe(true);
  expect(screen.getByText('hidden')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('no creator ID (an old bet): Report only', () => {
  render(<BetSafetyLinks bet={{ createdByName: 'Sam' }} code="ab12" />);
  expect(screen.getByRole('link', { name: 'Report this bet' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Hide bets/ })).toBeNull();
});

test('a hidden bet says so, and Show their bets again undoes it', async () => {
  render(
    <>
      <HiddenBet bet={BET} code="ab12" />
      <Probe id="creator-1" />
    </>,
  );
  expect(screen.getByRole('heading', { name: 'You hid bets from Sam' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Report this bet' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Show their bets again' }));
  expect(isHiddenCreator('creator-1')).toBe(false);
});

test('no name on the bet: this person', () => {
  render(<BetSafetyLinks bet={{ createdByID: 'x' }} code="ab12" />);
  expect(screen.getByRole('button', { name: 'Hide bets from this person' })).toBeInTheDocument();
});

test('a blocked creator name never shows: this person instead', () => {
  render(<BetSafetyLinks bet={{ createdByID: 'x', createdByName: 'p0rn king' }} code="ab12" />);
  expect(screen.getByRole('button', { name: 'Hide bets from this person' })).toBeInTheDocument();
});
