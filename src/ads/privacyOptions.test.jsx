import { act, render, screen } from '@testing-library/react';
import { AdMob } from '@capacitor-community/admob';
import {
  __resetPrivacyOptionsForTests,
  notePrivacyOptions,
  privacyOptionsRequired,
  showPrivacyOptions,
  usePrivacyOptionsRequired,
  watchPrivacyOptions,
} from './privacyOptions';

jest.mock('@capacitor-community/admob', () => ({ AdMob: { showPrivacyOptionsForm: jest.fn(async () => {}) } }));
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
  expect(onChange.mock.calls).toEqual([[true], [false]]);
});

test('the hook follows the status live', () => {
  render(<Probe />);
  expect(screen.getByText('not required')).toBeInTheDocument();
  act(() => notePrivacyOptions('REQUIRED'));
  expect(screen.getByText('required')).toBeInTheDocument();
});

test('showPrivacyOptions opens Google’s form and never throws', async () => {
  await showPrivacyOptions();
  expect(AdMob.showPrivacyOptionsForm).toHaveBeenCalledTimes(1);
  AdMob.showPrivacyOptionsForm.mockRejectedValueOnce(new Error('no form'));
  await expect(showPrivacyOptions()).resolves.toBeUndefined();
});
