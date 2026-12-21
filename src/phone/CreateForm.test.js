import fs from 'fs';
import path from 'path';
import { useState } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppShell from './AppShell';
import { CodeBody, useCreatorPhone } from './AuthSlides';
import CreateForm, { LATE_WALK_GUARD_MS, TALLY_HANDOFF_FALLBACK_MS } from './CreateForm';
import { CreateChromeProvider } from './createChrome';
import { saveBet } from './api';
import { isOnlyBetBy } from './firstBet';
import { checkFirstBet, firstBetCheckPossible } from './pushOptIn';
import { sendPhoneCode, verifyPhoneCode } from './creatorAuth';
import { AUTH_COPY, codeSentCopy, PERSON_CHECK_CANCELLED } from './creatorSession';
import { shareMessage } from './share';
import { preloadInterstitial } from '../ads/adService';
import { navigation } from 'next/navigation';
import { SLIDE_MS } from './createMotion';

const phoneCreator = {
  uid: 'user-1',
  email: 'sam@example.com',
  phoneNumber: '+15551234567',
  providerData: [{ providerId: 'phone' }],
};

const mockIdentity = { user: phoneCreator };

jest.mock('next/navigation');
jest.mock('next/link');

jest.mock('./api', () => ({
  saveBet: jest.fn(),
}));

jest.mock('./firstBet', () => ({ isOnlyBetBy: jest.fn() }));

// Push off (the default): no first-bet lookup at all.
jest.mock('./pushOptIn', () => ({
  firstBetCheckPossible: jest.fn(() => false),
  checkFirstBet: jest.fn(async () => false),
}));

jest.mock('./creatorAuth', () => ({
  sendPhoneCode: jest.fn(),
  verifyPhoneCode: jest.fn(),
  mountPhoneCheck: jest.fn(() => Promise.resolve()),
  releasePhoneCheck: jest.fn(),
}));

jest.mock('./identity', () => ({
  useIdentity: () => mockIdentity.user,
  creatorName: () => 'Sam',
  rememberName: () => {},
  savedName: () => '',
}));

jest.mock('./share', () => ({
  shareMessage: jest.fn(async () => 'copied'),
}));

jest.mock('../ads/adService', () => ({ preloadInterstitial: jest.fn(async () => {}) }));

beforeEach(() => {
  mockIdentity.user = phoneCreator;
  sendPhoneCode.mockReset();
  verifyPhoneCode.mockReset();
  delete document.documentElement.dataset.arrive;
  navigation.pathname = '/';
  navigation.params = {};
  navigation.push.mockReset();
  navigation.replace.mockReset();
  navigation.back.mockReset();
  // Like the real routers: push/replace write same-document history entries and
  // back pops one (popstate fires asynchronously, as in a browser).
  navigation.push.mockImplementation((url) => window.history.pushState({}, '', url));
  navigation.replace.mockImplementation((url) => window.history.replaceState({}, '', url));
  navigation.back.mockImplementation(() => window.history.back());
  saveBet.mockReset();
  saveBet.mockResolvedValue('abc123');
  firstBetCheckPossible.mockReset();
  firstBetCheckPossible.mockReturnValue(false);
  checkFirstBet.mockReset();
  checkFirstBet.mockResolvedValue(false);
  shareMessage.mockReset();
  shareMessage.mockResolvedValue('copied');
  window.sessionStorage.clear();
});

function renderForm(path) {
  if (path) {
    const type = path.split('/').pop();
    navigation.pathname = path;
    navigation.params = { type };
  } else {
    navigation.pathname = '/new';
    navigation.params = {};
  }
  window.history.replaceState({}, '', navigation.pathname);
  return render(<CreateForm />);
}

async function goToStake(question = 'Who is late') {
  await userEvent.type(screen.getByLabelText(/question/i), question);
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
}

// The sign-in slides share the create header: back, title, then a dark Home icon.
function expectAuthHeaderHome(pane, title) {
  const row = pane.querySelector('.nav-row');
  expect(row.querySelector('h1.nav-title')).toHaveTextContent(title);
  expect(row.querySelector('button.icon-btn')).toHaveAttribute('aria-label', 'Back');
  const home = row.lastElementChild;
  expect(home.tagName).toBe('A');
  expect(home).toHaveClass('nav-home');
  expect(home).not.toHaveClass('wordmark');
  expect(home).toHaveAttribute('aria-label', 'Home');
  expect(home).toHaveAttribute('href', '/');
  expect(home).toHaveTextContent(/^$/);
  expect(home.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(row.textContent).not.toMatch(/friendly/i);
  expect(pane.querySelector('.wordmark')).toBeNull();
}

test('Create preloads the invite ad once, on mount', async () => {
  preloadInterstitial.mockClear();
  const view = renderForm();
  expect(preloadInterstitial.mock.calls).toEqual([['invite']]);
  await userEvent.click(screen.getAllByRole('button')[0]);
  view.rerender(<CreateForm />);
  expect(preloadInterstitial).toHaveBeenCalledTimes(1);
});

test('step 1 is the type picker and back returns home', async () => {
  renderForm();
  const home = screen.getByRole('link', { name: 'Home', exact: true });
  const row = home.closest('.nav-row');
  expect(home).toHaveClass('nav-home');
  expect(home).not.toHaveClass('wordmark');
  expect(home).toHaveAttribute('href', '/');
  expect(home).toHaveTextContent(/^$/);
  expect(home.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(screen.queryByText('Friendly', { exact: false, selector: '.nav-row *' })).not.toBeInTheDocument();
  expect(row).toContainElement(screen.getByRole('button', { name: 'Back' }));
  expect(screen.getByRole('heading', { name: 'New bet' })).toHaveClass('nav-title');
  expect(document.querySelector('.stack .wordmark')).not.toBeInTheDocument();
  expect(document.querySelector('h1.screen-title')).not.toBeInTheDocument();
  expect(screen.queryByText('Pick a type')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: /money line/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /over-under/i })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /prop/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /text friends/i })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(document.querySelector('.create-pane.is-leaving')).toHaveClass('slide-back');
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');
  const homePreview = document.querySelector('[data-step="home"]');
  expect(homePreview).toHaveAttribute('inert');
  expect(homePreview.querySelector('.home-preview-header .header-brand')).toHaveAttribute(
    'href',
    '/',
  );
  expect(homePreview.querySelector('.home-preview-header .header-action')).toHaveAttribute(
    'href',
    '/new',
  );
  expect(homePreview.querySelector('.landing')).toBeInTheDocument();
  expect(navigation.push).not.toHaveBeenCalled();
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
  expect(navigation.push).not.toHaveBeenCalledWith('/bets');
  expect(saveBet).not.toHaveBeenCalled();
});

test('picking a type slides forward into that type’s details', async () => {
  renderForm();
  await userEvent.click(screen.getByRole('button', { name: /over-under/i }));
  expect(navigation.push).toHaveBeenCalledTimes(1);
  expect(navigation.push).toHaveBeenCalledWith('/new#step-2', { scroll: false });
  expect(screen.getByRole('heading', { name: 'Over-Under' })).toBeInTheDocument();
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(screen.getByLabelText(/line/i)).toBeInTheDocument();
  expect(saveBet).not.toHaveBeenCalled();
});

test('money line, over-under, and prop keep their detail fields', () => {
  const { unmount } = renderForm('/new/money-line');
  expect(screen.getByRole('heading', { name: 'Money Line' })).toBeInTheDocument();
  expect(screen.getByLabelText(/question/i)).toHaveAttribute('placeholder', 'Who shows up last?');
  expect(screen.getByLabelText(/option a/i)).toHaveValue('Yes');
  expect(screen.getByLabelText(/option b/i)).toHaveValue('No');
  expect(screen.queryByLabelText(/stake/i)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next' })).toHaveAttribute('aria-disabled', 'true');
  unmount();

  const { unmount: unmountLine } = renderForm('/new/over-under');
  expect(screen.getByLabelText(/line/i)).toHaveAttribute('placeholder', '13.5');
  expect(screen.getByLabelText(/line/i)).toHaveAttribute('type', 'text');
  expect(screen.getByLabelText(/line/i)).not.toHaveAttribute('inputMode');
  expect(screen.getByLabelText(/^over$/i)).toHaveValue('Over');
  expect(screen.getByLabelText(/^under$/i)).toHaveValue('Under');
  unmountLine();

  renderForm('/new/prop');
  expect(screen.getByLabelText(/option 1/i)).toHaveAttribute('placeholder', 'Maya');
  expect(screen.getByLabelText(/option 2/i)).toHaveAttribute('placeholder', 'Sam');
  expect(screen.getByRole('button', { name: /add option/i })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /remove option/i })).not.toBeInTheDocument();
});

test('a prop shows Add option until it has ten options', async () => {
  renderForm('/new/prop');
  const addOption = () => screen.queryByRole('button', { name: /add option/i });
  for (let count = 2; count < 10; count += 1) {
    expect(screen.getAllByLabelText(/^option \d+$/i)).toHaveLength(count);
    expect(addOption()).toBeInTheDocument();
    await userEvent.click(addOption());
  }
  expect(screen.getAllByLabelText(/^option \d+$/i)).toHaveLength(10);
  expect(screen.getByLabelText(/^option 10$/i)).toBeInTheDocument();
  expect(addOption()).not.toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /remove option/i })).toHaveLength(10);

  await userEvent.click(screen.getByRole('button', { name: 'Remove option 10' }));
  expect(screen.getAllByLabelText(/^option \d+$/i)).toHaveLength(9);
  expect(addOption()).toBeInTheDocument();
});

