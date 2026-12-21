import { act, render, screen } from '@testing-library/react';
import { AdMob } from '@capacitor-community/admob';
import {
  PRIVACY_OPTIONS_KEY,
  __resetPrivacyOptionsForTests,
  setConsentChangeHandler,
  notePrivacyOptions,
  privacyOptionsRequired,
  showPrivacyOptions,
  usePrivacyOptionsRequired,
  watchPrivacyOptions,
} from './privacyOptions';

jest.mock('@capacitor-community/admob', () => ({
  AdMob: {
    showPrivacyOptionsForm: jest.fn(async () => {}),
    requestConsentInfo: jest.fn(async () => ({ canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' })),
  },
}));
jest.mock('./adLog', () => ({ adLog: jest.fn(), errText: (err) => String(err?.message || err) }));

beforeEach(() => __resetPrivacyOptionsForTests());

function Probe() {
  return <p>{usePrivacyOptionsRequired() ? 'required' : 'not required'}</p>;
}

test('only REQUIRED turns the entry point on; watchers hear each change once', () => {
  const onChange = jest.fn();
  watchPrivacyOptions(onChange);
  notePrivacyOptions('UNKNOWN');
  expect(privacyOptionsRequired()).toBe(false);
  notePrivacyOptions('REQUIRED');
  notePrivacyOptions('REQUIRED');
  expect(privacyOptionsRequired()).toBe(true);
  notePrivacyOptions('NOT_REQUIRED');
  expect(privacyOptionsRequired()).toBe(false);
  notePrivacyOptions(undefined);
  expect(privacyOptionsRequired()).toBe(false);
  expect(onChange.mock.calls).toEqual([[true], [false]]);
  expect(localStorage.getItem(PRIVACY_OPTIONS_KEY)).toBe('NOT_REQUIRED');
});

test('the hook follows the status live', () => {
  render(<Probe />);
  expect(screen.getByText('not required')).toBeInTheDocument();
  act(() => notePrivacyOptions('REQUIRED'));
  expect(screen.getByText('required')).toBeInTheDocument();
});

test('showPrivacyOptions opens Google’s form, reads the answer again, and never throws', async () => {
  const handler = jest.fn();
  setConsentChangeHandler(handler);
  AdMob.requestConsentInfo
    .mockResolvedValueOnce({ canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' })
    .mockResolvedValueOnce({ canRequestAds: false, privacyOptionsRequirementStatus: 'REQUIRED' });
  await showPrivacyOptions();
  expect(AdMob.showPrivacyOptionsForm).toHaveBeenCalledTimes(1);
  expect(handler).toHaveBeenCalledWith(false);
  // A failed read after the form stops ads too.
  handler.mockClear();
  AdMob.requestConsentInfo
    .mockResolvedValueOnce({ canRequestAds: true, privacyOptionsRequirementStatus: 'REQUIRED' })
    .mockRejectedValueOnce(new Error('offline'));
  await showPrivacyOptions();
  expect(handler).toHaveBeenCalledWith(false);
  expect(privacyOptionsRequired()).toBe(true);
  AdMob.showPrivacyOptionsForm.mockRejectedValueOnce(new Error('no form'));
  await expect(showPrivacyOptions()).resolves.toBeUndefined();
  setConsentChangeHandler(null);
});

test('a second tap while the form is up opens no second form', async () => {
  AdMob.showPrivacyOptionsForm.mockClear();
  let close;
  AdMob.showPrivacyOptionsForm.mockImplementationOnce(() => new Promise((resolve) => { close = resolve; }));
  const first = showPrivacyOptions();
  const second = showPrivacyOptions();
  expect(second).toBe(first);
  while (!close) await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(showPrivacyOptions()).toBe(first);
  close();
  await first;
  expect(AdMob.showPrivacyOptionsForm).toHaveBeenCalledTimes(1);
});

test('the last status is kept on the device for the next launch', () => {
  localStorage.setItem(PRIVACY_OPTIONS_KEY, 'REQUIRED');
  jest.isolateModules(() => {
    expect(jest.requireActual('./privacyOptions').privacyOptionsRequired()).toBe(true);
  });
});
