import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ResultActions, { MORE_LABEL } from './ResultActions';
import { shareMessage } from './share';
import { shareImage } from './imageShare';
import { renderWinnerCard } from './winnerCardImage';
import { buildSettlement } from './settlement';
import { isNativeApp } from '../platform/runtime';
import { saveBet } from './api';
import { Share } from '@capacitor/share';
import { Filesystem } from '@capacitor/filesystem';

jest.mock('next/navigation');
jest.mock('next/link');
jest.mock('./api', () => ({ saveBet: jest.fn() }));
jest.mock('./identity', () => ({ creatorName: () => 'Jack' }));
// openShareSheet stays real: shareImage's text fallback uses it.
jest.mock('./share', () => ({ ...jest.requireActual('./share'), shareMessage: jest.fn(async () => 'shared') }));
// canShareImageFiles stays real; the native tests run shareImage for real too.
jest.mock('./imageShare', () => ({ ...jest.requireActual('./imageShare'), shareImage: jest.fn(async () => 'shared') }));
jest.mock('../platform/runtime', () => ({ ...jest.requireActual('../platform/runtime'), isNativeApp: jest.fn(() => false) }));
jest.mock('@capacitor/share', () => ({ Share: { share: jest.fn() } }));
jest.mock('@capacitor/filesystem', () => ({ Directory: { Cache: 'CACHE' }, Filesystem: { writeFile: jest.fn() } }));
const realShareImage = jest.requireActual('./imageShare').shareImage;

const OPTIONS = [{ id: 'a', label: 'Chiefs -3' }, { id: 'b', label: 'Bills +3' }];
const open = {
  id: 'abc123', code: 'abc123', schemaVersion: 2, question: 'Chiefs cover -3?', stake: '$20',
  createdByID: 'jack', status: 'open', options: OPTIONS,
  votes: [{ voterId: 'maya', name: 'Maya', optionId: 'a' }, { voterId: 'zed', name: 'Zed', optionId: 'b' }],
};
const settledBet = { ...open, status: 'closed', winnerId: 'a', settledAt: 1, settlement: buildSettlement(open, 'a') };
const png = new Blob(['png'], { type: 'image/png' });
const withText = { text: expect.stringMatching(/^Bet settled:\nChiefs cover -3\?\n\nWinning pick:\nChiefs -3\n/) };

beforeEach(() => {
  shareMessage.mockClear();
  shareImage.mockReset();
  shareImage.mockResolvedValue('shared');
  renderWinnerCard.mockReset();
  renderWinnerCard.mockResolvedValue(png);
  isNativeApp.mockReturnValue(false);
});
afterEach(() => {
  delete navigator.share;
  delete navigator.canShare;
  delete window.requestIdleCallback;
  delete window.cancelIdleCallback;
  jest.useRealTimers();
});

const imageButton = () => screen.getByRole('button', { name: 'Share as image' });
const buttons = () => screen.getAllByRole('button').map((node) => node.textContent);
const JACK = { uid: 'jack', displayName: 'Jack', providerData: [{ providerId: 'phone' }] };
const moreButton = () => screen.getByRole('button', { name: MORE_LABEL });
const sheet = () => screen.queryByRole('dialog', { name: MORE_LABEL });
async function tapMore(row) {
  await userEvent.click(moreButton());
  await userEvent.click(within(sheet()).getByRole('button', { name: row }));
}