test('an early Next shows the draft error and blocks an incomplete prop or line', async () => {
  const { unmount } = renderForm('/new/money-line');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Add a question.');
  expect(saveBet).not.toHaveBeenCalled();
  unmount();

  const { unmount: unmountLine } = renderForm('/new/over-under');
  await userEvent.type(screen.getByLabelText(/question/i), 'Rolls');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Add a line.');
  unmountLine();

  renderForm('/new/prop');
  await userEvent.type(screen.getByLabelText(/question/i), 'Who is last');
  await userEvent.type(screen.getByLabelText(/option 1/i), 'Maya');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Add at least two options.');
  await userEvent.click(screen.getByRole('button', { name: /add option/i }));
  expect(screen.getByRole('textbox', { name: /^option 3$/i })).toHaveAttribute('placeholder', 'Sam');
  await userEvent.type(screen.getByRole('textbox', { name: /^option 2$/i }), 'Sam');
  expect(screen.getByRole('button', { name: 'Next' })).not.toHaveAttribute('aria-disabled', 'true');
  await userEvent.click(screen.getByRole('button', { name: /add option/i }));
  expect(screen.getByRole('textbox', { name: /^option 4$/i })).toBeInTheDocument();
  // Four is no longer the cap (PROP_MAX_OPTIONS is 10).
  expect(screen.getByRole('button', { name: /add option/i })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /remove option 4/i }));
  expect(screen.queryByRole('textbox', { name: /^option 4$/i })).not.toBeInTheDocument();
});

test('back from later steps keeps the draft and slides left to right', async () => {
  renderForm('/new/money-line');
  await goToStake('Who is late');
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
  expect(screen.getByText(/skip if it’s just bragging rights/i)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText(/^stake$/i), 'Pizza');
  expect(screen.getByRole('button', { name: 'Text friends' })).toBeEnabled();
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(navigation.back).toHaveBeenCalledTimes(1);
  expect(await screen.findByLabelText(/question/i)).toHaveValue('Who is late');
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');
  expect(navigation.push).not.toHaveBeenCalledWith('/');
  expect(saveBet).not.toHaveBeenCalled();
});

// Opened from home, like the Start a bet link: back from the tally lands there.
function renderFromHome(path) {
  window.history.replaceState({}, '', '/');
  window.history.pushState({}, '', path);
  const type = path.split('/').pop();
  navigation.pathname = path;
  navigation.params = { type };
  return render(<CreateForm />);
}

const popped = () => new Promise((resolve) => {
  window.addEventListener('popstate', resolve, { once: true });
});

const FALLBACK_NOTE = 'friendly.tallyFallback';

// The first popstate after a fallback disarms its late walk guard, so a test
// that leaves one armed hands no stray tally replace to the next test.
function disarmLateWalkGuard() {
  window.history.replaceState({}, '', '/');
  window.dispatchEvent(new PopStateEvent('popstate'));
}

test('stake is the last step for a creator: optional, with closes, and Text friends makes the bet', async () => {
  renderForm('/new/money-line');
  await goToStake('Who is late');
  expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/closes/i), {
    target: { value: '2099-10-02T18:30' },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(saveBet).toHaveBeenCalledWith(null, expect.objectContaining({
    question: 'Who is late',
    closesAt: expect.any(Number),
  }));
  expect(saveBet.mock.calls[0][1].stake || '').toBe('');
});

test('a blocked word in the stake stops the save, with the note on the stake step', async () => {
  saveBet.mockClear();
  renderForm('/new/money-line');
  await goToStake('Who is late');
  await userEvent.type(screen.getByLabelText(/^stake$/i), 'kys');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  expect(saveBet).not.toHaveBeenCalled();
  expect(await screen.findByText('Keep it friendly. Take out the word we don’t allow.')).toBeInTheDocument();
  expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();
});

test('stake suggestions and placeholder name no cash amounts', async () => {
  renderForm('/new/money-line');
  await goToStake('Who is late');
  const chips = within(screen.getByLabelText('Suggested stakes')).getAllByRole('button');
  expect(chips.map((chip) => chip.textContent)).toEqual(['Bragging rights', 'Coffee', 'Lunch', 'Dinner']);
  expect(screen.getByLabelText(/^stake$/i)).toHaveAttribute('placeholder', 'Pizza, coffee, bragging rights');
});

describe('close time', () => {
  // A fixed local "now" (only Date is faked, so userEvent and waitFor still run).
  const NOW = new Date(2026, 10, 29, 12, 0);
  const PAST_MSG = 'Pick a time that hasn\u2019t passed yet.';
  const closesInput = () => screen.getByLabelText(/closes/i);
  const placeholder = () => document.querySelector('[data-step="3"] .closes-placeholder');

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'hrtime'] });
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('empty shows the placeholder, hides the native segments, and has min set to now', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    const input = closesInput();
    expect(input).toHaveAttribute('type', 'datetime-local');
    expect(input).toHaveAttribute('min', '2026-11-29T12:00');
    expect(input).toHaveAttribute('data-empty', 'true');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(placeholder()).toHaveTextContent('No cutoff');
    expect(placeholder()).toHaveAttribute('aria-hidden', 'true');

    fireEvent.change(input, { target: { value: '2026-12-01T18:30' } });
    expect(input).not.toHaveAttribute('data-empty');
    expect(placeholder()).toBeNull();

    fireEvent.change(input, { target: { value: '' } });
    expect(placeholder()).toHaveTextContent('No cutoff');
  });

  test('empty is allowed: Text friends makes the bet with no close time', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBeNull();
    expect(screen.queryByText(PAST_MSG)).not.toBeInTheDocument();
  });

  test('a future time makes the bet with that close time', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-29T12:01' } });
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBe(new Date(2026, 10, 29, 12, 1).getTime());
  });

  test.each([
    ['in the past', '2026-11-28T09:00'],
    ['right now', '2026-11-29T12:00'],
  ])('a time %s blocks Text friends with the line, and an edit clears it', async (_label, value) => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    const input = closesInput();
    fireEvent.change(input, { target: { value } });
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(PAST_MSG);
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', alert.id);
    expect(saveBet).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();

    fireEvent.change(input, { target: { value: '2026-11-30T09:00' } });
    expect(screen.queryByText(PAST_MSG)).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).not.toHaveAttribute('aria-describedby');
  });

  test('time passing while the form is open blocks at submit', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-29T12:05' } });
    jest.setSystemTime(new Date(2026, 10, 29, 12, 6));
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(screen.getByRole('alert')).toHaveTextContent(PAST_MSG);
    expect(saveBet).not.toHaveBeenCalled();
  });

  test('a past time blocks Next to the phone step too', async () => {
    mockIdentity.user = anonCreator;
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-28T09:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('alert')).toHaveTextContent(PAST_MSG);
    expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Phone' })).not.toBeInTheDocument();

    fireEvent.change(closesInput(), { target: { value: '' } });
    expect(screen.queryByText(PAST_MSG)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  });

  const removeButton = () => screen.queryByRole('button', { name: 'Remove close time' });
  const cancelButton = () => screen.queryByRole('button', { name: 'Cancel' });

  test('Remove close time shows only once a time is set', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    expect(removeButton()).not.toBeInTheDocument();
    fireEvent.change(closesInput(), { target: { value: '2026-12-01T18:30' } });
    expect(removeButton()).toBeInTheDocument();
    // Outside the label, so a tap on it never opens the picker again.
    expect(removeButton().closest('label')).toBeNull();
  });

  test('Remove close time empties the field and the bet has no close time', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    const before = closesInput();
    fireEvent.change(before, { target: { value: '2026-12-01T18:30' } });
    await userEvent.click(removeButton());

    // A new input (iOS can keep the old one's value), empty again.
    const input = closesInput();
    expect(input).not.toBe(before);
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('data-empty', 'true');
    expect(input).not.toHaveFocus();
    expect(placeholder()).toHaveTextContent('No cutoff');
    expect(removeButton()).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBeNull();
  });

  test('Remove close time also clears a past time and its error', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-28T09:00' } });
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(screen.getByRole('alert')).toHaveTextContent(PAST_MSG);

    await userEvent.click(removeButton());
    expect(screen.queryByText(PAST_MSG)).not.toBeInTheDocument();
    expect(closesInput()).not.toHaveAttribute('aria-invalid');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBeNull();
  });

  test('opening the empty field and leaving it sets no close time', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.focus(closesInput());
    fireEvent.blur(closesInput());
    // Cancel stays through the grace window (real setTimeout), then goes.
    await waitFor(() => expect(cancelButton()).not.toBeInTheDocument());
    expect(removeButton()).not.toBeInTheDocument();
    expect(placeholder()).toHaveTextContent('No cutoff');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBeNull();
  });

  test('Cancel while picking drops the picked time and the bet has no close time', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    expect(cancelButton()).not.toBeInTheDocument();
    const before = closesInput();
    fireEvent.focus(before);
    expect(cancelButton()).toBeInTheDocument();
    expect(cancelButton().closest('label')).toBeNull();
    // The picker fills in a time (as iOS does) before the creator backs out.
    fireEvent.change(before, { target: { value: '2026-12-01T18:30' } });
    fireEvent.click(cancelButton());

    const input = closesInput();
    expect(input).not.toBe(before);
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('data-empty', 'true');
    expect(placeholder()).toHaveTextContent('No cutoff');
    expect(cancelButton()).not.toBeInTheDocument();
    expect(removeButton()).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBeNull();
  });

  test('Cancel while changing a set time keeps the time from before', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-29T12:01' } });
    fireEvent.focus(closesInput());
    fireEvent.change(closesInput(), { target: { value: '2026-12-05T09:00' } });
    fireEvent.click(cancelButton());
    expect(closesInput()).toHaveValue('2026-11-29T12:01');
    expect(removeButton()).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBe(new Date(2026, 10, 29, 12, 1).getTime());
  });

  // iOS touch: closing the picker blurs the field before the tap's click lands.
  test('Cancel tapped as the picker closes (blur first) keeps the time from before', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-29T12:01' } });
    fireEvent.focus(closesInput());
    fireEvent.change(closesInput(), { target: { value: '2026-12-05T09:00' } });
    fireEvent.blur(closesInput());

    // Still Cancel in that slot, so the click cannot land on Remove.
    expect(cancelButton()).toBeInTheDocument();
    expect(removeButton()).not.toBeInTheDocument();
    fireEvent.click(cancelButton());
    expect(closesInput()).toHaveValue('2026-11-29T12:01');
    expect(cancelButton()).not.toBeInTheDocument();
    expect(removeButton()).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet.mock.calls[0][1].closesAt).toBe(new Date(2026, 10, 29, 12, 1).getTime());
  });

  test('leaving the field without Cancel keeps the new time and Remove returns after the grace window', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    fireEvent.change(closesInput(), { target: { value: '2026-11-29T12:01' } });
    fireEvent.focus(closesInput());
    fireEvent.change(closesInput(), { target: { value: '2026-12-05T09:00' } });
    fireEvent.blur(closesInput());
    expect(removeButton()).not.toBeInTheDocument();

    expect(await screen.findByRole('button', { name: 'Remove close time' }, { timeout: 2000 })).toBeInTheDocument();
    expect(cancelButton()).not.toBeInTheDocument();
    expect(closesInput()).toHaveValue('2026-12-05T09:00');
  });
});

