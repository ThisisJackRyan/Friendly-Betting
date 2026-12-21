import { act, render, screen, within } from '@testing-library/react';
import HelpLinks from './HelpLinks';
import { isNativeApp } from '../platform/runtime';

jest.mock('../platform/runtime', () => ({ isNativeApp: jest.fn(() => false) }));

const links = () => within(screen.getByRole('navigation', { name: 'Help and legal' })).getAllByRole('link');

test('on the site: Help, Privacy and Terms open the site’s own pages in the same tab', () => {
  isNativeApp.mockReturnValue(false);
  render(<HelpLinks />);
  expect(links().map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Help', '/support'],
    ['Privacy', '/privacy'],
    ['Terms', '/terms'],
  ]);
  links().forEach((link) => expect(link).not.toHaveAttribute('target'));
});

test('in the app: the live pages, opening outside the app', () => {
  isNativeApp.mockReturnValue(true);
  render(<HelpLinks />);
  expect(links().map((link) => link.getAttribute('href'))).toEqual([
    'https://www.friendly-bets.com/support',
    'https://www.friendly-bets.com/privacy',
    'https://www.friendly-bets.com/terms',
  ]);
  links().forEach((link) => {
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('Privacy choices', () => {
  const { __resetPrivacyOptionsForTests, notePrivacyOptions } = jest.requireActual('../ads/privacyOptions');
  beforeEach(() => __resetPrivacyOptionsForTests());

  test('in the app, a Privacy choices button shows while Google’s consent tool asks for it', () => {
    isNativeApp.mockReturnValue(true);
    render(<HelpLinks />);
    expect(screen.queryByRole('button', { name: 'Privacy choices' })).toBeNull();
    act(() => notePrivacyOptions('REQUIRED'));
    expect(screen.getByRole('button', { name: 'Privacy choices' })).toBeInTheDocument();
  });

  test('never on the site', () => {
    isNativeApp.mockReturnValue(false);
    notePrivacyOptions('REQUIRED');
    render(<HelpLinks />);
    expect(screen.queryByRole('button', { name: 'Privacy choices' })).toBeNull();
  });
});