describe('More', () => {
  test('the creator gets two buttons; the rest is in the sheet', async () => {
    render(<ResultActions bet={settledBet} code="abc123" user={JACK} />);
    expect(buttons()).toEqual(['Share the result', 'More']);
    expect(moreButton()).toHaveAttribute('aria-haspopup', 'dialog');
    await userEvent.click(moreButton());
    expect(within(sheet()).getAllByRole('button').map((node) => node.textContent)).toEqual(['Share as image', 'Run it back', 'Cancel']);
    expect(within(sheet()).queryByRole('link')).not.toBeInTheDocument();
    await userEvent.click(within(sheet()).getByRole('button', { name: 'Cancel' }));
    expect(sheet()).not.toBeInTheDocument();
    expect(moreButton()).toHaveFocus();
  });

  test('a voter who lost gets Share as image and Start a bet in it, and no Run it back', async () => {
    render(<ResultActions bet={settledBet} code="abc123" voterId="zed" startBet />);
    expect(buttons()).toEqual(['Share the result', 'More']);
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    await userEvent.click(moreButton());
    expect(within(sheet()).getAllByRole('button').map((node) => node.textContent)).toEqual(['Share as image', 'Cancel']);
    expect(within(sheet()).getByRole('link', { name: 'Start a bet' })).toHaveAttribute('href', '/new');
  });

  test('Share as image closes the sheet; More waits, then takes focus back with the note under it', async () => {
    let finish;
    shareImage.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<ResultActions bet={settledBet} code="abc123" user={JACK} />);
    await tapMore('Share as image');
    expect(sheet()).not.toBeInTheDocument();
    expect(shareImage).toHaveBeenCalledWith(png, withText);
    expect(screen.getByRole('button', { name: 'Getting it ready…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Share the result' })).toBeDisabled();
    await act(async () => finish('shared'));
    expect(moreButton()).toBeEnabled();
    expect(moreButton()).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('The group chat gets the final word.');
  });

  test('a Run it back that fails says so under the buttons, and More is live again', async () => {
    saveBet.mockRejectedValueOnce({});
    render(<ResultActions bet={settledBet} code="abc123" user={JACK} />);
    await tapMore('Run it back');
    expect(sheet()).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t save this bet. Try again.');
    expect(moreButton()).toBeEnabled();
    expect(moreButton()).toHaveFocus();
  });
});

test('a settled bet offers Share as image as the outlined button under Share the result, and draws the card once idle', async () => {
  let idle;
  window.requestIdleCallback = jest.fn((work) => { idle = work; return 7; });
  window.cancelIdleCallback = jest.fn();
  const { unmount } = render(<ResultActions bet={settledBet} code="abc123" />);
  expect(buttons()).toEqual(['Share the result', 'Share as image']);
  expect(imageButton()).toHaveClass('secondary', 'press');
  expect(imageButton()).not.toHaveAttribute('aria-haspopup');
  expect(renderWinnerCard).not.toHaveBeenCalled();
  await act(async () => idle());
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
  expect(renderWinnerCard).toHaveBeenCalledWith(settledBet, null);
  unmount();
  expect(window.cancelIdleCallback).toHaveBeenCalledWith(7);
});