test('Text friends saves once, then replaces Create with the live tally', async () => {
  let finishSave;
  saveBet.mockImplementation(() => new Promise((resolve) => {
    finishSave = resolve;
  }));
  renderFromHome('/new/money-line');
  const before = window.history.length;
  await goToStake('Who is late');
  await userEvent.type(screen.getByLabelText(/^stake$/i), 'a coffee');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));

  const busy = screen.getByRole('button', { name: 'Getting it ready…' });
  expect(busy).toBeDisabled();
  fireEvent.click(busy);
  expect(saveBet).toHaveBeenCalledTimes(1);
  await act(async () => {
    finishSave('abc123');
  });

  await waitFor(() => expect(window.location.pathname).toBe('/b/abc123'));
  expect(navigation.replace).toHaveBeenCalledWith('/b/abc123');
  expect(navigation.push).not.toHaveBeenCalledWith(expect.stringMatching(/^\/t\//), expect.anything());
  expect(navigation.push).not.toHaveBeenCalledWith('/b/abc123');
  expect(saveBet).toHaveBeenCalledTimes(1);
  expect(saveBet).toHaveBeenCalledWith(null, expect.objectContaining({
    type: 'money-line',
    question: 'Who is late',
    stake: 'a coffee',
    createdByName: 'Sam',
  }));
  // Create sends no text itself; the tally offers the one invite.
  expect(shareMessage).not.toHaveBeenCalled();
  expect(window.sessionStorage.getItem('friendly.freshBet')).toBe('abc123');
  // The tally took the details entry Create opened on, so one back is home.
  // Only the spent stake entry is left, ahead of it, as a forward entry.
  expect(window.history.length).toBe(before + 1);
  const back = popped();
  window.history.back();
  await back;
  expect(window.location.pathname).toBe('/');
});

describe('the tally handoff when the walk back never lands', () => {
  const pastFallback = () => new Promise((resolve) => {
    window.setTimeout(resolve, TALLY_HANDOFF_FALLBACK_MS + 100);
  });
  const tallyReplaces = () => navigation.replace.mock.calls.filter(([url]) => url === '/b/abc123');

  afterEach(() => {
    disarmLateWalkGuard();
    jest.restoreAllMocks();
  });

  test('a dropped traversal still opens the tally after the fallback', async () => {
    jest.spyOn(window.history, 'go').mockImplementation(() => {});
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(window.history.go).toHaveBeenCalledWith(-1);
    expect(tallyReplaces()).toHaveLength(0);
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1), {
      timeout: TALLY_HANDOFF_FALLBACK_MS + 1000,
    });
    // The tally took the spent step entry, so nothing is left waiting on it.
    expect(window.location.pathname).toBe('/b/abc123');
  });

  test('a traversal that lands hands off once, and the fallback never adds another', async () => {
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1));
    await act(pastFallback);
    expect(tallyReplaces()).toHaveLength(1);
  });

  test('a popstate that comes after the fallback replaces nothing more', async () => {
    jest.spyOn(window.history, 'go').mockImplementation(() => {});
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1), {
      timeout: TALLY_HANDOFF_FALLBACK_MS + 1000,
    });
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    });
    expect(tallyReplaces()).toHaveLength(1);
  });

  test('leaving Create before the handoff opens no tally later', async () => {
    jest.spyOn(window.history, 'go').mockImplementation(() => {});
    const { unmount } = renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(window.history.go).toHaveBeenCalledWith(-1);
    unmount();
    await act(pastFallback);
    window.dispatchEvent(new PopStateEvent('popstate'));
    await act(() => new Promise((resolve) => window.setTimeout(resolve, 50)));
    expect(tallyReplaces()).toHaveLength(0);
  });

  test('a fallback leaves the note that back from the tally goes home', async () => {
    jest.spyOn(window.history, 'go').mockImplementation(() => {});
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1), {
      timeout: TALLY_HANDOFF_FALLBACK_MS + 1000,
    });
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBe('/new/money-line');
  });

  test('a normal handoff clears an old fallback note', async () => {
    window.sessionStorage.setItem(FALLBACK_NOTE, '/new/money-line');
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1));
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBeNull();
  });
});

describe('a walk back that lands after the fallback', () => {
  const realGo = History.prototype.go;
  const tallyReplaces = () => navigation.replace.mock.calls.filter(([url]) => url === '/b/abc123');
  const settle = () => act(() => new Promise((resolve) => window.setTimeout(resolve, 50)));
  const land = async (url) => {
    window.history.replaceState({}, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
    await settle();
  };

  async function fallBackToTally() {
    jest.spyOn(window.history, 'go').mockImplementation(() => {});
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(tallyReplaces()).toHaveLength(1), {
      timeout: TALLY_HANDOFF_FALLBACK_MS + 1000,
    });
    expect(window.location.pathname).toBe('/b/abc123');
  }

  afterEach(() => {
    disarmLateWalkGuard();
    jest.restoreAllMocks();
  });

  test('a delayed walk back that lands on the entry Create opened on puts the tally there', async () => {
    await fallBackToTally();
    const back = popped();
    realGo.call(window.history, -1);
    await back;
    await waitFor(() => expect(tallyReplaces()).toHaveLength(2));
    expect(window.location.pathname).toBe('/b/abc123');
    expect(window.location.hash).toBe('');
    // Same end state as a normal handoff, so the fallback note is gone.
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBeNull();
    // The tally sits where Create opened, so one back is home.
    const home = popped();
    window.history.back();
    await home;
    expect(window.location.pathname).toBe('/');
  });

  test('a landing on a step entry is the user moving on, so nothing replaces it', async () => {
    await fallBackToTally();
    await land('/new/money-line#step-2');
    expect(tallyReplaces()).toHaveLength(1);
    expect(window.location.hash).toBe('#step-2');
    // The first landing disarmed it: a later hashless landing is left alone.
    await land('/new/money-line');
    expect(tallyReplaces()).toHaveLength(1);
  });

  test('the guard expires after LATE_WALK_GUARD_MS', async () => {
    await fallBackToTally();
    await act(() => new Promise((resolve) => window.setTimeout(resolve, LATE_WALK_GUARD_MS + 100)));
    await land('/new/money-line');
    expect(tallyReplaces()).toHaveLength(1);
    expect(window.location.pathname).toBe('/new/money-line');
  }, LATE_WALK_GUARD_MS + 10000);
});

describe('back from a tally whose handoff fell back', () => {
  function mountOnStep(hash) {
    navigation.pathname = '/new/money-line';
    navigation.params = { type: 'money-line' };
    window.history.replaceState({}, '', `/new/money-line${hash}`);
    return render(<CreateForm />);
  }

  test('a spent step with the note goes home and takes the note', () => {
    window.sessionStorage.setItem(FALLBACK_NOTE, '/new/money-line');
    mountOnStep('#step-2');
    expect(navigation.replace).toHaveBeenCalledWith('/');
    expect(navigation.replace).not.toHaveBeenCalledWith('/new/money-line', { scroll: false });
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBeNull();
  });

  test('without the note, or with one for another Create, it starts over as before', () => {
    const { unmount } = mountOnStep('#step-2');
    expect(navigation.replace).toHaveBeenCalledWith('/new/money-line', { scroll: false });
    expect(navigation.replace).not.toHaveBeenCalledWith('/');
    unmount();

    navigation.replace.mockClear();
    window.sessionStorage.setItem(FALLBACK_NOTE, '/new/prop');
    mountOnStep('#step-3');
    expect(navigation.replace).toHaveBeenCalledWith('/new/money-line', { scroll: false });
    expect(navigation.replace).not.toHaveBeenCalledWith('/');
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBeNull();
  });

  test('a hashless Create ignores the note and leaves it', () => {
    window.sessionStorage.setItem(FALLBACK_NOTE, '/new/money-line');
    mountOnStep('');
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(FALLBACK_NOTE)).toBe('/new/money-line');
  });
});

test('suggested stakes remain editable and are what the bet saves', async () => {
  renderForm('/new/money-line');
  await goToStake('Will Alex break 90?');
  expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Coffee', exact: true }));
  expect(screen.getByLabelText(/^stake$/i)).toHaveValue('Coffee');
  await userEvent.type(screen.getByLabelText(/^stake$/i), ' for the crew');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  await waitFor(() => expect(saveBet).toHaveBeenCalledWith(null, expect.objectContaining({ stake: 'Coffee for the crew' })));
});

test('a failed save stays on the stake step with the error and can try again', async () => {
  saveBet.mockRejectedValueOnce(new Error('offline'));
  renderForm('/new/money-line');
  await goToStake('Who is late');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('offline');
  expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
  expect(navigation.replace).not.toHaveBeenCalledWith('/b/abc123');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(saveBet).toHaveBeenCalledTimes(2);
});

