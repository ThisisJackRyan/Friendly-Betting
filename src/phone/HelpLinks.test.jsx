import { render, screen, within } from '@testing-library/react';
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