test('the card is drawn for the viewer, and one drawn for another viewer is never shared', async () => {
  let idle;
  window.requestIdleCallback = jest.fn((work) => { idle = work; return 7; });
  window.cancelIdleCallback = jest.fn();
  const forMaya = new Blob(['maya'], { type: 'image/png' });
  const forZed = new Blob(['zed'], { type: 'image/png' });
  renderWinnerCard.mockImplementation(async (_bet, viewerId) => (viewerId === 'maya' ? forMaya : forZed));
  const { rerender } = render(<ResultActions bet={settledBet} code="abc123" voterId="maya" />);
  await act(async () => idle());
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
  expect(renderWinnerCard).toHaveBeenLastCalledWith(settledBet, 'maya');
  // Same card text for both (neither is the creator), but a fresh card.
  rerender(<ResultActions bet={settledBet} code="abc123" voterId="zed" />);
  await userEvent.click(imageButton());
  expect(renderWinnerCard).toHaveBeenCalledTimes(2);
  expect(renderWinnerCard).toHaveBeenLastCalledWith(settledBet, 'zed');
  expect(shareImage).toHaveBeenCalledWith(forZed, withText);
  rerender(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(renderWinnerCard).toHaveBeenLastCalledWith(settledBet, null);
});

test('without requestIdleCallback the card is drawn shortly after, and tapping shares that one', async () => {
  jest.useFakeTimers();
  render(<ResultActions bet={settledBet} code="abc123" />);
  expect(renderWinnerCard).not.toHaveBeenCalled();
  await act(async () => jest.advanceTimersByTime(200));
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
  await userEvent.click(imageButton());
  expect(shareImage).toHaveBeenCalledWith(png, withText);
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
});

test('a tap before the card is drawn draws it then, and only once', async () => {
  window.requestIdleCallback = jest.fn(() => 1);
  window.cancelIdleCallback = jest.fn();
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
  expect(shareImage).toHaveBeenCalledWith(png, withText);
  const [[idle]] = window.requestIdleCallback.mock.calls;
  idle();
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
});

test.each([
  ['open', open],
  ['called off', { ...settledBet, calledOff: true }],
  ['called off by status', { ...settledBet, status: 'called-off' }],
])('%s: no Share as image, and no card drawn', (_label, bet) => {
  render(<ResultActions bet={bet} code="abc123" />);
  expect(screen.getByRole('button', { name: 'Share the result' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share as image' })).not.toBeInTheDocument();
  expect(renderWinnerCard).not.toHaveBeenCalled();
});

test('tapping it shares the drawn PNG', async () => {
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(shareImage).toHaveBeenCalledWith(png, withText);
  expect(renderWinnerCard).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('status')).toHaveTextContent('The group chat gets the final word.');
  expect(shareMessage).not.toHaveBeenCalled();
});

test.each([
  ['aborted', 'All good. The result’s here when you’re ready.'],
  ['downloaded', 'Image saved. Drop it in the group chat.'],
  ['failed', 'Couldn’t make the image. Share the result instead.'],
])('%s shows its note', async (outcome, note) => {
  shareImage.mockResolvedValue(outcome);
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(screen.getByRole('status')).toHaveTextContent(note);
});

test('a card that could not be drawn hands nothing on, and ends in the failed note', async () => {
  renderWinnerCard.mockRejectedValue(new Error('no canvas'));
  shareImage.mockImplementation(async (blob) => (blob ? 'shared' : 'failed'));
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(shareImage).toHaveBeenCalledWith(null, withText);
  expect(screen.getByRole('status')).toHaveTextContent('Couldn’t make the image. Share the result instead.');
  expect(imageButton()).toBeEnabled();
});

test('a share that throws never reaches the screen as an error', async () => {
  shareImage.mockRejectedValue(new Error('boom'));
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(screen.getByRole('status')).toHaveTextContent('Couldn’t make the image. Share the result instead.');
  expect(imageButton()).toBeEnabled();
});

test('while the image is on its way both buttons wait', async () => {
  let finish;
  shareImage.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(imageButton());
  expect(screen.getByRole('button', { name: 'Getting it ready…' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Share the result' })).toBeDisabled();
  await act(async () => finish('shared'));
  expect(imageButton()).toBeEnabled();
});

test('Share the result still sends the text', async () => {
  render(<ResultActions bet={settledBet} code="abc123" />);
  await userEvent.click(screen.getByRole('button', { name: 'Share the result' }));
  expect(shareMessage).toHaveBeenCalledWith(expect.stringMatching(/^Bet settled:\nChiefs cover -3\?\n\nWinning pick:\nChiefs -3\n/));
  expect(shareImage).not.toHaveBeenCalled();
});

describe('in the app', () => {
  const CACHE_URI = 'file:///data/user/0/com.friendlybetting.app/cache/friendly-result.png';
  beforeEach(() => {
    isNativeApp.mockReturnValue(true);
    shareImage.mockImplementation(realShareImage);
    Share.share.mockReset();
    Share.share.mockResolvedValue({});
    Filesystem.writeFile.mockReset();
    Filesystem.writeFile.mockResolvedValue({ uri: CACHE_URI });
  });

  test.each([
    ['takes a PNG file', () => { navigator.canShare = jest.fn(() => true); navigator.share = jest.fn(async () => {}); }],
    ['refuses a PNG file', () => { navigator.canShare = jest.fn(() => false); navigator.share = jest.fn(); }],
    ['has no share sheet at all (the Android web view)', () => {}],
    ['throws from canShare', () => { navigator.canShare = jest.fn(() => { throw new TypeError('bad'); }); navigator.share = jest.fn(); }],
  ])('a web view that %s: Share as image shares the PNG from the cache folder through the native sheet', async (_label, setUp) => {
    setUp();
    render(<ResultActions bet={settledBet} code="abc123" />);
    await userEvent.click(imageButton());
    await screen.findByRole('status');
    expect(Filesystem.writeFile).toHaveBeenCalledWith({ path: 'friendly-result.png', data: btoa('png'), directory: 'CACHE' });
    expect(Share.share).toHaveBeenCalledWith({ title: 'Friendly Bets', files: [CACHE_URI], dialogTitle: 'Share as image' });
    expect(navigator.share || jest.fn()).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('The group chat gets the final word.');
  });

  test('the native sheet closed is aborted', async () => {
    Share.share.mockRejectedValue(new Error('Share canceled'));
    render(<ResultActions bet={settledBet} code="abc123" />);
    await userEvent.click(imageButton());
    await screen.findByRole('status');
    expect(Share.share).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toHaveTextContent('All good. The result’s here when you’re ready.');
  });

  test('a native image share that fails sends the result text instead', async () => {
    Share.share.mockRejectedValueOnce(new Error('No Activity found'));
    render(<ResultActions bet={settledBet} code="abc123" />);
    await userEvent.click(imageButton());
    await screen.findByRole('status');
    expect(Share.share).toHaveBeenCalledTimes(2);
    expect(Share.share.mock.calls[1][0]).toEqual({
      title: 'Friendly Bets', text: expect.stringMatching(/^Bet settled:\nChiefs cover -3\?\n\nWinning pick:\nChiefs -3\n/), dialogTitle: 'Text the crew',
    });
    expect(shareMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('The group chat gets the final word.');
  });

  test('only when the text share fails too does it say so', async () => {
    Share.share.mockRejectedValue(new Error('No Activity found'));
    render(<ResultActions bet={settledBet} code="abc123" />);
    await userEvent.click(imageButton());
    expect(await screen.findByRole('status')).toHaveTextContent('Couldn’t make the image. Share the result instead.');
    expect(imageButton()).toBeEnabled();
  });
});

describe('on the web, unchanged', () => {
  beforeEach(() => {
    shareImage.mockImplementation(realShareImage);
    URL.createObjectURL = jest.fn(() => 'blob:card');
    URL.revokeObjectURL = jest.fn();
  });

  test('shares the PNG file where the browser can', async () => {
    navigator.canShare = jest.fn(() => true);
    navigator.share = jest.fn(async () => {});
    render(<ResultActions bet={settledBet} code="abc123" />);
    await userEvent.click(imageButton());
    expect(navigator.share.mock.calls[0][0].files[0].name).toBe('friendly-result.png');
    expect(screen.getByRole('status')).toHaveTextContent('The group chat gets the final word.');
  });

  test('downloads the PNG where it cannot share files, or has no canShare at all', async () => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      navigator.canShare = jest.fn(() => false);
      navigator.share = jest.fn();
      render(<ResultActions bet={settledBet} code="abc123" />);
      await userEvent.click(imageButton());
      expect(navigator.share).not.toHaveBeenCalled();
      expect(screen.getByRole('status')).toHaveTextContent('Image saved. Drop it in the group chat.');
      delete navigator.canShare;
      await userEvent.click(imageButton());
      expect(click).toHaveBeenCalledTimes(2);
      expect(URL.createObjectURL).toHaveBeenCalledWith(png);
    } finally {
      click.mockRestore();
    }
  });
});
