/**
 * Rules for the creator's Stop voting and close-time edits on the tally: both
 * are saveBet writes of only `closesAt`. Run with `npm run test:rules` (needs
 * the emulator; excluded from `npm test`).
 */
const fs = require('fs');
const path = require('path');
const {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} = require('@firebase/rules-unit-testing');
const { setLogLevel } = require('firebase/firestore');
const firebase = require('firebase/compat/app');
require('firebase/compat/firestore');

const { FieldValue, Timestamp } = firebase.firestore;
const PROJECT_ID = 'demo-friendly-betting';
const HOUR = 60 * 60 * 1000;

let testEnv;

// The rules only check that a phone claim exists, so a placeholder will do.
const PHONE = { phone_number: 'creator-phone-claim', firebase: { sign_in_provider: 'phone' } };
const OTHER_PHONE = { phone_number: 'other-phone-claim', firebase: { sign_in_provider: 'phone' } };
const ANON = { firebase: { sign_in_provider: 'anonymous' } };

const openBet = {
  schemaVersion: 2,
  code: 'open',
  type: 'money-line',
  question: 'Who is late',
  stake: 'a coffee',
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  createdByID: 'creator-1',
  createdByName: 'Maya',
  status: 'open',
  winnerId: null,
  closesAt: null,
  votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a', at: 1 }],
  createdAt: 1,
};

const settlement = { version: 1, optionId: 'a', winners: [], recipients: [] };

const settleFields = () => ({
  status: 'closed',
  winnerId: 'a',
  settlement,
  settledAt: FieldValue.serverTimestamp(),
});

const callOff = () => ({ status: 'closed', calledOff: true, settledAt: FieldValue.serverTimestamp() });

function creator() {
  return testEnv.authenticatedContext('creator-1', PHONE).firestore();
}
function otherPhone() {
  return testEnv.authenticatedContext('creator-9', OTHER_PHONE).firestore();
}
function anon(uid = 'anon-1') {
  return testEnv.authenticatedContext(uid, ANON).firestore();
}
function guest() {
  return testEnv.unauthenticatedContext().firestore();
}

async function seed(docs) {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await Promise.all(Object.entries(docs).map(([docPath, data]) => db.doc(docPath).set(data)));
  });
}

async function read(docPath) {
  let data;
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    data = (await ctx.firestore().doc(docPath).get()).data();
  });
  return data;
}

beforeAll(async () => {
  setLogLevel('error');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8'),
    },
  });
});

afterAll(async () => {
  await testEnv.cleanup();
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await seed({
    'bets/open': openBet,
    'bets/timed': { ...openBet, code: 'timed', closesAt: Date.now() + 24 * HOUR },
    'bets/stopped': { ...openBet, code: 'stopped', closesAt: Date.now() - HOUR },
    'bets/settled': {
      ...openBet,
      code: 'settled',
      status: 'closed',
      winnerId: 'a',
      settlement,
      settledAt: Timestamp.fromMillis(Date.now() - 60 * 1000),
    },
    'bets/off': { ...openBet, code: 'off', status: 'closed', calledOff: true, settledAt: Timestamp.now() },
    'bets/off-status': { ...openBet, code: 'off-status', status: 'called-off' },
  });
});

describe('stop voting', () => {
  test('the creator sets closesAt to now on an open bet', async () => {
    const now = Date.now();
    await assertSucceeds(creator().doc('bets/open').update({ closesAt: now }));
    expect(await read('bets/open')).toMatchObject({ status: 'open', closesAt: now, winnerId: null });
  });

  test('the creator can stop a bet that already had a close time', async () => {
    await assertSucceeds(creator().doc('bets/timed').update({ closesAt: Date.now() }));
  });

  test('another phone user, a voter or a signed-out viewer cannot', async () => {
    const now = Date.now();
    await assertFails(otherPhone().doc('bets/open').update({ closesAt: now }));
    await assertFails(anon().doc('bets/open').update({ closesAt: now }));
    await assertFails(anon('creator-1').doc('bets/open').update({ closesAt: now }));
    await assertFails(guest().doc('bets/open').update({ closesAt: now }));
  });
});

describe('change close time', () => {
  test('the creator sets a future time, changes it, and clears it', async () => {
    const later = Date.now() + 48 * HOUR;
    await assertSucceeds(creator().doc('bets/open').update({ closesAt: later }));
    expect((await read('bets/open')).closesAt).toBe(later);
    await assertSucceeds(creator().doc('bets/timed').update({ closesAt: later }));
    await assertSucceeds(creator().doc('bets/timed').update({ closesAt: null }));
    expect((await read('bets/timed')).closesAt).toBeNull();
  });

  test('a future time reopens a stopped bet', async () => {
    const later = Date.now() + 2 * HOUR;
    await assertSucceeds(creator().doc('bets/stopped').update({ closesAt: later }));
    expect((await read('bets/stopped')).closesAt).toBe(later);
  });

  test('nobody but the creator can set a future time', async () => {
    const later = Date.now() + 2 * HOUR;
    await assertFails(otherPhone().doc('bets/open').update({ closesAt: later }));
    await assertFails(anon().doc('bets/open').update({ closesAt: later }));
    await assertFails(guest().doc('bets/open').update({ closesAt: later }));
  });
});

describe('a finished bet', () => {
  test.each(['settled', 'off', 'off-status'])('the creator cannot change closesAt on %s', async (code) => {
    await assertFails(creator().doc(`bets/${code}`).update({ closesAt: Date.now() }));
    await assertFails(creator().doc(`bets/${code}`).update({ closesAt: Date.now() + HOUR }));
    await assertFails(creator().doc(`bets/${code}`).update({ closesAt: null }));
  });
});

describe('after voting is stopped', () => {
  test('the creator can still settle', async () => {
    await assertSucceeds(creator().doc('bets/stopped').update(settleFields()));
    expect(await read('bets/stopped')).toMatchObject({ status: 'closed', winnerId: 'a' });
  });

  test('the creator can still call it off', async () => {
    await assertSucceeds(creator().doc('bets/stopped').update(callOff()));
    expect(await read('bets/stopped')).toMatchObject({ status: 'closed', calledOff: true });
  });

  test('a bet stopped with closesAt set to now can be settled right away', async () => {
    await assertSucceeds(creator().doc('bets/open').update({ closesAt: Date.now() }));
    await assertSucceeds(creator().doc('bets/open').update(settleFields()));
  });

  test('others still cannot settle or call it off', async () => {
    await assertFails(otherPhone().doc('bets/stopped').update(settleFields()));
    await assertFails(anon().doc('bets/stopped').update(callOff()));
  });
});