test.each([
  ['Firestore unavailable', { code: 'unavailable', message: 'Connection failed.' }],
  ['offline', { code: 'offline', message: 'You are offline.' }],
  ['timed out', { code: 'timeout', message: 'Couldn’t save this bet. Try again.' }],
])('%s: the generic save line, the text kept, and the same button saves again', async (_name, failure) => {
  saveBet.mockRejectedValueOnce(Object.assign(new Error(failure.message), { code: failure.code }));
  renderForm('/new/money-line');
  await goToStake('Who is late');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t save this bet\. Try again\.$/);
  expect(screen.queryByRole('button', { name: /^(Go Pro|Try again)$/ })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(saveBet).toHaveBeenCalledTimes(2);
  expect(saveBet.mock.calls[1]).toEqual(saveBet.mock.calls[0]);
});

describe('a save the server refuses', () => {
  const coded = (code) => Object.assign(new Error('Couldn’t save this bet. Try again.'), { code });

  test('pro-required: the Pro line, and Go Pro opens the Pro sheet on row 3', async () => {
    saveBet.mockRejectedValueOnce(coded('pro-required'));
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Your Pro ended, so Run it back is locked\.$/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Go Pro' }));
    expect(screen.getByRole('dialog', { name: 'All the bets. None of the\u00A0ads.' })).toBeInTheDocument();
    const highlighted = Array.from(document.querySelectorAll('.pro-benefits li.is-highlighted')).map((li) => li.textContent);
    expect(highlighted).toEqual(['Run it back in one tap']);
    expect(saveBet).toHaveBeenCalledTimes(1);
    expect(navigation.replace).not.toHaveBeenCalledWith('/b/abc123');
  });

  test('not-configured: the check-Pro line, and Try again saves again', async () => {
    saveBet.mockRejectedValueOnce(coded('not-configured'));
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t check Pro right now\. Try again in a bit\.$/);
    expect(screen.queryByRole('button', { name: 'Go Pro' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet).toHaveBeenCalledTimes(2);
    expect(saveBet.mock.calls[1]).toEqual(saveBet.mock.calls[0]);
  });

  test('anything else: the generic line with no extra button', async () => {
    saveBet.mockRejectedValueOnce({ code: 'server' });
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Couldn’t save this bet\. Try again\.$/);
    expect(screen.queryByRole('button', { name: /^(Go Pro|Try again)$/ })).toBeNull();
  });

  test('a draft error after a refused save drops its button', async () => {
    saveBet.mockRejectedValueOnce(coded('not-configured'));
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^stake$/i), 'x');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('the draft survives fast typing and taps', () => {
  const activePane = () => document.querySelector('.create-pane:not(.is-leaving)');
  const activeQuestion = () => activePane().querySelector('#question');
  const landSlide = () => act(() => new Promise((resolve) => setTimeout(resolve, SLIDE_MS + 20)));

  test('Next in the same tick as the last keystrokes carries the whole question', async () => {
    renderForm('/new/money-line');
    // Keystrokes and the Next tap land before React renders in between: Next
    // still sees every character, not the question as of the last render.
    act(() => {
      fireEvent.change(activeQuestion(), { target: { value: 'QA h' } });
      fireEvent.change(activeQuestion(), { target: { value: 'QA h2h 1?' } });
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(saveBet).toHaveBeenCalledTimes(1));
    expect(saveBet.mock.calls[0][1].question).toBe('QA h2h 1?');
  });

  test('Text friends in the same tick as a stake tap saves that stake', async () => {
    renderForm('/new/money-line');
    await goToStake('QA h2h 2?');
    await landSlide();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Coffee', exact: true }));
      fireEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    });
    await waitFor(() => expect(saveBet).toHaveBeenCalledTimes(1));
    expect(saveBet.mock.calls[0][1]).toEqual(expect.objectContaining({ question: 'QA h2h 2?', stake: 'Coffee' }));
  });

  test('typing as the details slide arrives and after it lands keeps every character', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('button', { name: /money line/i }));
    expect(document.querySelector('.create-pane.is-leaving')).toBeInTheDocument();
    const field = activeQuestion();
    fireEvent.change(field, { target: { value: 'QA ' } });
    // The slide lands: the leaving pane goes, the tabs stay hidden, and none
    // of that touches the field or what is in it.
    await landSlide();
    expect(document.querySelector('.create-pane.is-leaving')).toBeNull();
    expect(activeQuestion()).toBe(field);
    expect(field).toHaveValue('QA ');
    await userEvent.type(field, 'long question typed fast?');
    expect(field).toHaveValue('QA long question typed fast?');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(saveBet).toHaveBeenCalledTimes(1));
    expect(saveBet.mock.calls[0][1].question).toBe('QA long question typed fast?');
  });

  test('the arriving step takes no taps until its slide lands', async () => {
    renderForm('/new/money-line');
    expect(activePane()).not.toHaveClass('is-sliding');
    await goToStake('QA h2h 3?');
    // Mid-slide, the spot where Coffee lands still has the pane passing under
    // it: a tap there would pick whichever chip happens to be there.
    expect(activePane()).toHaveClass('is-sliding');
    await landSlide();
    expect(activePane()).not.toHaveClass('is-sliding');
    await userEvent.click(screen.getByRole('button', { name: 'Coffee', exact: true }));
    expect(screen.getByRole('button', { name: 'Coffee', exact: true })).toHaveAttribute('aria-pressed', 'true');
  });

  test('three bets in a row in one session each save their own question and stake', async () => {
    const made = [
      ['QA h2h 1?', 'Coffee'],
      ['QA h2h 2?', 'Coffee'],
      ['QA h2h 3?', 'Coffee'],
      ['QA h2h 4?', ''],
    ];
    for (const [index, [question, stake]] of made.entries()) {
      saveBet.mockResolvedValueOnce(`bet${index}`);
      // Each Create is a fresh page after the last bet's tally.
      const view = renderForm();
      await userEvent.click(screen.getByRole('button', { name: /money line/i }));
      await goToStake(question);
      await landSlide();
      if (stake) await userEvent.click(screen.getByRole('button', { name: stake, exact: true }));
      await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith(`/b/bet${index}`));
      view.unmount();
    }
    expect(saveBet.mock.calls.map(([, fields]) => [fields.question, fields.stake])).toEqual(made);
  });
});

test('phone tabs hide after step 1 and return when the walkthrough is back on pick type', async () => {
  navigation.pathname = '/new';
  navigation.params = {};
  window.history.replaceState({}, '', '/new');
  render(
    <CreateChromeProvider>
      <AppShell>
        <CreateForm />
      </AppShell>
    </CreateChromeProvider>,
  );
  expect(document.querySelector('.app-shell')).toHaveClass('shell-tabs');
  await userEvent.click(screen.getByRole('button', { name: /money line/i }));
  expect(document.querySelector('.app-shell')).toHaveClass('shell-stack');
  await userEvent.click(screen.getByRole('button', { name: 'Back' }));
  await waitFor(() => {
    expect(document.querySelector('.app-shell')).toHaveClass('shell-tabs');
  });
});

test('the Home link in the create nav returns home from every later step', async () => {
  renderForm('/new/prop');

  const homeInNav = () => {
    const link = screen.getByRole('link', { name: 'Home', exact: true });
    expect(link).toHaveClass('nav-home');
    expect(link).not.toHaveClass('wordmark');
    expect(link).toHaveAttribute('href', '/');
    expect(link).toHaveTextContent(/^$/);
    expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(link.closest('.nav-row')).toContainElement(screen.getByRole('button', { name: 'Back' }));
    return link;
  };

  expect(screen.getByRole('heading', { name: 'Prop' })).toHaveClass('nav-title');
  expect(screen.getAllByText('Prop')).toHaveLength(1);
  expect(document.querySelector('.page-intro .eyebrow')).not.toBeInTheDocument();
  homeInNav();

  await userEvent.type(screen.getByLabelText(/question/i), 'Who is last');
  await userEvent.type(screen.getByLabelText(/option 1/i), 'Maya');
  await userEvent.type(screen.getByLabelText(/option 2/i), 'Sam');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
  await userEvent.click(homeInNav());
  expect(document.querySelector('.create-pane.is-leaving')).toHaveClass('slide-back');
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');
  expect(document.querySelector('.create-pane.is-entering .landing')).toBeInTheDocument();
  expect(
    document.querySelector('.create-pane.is-entering .home-preview-header'),
  ).toBeInTheDocument();
  expect(navigation.push).not.toHaveBeenCalledWith('/');
  await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
  expect(navigation.push).not.toHaveBeenCalledWith('/bets');
  expect(saveBet).not.toHaveBeenCalled();
});

test('reduced motion skips the home slide', async () => {
  const previous = window.matchMedia;
  window.matchMedia = jest.fn((query) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  }));
  try {
    renderForm('/new/money-line');
    await userEvent.click(screen.getByRole('link', { name: 'Home', exact: true }));
    expect(navigation.push).toHaveBeenCalledWith('/');
    expect(document.querySelector('.create-pane.is-leaving')).not.toBeInTheDocument();
    expect(saveBet).not.toHaveBeenCalled();
  } finally {
    if (previous) window.matchMedia = previous;
    else delete window.matchMedia;
  }
});

