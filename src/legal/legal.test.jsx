import { render, screen, within } from '@testing-library/react';
import LegalPage from './LegalPage';
import { LEGAL, legalReady } from './legalConfig';
import { privacyPolicy } from './privacyPolicy';
import { termsOfService } from './terms';
import { support } from './support';

const FILLED = {
  effectiveDate: 'January 5, 2027',
  contactEmail: 'help@example.com',
  mailingAddress: '1 Main St, Springfield',
  governingState: 'Missouri',
  minimumAge: 13,
};

const allText = (doc) => [
  doc.title,
  ...doc.intro,
  ...doc.sections.flatMap((s) => [s.heading, ...s.body.flatMap((b) => (typeof b === 'string' ? [b] : b.list))]),
].join('\n');

describe('legalReady', () => {
  test('the checked-in details are filled, so /privacy and /terms render', () => {
    expect(legalReady(LEGAL)).toBe(true);
  });

  test('ready only when every detail is filled and the age is at least 13', () => {
    expect(legalReady(FILLED)).toBe(true);
    ['effectiveDate', 'contactEmail', 'mailingAddress', 'governingState'].forEach((key) => {
      expect(legalReady({ ...FILLED, [key]: '  ' })).toBe(false);
    });
    expect(legalReady({ ...FILLED, minimumAge: 12 })).toBe(false);
  });
});

describe.each([
  ['Privacy Policy', privacyPolicy],
  ['Terms of Service', termsOfService],
])('%s', (title, build) => {
  const doc = build(FILLED);

  test('names the contact email and mailing address, with no blanks, em dashes or placeholders left', () => {
    const text = allText(doc);
    expect(doc.title).toBe(title);
    expect(text).toContain('help@example.com');
    expect(text).toContain('1 Main St, Springfield');
    expect(text).not.toMatch(/—|undefined|TODO|\[|\]/);
  });

  test('renders the title, effective date, every heading and list item', () => {
    render(<LegalPage doc={doc} effectiveDate={FILLED.effectiveDate} />);
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(screen.getByText('Effective January 5, 2027')).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(doc.sections.map((s) => s.heading));
    const items = doc.sections.flatMap((s) => s.body.filter((b) => typeof b !== 'string').flatMap((b) => b.list));
    items.forEach((item) => expect(screen.getByText(item)).toBeInTheDocument());
  });
});

test('the Privacy Policy covers what Apple asks for: data, providers, deletion in the app', () => {
  const text = allText(privacyPolicy(FILLED));
  expect(text).toMatch(/phone number/);
  expect(text).toMatch(/required to protect it at least as well as this policy/);
  expect(text).toMatch(/person icon on My bets, then Delete account/);
  expect(text).toMatch(/Settings > Privacy & Security > Tracking/);
  expect(text).toMatch(/Google Analytics for Firebase/);
});

test('the Terms say no money is handled and how to report', () => {
  const text = allText(termsOfService(FILLED));
  expect(text).toMatch(/never collect, hold, move or pay out money/);
  expect(text).toMatch(/To report a bet or a person, email help@example.com/);
  expect(text).toMatch(/laws of the State of Missouri/);
});

test('the policy text sits in an article inside the phone column', () => {
  render(<LegalPage doc={privacyPolicy(FILLED)} effectiveDate="x" />);
  const main = screen.getByRole('main');
  expect(main).toHaveClass('phone', 'legal-page');
  expect(within(main).getByRole('article')).toHaveClass('legal-body');
});

describe('Help', () => {
  const doc = support(FILLED);

  test('gives the contact email, how to report and how to delete an account, with no em dashes or placeholders', () => {
    const text = allText(doc);
    expect(doc.title).toBe('Help');
    expect(text).toContain('help@example.com');
    expect(doc.sections.map((s) => s.heading)).toEqual(['Report a bet or a person', 'Delete your account', 'Money']);
    expect(text).toMatch(/Delete account/);
    expect(text).not.toMatch(/—|undefined|TODO|\[|\]/);
  });

  test('renders with no effective date line', () => {
    render(<LegalPage doc={doc} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Help' })).toBeInTheDocument();
    expect(screen.queryByText(/^Effective/)).toBeNull();
  });
});
