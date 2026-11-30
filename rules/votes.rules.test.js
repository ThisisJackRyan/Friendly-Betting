/**
 * Per-voter vote docs (bets/{code}/votes/{uid}) and the phase-1 rule for the
 * legacy `votes` array (docs/VOTE-SECURITY.md). Run with `npm run test:rules`.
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

let testEnv;

const PHONE = { phone_number: '+15551234567', firebase: { sign_in_provider: 'phone' } };
const OTHER_PHONE = { phone_number: '+15557654321', firebase: { sign_in_provider: 'phone' } };
const ANON = { firebase: { sign_in_provider: 'anonymous' } };

const openBet = {
  schemaVersion: 2,
  code: 'abc123',
  type: 'money-line',
  typeLabel: 'Money Line',
  question: 'Who is late',
  stake: 'a coffee',
  closesAt: null,
  line: null,
  options: [
    { id: 'a', label: 'Yes' },
    { id: 'b', label: 'No' },
  ],
  createdByID: 'creator-1',
  createdByName: 'Maya',
  status: 'open',
  winnerId: null,
  votes: [{ voterId: 'anon-1', name: 'Sam', optionId: 'a', at: 1 }],
  createdAt: 1,
};

const settleFields = {
  status: 'closed',
  winnerId: 'a',
  settledAt: 2,
  settlement: { version: 1, optionId: 'a', winners: [], recipients: [] },
};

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
    const snap = await ctx.firestore().doc(docPath).get();
    data = snap.exists ? snap.data() : null;
  });
  return data;
}

// What castVote writes to the voter's own doc.
const pick = (uid, optionId = 'a', name = 'Lee') => ({
  voterId: uid, name, optionId, at: FieldValue.serverTimestamp(),
});
// A vote doc already saved (seeded), with a fixed time.
const saved = (uid, optionId = 'a', name = 'Lee') => ({
  voterId: uid, name, optionId, at: Timestamp.fromMillis(1000),
});

// The most options the app makes (PROP_MAX_OPTIONS in src/phone/model.js).
const TEN_IDS = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9'];
const propBet = (code, ids) => ({
  ...openBet, code, type: 'prop', typeLabel: 'Prop', options: ids.map((id) => ({ id, label: id })), votes: [],
});
// Close times around now. The emulator's request.time is the real clock.
const HOUR = 60 * 60 * 1000;
const past = () => Date.now() - HOUR;
const future = () => Date.now() + HOUR;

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
    'bets/abc123': openBet,
    'bets/abc123/votes/anon-2': saved('anon-2', 'b', 'Lee'),
    'bets/settled': { ...openBet, code: 'settled', ...settleFields },
    'bets/settled/votes/anon-2': saved('anon-2', 'b'),
    'bets/off': { ...openBet, code: 'off', status: 'closed', calledOff: true, settledAt: 2 },
    'bets/off/votes/anon-2': saved('anon-2', 'b'),
    'bets/offstatus': { ...openBet, code: 'offstatus', status: 'called-off' },
    'bets/closed': { ...openBet, code: 'closed', status: 'closed' },
    'bets/ml': { betID: 'ml-1', type: 'Money Line', bet: 'Who wins', createdByID: 'creator-1' },
    'bets/ou': { betID: 'ou-1', type: 'Over Under', bet: 'Points', createdByID: 'creator-1' },
    'bets/prop': { betID: 'pr-1', type: 'Prop', bet: 'Who scores', createdByID: 'creator-1' },
    'PropBets/pr-1': { bet: 'Who scores', options: ['Ann', 'Ben', 'Cal'] },
    'bets/four': {
      ...openBet,
      code: 'four',
      options: ['p0', 'p1', 'p2', 'p3'].map((id) => ({ id, label: id })),
      votes: [],
    },
    'bets/nine': propBet('nine', TEN_IDS.slice(0, 9)),
    'bets/ten': propBet('ten', TEN_IDS),
  });
});

describe('vote docs: the owner', () => {
  test('casts a pick on an open bet', async () => {
    await assertSucceeds(anon('anon-3').doc('bets/abc123/votes/anon-3').set(pick('anon-3')));
    expect(await read('bets/abc123/votes/anon-3')).toMatchObject({ voterId: 'anon-3', optionId: 'a', name: 'Lee' });
  });

  test('changes sides with a fresh server time', async () => {
    await assertSucceeds(anon('anon-2').doc('bets/abc123/votes/anon-2').set(pick('anon-2', 'a')));
  });

  test('renames their own pick, keeping side and time', async () => {
    await assertSucceeds(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ name: 'Leo' }));
    expect(await read('bets/abc123/votes/anon-2')).toMatchObject({ name: 'Leo', optionId: 'b' });
    await assertSucceeds(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ name: '' }));
  });

  test('cannot change sides while keeping the old time', async () => {
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ optionId: 'a' }));
  });

  test('cannot backdate or postdate a pick', async () => {
    await assertFails(anon('anon-3').doc('bets/abc123/votes/anon-3').set({ ...pick('anon-3'), at: Timestamp.fromMillis(5) }));
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ at: Timestamp.fromMillis(5) }));
  });

  test('may vote on the four-option bets the app makes', async () => {
    for (const id of ['p0', 'p1', 'p2', 'p3']) {
      await assertSucceeds(anon('anon-3').doc('bets/four/votes/anon-3').set(pick('anon-3', id)));
    }
    await assertFails(anon('anon-3').doc('bets/four/votes/anon-3').set(pick('anon-3', 'p4')));
  });

  test('may vote on every side of a nine-option bet, and nothing past p8', async () => {
    for (const id of TEN_IDS.slice(0, 9)) {
      await assertSucceeds(anon('anon-4').doc('bets/nine/votes/anon-4').set(pick('anon-4', id)));
    }
    await assertFails(anon('anon-3').doc('bets/nine/votes/anon-3').set(pick('anon-3', 'p9')));
  });

  test('may vote on every side of the ten-option bets the app makes, up to p9 (index 9)', async () => {
    await assertSucceeds(anon('anon-3').doc('bets/ten/votes/anon-3').set(pick('anon-3', 'p9')));
    expect(await read('bets/ten/votes/anon-3')).toMatchObject({ optionId: 'p9' });
    for (const id of TEN_IDS) {
      await assertSucceeds(anon('anon-4').doc('bets/ten/votes/anon-4').set(pick('anon-4', id)));
    }
    await assertFails(anon('anon-3').doc('bets/ten/votes/anon-3').set(pick('anon-3', 'p10')));
  });

  test('an 11th option (index 10) is never a side, even if a bet lists it', async () => {
    const ids = [...TEN_IDS, 'p10'];
    await seed({ 'bets/eleven': propBet('eleven', ids) });
    await assertSucceeds(anon('anon-3').doc('bets/eleven/votes/anon-3').set(pick('anon-3', 'p9')));
    await assertFails(anon('anon-3').doc('bets/eleven/votes/anon-3').set(pick('anon-3', 'p10')));
  });

  test('cannot delete their own pick', async () => {
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').delete());
  });
});

describe('vote docs: someone else', () => {
  test('another voter cannot create a pick under someone else\'s uid', async () => {
    await assertFails(anon('anon-1').doc('bets/abc123/votes/anon-3').set(pick('anon-3')));
    await assertFails(anon('anon-1').doc('bets/abc123/votes/anon-3').set(pick('anon-1')));
  });

  test('another voter cannot change someone\'s side or name', async () => {
    const db = anon('anon-1');
    await assertFails(db.doc('bets/abc123/votes/anon-2').set(pick('anon-2', 'a', 'Lee')));
    await assertFails(db.doc('bets/abc123/votes/anon-2').update({ name: 'Loser' }));
    await assertFails(db.doc('bets/abc123/votes/anon-2').update({ optionId: 'a', at: FieldValue.serverTimestamp() }));
    await assertFails(db.doc('bets/abc123/votes/anon-2').delete());
    expect(await read('bets/abc123/votes/anon-2')).toMatchObject({ name: 'Lee', optionId: 'b' });
  });

  test('the creator and other phone users cannot change or delete a pick on a live bet', async () => {
    await assertFails(creator().doc('bets/abc123/votes/anon-2').update({ name: 'X' }));
    await assertFails(creator().doc('bets/abc123/votes/anon-2').delete());
    await assertFails(otherPhone().doc('bets/abc123/votes/anon-2').update({ name: 'X' }));
    await assertFails(otherPhone().doc('bets/abc123/votes/anon-2').delete());
  });

  test('signed out cannot vote', async () => {
    await assertFails(guest().doc('bets/abc123/votes/anon-3').set(pick('anon-3')));
  });
});

describe('vote docs: closed bets', () => {
  test.each(['settled', 'off', 'offstatus', 'closed'])('no new pick, side change or rename on %s', async (code) => {
    await assertFails(anon('anon-3').doc(`bets/${code}/votes/anon-3`).set(pick('anon-3')));
    await assertFails(anon('anon-2').doc(`bets/${code}/votes/anon-2`).set(pick('anon-2', 'a')));
    await assertFails(anon('anon-2').doc(`bets/${code}/votes/anon-2`).update({ name: 'Leo' }));
  });

  test('no pick on a bet that does not exist', async () => {
    await assertFails(anon('anon-3').doc('bets/missing/votes/anon-3').set(pick('anon-3')));
  });
});

describe('vote docs: fields', () => {
  const db = () => anon('anon-3');
  const ref = () => db().doc('bets/abc123/votes/anon-3');

  test('the side must be one of the bet\'s options', async () => {
    await assertFails(ref().set(pick('anon-3', 'c')));
    await assertFails(ref().set(pick('anon-3', '')));
    await assertFails(ref().set({ ...pick('anon-3'), optionId: 1 }));
  });

  test('no extra or missing keys', async () => {
    await assertFails(ref().set({ ...pick('anon-3'), won: true }));
    await assertFails(ref().set({ ...pick('anon-3'), phone: '+15551234567' }));
    const { name: _name, ...noName } = pick('anon-3');
    await assertFails(ref().set(noName));
    const { at: _at, ...noTime } = pick('anon-3');
    await assertFails(ref().set(noTime));
  });

  test('voterId must be the caller', async () => {
    await assertFails(ref().set({ ...pick('anon-3'), voterId: 'anon-1' }));
  });

  test('names are strings of at most 30 characters', async () => {
    await assertSucceeds(ref().set(pick('anon-3', 'a', 'x'.repeat(30))));
    await assertFails(ref().set(pick('anon-3', 'a', 'x'.repeat(31))));
    await assertFails(ref().set(pick('anon-3', 'a', 7)));
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ name: 'y'.repeat(31) }));
  });

  // size() counts UTF-16 units, as cleanName and maxLength do: an emoji is 2.
  test('a name of 15 emoji fits, 16 do not', async () => {
    await assertSucceeds(ref().set(pick('anon-3', 'a', '🎉'.repeat(15))));
    await assertFails(ref().set(pick('anon-3', 'a', '🎉'.repeat(16))));
  });

  test('legacy bets take their fixed sides', async () => {
    await assertSucceeds(anon('anon-3').doc('bets/ml/votes/anon-3').set(pick('anon-3', 'b')));
    await assertFails(anon('anon-3').doc('bets/ml/votes/anon-3').set(pick('anon-3', 'over')));
    await assertSucceeds(anon('anon-3').doc('bets/ou/votes/anon-3').set(pick('anon-3', 'under')));
    await assertFails(anon('anon-3').doc('bets/ou/votes/anon-3').set(pick('anon-3', 'a')));
    await assertSucceeds(anon('anon-3').doc('bets/prop/votes/anon-3').set(pick('anon-3', 'p2')));
    await assertFails(anon('anon-3').doc('bets/prop/votes/anon-3').set(pick('anon-3', 'p3')));
  });
});

describe('vote docs: reads', () => {
  test('anyone with the link reads one bet\'s picks, like the bet', async () => {
    await assertSucceeds(guest().doc('bets/abc123/votes/anon-2').get());
    await assertSucceeds(guest().collection('bets/abc123/votes').get());
    await assertSucceeds(anon('anon-9').collection('bets/settled/votes').get());
    await assertSucceeds(creator().collection('bets/abc123/votes').get());
  });

  test('no collection group query across every bet\'s picks', async () => {
    await assertFails(guest().collectionGroup('votes').get());
    await assertFails(anon('anon-2').collectionGroup('votes').where('voterId', '==', 'anon-2').get());
    await assertFails(creator().collectionGroup('votes').get());
  });
});

describe('vote docs: deleting the bet', () => {
  test('the creator deletes the picks in the same batch as the bet', async () => {
    const db = creator();
    const batch = db.batch();
    batch.delete(db.doc('bets/abc123/votes/anon-2'));
    batch.delete(db.doc('bets/abc123'));
    await assertSucceeds(batch.commit());
    expect(await read('bets/abc123/votes/anon-2')).toBeNull();
  });

  test('another phone user or a voter cannot, even in a batch with the bet', async () => {
    for (const db of [otherPhone(), anon('anon-2')]) {
      const batch = db.batch();
      batch.delete(db.doc('bets/abc123/votes/anon-2'));
      batch.delete(db.doc('bets/abc123'));
      await assertFails(batch.commit());
    }
  });
});

describe('legacy votes array (phase 1)', () => {
  const lee = { voterId: 'anon-2', name: 'Lee', optionId: 'b', at: 3 };

  test('an older build appends its own first pick', async () => {
    await assertSucceeds(anon('anon-2').doc('bets/abc123').update({ votes: [...openBet.votes, lee] }));
    await assertSucceeds(anon('anon-2').doc('bets/ml').update({ votes: [lee] }));
  });

  test('nobody can append a pick in someone else\'s name', async () => {
    await assertFails(anon('anon-3').doc('bets/abc123').update({ votes: [...openBet.votes, lee] }));
  });

  test('B cannot rewrite A\'s side or name, or drop A', async () => {
    const db = anon('anon-2');
    await assertFails(db.doc('bets/abc123').update({ votes: [{ ...openBet.votes[0], optionId: 'b' }] }));
    await assertFails(db.doc('bets/abc123').update({ votes: [{ ...openBet.votes[0], name: 'Loser' }] }));
    await assertFails(db.doc('bets/abc123').update({ votes: [{ ...openBet.votes[0], name: 'Loser' }, lee] }));
    await assertFails(db.doc('bets/abc123').update({ votes: [lee] }));
    await assertFails(db.doc('bets/abc123').update({ votes: [] }));
    expect((await read('bets/abc123')).votes).toEqual(openBet.votes);
  });

  test('A cannot rewrite their own entry in place either (older-build rename or switch)', async () => {
    const db = anon('anon-1');
    await assertFails(db.doc('bets/abc123').update({ votes: [{ ...openBet.votes[0], name: 'Sammy' }] }));
    await assertFails(db.doc('bets/abc123').update({ votes: [{ ...openBet.votes[0], optionId: 'b', at: 9 }] }));
  });

  test('the appended entry is validated like a vote doc', async () => {
    const db = anon('anon-2');
    const add = (entry) => db.doc('bets/abc123').update({ votes: [...openBet.votes, entry] });
    await assertFails(add({ ...lee, optionId: 'c' }));
    await assertFails(add({ ...lee, name: 'x'.repeat(31) }));
    await assertFails(add({ ...lee, extra: true }));
    await assertFails(add({ ...lee, at: 'now' }));
    await assertFails(db.doc('bets/abc123').update({ votes: [...openBet.votes, lee, { ...lee, at: 4 }] }));
  });

  test('an older build appends a pick on option p9 of a ten-option bet, not p10', async () => {
    const db = anon('anon-2');
    await assertFails(db.doc('bets/ten').update({ votes: [{ ...lee, optionId: 'p10' }] }));
    await assertSucceeds(db.doc('bets/ten').update({ votes: [{ ...lee, optionId: 'p9' }] }));
  });

  test('no appends on closed or called-off bets', async () => {
    for (const code of ['settled', 'off', 'offstatus', 'closed']) {
      await assertFails(anon('anon-2').doc(`bets/${code}`).update({ votes: [...openBet.votes, lee] }));
    }
  });

  test('a bet cannot be created with votes already in it', async () => {
    const fresh = { ...openBet, code: 'new1' };
    await assertFails(creator().doc('bets/new1').set(fresh));
    await assertSucceeds(creator().doc('bets/new1').set({ ...fresh, votes: [] }));
    const { votes: _votes, ...noVotes } = fresh;
    await assertSucceeds(creator().doc('bets/new2').set({ ...noVotes, code: 'new2' }));
  });
});

// The extra attack probes from the PR #85 review, pinned.
describe('review probes (PR #85)', () => {
  const sam = openBet.votes[0];
  const lee = { voterId: 'anon-2', name: 'Lee', optionId: 'b', at: 3 };
  const maya = { voterId: 'anon-3', name: 'Maya', optionId: 'a', at: 4 };

  beforeEach(async () => {
    await seed({ 'bets/two': { ...openBet, code: 'two', votes: [sam, lee] } });
  });

  test('nobody can reorder the legacy array, with or without an append', async () => {
    await assertFails(anon('anon-1').doc('bets/two').update({ votes: [lee, sam] }));
    await assertFails(anon('anon-3').doc('bets/two').update({ votes: [lee, sam, maya] }));
    await assertFails(anon('anon-2').doc('bets/two').update({ votes: [lee, sam, { ...lee, at: 5 }] }));
    expect((await read('bets/two')).votes).toEqual([sam, lee]);
  });

  test('the creator cannot wipe the legacy array through an edit or a settle', async () => {
    const db = creator();
    await assertFails(db.doc('bets/two').update({ votes: [] }));
    await assertFails(db.doc('bets/two').update({ question: 'New question', votes: [] }));
    await assertFails(db.doc('bets/two').update({ question: 'New question', votes: [sam] }));
    await assertFails(db.doc('bets/two').update({ ...settleFields, settledAt: FieldValue.serverTimestamp(), votes: [] }));
    await assertFails(db.doc('bets/two').update({
      status: 'closed', calledOff: true, settledAt: FieldValue.serverTimestamp(), votes: [],
    }));
    expect((await read('bets/two')).votes).toEqual([sam, lee]);
    // The same edit and settle without touching votes still go through.
    await assertSucceeds(db.doc('bets/two').update({ question: 'New question' }));
    await assertSucceeds(db.doc('bets/two').update({ ...settleFields, settledAt: FieldValue.serverTimestamp() }));
  });

  test('a non-creator cannot change other fields along with an append', async () => {
    const db = anon('anon-3');
    await assertFails(db.doc('bets/two').update({ votes: [sam, lee, maya], question: 'Hacked' }));
    await assertFails(db.doc('bets/two').update({ votes: [sam, lee, maya], status: 'closed' }));
    await assertFails(db.doc('bets/two').update({ votes: [sam, lee, maya], winnerId: 'a' }));
    await assertFails(db.doc('bets/two').update({ votes: [sam, lee, maya], createdByID: 'anon-3' }));
    await assertSucceeds(db.doc('bets/two').update({ votes: [sam, lee, maya] }));
  });

  test('nobody can delete a vote doc once the bet is gone', async () => {
    await assertSucceeds(creator().doc('bets/abc123').delete());
    await assertFails(creator().doc('bets/abc123/votes/anon-2').delete());
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').delete());
    await assertFails(otherPhone().doc('bets/abc123/votes/anon-2').delete());
    expect(await read('bets/abc123/votes/anon-2')).not.toBeNull();
  });

  test('a voter may append themselves twice (the merge counts them once, at the last entry)', async () => {
    const db = anon('anon-2');
    await assertSucceeds(db.doc('bets/two').update({ votes: [sam, lee, { ...lee, optionId: 'a', at: 6 }] }));
    await assertSucceeds(anon('anon-1').doc('bets/abc123').update({ votes: [sam, { ...sam, at: 7 }] }));
  });
});

describe('settling still works with vote docs', () => {
  test('the creator settles, and votes close with it', async () => {
    await assertSucceeds(creator().doc('bets/abc123').update({ ...settleFields, settledAt: FieldValue.serverTimestamp() }));
    await assertFails(anon('anon-2').doc('bets/abc123/votes/anon-2').update({ name: 'Late' }));
  });

  test('the creator settles a ten-option bet on p9', async () => {
    await seed({ 'bets/ten/votes/anon-2': saved('anon-2', 'p9') });
    await assertSucceeds(creator().doc('bets/ten').update({
      ...settleFields,
      winnerId: 'p9',
      settledAt: FieldValue.serverTimestamp(),
      settlement: { ...settleFields.settlement, optionId: 'p9' },
    }));
    await assertFails(anon('anon-2').doc('bets/ten/votes/anon-2').update({ name: 'Late' }));
  });
});

describe('close time (closesAt)', () => {
  const lee = { voterId: 'anon-2', name: 'Lee', optionId: 'b', at: 3 };
  const castOn = (code, uid = 'anon-3', side = 'a') => anon(uid).doc(`bets/${code}/votes/${uid}`).set(pick(uid, side));
  const appendOn = (code) => anon('anon-2').doc(`bets/${code}`).update({ votes: [...openBet.votes, lee] });

  beforeEach(async () => {
    await seed({
      'bets/soon': { ...openBet, code: 'soon', closesAt: future() },
      'bets/soon/votes/anon-2': saved('anon-2', 'b'),
      'bets/late': { ...openBet, code: 'late', closesAt: past() },
      'bets/late/votes/anon-2': saved('anon-2', 'b'),
    });
  });

  test('vote doc create: allowed before the close time, denied after', async () => {
    await assertSucceeds(castOn('soon'));
    await assertFails(castOn('late'));
  });

  test('vote doc update: side change and rename allowed before, denied after', async () => {
    await assertSucceeds(anon('anon-2').doc('bets/soon/votes/anon-2').set(pick('anon-2', 'a')));
    await assertSucceeds(anon('anon-2').doc('bets/soon/votes/anon-2').update({ name: 'Leo' }));
    await assertFails(anon('anon-2').doc('bets/late/votes/anon-2').set(pick('anon-2', 'a')));
    await assertFails(anon('anon-2').doc('bets/late/votes/anon-2').update({ name: 'Leo' }));
    expect(await read('bets/late/votes/anon-2')).toMatchObject({ optionId: 'b', name: 'Lee' });
  });

  test('legacy append: allowed before the close time, denied after', async () => {
    await assertSucceeds(appendOn('soon'));
    await assertFails(appendOn('late'));
  });

  test('once the creator stops voting (closesAt set to now), picks are refused', async () => {
    await assertSucceeds(castOn('soon', 'anon-4'));
    await assertSucceeds(creator().doc('bets/soon').update({ closesAt: Date.now() }));
    await assertFails(castOn('soon', 'anon-5'));
    await assertFails(anon('anon-4').doc('bets/soon/votes/anon-4').set(pick('anon-4', 'b')));
    await assertFails(appendOn('soon'));
  });

  test('a bet with no close time (null, missing or 0) takes picks as before', async () => {
    const { closesAt, ...noKey } = openBet;
    await seed({
      'bets/nokey': { ...noKey, code: 'nokey' },
      'bets/zero': { ...openBet, code: 'zero', closesAt: 0 },
    });
    for (const code of ['abc123', 'nokey', 'zero']) {
      await assertSucceeds(castOn(code));
      await assertSucceeds(appendOn(code));
    }
  });

  test('a Timestamp close time is enforced the same way', async () => {
    await seed({
      'bets/tsSoon': { ...openBet, code: 'tsSoon', closesAt: Timestamp.fromMillis(future()) },
      'bets/tsLate': { ...openBet, code: 'tsLate', closesAt: Timestamp.fromMillis(past()) },
    });
    await assertSucceeds(castOn('tsSoon'));
    await assertFails(castOn('tsLate'));
    await assertFails(appendOn('tsLate'));
  });

  test('the creator still edits the close time after it: reopen, remove, stop voting', async () => {
    await assertSucceeds(creator().doc('bets/late').update({ closesAt: future() }));
    await assertSucceeds(castOn('late'));
    await assertSucceeds(creator().doc('bets/late').update({ closesAt: Date.now() }));
    await assertFails(castOn('late', 'anon-4'));
    await assertSucceeds(creator().doc('bets/late').update({ closesAt: null }));
    await assertSucceeds(castOn('late', 'anon-4'));
    await assertSucceeds(creator().doc('bets/late').update({ closesAt: past(), stake: 'pizza' }));
    await assertFails(otherPhone().doc('bets/late').update({ closesAt: future() }));
    await assertFails(anon('anon-2').doc('bets/late').update({ closesAt: future() }));
  });

  test('the creator settles after the close time, and can undo within the window', async () => {
    await assertSucceeds(creator().doc('bets/late').update({ ...settleFields, settledAt: FieldValue.serverTimestamp() }));
    await assertSucceeds(creator().doc('bets/late').update({
      status: 'open', winnerId: null, settledAt: FieldValue.delete(), settlement: FieldValue.delete(),
    }));
    expect(await read('bets/late')).toMatchObject({ status: 'open', winnerId: null });
  });

  test('the creator calls off after the close time', async () => {
    await assertSucceeds(creator().doc('bets/late').update({
      status: 'closed', calledOff: true, settledAt: FieldValue.serverTimestamp(),
    }));
  });

  test('the creator runs it back from a bet past its close time, and deletes it', async () => {
    await assertSucceeds(creator().doc('bets/late2').set({
      ...openBet, code: 'late2', votes: [], closesAt: future(), rematchOf: { code: 'late' },
    }));
    const db = creator();
    const batch = db.batch();
    batch.delete(db.doc('bets/late/votes/anon-2'));
    batch.delete(db.doc('bets/late'));
    await assertSucceeds(batch.commit());
  });
});
