import {
  acceptPushOptIn,
  readPushSettings,
  resetPushOptInForTests,
  setPushOn,
  shouldOfferPushOptIn,
  unregisterBeforeSignOut,
} from './pushOptIn';

// Its own file: here Preferences and FirebaseMessaging behave like real
// Capacitor plugins, Proxies that answer every property with a plugin call,
// `then` included. A call to a method the native side does not have never
// calls its arguments back, so code that awaits a plugin itself hangs.
jest.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
}));

function mockPluginProxy(name, methods) {
  return new Proxy({}, {
    get(_, prop) {
      if (prop === '$$typeof') return undefined;
      if (prop in methods) return methods[prop];
      return () => Promise.reject(new Error(`"${name}.${String(prop)}()" is not implemented on ios`));
    },
  });
}

jest.mock('@capacitor/preferences', () => {
  const store = new Map();
  return {
    store,
    Preferences: mockPluginProxy('Preferences', {
      get: async ({ key }) => ({ value: store.has(key) ? store.get(key) : null }),
      set: async ({ key, value }) => {
        store.set(key, value);
      },
    }),
  };
});
jest.mock('@capacitor-firebase/messaging', () => {
  // The OS permission: 'prompt' until requestPermissions grants it.
  const permission = { receive: 'prompt' };
  return {
    permission,
    FirebaseMessaging: mockPluginProxy('FirebaseMessaging', {
      checkPermissions: async () => ({ receive: permission.receive }),
      requestPermissions: async () => {
        permission.receive = 'granted';
        return { receive: 'granted' };
      },
    }),
  };
});
jest.mock('./pushTokens', () => ({
  pushAvailable: () => true,
  firebaseUser: async () => ({ uid: 'creator-1', getIdToken: async () => 'token' }),
  registerPushToken: jest.fn(async () => ({ ok: true })),
  unregisterPushToken: jest.fn(async () => ({ ok: true })),
}));

const pushTokens = jest.requireMock('./pushTokens');
const prefs = jest.requireMock('@capacitor/preferences');
const messaging = jest.requireMock('@capacitor-firebase/messaging');
const UID = 'creator-1';

beforeEach(() => {
  resetPushOptInForTests();
  prefs.store.clear();
  messaging.permission.receive = 'prompt';
  pushTokens.registerPushToken.mockClear();
  pushTokens.unregisterPushToken.mockClear();
});

test('the opt-in check finishes with Capacitor-style plugin proxies', async () => {
  await expect(shouldOfferPushOptIn({ firstBet: true })).resolves.toBe(true);
}, 2000);

test('the permission prompt answers and registers with Capacitor-style plugin proxies', async () => {
  await expect(acceptPushOptIn()).resolves.toBe('granted');
  expect(pushTokens.registerPushToken).toHaveBeenCalled();
  await expect(readPushSettings(UID)).resolves.toEqual({ permission: 'granted', on: true });
}, 2000);

test('the Notifications row toggle answers with Capacitor-style plugin proxies', async () => {
  await expect(setPushOn(UID, false)).resolves.toEqual({ permission: 'prompt', on: false });
}, 2000);

test('log out unregisters with Capacitor-style plugin proxies', async () => {
  await expect(setPushOn(UID, true)).resolves.toEqual({ permission: 'granted', on: true });
  await expect(unregisterBeforeSignOut(500)).resolves.toBeUndefined();
  expect(pushTokens.unregisterPushToken).toHaveBeenCalled();
}, 2000);
