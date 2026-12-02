import { Capacitor } from '@capacitor/core';
import { adLog, errText } from './adLog';

jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: jest.fn(() => false) },
}));

let info;
beforeEach(() => {
  info = jest.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test('logs with the [ads] prefix in the native app', () => {
  Capacitor.isNativePlatform.mockReturnValue(true);
  adLog('gate invite: show-attempt');
  expect(info).toHaveBeenCalledWith('[ads] gate invite: show-attempt');
});

test('is silent on the web', () => {
  Capacitor.isNativePlatform.mockReturnValue(false);
  adLog('gate invite: show-attempt');
  expect(info).not.toHaveBeenCalled();
});

test('never throws', () => {
  Capacitor.isNativePlatform.mockImplementation(() => { throw new Error('no bridge'); });
  expect(() => adLog('x')).not.toThrow();
  Capacitor.isNativePlatform.mockReturnValue(true);
  info.mockImplementation(() => { throw new Error('no console'); });
  expect(() => adLog('x')).not.toThrow();
});

test('errText keeps only a short message', () => {
  expect(errText(new Error('no fill'))).toBe('no fill');
  expect(errText(undefined)).toBe('unknown');
  expect(errText({ message: 'x'.repeat(300) })).toBe(`${'x'.repeat(120)}...`);
});