test('a signed-in creator skips the phone and code slides', async () => {
  renderForm('/new/money-line');
  await goToStake('Who is late');
  await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(screen.queryByRole('heading', { name: 'Phone' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send code' })).not.toBeInTheDocument();
  expect(screen.queryByText(AUTH_COPY.textLine)).not.toBeInTheDocument();
  expect(sendPhoneCode).not.toHaveBeenCalled();
});

test('create slides run type, details, stake, phone, code, then the bet opens its tally', async () => {
  mockIdentity.user = {
    uid: 'anon-1',
    isAnonymous: true,
    providerData: [{ providerId: 'anonymous' }],
  };
  let finishSend = () => {};
  let finishVerify = () => {};
  sendPhoneCode.mockImplementation(() => new Promise((resolve) => {
    finishSend = () => resolve('vid-1');
  }));
  verifyPhoneCode.mockImplementation(() => new Promise((resolve) => {
    finishVerify = () => resolve({
      uid: 'anon-1',
      phoneNumber: '+15551234567',
      providerData: [{ providerId: 'phone' }],
    });
  }));

  renderForm();
  expect(document.querySelector('.create-pane')).toHaveAttribute('data-step', '1');
  expect(screen.getByRole('heading', { name: 'New bet' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: /money line/i }));
  expect(screen.getByRole('heading', { name: 'Money Line' })).toBeInTheDocument();
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(document.querySelector('.create-pane.is-entering')).toHaveAttribute('data-step', '2');

  await userEvent.type(screen.getByLabelText(/question/i), 'Who is late');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(document.querySelector('.create-pane.is-entering')).toHaveAttribute('data-step', '3');
  expect(sendPhoneCode).not.toHaveBeenCalled();

  expect(screen.getByText('Step 3 of 5')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  expect(screen.getByText('Step 4 of 5')).toBeInTheDocument();
  expectAuthHeaderHome(document.querySelector('.create-pane[data-step="4"]'), 'Phone');
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(document.querySelector('.create-pane.is-entering')).toHaveAttribute('data-step', '4');
  expect(screen.getByText(AUTH_COPY.textLine)).toBeInTheDocument();
  expect(screen.getByText(AUTH_COPY.bettorLine)).toBeInTheDocument();
  expect(screen.getByText('+1')).toBeInTheDocument();
  expect(screen.getByLabelText(/phone/i)).toHaveAttribute('placeholder', AUTH_COPY.phonePlaceholder);
  const phonePane = document.querySelector('.create-pane[data-step="4"]');
  const slot = phonePane.querySelector('.scroll .person-check .recaptcha-slot');
  expect(slot).not.toBeNull();
  expect(document.querySelector('.create-flow > .recaptcha-slot')).toBeNull();
  expect(phonePane.textContent).not.toContain('555-555-5555');
  expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '5551234567' } });
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
  expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
  expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
  await act(async () => {
    finishSend();
  });

  expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();
  expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
  expect(document.querySelector('.create-pane.is-entering')).toHaveAttribute('data-step', '5');
  expect(screen.getByText(codeSentCopy('+15551234567'))).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Resend' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Change number' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Verify' })).toBeInTheDocument();
  const codePane = document.querySelector('.create-pane[data-step="5"]:not(.is-leaving)');
  expectAuthHeaderHome(codePane, 'Code');
  expect(codePane.querySelector('.person-check')).toBeNull();
  expect(document.querySelector('.create-pane.is-leaving .person-check')).toBeNull();
  // The one check is parked off screen, still rendered, for Resend to reuse.
  expect(slot.isConnected).toBe(true);
  expect(slot.closest('[hidden]')).toBeNull();
  expect(slot.parentElement.style.display).not.toBe('none');
  expect(slot.parentElement).toHaveAttribute('aria-hidden', 'true');

  await userEvent.click(screen.getByRole('button', { name: 'Resend' }));
  expect(sendPhoneCode).toHaveBeenCalledTimes(2);
  expect(sendPhoneCode.mock.calls[1][1]).toBe(slot);
  expect(sendPhoneCode.mock.calls[1][1]).toBe(sendPhoneCode.mock.calls[0][1]);
  await act(async () => {
    finishSend();
  });
  expect(screen.getByRole('heading', { name: 'Code' })).toBeInTheDocument();

  '123456'.split('').forEach((digit, index) => {
    fireEvent.change(screen.getByLabelText(`Digit ${index + 1}`), {
      target: { value: digit },
    });
  });
  expect(screen.getByRole('button', { name: 'Verifying…' })).toBeDisabled();
  expect(screen.queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument();
  await act(async () => {
    finishVerify();
  });

  // Verified: the bet saves on its own and the tally takes Create's place.
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(saveBet).toHaveBeenCalledTimes(1);
  expect(saveBet).toHaveBeenCalledWith(null, expect.objectContaining({
    createdByID: 'anon-1',
    question: 'Who is late',
  }));
  expect(screen.queryByRole('heading', { name: 'Stake' })).not.toBeInTheDocument();
});

const anonCreator = {
  uid: 'anon-1',
  isAnonymous: true,
  providerData: [{ providerId: 'anonymous' }],
};

async function reachPhone() {
  mockIdentity.user = anonCreator;
  renderForm('/new/money-line');
  await goToStake('Who is late');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '5551234567' } });
}

test('an unmapped send failure shows a human line and the raw auth code', async () => {
  const err = new Error(
    'Firebase: The given sign-in provider is disabled for this Firebase project. (auth/operation-not-allowed).',
  );
  err.code = 'auth/operation-not-allowed';
  sendPhoneCode.mockRejectedValue(err);

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveClass('form-error');
  expect(alert).toHaveTextContent('Couldn\u2019t send a code. Try again.');
  expect(alert).not.toHaveTextContent('auth/operation-not-allowed');
  expect(alert).not.toHaveTextContent('Firebase');
  expect(alert).not.toHaveTextContent('sign-in provider');
  const code = screen.getByText('auth/operation-not-allowed');
  expect(code).toHaveClass('muted');
  expect(code).toHaveClass('phone-error-code');
  expect(code).not.toHaveClass('form-error');
  expect(code.textContent).toBe('auth/operation-not-allowed');
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Code' })).not.toBeInTheDocument();
});

test('a billing-not-enabled send shows the setup sentence and only that code', async () => {
  const err = new Error('Firebase: Billing account not configured. (auth/billing-not-enabled).');
  err.code = 'auth/billing-not-enabled';
  sendPhoneCode.mockRejectedValue(err);

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveClass('form-error');
  expect(alert.textContent).toBe('Texting isn\u2019t set up yet.');
  expect(alert).not.toHaveTextContent('auth/billing-not-enabled');
  expect(alert).not.toHaveTextContent('Firebase');
  expect(alert).not.toHaveTextContent('Billing account');
  const codes = document.querySelectorAll('.phone-error-code');
  expect(codes).toHaveLength(1);
  expect(codes[0]).toHaveClass('muted');
  expect(codes[0]).not.toHaveClass('form-error');
  expect(codes[0].textContent).toBe('auth/billing-not-enabled');
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Code' })).not.toBeInTheDocument();
});

test('a too-many-requests send failure says to wait hours and leaves Send code enabled', async () => {
  sendPhoneCode.mockRejectedValue({ code: 'auth/too-many-requests' });

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Too many tries. Try again in a few hours.');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send code' })).not.toBeDisabled());
});

test('a native plugin send failure shows the generic line, the code and the raw detail', async () => {
  const detail = 'The operation couldn’t be completed. (FirebaseAuthenticationPlugin.RuntimeError error 1.)';
  sendPhoneCode.mockRejectedValue({ code: 'auth/native-plugin-error-1', detail });

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toBe('Couldn’t send a code. Try again.');
  const code = document.querySelector('.phone-error-code');
  expect(code).toHaveClass('muted');
  expect(code.textContent).toBe('auth/native-plugin-error-1');
  const line = document.querySelector('.phone-error-detail');
  expect(line).toHaveClass('muted');
  expect(line).not.toHaveClass('form-error');
  expect(line.textContent).toBe(detail);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send code' })).not.toBeDisabled());
});

test('a mapped send failure shows no detail line', async () => {
  sendPhoneCode.mockRejectedValue({ code: 'auth/too-many-requests', detail: 'blocked' });

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  await screen.findByRole('alert');
  expect(document.querySelector('.phone-error-detail')).not.toBeInTheDocument();
});

test('a network send failure still says you are offline', async () => {
  const err = new Error('Firebase: Error (auth/network-request-failed).');
  err.code = 'auth/network-request-failed';
  sendPhoneCode.mockRejectedValue(err);

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('You\u2019re offline. Try again.');
  expect(alert).not.toHaveTextContent('auth/network-request-failed');
  expect(screen.queryByText('auth/network-request-failed')).not.toBeInTheDocument();
  expect(document.querySelector('.phone-error-code')).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
});

test('an unmapped verify failure shows the verify line and the raw auth code', async () => {
  sendPhoneCode.mockResolvedValue('vid-1');
  const err = new Error('Firebase: Error (auth/missing-client-identifier).');
  err.code = 'auth/missing-client-identifier';
  verifyPhoneCode.mockRejectedValue(err);

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
  expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();

  '123456'.split('').forEach((digit, index) => {
    fireEvent.change(screen.getByLabelText(`Digit ${index + 1}`), {
      target: { value: digit },
    });
  });

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Couldn\u2019t verify that code. Try again.');
  expect(alert).not.toHaveTextContent('auth/missing-client-identifier');
  expect(alert).not.toHaveTextContent('Firebase');
  const code = screen.getByText('auth/missing-client-identifier');
  expect(code).toHaveClass('muted');
  expect(code.textContent).toBe('auth/missing-client-identifier');
  expect(screen.getByRole('heading', { name: 'Code' })).toBeInTheDocument();
});

async function reachCode() {
  sendPhoneCode.mockResolvedValue('vid-1');
  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
  expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();
}

function codeDigits() {
  return [1, 2, 3, 4, 5, 6].map((n) => screen.getByLabelText(`Digit ${n}`).value).join('');
}

test('an autofilled code in box 1 verifies once and a Verify tap does not confirm it again', async () => {
  let finishVerify = () => {};
  verifyPhoneCode.mockImplementation(() => new Promise((resolve) => {
    finishVerify = () => resolve({ uid: 'anon-1', providerData: [{ providerId: 'phone' }] });
  }));
  await reachCode();

  fireEvent.change(screen.getByLabelText('Digit 1'), { target: { value: '123456' } });
  expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
  expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
  fireEvent.click(screen.getByRole('button', { name: 'Verifying…' }));
  expect(verifyPhoneCode).toHaveBeenCalledTimes(1);

  await act(async () => {
    finishVerify();
  });
  await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
});

