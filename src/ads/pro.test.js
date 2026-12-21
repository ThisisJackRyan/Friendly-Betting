import { __resetProForTests, isPro, noteProKnown, proPlanForLog, setProEntitlement, whenProKnown } from './pro';
import { usingTestIds } from './config';
import { restoreAdIds, useSampleAdIds } from './testing/sampleAdIds';

// Written for Google's sample IDs (test-ID behavior); the shipped iOS IDs are real.
useSampleAdIds();
afterAll(restoreAdIds);

beforeEach(() => __resetProForTests());
afterEach(() => jest.useRealTimers());

test('proPlanForLog returns only the plan string, or none', () => {
  expect(proPlanForLog()).toBe('none');
  setProEntitlement({ plan: 'founder', founderNumber: 7, uid: 'u123', source: 'grant', since: 1 });
  expect(proPlanForLog()).toBe('founder');
  setProEntitlement({ plan: 'pro', source: 'stripe', expiresAt: null });
  expect(proPlanForLog()).toBe('pro');
  setProEntitlement({ uid: 'u123' });
  expect(proPlanForLog()).toBe('none');
  setProEntitlement({ plan: { nested: 'x' } });
  expect(proPlanForLog()).toBe('none');
});

test('whenProKnown resolves true once known, false when the wait runs out', async () => {
  jest.useFakeTimers();
  const timedOut = whenProKnown(100);
  jest.advanceTimersByTime(100);
  await expect(timedOut).resolves.toBe(false);
  const known = whenProKnown(100);
  noteProKnown();
  await expect(known).resolves.toBe(true);
});

test('isPro still reports Pro and founder while ads use test IDs', () => {
  expect(usingTestIds()).toBe(true);
  setProEntitlement({ plan: 'founder', founderNumber: 7, source: 'grant' });
  expect(isPro()).toBe(true);
  setProEntitlement({ plan: 'pro', source: 'stripe', expiresAt: null });
  expect(isPro()).toBe(true);
});