test.each(['123456123456', '123456 '])(
  'a doubled autofill %p in box 1 fills 123456 and verifies once',
  async (value) => {
    verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
    await reachCode();

    fireEvent.change(screen.getByLabelText('Digit 1'), { target: { value } });
    expect(codeDigits()).toBe('123456');
    expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
    expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
  },
);

describe('the code boxes', () => {
  const cell = (n) => screen.getByLabelText(`Digit ${n}`);
  const linked = { uid: 'anon-1', providerData: [{ providerId: 'phone' }] };

  function noMatch() {
    const err = new Error('Firebase: Error (auth/invalid-verification-code).');
    err.code = 'auth/invalid-verification-code';
    return err;
  }

  test('fast typing that lands before a re-render fills every box in order', async () => {
    verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
    await reachCode();

    act(() => {
      '123456'.split('').forEach((digit, index) => {
        fireEvent.change(cell(index + 1), { target: { value: digit } });
      });
    });
    expect(codeDigits()).toBe('123456');
    expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
    expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
  });

  test('keys that land before the parent re-renders build on each other', () => {
    const onOtp = jest.fn();
    render(<CodeBody e164="+15550100000" otp={['', '', '', '', '', '']} onOtp={onOtp} busy={null} />);
    '123456'.split('').forEach((digit, index) => {
      fireEvent.change(cell(index + 1), { target: { value: digit } });
    });
    expect(onOtp.mock.calls.map(([next]) => next.join(''))).toEqual(['1', '12', '123', '1234', '12345', '123456']);
    expect(onOtp).toHaveBeenLastCalledWith(['1', '2', '3', '4', '5', '6'], '123456');
  });

  test('typing moves focus along, one box at a time', async () => {
    await reachCode();
    await userEvent.click(cell(1));
    await userEvent.keyboard('1234');
    expect(codeDigits()).toBe('1234');
    expect(cell(5)).toHaveFocus();
    expect(verifyPhoneCode).not.toHaveBeenCalled();
  });

  test('typing into a filled box replaces its digit, wherever the caret was', async () => {
    await reachCode();
    act(() => {
      '1234'.split('').forEach((digit, index) => {
        fireEvent.change(cell(index + 1), { target: { value: digit } });
      });
    });

    // The caret before the 4 (seen on iPhone): the value reads "54".
    fireEvent.change(cell(4), { target: { value: '54', selectionStart: 1, selectionEnd: 1 } });
    expect(codeDigits()).toBe('1235');
    expect(cell(5)).toHaveValue('');
    expect(cell(5)).toHaveFocus();

    // The caret after it: "37" in box 3 still means 7.
    fireEvent.change(cell(3), { target: { value: '37', selectionStart: 2, selectionEnd: 2 } });
    expect(codeDigits()).toBe('1275');

    // A tap selects the digit, so the next key replaces it.
    await userEvent.click(cell(2));
    expect(cell(2).selectionStart).toBe(0);
    expect(cell(2).selectionEnd).toBe(1);
    await userEvent.keyboard('9');
    expect(codeDigits()).toBe('1975');
    expect(cell(3)).toHaveFocus();
    expect(verifyPhoneCode).not.toHaveBeenCalled();
  });

  test.each(['123 456', '123-456', ' 1 2 3 4 5 6 '])(
    'a pasted code %p in a middle box fills from box 1',
    async (text) => {
      verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
      await reachCode();
      fireEvent.change(cell(1), { target: { value: '9' } });

      fireEvent.paste(cell(4), { clipboardData: { getData: () => text } });
      expect(codeDigits()).toBe('123456');
      expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
      expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
    },
  );

  test('a short paste fills from the box it lands in', async () => {
    await reachCode();
    fireEvent.paste(cell(3), { clipboardData: { getData: () => '7-8' } });
    expect([1, 2, 3, 4, 5, 6].map((n) => cell(n).value)).toEqual(['', '', '7', '8', '', '']);
    expect(cell(5)).toHaveFocus();
  });

  test('an autofilled code in box 1 replaces a digit already there', async () => {
    verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
    await reachCode();
    fireEvent.change(cell(1), { target: { value: '9' } });

    fireEvent.change(cell(1), { target: { value: '9123456' } });
    expect(codeDigits()).toBe('123456');
    expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
  });

  test('an autofill that replaces the box text fills from box 1', async () => {
    verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
    await reachCode();
    fireEvent.change(cell(1), { target: { value: '5' } });

    fireEvent.input(cell(1), { target: { value: '654325' }, inputType: 'insertReplacementText' });
    expect(codeDigits()).toBe('654325');
    expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '654325');
  });

  test('Backspace takes off the last digit wherever focus is, then the one before it', async () => {
    await reachCode();
    await userEvent.click(cell(1));
    await userEvent.keyboard('1234');
    await userEvent.click(cell(2));

    await userEvent.keyboard('{Backspace}');
    expect([1, 2, 3, 4].map((n) => cell(n).value)).toEqual(['1', '2', '3', '']);
    expect(cell(4)).toHaveFocus();

    await userEvent.keyboard('{Backspace}');
    expect([1, 2, 3, 4].map((n) => cell(n).value)).toEqual(['1', '2', '', '']);
    expect(cell(3)).toHaveFocus();

    await userEvent.keyboard('5');
    expect([1, 2, 3, 4].map((n) => cell(n).value)).toEqual(['1', '2', '5', '']);
    expect(cell(4)).toHaveFocus();
  });

  test('after fixing box 3 mid-code, repeated Backspace clears right to left and skips no box', async () => {
    await reachCode();
    await userEvent.click(cell(1));
    await userEvent.keyboard('12345');
    await userEvent.click(cell(3));
    await userEvent.keyboard('9');
    expect(codeDigits()).toBe('12945');
    expect(cell(4)).toHaveFocus();

    const steps = [];
    for (let press = 0; press < 5; press += 1) {
      await userEvent.keyboard('{Backspace}');
      steps.push(codeDigits());
    }
    expect(steps).toEqual(['1294', '129', '12', '1', '']);
    expect(cell(1)).toHaveFocus();
    // Nothing left to clear: focus stays on box 1.
    await userEvent.keyboard('{Backspace}');
    expect(codeDigits()).toBe('');
    expect(cell(1)).toHaveFocus();
    expect(verifyPhoneCode).not.toHaveBeenCalled();
  });

  test('a pasted code in box 1 fills every box and verifies once', async () => {
    verifyPhoneCode.mockImplementation(() => new Promise(() => {}));
    await reachCode();
    fireEvent.paste(cell(1), { clipboardData: { getData: () => '123456' } });
    expect(codeDigits()).toBe('123456');
    expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
    expect(verifyPhoneCode).toHaveBeenCalledWith('vid-1', '123456');
  });

  describe('on their own', () => {
    function Boxes({ onOtp = () => {} }) {
      const [otp, setOtp] = useState(['', '', '', '', '', '']);
      return (
        <CodeBody
          e164="+15550100000"
          otp={otp}
          onOtp={(next, completed) => {
            setOtp(next);
            onOtp(next, completed);
          }}
          busy={null}
        />
      );
    }
    const digits = () => [1, 2, 3, 4, 5, 6].map((n) => cell(n).value).join('');
    const type = (text) => act(() => {
      text.split('').forEach((digit, index) => {
        fireEvent.change(cell(index + 1), { target: { value: digit } });
      });
    });
    const deleteBack = (node, cancelable = true) => {
      const event = new Event('beforeinput', { bubbles: true, cancelable });
      Object.defineProperty(event, 'inputType', { value: 'deleteContentBackward' });
      act(() => {
        node.dispatchEvent(event);
      });
      return event;
    };

    test.each([1, 4])('a whole code pasted in box %i fills from box 1, and Backspace clears it right to left', async (box) => {
      const onOtp = jest.fn();
      render(<Boxes onOtp={onOtp} />);
      type('9');
      fireEvent.paste(cell(box), { clipboardData: { getData: () => '123 456' } });
      expect(digits()).toBe('123456');
      expect(onOtp).toHaveBeenLastCalledWith(['1', '2', '3', '4', '5', '6'], '123456');
      await userEvent.click(cell(2));
      const steps = [];
      for (let press = 0; press < 6; press += 1) {
        await userEvent.keyboard('{Backspace}');
        steps.push(digits());
      }
      expect(steps).toEqual(['12345', '1234', '123', '12', '1', '']);
    });

    test.each([
      ['after', '5123456'],
      ['before', '1234565'],
    ])('an autofill that lands %s the old digit (7 digits) gives the 6-digit code', (_where, value) => {
      const onOtp = jest.fn();
      render(<Boxes onOtp={onOtp} />);
      type('5');
      fireEvent.input(cell(1), { target: { value }, inputType: 'insertReplacementText' });
      expect(digits()).toBe('123456');
      expect(onOtp).toHaveBeenLastCalledWith(['1', '2', '3', '4', '5', '6'], '123456');
    });

    test('a 7-digit autofill in a middle box still gives the code from box 1', () => {
      const onOtp = jest.fn();
      render(<Boxes onOtp={onOtp} />);
      type('127');
      fireEvent.input(cell(3), { target: { value: '7654321' }, inputType: 'insertReplacementText' });
      expect(digits()).toBe('654321');
      expect(onOtp).toHaveBeenLastCalledWith(['6', '5', '4', '3', '2', '1'], '654321');
    });

    test('more digits than boxes with no old digit to drop keep the first 6', () => {
      render(<Boxes />);
      fireEvent.paste(cell(1), { clipboardData: { getData: () => '1234567' } });
      expect(digits()).toBe('123456');
    });

    test('an Android Backspace sent as Unidentified still clears from an empty box', () => {
      render(<Boxes />);
      type('1234');
      act(() => cell(5).focus());
      // keyCode 229: onKeyDown can't tell it's Backspace.
      fireEvent.keyDown(cell(5), { key: 'Unidentified', keyCode: 229 });
      expect(digits()).toBe('1234');
      const event = deleteBack(cell(5));
      expect(event.defaultPrevented).toBe(true);
      expect(digits()).toBe('123');
      expect(cell(4)).toHaveFocus();
      deleteBack(cell(4));
      expect(digits()).toBe('12');
      expect(cell(3)).toHaveFocus();
    });

    test('a beforeinput that can\'t be stopped clears once: by itself in an empty box, through the change in a filled one', () => {
      render(<Boxes />);
      type('12');
      deleteBack(cell(3), false);
      expect(digits()).toBe('1');
      deleteBack(cell(1), false);
      expect(digits()).toBe('1');
      fireEvent.change(cell(1), { target: { value: '' } });
      expect(digits()).toBe('');
    });
  });

  test('after a wrong code, focus comes back and a fixed or retyped code verifies', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      verifyPhoneCode.mockRejectedValueOnce(noMatch()).mockRejectedValueOnce(noMatch());
      verifyPhoneCode.mockResolvedValue(linked);
      await reachCode();

      await userEvent.click(cell(1));
      await userEvent.keyboard('123556');
      expect(await screen.findByRole('alert')).toHaveTextContent('That code doesn’t match.');
      expect(verifyPhoneCode).toHaveBeenLastCalledWith('vid-1', '123556');
      expect(cell(6)).toBeEnabled();
      expect(cell(6)).toHaveFocus();

      // The same code again still gets a try.
      await userEvent.keyboard('{Backspace}');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await userEvent.keyboard('6');
      await screen.findByRole('alert');
      expect(verifyPhoneCode).toHaveBeenCalledTimes(2);
      expect(verifyPhoneCode).toHaveBeenLastCalledWith('vid-1', '123556');
      expect(cell(6)).toHaveFocus();

      // Tapping the wrong box and typing over it fixes it.
      await userEvent.click(cell(4));
      await userEvent.keyboard('4');
      expect(verifyPhoneCode).toHaveBeenCalledTimes(3);
      expect(verifyPhoneCode).toHaveBeenLastCalledWith('vid-1', '123456');
      await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    } finally {
      console.warn.mockRestore();
    }
  });

  test('a failed Resend puts the button back right away with the error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await reachCode();
      let fail = () => {};
      sendPhoneCode.mockImplementation(() => new Promise((resolve, reject) => {
        fail = reject;
      }));
      await userEvent.click(screen.getByRole('button', { name: 'Resend' }));
      expect(screen.getByRole('button', { name: AUTH_COPY.sending })).toBeDisabled();

      const err = new Error('Firebase: Error (auth/captcha-check-failed).');
      err.code = 'auth/captcha-check-failed';
      await act(async () => {
        fail(err);
      });
      const resend = screen.getByRole('button', { name: 'Resend' });
      expect(resend).toBeEnabled();
      expect(screen.queryByRole('button', { name: AUTH_COPY.sending })).not.toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t confirm you’re a person. Try again.');
      expect(screen.getByRole('heading', { name: 'Code' })).toBeInTheDocument();
      expect(cell(1)).toBeEnabled();

      sendPhoneCode.mockResolvedValue('vid-2');
      await userEvent.click(resend);
      expect(sendPhoneCode).toHaveBeenCalledTimes(3);
      expect(await screen.findByRole('button', { name: 'Resend' })).toBeEnabled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe('useCreatorPhone verify', () => {
  const linked = { uid: 'anon-1', providerData: [{ providerId: 'phone' }] };

  async function sentHook() {
    sendPhoneCode.mockResolvedValue('vid-1');
    const hook = renderHook(() => useCreatorPhone());
    act(() => hook.result.current.onNational('5551234567'));
    await act(async () => {
      await hook.result.current.send();
    });
    return hook;
  }

  function expiredError() {
    const err = new Error('Firebase: Error (auth/code-expired).');
    err.code = 'auth/code-expired';
    return err;
  }

  test('a Verify tap after success returns the user without confirming again', async () => {
    verifyPhoneCode.mockResolvedValue(linked);
    const { result } = await sentHook();
    // Held from before the success, so its verifiedUser closure is stale.
    const { verify } = result.current;

    await act(async () => {
      await verify('123456');
    });
    let again;
    await act(async () => {
      again = await verify('123456');
    });

    expect(again).toBe(linked);
    expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
    expect(result.current.verifiedUser).toBe(linked);
  });

  test('a late error after a success is not shown', async () => {
    verifyPhoneCode.mockResolvedValue(linked);
    const { result } = await sentHook();
    await act(async () => {
      await result.current.verify('123456');
    });

    verifyPhoneCode.mockRejectedValue(expiredError());
    act(() => result.current.onOtp(['6', '5', '4', '3', '2', '1'], '654321'));
    await act(async () => {
      await result.current.verify('654321');
    });

    expect(verifyPhoneCode).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBe('');
    expect(result.current.errorCode).toBe('');
    expect(result.current.verifiedUser).toBe(linked);
  });

  test('an error from a code that Resend replaced mid-flight is not shown', async () => {
    let failVerify = () => {};
    verifyPhoneCode.mockImplementation(() => new Promise((resolve, reject) => {
      failVerify = reject;
    }));
    const { result } = await sentHook();
    let first;
    act(() => {
      first = result.current.verify('123456');
    });

    sendPhoneCode.mockResolvedValue('vid-2');
    await act(async () => {
      await result.current.send();
    });
    await act(async () => {
      failVerify(expiredError());
      await first;
    });

    expect(result.current.error).toBe('');
    expect(result.current.busy).toBe(null);

    verifyPhoneCode.mockResolvedValue(linked);
    await act(async () => {
      await result.current.verify('654321');
    });
    expect(verifyPhoneCode).toHaveBeenLastCalledWith('vid-2', '654321');
  });

  test('the failure diagnostic logs only the auth code and message', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      verifyPhoneCode.mockRejectedValue(expiredError());
      const { result } = await sentHook();
      await act(async () => {
        await result.current.verify('123456');
      });

      const quota = new Error('Firebase: Error (auth/quota-exceeded).');
      quota.code = 'auth/quota-exceeded';
      sendPhoneCode.mockRejectedValue(quota);
      await act(async () => {
        await result.current.send();
      });

      expect(warn.mock.calls).toEqual([
        ['[phone-auth] verify failed', 'auth/code-expired', 'Firebase: Error (auth/code-expired).'],
        ['[phone-auth] send failed', 'auth/quota-exceeded', 'Firebase: Error (auth/quota-exceeded).'],
      ]);
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toContain('5551234567');
      expect(logged).not.toContain('123456');
      expect(logged).not.toContain('vid-1');
    } finally {
      warn.mockRestore();
    }
  });
});

test('a failed person check stays on the phone step with the check still there', async () => {
  const err = new Error(
    'Firebase: The reCAPTCHA response token provided is either invalid, expired, already used or the domain associated with it does not match. (auth/captcha-check-failed).',
  );
  err.code = 'auth/captcha-check-failed';
  sendPhoneCode.mockRejectedValue(err);

  await reachPhone();
  const phone = screen.getByLabelText(/phone/i);
  expect(phone).toHaveAttribute('placeholder', '(555) 555-0100');
  expect(phone.getAttribute('placeholder')).not.toContain('555-555-5555');
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Couldn\u2019t confirm you\u2019re a person. Try again.');
  expect(alert).not.toHaveTextContent('reCAPTCHA');
  expect(alert).not.toHaveTextContent('Firebase');
  expect(screen.queryByText('auth/captcha-check-failed')).not.toBeInTheDocument();
  const pane = document.querySelector('.create-pane[data-step="4"]');
  expect(pane.querySelector('.person-check .recaptcha-slot')).not.toBeNull();
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Code' })).not.toBeInTheDocument();
});

test('a closed person check quietly puts the send button back', async () => {
  const err = new Error('The person check was closed.');
  err.code = PERSON_CHECK_CANCELLED;
  sendPhoneCode.mockRejectedValue(err);

  await reachPhone();
  await userEvent.click(screen.getByRole('button', { name: 'Send code' }));

  const button = await screen.findByRole('button', { name: 'Send code' });
  expect(button).toBeEnabled();
  expect(button).not.toHaveAttribute('aria-disabled');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(document.querySelector('.phone-error-code')).not.toBeInTheDocument();
  expect(screen.queryByText(PERSON_CHECK_CANCELLED)).not.toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Phone' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Code' })).not.toBeInTheDocument();

  await userEvent.click(button);
  await screen.findByRole('button', { name: 'Send code' });
  expect(sendPhoneCode).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('send after a check does not reload or show the person sentence', async () => {
  let release;
  sendPhoneCode.mockImplementation(() => new Promise((resolve) => {
    release = () => resolve('vid-solved');
  }));
  await reachPhone();
  const href = window.location.href;
  const button = screen.getByRole('button', { name: 'Send code' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(sendPhoneCode).toHaveBeenCalledTimes(1);
  const submit = new Event('submit', { bubbles: true, cancelable: true });
  document.dispatchEvent(submit);
  expect(submit.defaultPrevented).toBe(true);
  expect(window.location.href).toBe(href);
  expect(screen.queryByText(/Couldn\u2019t confirm you\u2019re a person/)).not.toBeInTheDocument();
  await act(async () => {
    release();
  });
  expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();
  expect(screen.queryByText(/Couldn\u2019t confirm you\u2019re a person/)).not.toBeInTheDocument();
  // Only the code step's own history entry changed the URL.
  expect(window.location.href).toBe(href.replace('#step-4', '#step-5'));
});

test('the person check slot is in the phone step and is not clipped shut', () => {
  const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
  const start = css.indexOf('.recaptcha-slot {');
  const block = css.slice(start, css.indexOf('}', start));
  expect(start).toBeGreaterThan(-1);
  expect(block).not.toContain('clip');
  expect(block).not.toContain('1px');
  expect(block).not.toContain('hidden');
  expect(css).toContain('.person-check');
  expect(css).toContain('overflow: visible');
  const entering = css.slice(css.indexOf('@keyframes create-in-forward'));
  const enteringEnd = entering.indexOf('@keyframes create-out-forward');
  expect(entering.slice(0, enteringEnd)).toContain('transform: none');
  expect(entering.slice(0, enteringEnd)).not.toContain('translateX(0)');
});

test('the create header Home icon is dark ink, not the green CTA accent', () => {
  const css = fs.readFileSync(path.join(__dirname, 'phone.css'), 'utf8');
  const blocks = [...css.matchAll(/(^|\n)\.nav-home \{([^}]*)\}/g)].map((m) => m[2]);
  expect(blocks.length).toBeGreaterThan(0);
  const colors = blocks.flatMap((block) =>
    [...block.matchAll(/(?:^|[;\s])color:\s*([^;]+);/g)].map((m) => m[1].trim()),
  );
  expect(colors).toEqual(['var(--ink)']);
  expect(blocks.join('\n')).not.toContain('--accent');
  expect(css).toMatch(/\n\s*--ink: #203b2e;/);
});

test('an unknown create route leaves the walkthrough', () => {
  navigation.pathname = '/new/nope';
  navigation.params = { type: 'nope' };
  render(<CreateForm />);
  expect(navigation.replace).toHaveBeenCalledWith('/new');
});

describe('create steps are history entries', () => {
  const activeStep = () => document.querySelector('.create-pane:not(.is-leaving)').dataset.step;

  test('forward steps push one entry each and the first step adds none', async () => {
    const before = window.history.length;
    renderForm();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(window.history.length).toBe(before);

    await userEvent.click(screen.getByRole('button', { name: /money line/i }));
    expect(window.location.hash).toBe('#step-2');
    await goToStake('Who is late');
    expect(window.location.hash).toBe('#step-3');
    expect(navigation.push.mock.calls).toEqual([
      ['/new#step-2', { scroll: false }],
      ['/new#step-3', { scroll: false }],
    ]);
    expect(window.history.length).toBe(before + 2);
  });

  test('making the bet walks back past every step entry and replaces the first with the tally', async () => {
    window.history.replaceState({}, '', '/bets');
    window.history.pushState({}, '', '/new');
    const before = window.history.length;
    navigation.pathname = '/new';
    navigation.params = {};
    render(<CreateForm />);
    await userEvent.click(screen.getByRole('button', { name: /money line/i }));
    await goToStake('Who is late');
    expect(window.location.hash).toBe('#step-3');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));

    await waitFor(() => expect(window.location.pathname).toBe('/b/abc123'));
    expect(window.location.hash).toBe('');
    expect(navigation.replace.mock.calls).toEqual([['/b/abc123']]);
    // The walk back is not a slide: Create never shows a step on its way out.
    expect(activeStep()).toBe('3');
    // Back from the tally (iOS swipe, Android back, browser back) is My bets.
    const back = popped();
    window.history.back();
    await back;
    expect(window.location.pathname).toBe('/bets');
    expect(window.history.length).toBe(before + 2);
    expect(saveBet).toHaveBeenCalledTimes(1);
  });

  test('a swipe back slides back a step, keeps the draft, and forward returns', async () => {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.type(screen.getByLabelText(/^stake$/i), 'Pizza');

    act(() => window.history.back());
    expect(await screen.findByRole('heading', { name: 'Money Line' })).toBeInTheDocument();
    expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');
    expect(screen.getByLabelText(/question/i)).toHaveValue('Who is late');
    expect(navigation.back).not.toHaveBeenCalled();

    act(() => window.history.forward());
    expect(await screen.findByRole('heading', { name: 'Stake' })).toBeInTheDocument();
    expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-forward');
    expect(screen.getByLabelText(/^stake$/i)).toHaveValue('Pizza');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Stake' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^stake$/i)).toHaveValue('Pizza');
    expect(saveBet).not.toHaveBeenCalled();
  });

  test('on-screen back is a history back while a create entry is behind', async () => {
    renderForm();
    await userEvent.click(screen.getByRole('button', { name: /prop/i }));
    expect(activeStep()).toBe('2');

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(activeStep()).toBe('1'));
    expect(window.location.hash).toBe('');
    expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');

    // Back on the first step leaves Create for home, exactly as before.
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(navigation.back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith('/'));
  });

  test('a deep link has nothing behind it, so back steps in place to pick type', async () => {
    const before = window.history.length;
    renderForm('/new/over-under');
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(activeStep()).toBe('1');
    expect(document.querySelector('.create-pane.is-entering')).toHaveClass('slide-back');
    expect(navigation.back).not.toHaveBeenCalled();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(window.history.length).toBe(before);

    await userEvent.click(screen.getByRole('button', { name: /money line/i }));
    expect(window.location.pathname + window.location.hash).toBe('/new/over-under#step-2');
    act(() => window.history.back());
    await waitFor(() => expect(activeStep()).toBe('1'));
  });

  test('a swipe off the first step leaves Create without touching it', async () => {
    window.history.replaceState({}, '', '/');
    window.history.pushState({}, '', '/new');
    navigation.pathname = '/new';
    navigation.params = {};
    render(<CreateForm />);
    act(() => window.history.back());
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(activeStep()).toBe('1');
    expect(document.querySelector('.create-pane.is-leaving')).toBeNull();
    expect(navigation.push).not.toHaveBeenCalled();
  });

  test('a refresh on a step hash starts over on the first step and drops the hash', () => {
    navigation.pathname = '/new';
    navigation.params = {};
    window.history.replaceState({}, '', '/new#step-3');
    render(<CreateForm />);
    expect(activeStep()).toBe('1');
    expect(navigation.replace).toHaveBeenCalledWith('/new', { scroll: false });
    expect(window.location.hash).toBe('');
    expect(navigation.push).not.toHaveBeenCalled();
  });

  test('after phone sign-in the bet saves once and back from the tally skips every create step', async () => {
    sendPhoneCode.mockResolvedValue('vid-1');
    verifyPhoneCode.mockResolvedValue({
      uid: 'anon-1',
      phoneNumber: '+15551234567',
      providerData: [{ providerId: 'phone' }],
    });
    mockIdentity.user = anonCreator;
    renderFromHome('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '5551234567' } });
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();
    expect(window.location.hash).toBe('#step-5');

    // Change number is the same history back as a swipe.
    await userEvent.click(screen.getByRole('button', { name: 'Change number' }));
    expect(navigation.back).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('heading', { name: 'Phone' })).toBeInTheDocument();
    act(() => window.history.forward());
    expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();

    '123456'.split('').forEach((digit, index) => {
      fireEvent.change(screen.getByLabelText(`Digit ${index + 1}`), { target: { value: digit } });
    });
    await waitFor(() => expect(window.location.pathname).toBe('/b/abc123'));
    expect(navigation.replace).toHaveBeenCalledWith('/b/abc123');
    expect(saveBet).toHaveBeenCalledTimes(1);

    const back = popped();
    window.history.back();
    await back;
    expect(window.location.pathname).toBe('/');
    expect(saveBet).toHaveBeenCalledTimes(1);
  });

  test('a failed save after sign-in waits on the stake slide to try again', async () => {
    sendPhoneCode.mockResolvedValue('vid-1');
    verifyPhoneCode.mockResolvedValue({
      uid: 'anon-1',
      phoneNumber: '+15551234567',
      providerData: [{ providerId: 'phone' }],
    });
    saveBet.mockRejectedValueOnce(new Error('offline'));
    await reachPhone();
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('heading', { name: 'Code' })).toBeInTheDocument();
    '123456'.split('').forEach((digit, index) => {
      fireEvent.change(screen.getByLabelText(`Digit ${index + 1}`), { target: { value: digit } });
    });
    expect(await screen.findByRole('heading', { name: 'Stake' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('offline');
    expect(window.location.hash).toBe('#step-3');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
    expect(saveBet).toHaveBeenCalledTimes(2);
  });

  test('with reduced motion a swipe still moves the step', async () => {
    const previous = window.matchMedia;
    window.matchMedia = jest.fn((query) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    }));
    try {
      renderForm('/new/money-line');
      await goToStake('Who is late');
      act(() => window.history.back());
      expect(await screen.findByRole('heading', { name: 'Money Line' })).toBeInTheDocument();
      expect(screen.getByLabelText(/question/i)).toHaveValue('Who is late');
    } finally {
      if (previous) window.matchMedia = previous;
      else delete window.matchMedia;
    }
  });
});

describe('the first-bet note for the push opt-in', () => {
  async function send() {
    renderForm('/new/money-line');
    await goToStake('Who is late');
    await userEvent.click(screen.getByRole('button', { name: 'Text friends' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/b/abc123'));
  }

  test('push off: no lookup, and the tally gets the plain fresh-bet note as today', async () => {
    await send();
    expect(checkFirstBet).not.toHaveBeenCalled();
    expect(isOnlyBetBy).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('friendly.freshBet')).toBe('abc123');
    expect(window.sessionStorage.getItem('friendly.freshBetFirst')).toBeNull();
  });

  test('push on and the creator\u2019s first bet: the tally is told', async () => {
    firstBetCheckPossible.mockReturnValue(true);
    checkFirstBet.mockResolvedValue(true);
    await send();
    expect(checkFirstBet).toHaveBeenCalledWith(isOnlyBetBy, 'user-1', 'abc123');
    expect(window.sessionStorage.getItem('friendly.freshBet')).toBe('abc123');
    expect(window.sessionStorage.getItem('friendly.freshBetFirst')).toBe('abc123');
  });

  test('push on, a later bet (or a failed lookup): only the fresh-bet note', async () => {
    firstBetCheckPossible.mockReturnValue(true);
    window.sessionStorage.setItem('friendly.freshBetFirst', 'old111');
    await send();
    expect(checkFirstBet).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem('friendly.freshBet')).toBe('abc123');
    expect(window.sessionStorage.getItem('friendly.freshBetFirst')).toBeNull();
  });
});
