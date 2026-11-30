import { deleteDoc, getDocFromServer, getDocs, onSnapshot, runTransaction, writeBatch } from 'firebase/firestore';
import { getDocs as liteGetDocs, getFirestore as liteGetFirestore } from 'firebase/firestore/lite';
import { app, auth } from '../Config/firebase-config';
import {
  __resetCreateForTests, __resetLiveBetsForTests, __resetVoteRulesForTests, CLOSE_SKEW_MS, CREATE_RECONCILE_MS, CREATE_STALL_CAP_MS, PICKS_CLOSED, CREATE_TIMEOUT_MS, STALE_BET_FRESH_READ_MS, callOffBet, castVote, deleteBet, readVoteDocs, readVoteName, renameVote, saveBet, settleBet, subscribeBet,
  subscribeMyBets, undoSettle,
} from './api';
import { rememberBet } from './notificationStore';
import { requestResultTexts } from './resultTexts';
import { saveRematch } from './rematch';
import { requestBetPush, requestPickPush } from './betPush';
import { CACHE_MISS_GRACE_MS } from './useLiveBet';

jest.mock('../Config/firebase-config', () => ({ app: { name: 'app' }, db: {}, auth: { currentUser: null } }));
jest.mock('firebase/firestore', () => ({
  // bets/{code} -> { collection: 'bets', id }; bets/{code}/votes/{uid} ->
  // { collection: 'bets/{code}/votes', id: uid }.
  doc: (_db, ...path) => ({ collection: path.slice(0, -1).join('/'), id: path[path.length - 1] }),
  collection: (_db, ...path) => ({ path: path.join('/') }),
  query: (ref) => ref,
  where: () => null,
  getDocs: jest.fn(),
  getDocFromServer: jest.fn(),
  onSnapshot: jest.fn(),
  writeBatch: jest.fn(),
  runTransaction: jest.fn(),
  deleteDoc: jest.fn(async () => {}),
  serverTimestamp: () => 'SERVER_TIME',
  deleteField: () => 'DELETE_FIELD',
}));
// The backup vote-doc read in subscribeBet (one RunQuery RPC, not Watch).
jest.mock('firebase/firestore/lite', () => ({
  getFirestore: jest.fn(() => ({ lite: true })),
  collection: (_db, ...path) => ({ lite: true, path: path.join('/') }),
  getDocs: jest.fn(),
}));
jest.mock('./notificationStore', () => ({ rememberBet: jest.fn() }));
jest.mock('./betPush', () => ({ requestBetPush: jest.fn(), requestPickPush: jest.fn() }));
jest.mock('./resultTexts', () => ({
  requestResultTexts: jest.fn(),
  apiUrl: (path) => `https://www.friendly-bets.com${path}`,
}));

const denied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
const isVoteRef = (ref) => /^bets\/[^/]+\/votes$/.test(ref?.collection || ref?.path || '');

let stored;
// bets/abc123/votes/{uid}, by uid.
let voteDocs;
// false: the live rules from before per-voter docs, which deny every read
// and write of bets/{code}/votes.
let voteRules;
let clock;
let tx;
beforeEach(() => {
  __resetVoteRulesForTests();
  __resetLiveBetsForTests();
  stored = {
    schemaVersion: 2, status: 'open', createdByID: 'creator', question: 'Game on?', stake: 'Pizza',
    options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }],
    votes: [{ voterId: 'jack', name: 'Jack', optionId: 'a' }, { voterId: 'sam', name: 'Sam', optionId: 'b' }],
  };
  voteDocs = {};
  voteRules = true;
  clock = 100;
  auth.currentUser = { uid: 'creator', providerData: [{ providerId: 'phone' }] };
  // Vote doc writes wait for the commit, where rules without per-voter docs
  // refuse them. Deletes also wait for the commit.
  let pending = [];
  let deletes = [];
  tx = {
    get: jest.fn(async (ref) => {
      if (isVoteRef(ref)) {
        if (!voteRules) throw denied();
        const data = voteDocs[ref.id];
        return { exists: () => Boolean(data), data: () => JSON.parse(JSON.stringify(data)) };
      }
      return { exists: () => Boolean(stored), data: () => JSON.parse(JSON.stringify(stored)) };
    }),
    update: jest.fn((ref, patch) => {
      if (isVoteRef(ref)) {
        pending.push(() => { voteDocs[ref.id] = { ...voteDocs[ref.id], ...patch }; });
        return;
      }
      stored = { ...stored, ...patch };
      Object.keys(patch).forEach((key) => { if (patch[key] === 'DELETE_FIELD') delete stored[key]; });
    }),
    set: jest.fn((ref, data) => {
      pending.push(() => {
        clock += 1;
        voteDocs[ref.id] = { ...data, at: data.at === 'SERVER_TIME' ? { seconds: clock, nanoseconds: 0 } : data.at };
      });
    }),
    delete: jest.fn((ref) => {
      if (isVoteRef(ref)) pending.push(() => { delete voteDocs[ref.id]; });
      else deletes.push(() => { stored = null; });
    }),
  };
  runTransaction.mockReset();
  runTransaction.mockImplementation(async (_db, run) => {
    pending = [];
    deletes = [];
    const result = await run(tx);
    if (pending.length && !voteRules) throw denied();
    pending.forEach((apply) => apply());
    deletes.forEach((apply) => apply());
    return result;
  });
  getDocs.mockReset();
  getDocs.mockImplementation(async (ref) => {
    if (isVoteRef(ref) && !voteRules) throw denied();
    return {
      docs: Object.entries(voteDocs).map(([id, data]) => ({ id, data: () => JSON.parse(JSON.stringify(data)) })),
    };
  });
  liteGetDocs.mockReset();
  liteGetDocs.mockImplementation(async () => {
    throw new Error('lite getDocs not set up for this test');
  });
  liteGetFirestore.mockClear();
  rememberBet.mockClear();
  requestResultTexts.mockReset();
  requestBetPush.mockReset();
  requestPickPush.mockReset();
});

test('closing writes one atomic result with both winner and loser recipients', async () => {
  const result = await settleBet('abc123', 'a');
  expect(tx.update).toHaveBeenCalledTimes(1);
  // Server time, so the rules can measure the undo window from it.
  expect(stored).toMatchObject({ status: 'closed', winnerId: 'a', settledAt: 'SERVER_TIME' });
  expect(result.settledAt).toBeNull();
  expect(stored.settlement.recipients).toEqual([{ voterId: 'jack', won: true }, { voterId: 'sam', won: false }]);
  expect(result.settlement.winners).toEqual([{ voterId: 'jack', name: 'Jack' }]);
});

test('retrying the same close preserves the event; a different outcome cannot overwrite it', async () => {
  const first = await settleBet('abc123', 'a');
  // The same result; the retry reads back the stored server settledAt.
  expect({ ...(await settleBet('abc123', 'a')), settledAt: null }).toEqual(first);
  expect(tx.update).toHaveBeenCalledTimes(1);
  await expect(settleBet('abc123', 'b')).rejects.toThrow('already settled');
  expect(tx.update).toHaveBeenCalledTimes(1);
});

test.each([null, { uid: 'creator', providerData: [] }, { uid: 'other', providerData: [{ providerId: 'phone' }] }])('rejects an unauthorized settlement: %p', async (actor) => {
  auth.currentUser = actor;
  await expect(settleBet('abc123', 'a')).rejects.toThrow('Only the creator');
  expect(tx.update).not.toHaveBeenCalled();
});

test('an anonymous session with the creator uid cannot settle', async () => {
  auth.currentUser = { uid: 'creator', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] };
  await expect(settleBet('abc123', 'a')).rejects.toThrow('Only the creator can settle this bet.');
  expect(tx.update).not.toHaveBeenCalled();
});

test.each([
  ['no createdByID', { betID: 'ml-1', type: 'Money Line', bet: 'Who wins' }],
  ['an empty createdByID', { betID: 'ml-1', type: 'Money Line', bet: 'Who wins', createdByID: '' }],
])('a legacy bet with %s cannot be settled from the client', async (_label, legacy) => {
  stored = legacy;
  for (const actor of [
    { uid: 'creator', providerData: [{ providerId: 'phone' }] },
    { uid: '', providerData: [{ providerId: 'phone' }] },
    { providerData: [{ providerId: 'phone' }] },
  ]) {
    auth.currentUser = actor;
    await expect(settleBet('legacy1', 'a')).rejects.toThrow('Only the creator can settle this bet.');
  }
  expect(tx.update).not.toHaveBeenCalled();
});

test('invalid and missing bets cannot close or notify', async () => {
  await expect(settleBet('abc123', 'wrong')).rejects.toThrow('Pick one');
  expect(tx.update).not.toHaveBeenCalled();
  stored = null;
  await expect(settleBet('abc123', 'a')).rejects.toThrow('gone');
  expect(tx.update).not.toHaveBeenCalled();
});

test('a retried transaction includes the final vote committed before closure', async () => {
  runTransaction.mockImplementationOnce(async (_db, run) => {
    // Firestore discards a conflicted attempt and invokes the callback again.
    await run({ ...tx, update: jest.fn() });
    stored.votes.push({ voterId: 'maya', name: 'Maya', optionId: 'a' });
    return run(tx);
  });
  const result = await settleBet('abc123', 'a');
  expect(result.settlement.winners.map((winner) => winner.name)).toEqual(['Jack', 'Maya']);
  expect(tx.update).toHaveBeenCalledTimes(1);
});

test('only a committed pick subscribes the participant to results', async () => {
  const vote = { voterId: 'maya', name: 'Maya', optionId: 'a' };
  runTransaction.mockRejectedValueOnce(new Error('offline'));
  await expect(castVote('abc123', vote)).rejects.toThrow('offline');
  expect(rememberBet).not.toHaveBeenCalled();
  await castVote('abc123', vote);
  expect(rememberBet).toHaveBeenCalledWith('maya', 'abc123');
  await settleBet('abc123', 'a');
  await expect(castVote('abc123', { ...vote, optionId: 'b' })).rejects.toThrow('closed');
});

test('castVote writes only the voter\'s own doc, with a capped name and server time', async () => {
  await castVote('abc123', { voterId: 'maya', name: `  ${'M'.repeat(40)}  `, optionId: 'b' });
  expect(tx.update).not.toHaveBeenCalled();
  expect(tx.set).toHaveBeenCalledTimes(1);
  expect(tx.set.mock.calls[0][0]).toEqual({ collection: 'bets/abc123/votes', id: 'maya' });
  expect(tx.set.mock.calls[0][1]).toEqual({ voterId: 'maya', name: 'M'.repeat(30), optionId: 'b', at: 'SERVER_TIME' });
  expect(stored.votes).toHaveLength(2);
  expect(rememberBet).toHaveBeenCalledWith('maya', 'abc123');
});

test('castVote on rules without per-voter docs falls back to the array, the old way', async () => {
  voteRules = false;
  stored.votes = [{ voterId: 'jack', name: 'Jack', optionId: 'a', at: 5 }, { voterId: 'sam', name: 'Sam', optionId: 'b', at: 6 }];
  await castVote('abc123', { voterId: 'jack', name: ' Jackie ', optionId: 'b' });
  expect(voteDocs).toEqual({});
  expect(stored.votes.map((vote) => [vote.voterId, vote.optionId, vote.name])).toEqual([['sam', 'b', 'Sam'], ['jack', 'b', 'Jackie']]);
  expect(Object.keys(stored.votes[1])).toEqual(['voterId', 'name', 'optionId', 'at']);
  expect(rememberBet).toHaveBeenCalledWith('jack', 'abc123');
});

test('castVote falls back only on a permission refusal, never on other errors', async () => {
  runTransaction.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
  await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toMatchObject({ code: 'unavailable' });
  expect(runTransaction).toHaveBeenCalledTimes(1);
  await expect(castVote('abc123', { voterId: 'maya', optionId: 'zzz' })).rejects.toThrow('Pick one');
  expect(runTransaction).toHaveBeenCalledTimes(2);
});

test('a refusal on both paths (say, the bet closed meanwhile) surfaces the refusal', async () => {
  runTransaction.mockRejectedValue(denied());
  await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toMatchObject({ code: 'permission-denied' });
  expect(runTransaction).toHaveBeenCalledTimes(2);
  expect(rememberBet).not.toHaveBeenCalled();
});

test('renameVote changes only the name on the voter\'s own doc', async () => {
  voteDocs.jack = { voterId: 'jack', name: '', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } };
  await renameVote('abc123', 'jack', '  John ');
  expect(tx.set).not.toHaveBeenCalled();
  expect(tx.update).toHaveBeenCalledTimes(1);
  expect(tx.update.mock.calls[0]).toEqual([{ collection: 'bets/abc123/votes', id: 'jack' }, { name: 'John' }]);
  expect(voteDocs.jack).toEqual({ voterId: 'jack', name: 'John', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } });
});

test('renameVote caps the name at 30', async () => {
  voteDocs.jack = { voterId: 'jack', name: '', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } };
  await renameVote('abc123', 'jack', 'J'.repeat(31));
  expect(voteDocs.jack.name).toBe('J'.repeat(30));
});

test('renameVote copies a pick still only in the array to the voter\'s doc, same side', async () => {
  await renameVote('abc123', 'jack', 'John');
  expect(tx.set.mock.calls[0][1]).toEqual({ voterId: 'jack', name: 'John', optionId: 'a', at: 'SERVER_TIME' });
  expect(stored.votes[0].name).toBe('Jack');
});

test('renameVote follows a side switch newer in the array than the doc, so the name shows', async () => {
  voteDocs.jack = { voterId: 'jack', name: 'Jack', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } };
  stored.votes = [...stored.votes, { voterId: 'jack', name: 'Jack', optionId: 'b', at: 9000 }];
  await renameVote('abc123', 'jack', 'John');
  expect(tx.update).not.toHaveBeenCalled();
  expect(tx.set.mock.calls[0][1]).toEqual({ voterId: 'jack', name: 'John', optionId: 'b', at: 'SERVER_TIME' });
  // An array entry older than the doc leaves the doc's side and time alone.
  tx.set.mockClear();
  voteDocs.jack = { voterId: 'jack', name: 'Jack', optionId: 'a', at: { seconds: 20, nanoseconds: 0 } };
  await renameVote('abc123', 'jack', 'Johnny');
  expect(tx.set).not.toHaveBeenCalled();
  expect(voteDocs.jack).toEqual({ voterId: 'jack', name: 'Johnny', optionId: 'a', at: { seconds: 20, nanoseconds: 0 } });
});

test('renameVote on rules without per-voter docs renames in the array, in place', async () => {
  voteRules = false;
  stored.votes = [{ voterId: 'jack', name: '', optionId: 'a', at: 5 }, { voterId: 'sam', name: 'Sam', optionId: 'b', at: 6 }];
  await renameVote('abc123', 'jack', '  John ');
  expect(tx.update).toHaveBeenCalledTimes(1);
  expect(Object.keys(tx.update.mock.calls[0][1])).toEqual(['votes']);
  expect(stored.votes).toEqual([{ voterId: 'jack', name: 'John', optionId: 'a', at: 5 }, { voterId: 'sam', name: 'Sam', optionId: 'b', at: 6 }]);
});

describe('readVoteName (has a rename landed?)', () => {
  const serverReads = () => {
    getDocFromServer.mockReset();
    getDocFromServer.mockImplementation(async (ref) => {
      if (isVoteRef(ref)) {
        if (!voteRules) throw denied();
        const data = voteDocs[ref.id];
        return { exists: () => Boolean(data), data: () => data };
      }
      return { exists: () => Boolean(stored), data: () => stored };
    });
  };

  test('reads the voter\'s doc and the bet from the server, merged as renameVote does', async () => {
    serverReads();
    voteDocs.jack = { voterId: 'jack', name: 'John', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } };
    await expect(readVoteName('abc123', 'jack')).resolves.toBe('John');
    expect(getDocFromServer).toHaveBeenCalledWith({ collection: 'bets/abc123/votes', id: 'jack' });
    expect(getDocFromServer).toHaveBeenCalledWith({ collection: 'bets', id: 'abc123' });
    // A pick only in the array.
    await expect(readVoteName('abc123', 'sam')).resolves.toBe('Sam');
    await expect(readVoteName('abc123', 'nobody')).resolves.toBeNull();
  });

  test('rules without per-voter docs: the name in the array', async () => {
    serverReads();
    voteRules = false;
    stored.votes = [{ voterId: 'jack', name: 'John', optionId: 'a', at: 5 }];
    await expect(readVoteName('abc123', 'jack')).resolves.toBe('John');
    // Learned: the next read skips the vote doc.
    getDocFromServer.mockClear();
    await expect(readVoteName('abc123', 'jack')).resolves.toBe('John');
    expect(getDocFromServer).toHaveBeenCalledTimes(1);
  });

  test('a failed read rejects', async () => {
    getDocFromServer.mockReset();
    getDocFromServer.mockRejectedValue(Object.assign(new Error('Connection failed.'), { code: 'unavailable' }));
    await expect(readVoteName('abc123', 'jack')).rejects.toMatchObject({ code: 'unavailable' });
  });
});

test('settleBet counts the merged votes: array, vote docs, and a doc over its array entry', async () => {
  voteDocs.sam = { voterId: 'sam', name: 'Sammy', optionId: 'a', at: { seconds: 9, nanoseconds: 0 } };
  voteDocs.maya = { voterId: 'maya', name: 'Maya', optionId: 'b', at: { seconds: 8, nanoseconds: 0 } };
  const result = await settleBet('abc123', 'a');
  expect(stored.settlement.winners).toEqual([{ voterId: 'jack', name: 'Jack' }, { voterId: 'sam', name: 'Sammy' }]);
  expect(stored.settlement.recipients).toEqual([
    { voterId: 'jack', won: true }, { voterId: 'maya', won: false }, { voterId: 'sam', won: true },
  ]);
  expect(result.votes.map((vote) => vote.voterId)).toEqual(['jack', 'maya', 'sam']);
});

test('settleBet on rules without per-voter docs settles from the array', async () => {
  voteRules = false;
  await settleBet('abc123', 'b');
  expect(stored.settlement.winners).toEqual([{ voterId: 'sam', name: 'Sam' }]);
});

test('undo and call off hand back the merged votes', async () => {
  voteDocs.maya = { voterId: 'maya', name: 'Maya', optionId: 'b', at: { seconds: 8, nanoseconds: 0 } };
  const off = await callOffBet('abc123');
  expect(off.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
});

test('renameVote refuses with no pick, on a closed bet, or a gone bet, before writing', async () => {
  await expect(renameVote('abc123', 'nobody', 'John')).rejects.toThrow();
  await expect(renameVote('abc123', '', 'John')).rejects.toThrow();
  await settleBet('abc123', 'a');
  tx.update.mockClear();
  await expect(renameVote('abc123', 'jack', 'John')).rejects.toThrow('closed');
  stored = null;
  await expect(renameVote('abc123', 'jack', 'John')).rejects.toThrow('gone');
  expect(tx.update).not.toHaveBeenCalled();
  expect(tx.set).not.toHaveBeenCalled();
});

test('invalid picks and late edits cannot alter the final result', async () => {
  await expect(castVote('abc123', { voterId: 'sam', optionId: 'missing' })).rejects.toThrow('Pick one');
  await settleBet('abc123', 'a');
  await expect(saveBet('abc123', { stake: '$200' })).rejects.toThrow('settled');
  expect(stored.settlement.stake).toBe('Pizza');
});

test('legacy option data is read inside the same closing transaction', async () => {
  stored = { ...stored, schemaVersion: 1, type: 'Money Line', betID: 'legacy' };
  delete stored.options;
  tx.get.mockImplementation(async (ref) => ({
    exists: () => true,
    data: () => ref.collection === 'bets' ? stored : { contestant1: 'Lakers', contestant2: 'Bulls' },
  }));
  const result = await settleBet('abc123', 'b');
  expect(tx.get).toHaveBeenCalledWith({ collection: 'MoneyLineBets', id: 'legacy' });
  expect(result.settlement.optionLabel).toBe('Bulls');
  expect(result.settlement.winners).toEqual([{ voterId: 'sam', name: 'Sam' }]);
});

test('deadline expiry blocks new picks but still lets the creator settle', async () => {
  stored.closesAt = 1;
  await expect(castVote('abc123', { voterId: 'late', optionId: 'a' })).rejects.toThrow('closed');
  expect(rememberBet).not.toHaveBeenCalled();
  expect(tx.update).not.toHaveBeenCalled();
  expect(tx.set).not.toHaveBeenCalled();
  const result = await settleBet('abc123', 'a');
  expect(result.status).toBe('closed');
  expect(result.settlement.recipients).toHaveLength(2);
});

test('a committed settle asks the server for result texts once, after the write', async () => {
  requestResultTexts.mockImplementation(() => {
    expect(stored.status).toBe('closed');
  });
  await settleBet('abc123', 'a');
  expect(requestResultTexts).toHaveBeenCalledTimes(1);
  expect(requestResultTexts).toHaveBeenCalledWith('abc123');
  // A same-winner retry re-requests; the server claims each number only once.
  await settleBet('abc123', 'a');
  expect(requestResultTexts).toHaveBeenCalledTimes(2);
});

test('a failed settle never asks for result texts', async () => {
  auth.currentUser = null;
  await expect(settleBet('abc123', 'a')).rejects.toThrow('Only the creator');
  auth.currentUser = { uid: 'creator', providerData: [{ providerId: 'phone' }] };
  runTransaction.mockRejectedValueOnce(new Error('offline'));
  await expect(settleBet('abc123', 'a')).rejects.toThrow('offline');
  await settleBet('abc123', 'a');
  await expect(settleBet('abc123', 'b')).rejects.toThrow('already settled');
  expect(requestResultTexts).toHaveBeenCalledTimes(1);
});

test('a committed settle or call-off asks for a push once, after the write', async () => {
  const statusAtCall = [];
  requestBetPush.mockImplementation(() => { statusAtCall.push(stored.status); });
  await settleBet('abc123', 'a');
  expect(requestBetPush).toHaveBeenCalledTimes(1);
  expect(requestBetPush).toHaveBeenCalledWith('abc123');
  stored = { ...stored, status: 'open', winnerId: null, settlement: undefined, settledAt: undefined };
  await callOffBet('abc123');
  expect(requestBetPush).toHaveBeenCalledTimes(2);
  expect(statusAtCall).toEqual(['closed', 'closed']);
  // Push sits next to result texts; neither replaces the other.
  expect(requestResultTexts).toHaveBeenCalledTimes(2);
});

test('a failed settle or call-off never asks for a push', async () => {
  auth.currentUser = null;
  await expect(settleBet('abc123', 'a')).rejects.toThrow('Only the creator');
  await expect(callOffBet('abc123')).rejects.toThrow('Only the creator');
  auth.currentUser = { uid: 'creator', providerData: [{ providerId: 'phone' }] };
  runTransaction.mockRejectedValueOnce(new Error('offline'));
  await expect(settleBet('abc123', 'a')).rejects.toThrow('offline');
  expect(requestBetPush).not.toHaveBeenCalled();
});

test('a throwing push request never breaks a settle or call-off', async () => {
  requestBetPush.mockImplementation(() => { throw new Error('push broke'); });
  const result = await settleBet('abc123', 'a');
  expect(result.status).toBe('closed');
  expect(stored.winnerId).toBe('a');
  stored = { ...stored, status: 'open', winnerId: null, settlement: undefined, settledAt: undefined };
  const off = await callOffBet('abc123');
  expect(off.calledOff).toBe(true);
  expect(requestBetPush).toHaveBeenCalledTimes(2);
});

test('votes and settlements never carry a phone number', async () => {
  await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a', phone: '+12025550143' });
  await settleBet('abc123', 'a');
  const written = JSON.stringify([...tx.update.mock.calls, ...tx.set.mock.calls].map(([, patch]) => patch));
  expect(written).not.toMatch(/phone|e164|2025550143/i);
  expect(JSON.stringify(stored)).not.toMatch(/phone|e164|2025550143/i);
  expect(JSON.stringify(voteDocs)).not.toMatch(/phone|e164|2025550143/i);
});

describe('deleteBet', () => {
  const respond = (status, body) => {
    global.fetch = jest.fn(async () => ({
      ok: status < 300,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError('no json');
        return body;
      },
    }));
  };

  beforeEach(() => {
    auth.currentUser = { uid: 'creator', providerData: [{ providerId: 'phone' }], getIdToken: jest.fn(async () => 'id-token') };
    deleteDoc.mockClear();
  });

  afterEach(() => {
    delete global.fetch;
  });

  test('calls the delete route with the ID token, through the shared API base', async () => {
    respond(200, { deleted: true });
    await deleteBet('abc123');
    expect(global.fetch).toHaveBeenCalledWith('https://www.friendly-bets.com/api/bets/abc123', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer id-token' },
    });
    expect(runTransaction).not.toHaveBeenCalled();
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  test('without server credentials it falls back to the rules-checked client delete', async () => {
    respond(503, { error: 'not-configured' });
    await deleteBet('abc123');
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(tx.delete.mock.calls).toEqual([[{ collection: 'bets', id: 'abc123' }]]);
    expect(stored).toBeNull();
  });

  test('on rules without per-voter docs the fallback deletes the bet alone', async () => {
    respond(503, { error: 'not-configured' });
    voteRules = false;
    await deleteBet('abc123');
    expect(tx.delete.mock.calls).toEqual([[{ collection: 'bets', id: 'abc123' }]]);
    expect(stored).toBeNull();
  });

  test('the client fallback deletes the vote docs in one transaction with the bet', async () => {
    respond(503, { error: 'not-configured' });
    voteDocs.maya = { voterId: 'maya', name: 'Maya', optionId: 'b', at: { seconds: 8, nanoseconds: 0 } };
    await deleteBet('abc123');
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(tx.delete.mock.calls).toEqual([
      [{ collection: 'bets/abc123/votes', id: 'maya' }],
      [{ collection: 'bets', id: 'abc123' }],
    ]);
    expect(voteDocs).toEqual({});
    expect(stored).toBeNull();
    expect(writeBatch).not.toHaveBeenCalled();
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  test('a pick saved as the fallback starts is listed in the transaction callback and deleted too', async () => {
    respond(503, { error: 'not-configured' });
    voteDocs.maya = { voterId: 'maya', name: 'Maya', optionId: 'b', at: { seconds: 8, nanoseconds: 0 } };
    // Lee's pick lands once the delete is under way (the old fallback had
    // listed the vote docs by then, outside any transaction).
    const read = tx.get.getMockImplementation();
    tx.get.mockImplementation(async (ref) => {
      if (!isVoteRef(ref)) voteDocs.lee = { voterId: 'lee', name: 'Lee', optionId: 'a', at: { seconds: 9, nanoseconds: 0 } };
      return read(ref);
    });
    await deleteBet('abc123');
    expect(tx.get.mock.invocationCallOrder[0]).toBeLessThan(getDocs.mock.invocationCallOrder[0]);
    expect(voteDocs).toEqual({});
    expect(stored).toBeNull();
  });

  test('a bet already gone is a finished delete with nothing to write', async () => {
    respond(503, { error: 'not-configured' });
    stored = null;
    await expect(deleteBet('abc123')).resolves.toBeUndefined();
    expect(tx.delete).not.toHaveBeenCalled();
  });

  test.each([
    [403, { error: 'forbidden' }],
    [401, { error: 'unauthorized' }],
    [500, { error: 'server' }],
    [503, {}],
  ])('a %i fails and deletes nothing client-side', async (status, body) => {
    respond(status, body);
    await expect(deleteBet('abc123')).rejects.toThrow();
    expect(runTransaction).not.toHaveBeenCalled();
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  test('a network failure throws and deletes nothing', async () => {
    global.fetch = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(deleteBet('abc123')).rejects.toThrow();
    expect(runTransaction).not.toHaveBeenCalled();
    expect(deleteDoc).not.toHaveBeenCalled();
  });

  describe('error tagging', () => {
    const goOffline = () => jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    afterEach(() => jest.restoreAllMocks());

    test('a rejected fetch is tagged offline', async () => {
      global.fetch = jest.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      await expect(deleteBet('abc123')).rejects.toMatchObject({ code: 'offline' });
    });

    test.each([
      [401, { error: 'unauthorized' }],
      [403, { error: 'forbidden' }],
      [404, { error: 'not-found' }],
      [500, { error: 'server' }],
      [500, undefined],
    ])('a %i is not tagged offline', async (status, body) => {
      respond(status, body);
      const err = await deleteBet('abc123').catch((caught) => caught);
      expect(err).toBeInstanceOf(Error);
      expect(err.code).not.toBe('offline');
    });

    test('an HTTP failure while the browser reports offline is tagged offline', async () => {
      goOffline();
      respond(500, { error: 'server' });
      await expect(deleteBet('abc123')).rejects.toMatchObject({ code: 'offline' });
    });

    test('a failed fallback client delete is not tagged offline', async () => {
      respond(503, { error: 'not-configured' });
      runTransaction.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
      await expect(deleteBet('abc123')).rejects.toMatchObject({ code: 'permission-denied' });
    });

    test('a failed fallback client delete while offline is tagged offline', async () => {
      goOffline();
      respond(503, { error: 'not-configured' });
      runTransaction.mockRejectedValueOnce(new Error('unavailable'));
      await expect(deleteBet('abc123')).rejects.toMatchObject({ code: 'offline' });
    });

    test('a token refresh that hits the network is tagged offline', async () => {
      auth.currentUser.getIdToken = jest.fn(async () => {
        throw Object.assign(new Error('net'), { code: 'auth/network-request-failed' });
      });
      respond(200, {});
      await expect(deleteBet('abc123')).rejects.toMatchObject({ code: 'offline' });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('signed out is not tagged offline', async () => {
      auth.currentUser = null;
      const err = await deleteBet('abc123').catch((caught) => caught);
      expect(err.code).not.toBe('offline');
    });
  });

  test('signed out never calls the route', async () => {
    auth.currentUser = null;
    respond(200, {});
    await expect(deleteBet('abc123')).rejects.toThrow();
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('called-off bets', () => {
  test.each([
    ['status called-off', { status: 'called-off' }],
    ['calledOff flag', { calledOff: true }],
  ])('%s: castVote refuses before writing', async (_label, patch) => {
    stored = { ...stored, ...patch };
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toThrow('This bet is closed.');
    expect(tx.update).not.toHaveBeenCalled();
    expect(tx.set).not.toHaveBeenCalled();
    expect(rememberBet).not.toHaveBeenCalled();
  });

  test.each([
    ['status called-off', { status: 'called-off' }],
    ['calledOff flag', { calledOff: true }],
  ])('%s: the creator cannot settle or edit it', async (_label, patch) => {
    stored = { ...stored, ...patch };
    await expect(settleBet('abc123', 'a')).rejects.toThrow('This bet is closed.');
    await expect(saveBet('abc123', { stake: '$200' })).rejects.toThrow('settled');
    expect(tx.update).not.toHaveBeenCalled();
    expect(requestResultTexts).not.toHaveBeenCalled();
  });
});

describe('undoSettle', () => {
  // The plain form, since the fake transaction reads back through JSON.
  const at = (ms) => ({ seconds: Math.floor(ms / 1000), nanoseconds: 0 });
  beforeEach(async () => {
    await settleBet('abc123', 'a');
    stored = { ...stored, settledAt: at(Date.now() - 5000), calledOff: false };
    tx.update.mockClear();
    requestResultTexts.mockReset();
  });

  test('within the window it reopens the bet in one write that only touches result fields', async () => {
    const reopened = await undoSettle('abc123');
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls[0][1]).toEqual({
      status: 'open', winnerId: null, settledAt: 'DELETE_FIELD', settlement: 'DELETE_FIELD', calledOff: 'DELETE_FIELD',
    });
    expect(stored).toMatchObject({ status: 'open', winnerId: null, question: 'Game on?' });
    expect(stored).not.toHaveProperty('settledAt');
    expect(stored).not.toHaveProperty('settlement');
    expect(reopened).toMatchObject({ status: 'open', winnerId: null, votes: stored.votes });
    expect(reopened).not.toHaveProperty('settlement');
    expect(requestResultTexts).not.toHaveBeenCalled();
  });

  test('after the 35s rules window it refuses without writing', async () => {
    stored = { ...stored, settledAt: at(Date.now() - 36000) };
    await expect(undoSettle('abc123')).rejects.toThrow('Too late to undo.');
    expect(tx.update).not.toHaveBeenCalled();
  });

  test.each([
    ['an older number settledAt', (bet) => ({ ...bet, settledAt: Date.now() })],
    ['an open bet', (bet) => ({ ...bet, status: 'open', winnerId: null })],
    ['a called-off bet', (bet) => ({ ...bet, calledOff: true })],
  ])('refuses %s', async (_label, patch) => {
    stored = patch(stored);
    await expect(undoSettle('abc123')).rejects.toThrow('Too late to undo.');
    expect(tx.update).not.toHaveBeenCalled();
  });

  test.each([null, { uid: 'creator', providerData: [] }, { uid: 'other', providerData: [{ providerId: 'phone' }] }])('only the creator can undo: %p', async (actor) => {
    auth.currentUser = actor;
    await expect(undoSettle('abc123')).rejects.toThrow('Only the creator');
    expect(tx.update).not.toHaveBeenCalled();
  });
});

describe('callOffBet', () => {
  test('calls off an open bet with no winner and a server settledAt, then asks for the texts', async () => {
    const off = await callOffBet('abc123');
    expect(tx.update).toHaveBeenCalledTimes(1);
    expect(tx.update.mock.calls[0][1]).toEqual({ status: 'closed', calledOff: true, settledAt: 'SERVER_TIME' });
    expect(off).toMatchObject({ status: 'closed', calledOff: true, settledAt: null });
    expect(off).not.toHaveProperty('settlement');
    expect(requestResultTexts).toHaveBeenCalledWith('abc123');
  });

  test('calling off twice writes once', async () => {
    await callOffBet('abc123');
    await callOffBet('abc123');
    expect(tx.update).toHaveBeenCalledTimes(1);
  });

  test('a settled bet cannot be called off', async () => {
    await settleBet('abc123', 'a');
    tx.update.mockClear();
    await expect(callOffBet('abc123')).rejects.toThrow('already settled');
    expect(tx.update).not.toHaveBeenCalled();
  });

  test.each([null, { uid: 'creator', isAnonymous: true, providerData: [{ providerId: 'anonymous' }] }, { uid: 'other', providerData: [{ providerId: 'phone' }] }])('only the creator can call off: %p', async (actor) => {
    auth.currentUser = actor;
    await expect(callOffBet('abc123')).rejects.toThrow('Only the creator can call off this bet.');
    expect(tx.update).not.toHaveBeenCalled();
    expect(requestResultTexts).not.toHaveBeenCalled();
  });

  test('a called-off bet takes no votes', async () => {
    await callOffBet('abc123');
    await expect(castVote('abc123', { voterId: 'lee', name: 'Lee', optionId: 'a' })).rejects.toThrow('This bet is closed.');
  });
});

describe('live listeners merge the bet with its vote docs', () => {
  // onSnapshot by target: the bet doc or a votes collection.
  let listeners;
  // subscribeBet may arm a fresh-read timer; keep it from firing in later tests.
  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });
  beforeEach(() => {
    jest.useFakeTimers();
    listeners = [];
    onSnapshot.mockReset();
    onSnapshot.mockImplementation((ref, ...rest) => {
      const [options, next, error] = typeof rest[0] === 'function' ? [undefined, ...rest] : rest;
      const entry = { ref, options, next, error, stopped: false };
      listeners.push(entry);
      return () => { entry.stopped = true; };
    });
  });
  const betListener = () => listeners.find((item) => item.ref.collection === 'bets');
  const votesListener = (code = 'abc123') => listeners.find((item) => item.ref.path === `bets/${code}/votes`);
  const betSnap = (data, fromCache = false, hasPendingWrites = false) => ({
    id: 'abc123', exists: () => Boolean(data), data: () => data, metadata: { fromCache, hasPendingWrites },
  });
  const voteSnap = (docs, fromCache = false, hasPendingWrites = false) => ({
    docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data })),
    metadata: { fromCache, hasPendingWrites },
  });
  const maya = { voterId: 'maya', name: 'Maya', optionId: 'a', at: { seconds: 2, nanoseconds: 0 } };

  test('subscribeBet waits for both, then merges; a vote doc wins over its array entry', () => {
    const onChange = jest.fn();
    const stop = subscribeBet('abc123', onChange);
    betListener().next(betSnap(stored));
    expect(onChange).not.toHaveBeenCalled();
    votesListener().next(voteSnap({ sam: { voterId: 'sam', name: 'Sammy', optionId: 'a', at: { seconds: 9, nanoseconds: 0 } } }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].votes).toEqual([
      { voterId: 'jack', name: 'Jack', optionId: 'a' },
      { voterId: 'sam', name: 'Sammy', optionId: 'a', at: 9000 },
    ]);
    votesListener().next(voteSnap({}));
    expect(onChange.mock.calls[1][0].votes).toEqual(stored.votes);
    stop();
    expect(listeners.every((item) => item.stopped)).toBe(true);
  });

  test('subscribeBet on rules without per-voter docs shows the array once the votes listen is refused', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().error(denied());
    betListener().next(betSnap(stored));
    expect(onChange).toHaveBeenCalledWith({ id: 'abc123', ...stored }, undefined, { fromCache: false });
  });

  test('subscribeBet still reports a gone bet and a bet listen error', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    betListener().next(betSnap(null));
    expect(onChange).toHaveBeenLastCalledWith(null, undefined, { fromCache: false });
    const err = new Error('offline');
    betListener().error(err);
    expect(onChange).toHaveBeenLastCalledWith(undefined, err);
  });

  test('subscribeBet listens to the bet doc and its votes with metadata changes; My bets votes without', () => {
    subscribeBet('abc123', () => {});
    expect(betListener().options).toEqual({ includeMetadataChanges: true });
    // A cache to server flip with the same docs is how the votes learn they
    // are confirmed.
    expect(votesListener().options).toEqual({ includeMetadataChanges: true });
    subscribeMyBets('creator', () => {});
    listeners[listeners.length - 1].next({ docs: [{ id: 'one', data: () => ({ createdAt: 1, votes: [] }) }] });
    expect(votesListener('one').options).toBeUndefined();
  });

  test('subscribeBet reports a cache miss, then the metadata-only server miss', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    betListener().next(betSnap(null, true));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(null, undefined, { fromCache: true });
    // A repeat of the same miss is not reported again.
    betListener().next(betSnap(null, true));
    expect(onChange).toHaveBeenCalledTimes(1);
    betListener().next(betSnap(null, false));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(null, undefined, { fromCache: false });
    betListener().next(betSnap(null, false));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('subscribeBet reports a server confirmation once with the same object, then skips metadata-only snapshots, but not a vote doc update', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    betListener().next(betSnap(stored, true));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][2]).toEqual({ fromCache: true });
    // The same data confirmed by the server: the same object, fromCache false.
    betListener().next(betSnap({ ...stored, votes: stored.votes.map((vote) => ({ ...vote })) }, false));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0]).toBe(onChange.mock.calls[0][0]);
    expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false });
    betListener().next(betSnap({ ...stored }, false));
    votesListener().next(voteSnap({}, false));
    expect(onChange).toHaveBeenCalledTimes(2);
    votesListener().next(voteSnap({ maya }));
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange.mock.calls[2][0].votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    expect(onChange.mock.calls[2][2]).toEqual({ fromCache: false });
    // Changed data still emits.
    betListener().next(betSnap({ ...stored, status: 'closed' }, false));
    expect(onChange).toHaveBeenCalledTimes(4);
    expect(onChange.mock.calls[3][0].status).toBe('closed');
  });

  test('subscribeBet: once the server confirmed the bet, a stale cache snapshot is ignored until the next server one', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    const fresh = { ...stored, votes: [...stored.votes, { voterId: 'maya', name: 'Maya', optionId: 'a' }] };
    betListener().next(betSnap(fresh, false));
    expect(onChange).toHaveBeenCalledTimes(1);
    betListener().next(betSnap(stored, true));
    betListener().next(betSnap(null, true));
    expect(onChange).toHaveBeenCalledTimes(1);
    betListener().next(betSnap({ ...fresh, status: 'closed' }, false));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith({ id: 'abc123', ...fresh, status: 'closed' }, undefined, { fromCache: false });
  });

  test('subscribeBet: once the server confirmed the vote docs, a stale cache vote snapshot is ignored until the next server one', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    betListener().next(betSnap(stored, false));
    votesListener().next(voteSnap({ maya }, false));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    votesListener().next(voteSnap({}, true));
    expect(onChange).toHaveBeenCalledTimes(1);
    votesListener().next(voteSnap({ maya: { ...maya, optionId: 'b' } }, false));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0].votes.find((vote) => vote.voterId === 'maya').optionId).toBe('b');
  });

  test('subscribeBet: after the server confirmed the bet, a pending local write from the cache is reported; plain stale cache is not', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    betListener().next(betSnap(stored, false));
    expect(onChange).toHaveBeenCalledTimes(1);
    // A write made here while Watch is stalled.
    betListener().next(betSnap({ ...stored, status: 'closed' }, true, true));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith(
      { id: 'abc123', ...stored, status: 'closed' }, undefined, { fromCache: false, hasPendingWrites: true },
    );
    // Plain stale cache is still ignored.
    betListener().next(betSnap(stored, true, false));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('subscribeBet: after the server confirmed the vote docs, a pending local pick from the cache is reported; plain stale cache is not', () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    betListener().next(betSnap(stored, false));
    votesListener().next(voteSnap({}, false));
    expect(onChange).toHaveBeenCalledTimes(1);
    votesListener().next(voteSnap({ maya }, true, true));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][0].votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false, hasPendingWrites: true });
    votesListener().next(voteSnap({}, true, false));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test('subscribeBet: a pending local write from the cache neither confirms the bet nor cancels the fresh read', async () => {
    const onChange = jest.fn();
    subscribeBet('abc123', onChange);
    votesListener().next(voteSnap({}));
    betListener().next(betSnap(JSON.parse(JSON.stringify(stored)), true));
    betListener().next(betSnap({ ...stored, status: 'closed' }, true, true));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1][2]).toEqual({ fromCache: true, hasPendingWrites: true });
    // Not confirmed: a later cache snapshot still counts.
    betListener().next(betSnap({ ...stored, status: 'settled' }, true, false));
    expect(onChange).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ id: 'abc123', ...stored }, undefined, { fromCache: false });
  });

  describe('a bet listener stuck on the cache reads the bet once in a transaction', () => {
    const fresh = () => ({ ...stored, votes: [...stored.votes, { voterId: 'maya', name: 'Maya', optionId: 'a' }] });
    // Opens the tally on the cached (stale) copy of the current stored doc;
    // tests change `stored` afterwards to stand for the server's copy.
    const start = () => {
      const onChange = jest.fn();
      const stop = subscribeBet('abc123', onChange);
      // Live rules: picks in the bet doc's array. Once denied, no votes listener.
      votesListener()?.error(denied());
      const cached = JSON.parse(JSON.stringify(stored));
      betListener().next(betSnap(cached, true));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenLastCalledWith({ id: 'abc123', ...cached }, undefined, { fromCache: true });
      return { onChange, stop };
    };

    test('the fresh read comes before useLiveBet gives up on a first-load cache miss', () => {
      expect(STALE_BET_FRESH_READ_MS).toBe(3000);
      expect(STALE_BET_FRESH_READ_MS).toBeLessThan(CACHE_MISS_GRACE_MS);
    });

    test('no server snapshot in time: one read-only transaction, then the fresh votes', async () => {
      const { onChange } = start();
      stored = fresh();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS - 1);
      expect(runTransaction).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(tx.get).toHaveBeenCalledTimes(1);
      expect(tx.get.mock.calls[0][0]).toEqual({ collection: 'bets', id: 'abc123' });
      expect(tx.update).not.toHaveBeenCalled();
      expect(tx.set).not.toHaveBeenCalled();
      expect(tx.delete).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0].votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
      expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false });
      // Only once, and later listener snapshots still report as before.
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 5);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      betListener().next(betSnap({ ...stored, status: 'closed' }, false));
      expect(onChange).toHaveBeenCalledTimes(3);
      expect(onChange.mock.calls[2][0].status).toBe('closed');
    });

    test('a server snapshot before the timer: no read', async () => {
      const { onChange } = start();
      betListener().next(betSnap(fresh(), false));
      expect(onChange).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 2);
      expect(runTransaction).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    test('a first snapshot from the server: no read', async () => {
      subscribeBet('abc123', jest.fn());
      betListener().next(betSnap(stored, false));
      betListener().next(betSnap(stored, true));
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 2);
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('unsubscribed before the timer: no read', async () => {
      const { onChange, stop } = start();
      stop();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 2);
      expect(runTransaction).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    test('a server snapshot while the read is in flight wins: the read is dropped', async () => {
      let land;
      runTransaction.mockImplementationOnce((_db, run) => new Promise((resolve) => {
        land = () => resolve(run(tx));
      }));
      const { onChange } = start();
      stored = fresh();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      betListener().next(betSnap({ ...stored, status: 'closed' }, false));
      expect(onChange).toHaveBeenCalledTimes(2);
      land();
      await jest.advanceTimersByTimeAsync(0);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0].status).toBe('closed');
    });

    test('unsubscribed while the read is in flight: no emit', async () => {
      let land;
      runTransaction.mockImplementationOnce((_db, run) => new Promise((resolve) => {
        land = () => resolve(run(tx));
      }));
      const { onChange, stop } = start();
      stored = fresh();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      stop();
      land();
      await jest.advanceTimersByTimeAsync(0);
      expect(onChange).toHaveBeenCalledTimes(1);
    });

    test('a missing doc or a failed read: no emit, never gone', async () => {
      const base = stored;
      const missing = start();
      stored = null;
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(missing.onChange).toHaveBeenCalledTimes(1);
      missing.stop();

      listeners = [];
      stored = base;
      const broken = start();
      runTransaction.mockRejectedValueOnce(new Error('unavailable'));
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(2);
      expect(broken.onChange).toHaveBeenCalledTimes(1);
      expect(broken.onChange.mock.calls.some(([next]) => next === null)).toBe(false);
    });

    test('a bet the server confirmed earlier this session that the read finds missing is gone', async () => {
      const first = jest.fn();
      const stopFirst = subscribeBet('abc123', first);
      votesListener()?.error(denied());
      betListener().next(betSnap(stored, false));
      stopFirst();
      listeners = [];
      const { onChange } = start();
      stored = null;
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith(null, undefined, { fromCache: false });
    });

    test('a bet the server confirmed earlier: a failed read is not gone', async () => {
      const stopFirst = subscribeBet('abc123', jest.fn());
      votesListener()?.error(denied());
      betListener().next(betSnap(stored, false));
      stopFirst();
      listeners = [];
      const { onChange } = start();
      runTransaction.mockRejectedValueOnce(new Error('unavailable'));
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange.mock.calls.some(([next]) => next === null)).toBe(false);
    });

    test('a cache miss first: the read loads the bet as a server answer', async () => {
      const onChange = jest.fn();
      subscribeBet('abc123', onChange);
      votesListener().next(voteSnap({}));
      betListener().next(betSnap(null, true));
      expect(onChange).toHaveBeenLastCalledWith(null, undefined, { fromCache: true });
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange).toHaveBeenLastCalledWith({ id: 'abc123', ...stored }, undefined, { fromCache: false });
    });

    test('identical data: the same object once more as fromCache false, and the next vote update too', async () => {
      const onChange = jest.fn();
      subscribeBet('abc123', onChange);
      votesListener().next(voteSnap({}));
      betListener().next(betSnap(JSON.parse(JSON.stringify(stored)), true));
      expect(onChange).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      // Votes already confirmed by the server: no vote read.
      expect(liteGetDocs).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0]).toBe(onChange.mock.calls[0][0]);
      expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false });
      votesListener().next(voteSnap({ maya }));
      expect(onChange).toHaveBeenCalledTimes(3);
      expect(onChange.mock.calls[2][2]).toEqual({ fromCache: false });
    });

    test('after the fresh read, a stale cache snapshot is ignored', async () => {
      const { onChange } = start();
      const cached = JSON.parse(JSON.stringify(stored));
      stored = fresh();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(onChange).toHaveBeenCalledTimes(2);
      betListener().next(betSnap(cached, true));
      expect(onChange).toHaveBeenCalledTimes(2);
      betListener().next(betSnap({ ...stored, status: 'closed' }, false));
      expect(onChange).toHaveBeenCalledTimes(3);
      expect(onChange.mock.calls[2][0].status).toBe('closed');
    });
  });

  describe('vote docs stuck on the cache are read once with Firestore Lite', () => {
    const liteSnap = (docs) => ({
      docs: Object.entries(docs).map(([id, data]) => ({ id, data: () => data })),
    });
    // A Lite Timestamp: voteFromDoc reads it with toMillis.
    const at = (seconds) => ({ seconds, nanoseconds: 0, toMillis: () => seconds * 1000 });
    const ids = (call) => call[0].votes.map((vote) => `${vote.voterId}:${vote.optionId}`);
    // The bet confirmed by the server; the vote docs only from the cache,
    // where Sam's switch to a is missing.
    const start = () => {
      const onChange = jest.fn();
      const stop = subscribeBet('abc123', onChange);
      betListener().next(betSnap(stored, false));
      votesListener().next(voteSnap({ sam: { voterId: 'sam', name: 'Sam', optionId: 'b', at: { seconds: 1, nanoseconds: 0 } } }, true));
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(ids(onChange.mock.calls[0])).toEqual(['jack:a', 'sam:b']);
      return { onChange, stop };
    };

    test('no server vote snapshot in time: one Lite read, then the merged fresh picks', async () => {
      liteGetDocs.mockResolvedValueOnce(liteSnap({
        sam: { voterId: 'sam', name: 'Sam', optionId: 'a', at: at(5) },
        maya: { voterId: 'maya', name: 'Maya', optionId: 'b', at: at(6) },
      }));
      const { onChange } = start();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS - 1);
      expect(liteGetDocs).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      expect(liteGetDocs).toHaveBeenCalledTimes(1);
      expect(liteGetDocs.mock.calls[0][0]).toEqual({ lite: true, path: 'bets/abc123/votes' });
      expect(liteGetFirestore).toHaveBeenCalledWith(app);
      // The bet was already confirmed: only the votes are read.
      expect(runTransaction).not.toHaveBeenCalled();
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(ids(onChange.mock.calls[1])).toEqual(['jack:a', 'sam:a', 'maya:b']);
      expect(onChange.mock.calls[1][0].votes.find((vote) => vote.voterId === 'maya').at).toBe(6000);
      expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false });
      // Confirmed now: a stale cache vote snapshot changes nothing.
      votesListener().next(voteSnap({}, true));
      expect(onChange).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 5);
      expect(liteGetDocs).toHaveBeenCalledTimes(1);
    });

    test('both stuck: the bet and the votes are read, and reported once', async () => {
      liteGetDocs.mockResolvedValueOnce(liteSnap({ maya: { voterId: 'maya', name: 'Maya', optionId: 'a', at: at(6) } }));
      const onChange = jest.fn();
      subscribeBet('abc123', onChange);
      betListener().next(betSnap(JSON.parse(JSON.stringify(stored)), true));
      votesListener().next(voteSnap({}, true));
      expect(onChange).toHaveBeenCalledTimes(1);
      stored = { ...stored, status: 'closed' };
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(liteGetDocs).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(onChange.mock.calls[1][0].status).toBe('closed');
      expect(ids(onChange.mock.calls[1])).toEqual(['jack:a', 'sam:b', 'maya:a']);
      expect(onChange.mock.calls[1][2]).toEqual({ fromCache: false });
    });

    test('a server vote snapshot before the timer: no Lite read', async () => {
      const { onChange } = start();
      votesListener().next(voteSnap({ sam: { voterId: 'sam', name: 'Sam', optionId: 'a', at: { seconds: 5, nanoseconds: 0 } } }, false));
      expect(onChange).toHaveBeenCalledTimes(2);
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS * 2);
      expect(liteGetDocs).not.toHaveBeenCalled();
    });

    test('a denied Lite read: the rules have no per-voter docs, and the votes stay as they were', async () => {
      liteGetDocs.mockRejectedValueOnce(denied());
      const { onChange } = start();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(liteGetDocs).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      // Learned: the next subscribeBet opens no votes listener.
      listeners = [];
      subscribeBet('abc123', jest.fn());
      expect(votesListener()).toBeUndefined();
    });

    test('a Lite read that fails otherwise changes no votes', async () => {
      liteGetDocs.mockRejectedValueOnce(Object.assign(new Error('unavailable'), { code: 'unavailable' }));
      const { onChange } = start();
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(liteGetDocs).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledTimes(1);
      // Still unconfirmed: a later cache snapshot still counts.
      votesListener().next(voteSnap({}, true));
      expect(onChange).toHaveBeenCalledTimes(2);
      expect(ids(onChange.mock.calls[1])).toEqual(['jack:a', 'sam:b']);
      listeners = [];
      subscribeBet('abc123', jest.fn());
      expect(votesListener()).toBeDefined();
    });

    test('vote docs already known to be denied: no Lite read', async () => {
      const onChange = jest.fn();
      subscribeBet('abc123', onChange);
      votesListener().error(denied());
      betListener().next(betSnap(JSON.parse(JSON.stringify(stored)), true));
      await jest.advanceTimersByTimeAsync(STALE_BET_FRESH_READ_MS);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(liteGetDocs).not.toHaveBeenCalled();
    });
  });

  test('subscribeMyBets merges each bet\'s vote docs and closes listeners with the list', () => {
    const onChange = jest.fn();
    const stop = subscribeMyBets('creator', onChange);
    const list = listeners[0];
    list.next({ docs: [
      { id: 'one', data: () => ({ createdAt: 1, votes: [{ voterId: 'jack', name: 'Jack', optionId: 'a', at: 1 }] }) },
      { id: 'two', data: () => ({ createdAt: 2, votes: [] }) },
    ] });
    expect(onChange.mock.calls[0][0].map((bet) => bet.id)).toEqual(['two', 'one']);
    votesListener('one').next(voteSnap({ maya: { voterId: 'maya', name: 'Maya', optionId: 'b', at: { seconds: 2, nanoseconds: 0 } } }));
    expect(onChange.mock.calls[1][0][1].votes.map((vote) => vote.voterId)).toEqual(['jack', 'maya']);
    list.next({ docs: [{ id: 'two', data: () => ({ createdAt: 2, votes: [] }) }] });
    expect(votesListener('one').stopped).toBe(true);
    stop();
    expect(listeners.every((item) => item.stopped)).toBe(true);
  });
});

describe('a session that learns the rules deny vote docs', () => {
  const voteWrites = () => [...tx.set.mock.calls, ...tx.update.mock.calls].filter(([ref]) => isVoteRef(ref));
  const voteReads = () => tx.get.mock.calls.filter(([ref]) => isVoteRef(ref));

  test('a denied vote-doc read is remembered: later picks, renames and reads skip vote docs', async () => {
    voteRules = false;
    await expect(readVoteDocs('abc123')).resolves.toEqual([]);
    expect(getDocs).toHaveBeenCalledTimes(1);

    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(voteWrites()).toEqual([]);
    expect(stored.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    expect(rememberBet).toHaveBeenCalledWith('maya', 'abc123');

    await renameVote('abc123', 'maya', 'May');
    expect(runTransaction).toHaveBeenCalledTimes(2);
    expect(voteReads()).toEqual([]);
    expect(stored.votes[2].name).toBe('May');

    await readVoteDocs('other');
    expect(getDocs).toHaveBeenCalledTimes(1);
    // Settling still reads fresh; still denied, it settles from the array.
    await settleBet('abc123', 'a');
    expect(getDocs).toHaveBeenCalledTimes(2);
    expect(stored.settlement.winners.map((winner) => winner.voterId)).toEqual(['jack', 'maya']);
  });

  describe('settle, undo, call off and delete read vote docs fresh', () => {
    const maya = { voterId: 'maya', name: 'Maya', optionId: 'a', at: { seconds: 8, nanoseconds: 0 } };
    // A session that saw the old rules, then the per-voter rules deployed.
    const learnDeniedThenDeploy = async () => {
      voteRules = false;
      await readVoteDocs('abc123');
      voteRules = true;
      voteDocs.maya = maya;
      getDocs.mockClear();
      await expect(readVoteDocs('abc123')).resolves.toEqual([]);
      expect(getDocs).not.toHaveBeenCalled();
    };

    test('settleBet counts the vote-doc pick, and the read clears the flag', async () => {
      await learnDeniedThenDeploy();
      await settleBet('abc123', 'a');
      expect(stored.settlement.winners).toEqual([{ voterId: 'jack', name: 'Jack' }, { voterId: 'maya', name: 'Maya' }]);
      expect(stored.settlement.recipients).toContainEqual({ voterId: 'maya', won: true });
      expect(getDocs).toHaveBeenCalledTimes(1);
      await expect(readVoteDocs('abc123')).resolves.toEqual([expect.objectContaining({ voterId: 'maya' })]);
      expect(getDocs).toHaveBeenCalledTimes(2);
    });

    test('callOffBet and undoSettle hand back the vote-doc pick', async () => {
      await learnDeniedThenDeploy();
      const off = await callOffBet('abc123');
      expect(off.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);

      stored = { ...stored, calledOff: false, status: 'closed', winnerId: 'a', settledAt: { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 } };
      voteRules = false;
      await readVoteDocs('abc123');
      voteRules = true;
      const reopened = await undoSettle('abc123');
      expect(reopened.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    });

    test('the delete fallback deletes the vote doc with the bet', async () => {
      await learnDeniedThenDeploy();
      auth.currentUser.getIdToken = jest.fn(async () => 'id-token');
      global.fetch = jest.fn(async () => ({ ok: false, status: 503, json: async () => ({ error: 'not-configured' }) }));
      try {
        await deleteBet('abc123');
      } finally {
        delete global.fetch;
      }
      expect(tx.delete.mock.calls).toEqual([
        [{ collection: 'bets/abc123/votes', id: 'maya' }],
        [{ collection: 'bets', id: 'abc123' }],
      ]);
      expect(voteDocs).toEqual({});
      expect(stored).toBeNull();
    });

    test('a denied fresh read returns none and still sets the flag', async () => {
      voteRules = false;
      await expect(readVoteDocs('abc123', { fresh: true })).resolves.toEqual([]);
      await readVoteDocs('abc123');
      expect(getDocs).toHaveBeenCalledTimes(1);
    });
  });

  test('a denied vote listen is remembered: the next subscribeBet opens no votes listener', () => {
    const listeners = [];
    onSnapshot.mockImplementation((ref, ...rest) => {
      const [next, error] = typeof rest[0] === 'function' ? rest : rest.slice(1);
      listeners.push({ ref, next, error });
      return () => {};
    });
    subscribeBet('abc123', () => {});
    listeners.find((item) => item.ref.path === 'bets/abc123/votes').error(denied());
    const onChange = jest.fn();
    subscribeBet('two', onChange);
    expect(listeners.filter((item) => item.ref.path).map((item) => item.ref.path)).toEqual(['bets/abc123/votes']);
    listeners[listeners.length - 1].next({ id: 'two', exists: () => true, data: () => stored, metadata: { fromCache: false } });
    expect(onChange).toHaveBeenCalledWith({ id: 'two', ...stored }, undefined, { fromCache: false });
  });

  test('a denied pick whose array fallback succeeds is remembered: the next pick is one transaction', async () => {
    voteRules = false;
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    expect(runTransaction).toHaveBeenCalledTimes(2);
    runTransaction.mockClear();
    tx.set.mockClear();
    await castVote('abc123', { voterId: 'lee', name: 'Lee', optionId: 'b' });
    expect(runTransaction).toHaveBeenCalledTimes(1);
    expect(voteWrites()).toEqual([]);
  });

  test('a denied rename read is remembered after its array fallback', async () => {
    voteRules = false;
    await renameVote('abc123', 'jack', 'John');
    expect(voteReads()).toHaveLength(1);
    tx.get.mockClear();
    await renameVote('abc123', 'jack', 'Johnny');
    expect(voteReads()).toEqual([]);
    expect(stored.votes[0].name).toBe('Johnny');
  });

  test('a denied pick whose fallback also fails teaches nothing (the bet closed meanwhile)', async () => {
    let attempt = 0;
    const realRun = runTransaction.getMockImplementation();
    runTransaction.mockImplementation(async (db, run) => {
      attempt += 1;
      if (attempt === 1) throw denied();
      if (attempt === 2) throw Object.assign(new Error('This bet is closed.'), { code: 'permission-denied' });
      return realRun(db, run);
    });
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toThrow('This bet is closed.');
    await castVote('abc123', { voterId: 'maya', name: '', optionId: 'a' });
    expect(voteDocs.maya).toMatchObject({ voterId: 'maya', optionId: 'a' });
  });

  test('other errors are not swallowed or remembered', async () => {
    const offline = Object.assign(new Error('offline'), { code: 'unavailable' });
    getDocs.mockRejectedValueOnce(offline);
    await expect(readVoteDocs('abc123')).rejects.toBe(offline);
    await readVoteDocs('abc123');
    expect(getDocs).toHaveBeenCalledTimes(2);

    runTransaction.mockRejectedValueOnce(offline);
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toBe(offline);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    await castVote('abc123', { voterId: 'maya', name: '', optionId: 'a' });
    expect(voteDocs.maya).toMatchObject({ optionId: 'a' });
  });

  test('with the per-voter rules deployed, every call keeps using vote docs', async () => {
    await readVoteDocs('abc123');
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    await renameVote('abc123', 'maya', 'May');
    await castVote('abc123', { voterId: 'maya', name: 'May', optionId: 'b' });
    await readVoteDocs('abc123');
    expect(getDocs).toHaveBeenCalledTimes(2);
    expect(voteDocs.maya).toMatchObject({ voterId: 'maya', name: 'May', optionId: 'b' });
    expect(stored.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam']);
    // Each pick reads the voter's own doc (first-pick check), and so does the rename.
    expect(voteReads()).toHaveLength(3);
  });
});

describe('first-pick push', () => {
  test('a friend\'s first pick (vote doc) requests the pick push once, after the commit', async () => {
    const committed = [];
    requestPickPush.mockImplementation(() => { committed.push(Boolean(voteDocs.maya)); });
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    expect(requestPickPush).toHaveBeenCalledTimes(1);
    expect(requestPickPush).toHaveBeenCalledWith('abc123');
    expect(committed).toEqual([true]);
    expect(requestBetPush).not.toHaveBeenCalled();
  });

  test('a side change or a re-pick with a vote doc does not request it', async () => {
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    requestPickPush.mockClear();
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'b' });
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'b' });
    expect(requestPickPush).not.toHaveBeenCalled();
  });

  test('a voter with only a legacy array entry writing their first vote doc is a re-pick', async () => {
    await castVote('abc123', { voterId: 'jack', name: 'Jack', optionId: 'b' });
    expect(voteDocs.jack).toMatchObject({ optionId: 'b' });
    expect(requestPickPush).not.toHaveBeenCalled();
  });

  test('an array entry with no side does not count as a pick', async () => {
    stored.votes = [...stored.votes, { voterId: 'lee', name: 'Lee' }];
    await castVote('abc123', { voterId: 'lee', name: 'Lee', optionId: 'a' });
    expect(requestPickPush).toHaveBeenCalledTimes(1);
  });

  test('the creator\'s own first pick does not request it', async () => {
    await castVote('abc123', { voterId: 'creator', name: 'Casey', optionId: 'a' });
    expect(requestPickPush).not.toHaveBeenCalled();
  });

  test('legacy array fallback: a first pick requests it; a side change does not', async () => {
    voteRules = false;
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    expect(stored.votes.map((vote) => vote.voterId)).toEqual(['jack', 'sam', 'maya']);
    expect(requestPickPush).toHaveBeenCalledTimes(1);
    // Now the session knows the rules deny vote docs: straight to the array.
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'b' });
    await castVote('abc123', { voterId: 'jack', name: 'Jack', optionId: 'b' });
    expect(requestPickPush).toHaveBeenCalledTimes(1);
    await castVote('abc123', { voterId: 'lee', name: '', optionId: 'b' });
    expect(requestPickPush).toHaveBeenCalledTimes(2);
  });

  test('a failed pick does not request it', async () => {
    runTransaction.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'unavailable' }));
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toThrow('offline');
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'zzz' })).rejects.toThrow('Pick one');
    runTransaction.mockRejectedValue(denied());
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(requestPickPush).not.toHaveBeenCalled();
  });

  test('a closed bet refuses the pick and requests nothing', async () => {
    stored.status = 'closed';
    await expect(castVote('abc123', { voterId: 'maya', optionId: 'a' })).rejects.toThrow('closed');
    expect(requestPickPush).not.toHaveBeenCalled();
  });

  test('a throwing request never fails the pick', async () => {
    requestPickPush.mockImplementation(() => { throw new Error('push broke'); });
    await expect(castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' })).resolves.toBeUndefined();
    expect(voteDocs.maya).toMatchObject({ optionId: 'a' });
    expect(rememberBet).toHaveBeenCalledWith('maya', 'abc123');
    voteRules = false;
    __resetVoteRulesForTests();
    await expect(castVote('abc123', { voterId: 'lee', name: 'Lee', optionId: 'a' })).resolves.toBeUndefined();
    expect(requestPickPush).toHaveBeenCalledTimes(2);
  });

  test('a rename never requests it', async () => {
    await renameVote('abc123', 'jack', 'John');
    await castVote('abc123', { voterId: 'maya', name: 'Maya', optionId: 'a' });
    requestPickPush.mockClear();
    await renameVote('abc123', 'maya', 'May');
    voteRules = false;
    __resetVoteRulesForTests();
    await renameVote('abc123', 'sam', 'Sammy');
    expect(requestPickPush).not.toHaveBeenCalled();
    expect(requestBetPush).not.toHaveBeenCalled();
  });
});

// Server-side Pro checks (docs/PRO.md): with the paywall on, new bets go
// through POST /api/bets; with it off, the client writes them as before.
describe('creating a bet', () => {
  const fields = {
    schemaVersion: 2, type: 'money-line', typeLabel: 'Money Line', question: 'Who wins?', stake: 'Pizza',
    options: [{ id: 'a', label: 'Bears' }, { id: 'b', label: 'Lions' }], createdByID: 'creator', createdByName: 'Jack',
  };
  const settled = {
    code: 'old123', schemaVersion: 2, type: 'money-line', typeLabel: 'Money Line', question: 'Who wins?', stake: 'Pizza',
    status: 'closed', winnerId: 'a', options: [{ id: 'a', label: 'Bears' }, { id: 'b', label: 'Lions' }], createdByID: 'creator',
  };
  const savedFlag = process.env.NEXT_PUBLIC_PRO_PAYWALL;
  const respond = (status, body) => {
    global.fetch = jest.fn(async () => ({
      ok: status < 300,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError('no json');
        return body;
      },
    }));
  };
  const getIdToken = jest.fn(async () => 'id-token');
  const SAVE_FAILED = 'Couldn’t save this bet. Try again.';
  const goOffline = () => jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
  const never = () => new Promise(() => {});
  // Lets the save's promise chain run, then moves the clock past the timeout.
  const timeOut = async () => {
    await jest.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS);
  };

  beforeEach(() => {
    stored = null;
    auth.currentUser = { uid: 'creator', providerData: [{ providerId: 'phone' }], getIdToken };
    getIdToken.mockClear();
    __resetCreateForTests();
    getDocFromServer.mockReset();
    getDocFromServer.mockImplementation(async () => ({ exists: () => false, data: () => undefined }));
    global.fetch = jest.fn(async () => {
      throw new Error('fetch must not be called');
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
    delete global.fetch;
    if (savedFlag === undefined) delete process.env.NEXT_PUBLIC_PRO_PAYWALL;
    else process.env.NEXT_PUBLIC_PRO_PAYWALL = savedFlag;
  });

  describe.each([undefined, '0', 'true'])('paywall off (NEXT_PUBLIC_PRO_PAYWALL=%p)', (flag) => {
    beforeEach(() => {
      if (flag === undefined) delete process.env.NEXT_PUBLIC_PRO_PAYWALL;
      else process.env.NEXT_PUBLIC_PRO_PAYWALL = flag;
    });

    test('Create writes bets/{code} from the client, as today, and never calls the route', async () => {
      const code = await saveBet(null, fields);
      expect(code).toMatch(/^[a-z2-9]{6}$/);
      expect(runTransaction).toHaveBeenCalledTimes(1);
      expect(tx.set).toHaveBeenCalledWith({ collection: 'bets', id: code }, {
        ...fields, schemaVersion: 2, code, status: 'open', winnerId: null, votes: [], createdAt: expect.any(Number),
      });
      expect(global.fetch).not.toHaveBeenCalled();
      expect(getIdToken).not.toHaveBeenCalled();
    });

    test('Run it back works for everyone through the client write, link and all', async () => {
      const code = await saveRematch(saveBet, settled, auth.currentUser, 'old123');
      expect(tx.set.mock.calls[0][1]).toMatchObject({ code, rematchOf: { code: 'old123' }, status: 'open' });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('rules without rematchOf: the client retry still drops the link', async () => {
      runTransaction.mockRejectedValueOnce(denied());
      await saveRematch(saveBet, settled, auth.currentUser, 'old123');
      expect(runTransaction).toHaveBeenCalledTimes(2);
      expect(tx.set.mock.calls[0][1]).not.toHaveProperty('rematchOf');
    });
  });

  describe('paywall on', () => {
    beforeEach(() => {
      process.env.NEXT_PUBLIC_PRO_PAYWALL = '1';
    });

    test('Create posts the fields to /api/bets with the ID token and never writes the bet itself', async () => {
      respond(200, { code: 'srv123' });
      await expect(saveBet(null, fields)).resolves.toBe('srv123');
      expect(global.fetch).toHaveBeenCalledWith('https://www.friendly-bets.com/api/bets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer id-token' },
        body: JSON.stringify({ fields }),
        signal: expect.any(AbortSignal),
      });
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('Run it back goes through the route with its rematch link', async () => {
      respond(200, { code: 'srv456' });
      await expect(saveRematch(saveBet, settled, auth.currentUser, 'old123')).resolves.toBe('srv456');
      expect(JSON.parse(global.fetch.mock.calls[0][1].body).fields.rematchOf).toEqual({ code: 'old123' });
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test.each([
      [403, 'pro-required'],
      [403, 'forbidden'],
      [400, 'invalid-bet'],
      [401, 'unauthorized'],
      [500, 'server'],
    ])('a %i %s is an error with that code and the generic save message', async (status, error) => {
      respond(status, { error });
      await expect(saveBet(null, fields)).rejects.toMatchObject({ code: error, message: 'Couldn’t save this bet. Try again.' });
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('a rematch refused for Pro is not retried without its link', async () => {
      respond(403, { error: 'pro-required' });
      await expect(saveRematch(saveBet, settled, auth.currentUser, 'old123')).rejects.toMatchObject({ code: 'pro-required' });
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('fails closed without server credentials: a 503 never falls back to the client write', async () => {
      respond(503, { error: 'not-configured' });
      await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'not-configured' });
      expect(runTransaction).not.toHaveBeenCalled();
      expect(tx.set).not.toHaveBeenCalled();
    });

    test('an ok answer without a code is an error, not a bet', async () => {
      respond(200, undefined);
      await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'create-failed' });
    });

    test('a request that never reaches the server is tagged offline', async () => {
      global.fetch = jest.fn(async () => {
        throw new TypeError('Failed to fetch');
      });
      await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('a token that can\'t refresh offline is tagged offline; nothing is sent', async () => {
      getIdToken.mockRejectedValueOnce(Object.assign(new Error('net'), { code: 'auth/network-request-failed' }));
      await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
      expect(global.fetch).not.toHaveBeenCalled();
    });

    test('nobody signed in: nothing is sent', async () => {
      auth.currentUser = null;
      await expect(saveBet(null, fields)).rejects.toThrow();
      expect(global.fetch).not.toHaveBeenCalled();
      expect(runTransaction).not.toHaveBeenCalled();
    });

    test('editing an existing bet is unchanged: a client update, no route', async () => {
      stored = { ...fields, status: 'open' };
      await expect(saveBet('abc123', { stake: 'Tacos' })).resolves.toBe('abc123');
      expect(stored.stake).toBe('Tacos');
      expect(global.fetch).not.toHaveBeenCalled();
    });
  });

  // QA: offline, a save sat on "Getting it ready…" ~35s, then showed
  // Firestore's "Connection failed.". A create that can't reach the network
  // fails fast with the generic save line, and the retry never makes two bets.
  describe('a save that can\'t reach the network', () => {
    describe('paywall off (the client transaction)', () => {
      beforeEach(() => {
        delete process.env.NEXT_PUBLIC_PRO_PAYWALL;
      });

      test('already offline: fails at once with the save line, nothing is written', async () => {
        goOffline();
        await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
        expect(runTransaction).not.toHaveBeenCalled();
        expect(stored).toBeNull();
      });

      test('Firestore\'s "Connection failed." becomes the save line', async () => {
        runTransaction.mockRejectedValueOnce(Object.assign(new Error('Connection failed.'), { code: 'unavailable' }));
        const err = await saveBet(null, fields).catch((e) => e);
        expect(err).toMatchObject({ code: 'unavailable', message: SAVE_FAILED });
        expect(err.message).not.toMatch(/Connection failed/);
      });

      test('a failure while the browser went offline becomes the save line', async () => {
        runTransaction.mockImplementationOnce(async () => {
          goOffline();
          throw new Error('Failed to get document because the client is offline.');
        });
        await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
      });

      test('permission-denied is passed through untouched', async () => {
        runTransaction.mockRejectedValueOnce(denied());
        await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'permission-denied' });
      });

      test('a hung write gives up after CREATE_TIMEOUT_MS with the save line', async () => {
        jest.useFakeTimers();
        expect(CREATE_TIMEOUT_MS).toBeGreaterThanOrEqual(10000);
        expect(CREATE_TIMEOUT_MS).toBeLessThanOrEqual(15000);
        runTransaction.mockImplementationOnce(never);
        const result = saveBet(null, fields).catch((e) => e);
        await jest.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS - 1);
        let settled = false;
        result.then(() => { settled = true; });
        await Promise.resolve();
        expect(settled).toBe(false);
        await jest.advanceTimersByTimeAsync(1);
        expect(await result).toMatchObject({ code: 'timeout', message: SAVE_FAILED });
      });

      test('the retry after a timeout: a save that landed late is the bet, never a second one', async () => {
        jest.useFakeTimers();
        let land;
        runTransaction.mockImplementationOnce((_db, run) => new Promise((resolve) => {
          land = () => resolve(run(tx));
        }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await first).toMatchObject({ code: 'timeout' });

        const retry = saveBet(null, fields);
        land();
        const code = await retry;
        expect(tx.set).toHaveBeenCalledTimes(1);
        expect(tx.set.mock.calls[0][0]).toEqual({ collection: 'bets', id: code });
        expect(runTransaction).toHaveBeenCalledTimes(1);
      });

      test('the retry after a timeout: a save that failed meanwhile is made fresh', async () => {
        jest.useFakeTimers();
        let fail;
        runTransaction.mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;

        const retry = saveBet(null, fields);
        fail(Object.assign(new Error('Connection failed.'), { code: 'unavailable' }));
        const code = await retry;
        expect(code).toMatch(/^[a-z2-9]{6}$/);
        expect(runTransaction).toHaveBeenCalledTimes(2);
        expect(tx.set).toHaveBeenCalledTimes(1);
      });

      test('the retry while the earlier save still hangs fails again without a second write', async () => {
        jest.useFakeTimers();
        runTransaction.mockImplementationOnce(never);
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        const retry = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await retry).toMatchObject({ code: 'timeout', message: SAVE_FAILED });
        expect(runTransaction).toHaveBeenCalledTimes(1);
      });

      test('a late save, then a retry with other fields: a new bet, not the earlier one', async () => {
        jest.useFakeTimers();
        let land;
        runTransaction.mockImplementationOnce((_db, run) => new Promise((resolve) => {
          land = () => resolve(run(tx));
        }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await first).toMatchObject({ code: 'timeout' });
        land();
        await jest.advanceTimersByTimeAsync(0);
        const earlier = tx.set.mock.calls[0][0].id;

        const code = await saveBet(null, { ...fields, stake: 'Tacos' });
        expect(code).not.toBe(earlier);
        expect(runTransaction).toHaveBeenCalledTimes(2);
        expect(tx.set).toHaveBeenCalledTimes(2);
      });

      test('a hung save never holds up a create with other fields', async () => {
        jest.useFakeTimers();
        runTransaction.mockImplementationOnce(never);
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;

        // No clock moves: it doesn't wait out the hung save.
        const code = await saveBet(null, { ...fields, stake: 'Tacos' });
        expect(code).toMatch(/^[a-z2-9]{6}$/);
        expect(runTransaction).toHaveBeenCalledTimes(2);
      });

      test('the stall cap drops a hung save: the same bet\'s retry then starts fresh', async () => {
        jest.useFakeTimers();
        expect(CREATE_STALL_CAP_MS).toBeGreaterThan(2 * CREATE_TIMEOUT_MS);
        runTransaction.mockImplementationOnce(never);
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        await jest.advanceTimersByTimeAsync(CREATE_STALL_CAP_MS - CREATE_TIMEOUT_MS);

        const code = await saveBet(null, fields);
        expect(code).toMatch(/^[a-z2-9]{6}$/);
        expect(runTransaction).toHaveBeenCalledTimes(2);
      });

      test('a retry still waiting when the cap passes starts fresh instead of timing out', async () => {
        jest.useFakeTimers();
        runTransaction.mockImplementationOnce(never);
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        await jest.advanceTimersByTimeAsync(CREATE_STALL_CAP_MS - 2 * CREATE_TIMEOUT_MS + 1000);

        const retry = saveBet(null, fields);
        await jest.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS - 1000);
        await expect(retry).resolves.toMatch(/^[a-z2-9]{6}$/);
        expect(runTransaction).toHaveBeenCalledTimes(2);
      });

      describe('a save that landed although its answer was lost', () => {
        const unavailable = () => Object.assign(new Error('Connection failed.'), { code: 'unavailable' });
        const snapOf = (data) => ({ exists: () => Boolean(data), data: () => data });
        // The doc the save wrote, as the server holds it.
        const written = () => tx.set.mock.calls[tx.set.mock.calls.length - 1][1];
        const serverHasWrite = () => getDocFromServer.mockImplementation(async () => snapOf(written()));

        test('a timeout, then the server has our bet: that is the save', async () => {
          jest.useFakeTimers();
          runTransaction.mockImplementationOnce(async (_db, run) => {
            await run(tx);
            return never();
          });
          serverHasWrite();
          const result = saveBet(null, fields);
          await timeOut();
          const code = await result;
          expect(code).toBe(written().code);
          expect(getDocFromServer).toHaveBeenCalledWith({ collection: 'bets', id: code });
          expect(tx.set).toHaveBeenCalledTimes(1);
        });

        test('a timeout, then nothing on the server: the save line with code timeout', async () => {
          jest.useFakeTimers();
          runTransaction.mockImplementationOnce(never);
          const result = saveBet(null, fields).catch((e) => e);
          await timeOut();
          expect(await result).toMatchObject({ code: 'timeout', message: SAVE_FAILED });
          expect(getDocFromServer).toHaveBeenCalledTimes(1);
        });

        test('a network error, then the server has our bet: that is the save', async () => {
          runTransaction.mockImplementationOnce(async (_db, run) => {
            await run(tx);
            throw unavailable();
          });
          serverHasWrite();
          const code = await saveBet(null, fields);
          expect(code).toBe(written().code);
          expect(tx.set).toHaveBeenCalledTimes(1);
        });

        test('a hung server check is capped: the error shows by CREATE_TIMEOUT_MS + CREATE_RECONCILE_MS', async () => {
          jest.useFakeTimers();
          expect(CREATE_RECONCILE_MS).toBeLessThanOrEqual(5000);
          runTransaction.mockImplementationOnce(never);
          getDocFromServer.mockImplementation(never);
          const result = saveBet(null, fields).catch((e) => e);
          let done = false;
          result.then(() => { done = true; });
          await jest.advanceTimersByTimeAsync(CREATE_TIMEOUT_MS + CREATE_RECONCILE_MS - 1);
          expect(done).toBe(false);
          await jest.advanceTimersByTimeAsync(1);
          expect(await result).toMatchObject({ code: 'timeout', message: SAVE_FAILED });
        });

        test('Firestore retrying a commit that landed finds our own doc: one bet, no collision', async () => {
          runTransaction.mockImplementationOnce(async (_db, run) => {
            await run(tx);
            // The commit landed but its answer was lost; the SDK runs it again.
            const landed = written();
            tx.get.mockImplementationOnce(async () => snapOf(landed));
            return run(tx);
          });
          const code = await saveBet(null, fields);
          expect(code).toBe(written().code);
          expect(tx.get.mock.calls.map(([ref]) => ref.id)).toEqual([code, code]);
          expect(tx.set).toHaveBeenCalledTimes(1);
        });

        test('the retry of a failed save reuses its code and finds its doc: no second bet', async () => {
          runTransaction.mockImplementationOnce(async (_db, run) => {
            await run(tx);
            throw unavailable();
          });
          getDocFromServer.mockRejectedValueOnce(unavailable());
          const err = await saveBet(null, fields).catch((e) => e);
          expect(err).toMatchObject({ code: 'unavailable', message: SAVE_FAILED });
          const first = written();

          tx.get.mockImplementationOnce(async () => snapOf(first));
          const code = await saveBet(null, fields);
          expect(code).toBe(first.code);
          expect(tx.get.mock.calls.map(([ref]) => ref.id)).toEqual([first.code, first.code]);
          expect(tx.set).toHaveBeenCalledTimes(1);
        });

        test('a retry with only the close time changed is a new bet: new code, new closesAt', async () => {
          runTransaction.mockRejectedValueOnce(unavailable());
          await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'unavailable' });
          const tried = getDocFromServer.mock.calls[0][0].id;

          const code = await saveBet(null, { ...fields, closesAt: 999 });
          expect(code).not.toBe(tried);
          expect(tx.set).toHaveBeenCalledTimes(1);
          expect(tx.set.mock.calls[0][0]).toEqual({ collection: 'bets', id: code });
          expect(written().closesAt).toBe(999);
        });

        test('a hung save never holds up a retry with only the close time changed', async () => {
          jest.useFakeTimers();
          runTransaction.mockImplementationOnce(never);
          const first = saveBet(null, fields).catch((e) => e);
          await timeOut();
          await jest.advanceTimersByTimeAsync(CREATE_RECONCILE_MS);
          expect(await first).toMatchObject({ code: 'timeout' });
          const tried = getDocFromServer.mock.calls[0][0].id;

          // No clock moves: it doesn't wait out the hung save.
          const code = await saveBet(null, { ...fields, closesAt: 999 });
          expect(code).not.toBe(tried);
          expect(runTransaction).toHaveBeenCalledTimes(2);
          expect(written().closesAt).toBe(999);
        });

        test('the retry of a save that never wrote writes the same code once', async () => {
          runTransaction.mockRejectedValueOnce(unavailable());
          await saveBet(null, fields).catch((e) => e);
          const tried = getDocFromServer.mock.calls[0][0].id;

          const code = await saveBet(null, fields);
          expect(code).toBe(tried);
          expect(tx.set).toHaveBeenCalledTimes(1);
          expect(tx.set.mock.calls[0][0]).toEqual({ collection: 'bets', id: tried });
        });

        test('after a save succeeds, the same fields make a new bet', async () => {
          const first = await saveBet(null, fields);
          const second = await saveBet(null, fields);
          expect(second).not.toBe(first);
          expect(tx.set).toHaveBeenCalledTimes(2);
        });

        test('someone else\'s doc at the code is a collision: a new code is picked', async () => {
          tx.get.mockImplementationOnce(async () => snapOf({ code: 'taken', createdByID: 'someone-else', createdAt: 1 }));
          const code = await saveBet(null, fields);
          const [firstRef, secondRef] = tx.get.mock.calls.map(([ref]) => ref);
          expect(secondRef.id).not.toBe(firstRef.id);
          expect(code).toBe(secondRef.id);
          expect(tx.set).toHaveBeenCalledTimes(1);
          expect(tx.set.mock.calls[0][0]).toEqual({ collection: 'bets', id: code });
        });

        test('our own uid but another createdAt is a collision too', async () => {
          tx.get.mockImplementationOnce(async () => snapOf({ createdByID: 'creator', createdAt: -1 }));
          const code = await saveBet(null, fields);
          expect(code).toBe(tx.get.mock.calls[1][0].id);
          expect(tx.get.mock.calls[1][0].id).not.toBe(tx.get.mock.calls[0][0].id);
        });
      });

      test('Run it back offline fails at once with the save line, not retried without its link', async () => {
        goOffline();
        await expect(saveRematch(saveBet, settled, auth.currentUser, 'old123'))
          .rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
        expect(runTransaction).not.toHaveBeenCalled();
      });
    });

    describe('paywall on (POST /api/bets)', () => {
      beforeEach(() => {
        process.env.NEXT_PUBLIC_PRO_PAYWALL = '1';
      });

      test('already offline: fails at once; no token, no request', async () => {
        goOffline();
        await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
        expect(getIdToken).not.toHaveBeenCalled();
        expect(global.fetch).not.toHaveBeenCalled();
      });

      test('an HTTP failure while the browser reports offline is the save line', async () => {
        respond(502, undefined);
        global.fetch.mockImplementationOnce(async () => {
          goOffline();
          return { ok: false, status: 502, json: async () => ({}) };
        });
        await expect(saveBet(null, fields)).rejects.toMatchObject({ code: 'offline', message: SAVE_FAILED });
      });

      test('a hung request gives up after CREATE_TIMEOUT_MS; the retry waits on it and makes one bet', async () => {
        jest.useFakeTimers();
        let answer;
        global.fetch = jest.fn(() => new Promise((resolve) => { answer = resolve; }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await first).toMatchObject({ code: 'timeout', message: SAVE_FAILED });

        const retry = saveBet(null, fields);
        answer({ ok: true, status: 200, json: async () => ({ code: 'srv789' }) });
        await expect(retry).resolves.toBe('srv789');
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      test('a late answer, then a retry with other fields: a new bet, not the earlier one', async () => {
        jest.useFakeTimers();
        let answer;
        global.fetch = jest.fn()
          .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }))
          .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ code: 'srv222' }) }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        answer({ ok: true, status: 200, json: async () => ({ code: 'srv111' }) });
        await jest.advanceTimersByTimeAsync(0);

        await expect(saveBet(null, { ...fields, stake: 'Tacos' })).resolves.toBe('srv222');
        expect(global.fetch).toHaveBeenCalledTimes(2);
      });

      test('a hung request never holds up a create with other fields', async () => {
        jest.useFakeTimers();
        global.fetch = jest.fn()
          .mockImplementationOnce(never)
          .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ code: 'srv333' }) }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;

        await expect(saveBet(null, { ...fields, stake: 'Tacos' })).resolves.toBe('srv333');
        expect(global.fetch).toHaveBeenCalledTimes(2);
      });

      test('the stall cap aborts a hung request; the same bet\'s retry then starts fresh', async () => {
        jest.useFakeTimers();
        let signal;
        global.fetch = jest.fn()
          .mockImplementationOnce((_url, init) => {
            signal = init.signal;
            return new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
            });
          })
          .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ code: 'srv444' }) }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        // A retry before the cap still waits on it, and doesn't abort it.
        const early = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await early).toMatchObject({ code: 'timeout' });
        expect(signal.aborted).toBe(false);

        await jest.advanceTimersByTimeAsync(CREATE_STALL_CAP_MS - 2 * CREATE_TIMEOUT_MS);
        expect(signal.aborted).toBe(true);
        await expect(saveBet(null, fields)).resolves.toBe('srv444');
        expect(global.fetch).toHaveBeenCalledTimes(2);
      });

      test('a token refresh still hung at the cap sends nothing when it comes back', async () => {
        jest.useFakeTimers();
        let token;
        getIdToken.mockImplementationOnce(() => new Promise((resolve) => { token = resolve; }));
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        await first;
        await jest.advanceTimersByTimeAsync(CREATE_STALL_CAP_MS - CREATE_TIMEOUT_MS);
        token('id-token');
        await jest.advanceTimersByTimeAsync(0);
        expect(global.fetch).not.toHaveBeenCalled();

        respond(200, { code: 'srv555' });
        await expect(saveBet(null, fields)).resolves.toBe('srv555');
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      test('a hung token refresh gives up too', async () => {
        jest.useFakeTimers();
        getIdToken.mockImplementationOnce(never);
        const first = saveBet(null, fields).catch((e) => e);
        await timeOut();
        expect(await first).toMatchObject({ code: 'timeout', message: SAVE_FAILED });
        expect(global.fetch).not.toHaveBeenCalled();
      });
    });
  });
});

describe('a pick or rename after the close time', () => {
  // The rules (beforeClose) refuse the write at the commit: nothing lands.
  const refuseAtCommit = () => runTransaction.mockImplementation(async (_db, run) => {
    const before = stored;
    await run(tx);
    stored = before;
    throw denied();
  });
  const pick = { voterId: 'maya', name: 'Maya', optionId: 'a' };

  test('copy and skew', () => {
    expect(PICKS_CLOSED).toBe('Picks closed before yours went in.');
    expect(CLOSE_SKEW_MS).toBe(2 * 60 * 1000);
  });

  test('a refused pick on a bet closing within the skew is picks-closed (vote doc and array fallback)', async () => {
    stored = { ...stored, closesAt: Date.now() + 60 * 1000 };
    refuseAtCommit();
    await expect(castVote('abc123', pick)).rejects.toMatchObject({ code: 'picks-closed', message: PICKS_CLOSED });
    expect(runTransaction).toHaveBeenCalledTimes(2);
    expect(rememberBet).not.toHaveBeenCalled();
    expect(requestPickPush).not.toHaveBeenCalled();
    expect(stored.votes).toHaveLength(2);
    // The failed fallback teaches nothing: the next pick tries the vote doc first.
    runTransaction.mockClear();
    await expect(castVote('abc123', pick)).rejects.toMatchObject({ code: 'picks-closed' });
    expect(runTransaction).toHaveBeenCalledTimes(2);
  });

  test('a refused pick on a bet whose close time has passed by the server is picks-closed', async () => {
    stored = { ...stored, closesAt: Date.now() + 1000 };
    refuseAtCommit();
    await expect(castVote('abc123', pick)).rejects.toThrow(PICKS_CLOSED);
  });

  test('a Timestamp close time counts the same way', async () => {
    const closesAt = Date.now() + 30 * 1000;
    stored = { ...stored, closesAt: { seconds: Math.floor(closesAt / 1000), nanoseconds: 0 } };
    // JSON copies drop methods, so give each read its own toMillis.
    const realGet = tx.get.getMockImplementation();
    tx.get.mockImplementation(async (ref) => {
      const snap = await realGet(ref);
      if (isVoteRef(ref)) return snap;
      const data = snap.data();
      return { exists: () => true, data: () => ({ ...data, closesAt: { ...data.closesAt, toMillis: () => closesAt } }) };
    });
    refuseAtCommit();
    await expect(castVote('abc123', pick)).rejects.toThrow(PICKS_CLOSED);
  });

  test('past the close time by this phone\'s clock, the pick stops before writing', async () => {
    stored = { ...stored, closesAt: Date.now() - 1000 };
    await expect(castVote('abc123', pick)).rejects.toMatchObject({ code: 'picks-closed', message: PICKS_CLOSED });
    expect(tx.set).not.toHaveBeenCalled();
    expect(tx.update).not.toHaveBeenCalled();
  });

  test.each([
    ['no close time', {}],
    ['a null close time', { closesAt: null }],
    ['a close time far ahead', { closesAt: Date.now() + 60 * 60 * 1000 }],
  ])('a refused pick on a bet with %s stays a plain refusal', async (_label, patch) => {
    stored = { ...stored, ...patch };
    refuseAtCommit();
    await expect(castVote('abc123', pick)).rejects.toMatchObject({ code: 'permission-denied' });
  });

  test('a settled or called-off bet still says This bet is closed.', async () => {
    stored = { ...stored, closesAt: Date.now() - 1000, calledOff: true };
    await expect(castVote('abc123', pick)).rejects.toThrow('This bet is closed.');
  });

  test('a refused rename on a bet closing within the skew is picks-closed', async () => {
    voteDocs.jack = { voterId: 'jack', name: 'Jack', optionId: 'a', at: { seconds: 1, nanoseconds: 0 } };
    stored = { ...stored, closesAt: Date.now() + 60 * 1000 };
    refuseAtCommit();
    await expect(renameVote('abc123', 'jack', 'John')).rejects.toMatchObject({ code: 'picks-closed', message: PICKS_CLOSED });
    expect(voteDocs.jack.name).toBe('Jack');
  });

  test('a refused rename with a close time far ahead stays a plain refusal', async () => {
    voteDocs.jack = { voterId: 'jack', name: 'Jack', optionId: 'a', at: { seconds: 1, nanoseconds: 0 } };
    stored = { ...stored, closesAt: Date.now() + 60 * 60 * 1000 };
    refuseAtCommit();
    await expect(renameVote('abc123', 'jack', 'John')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  test('once the session uses the array (old rules), a late refusal there is picks-closed too', async () => {
    voteRules = false;
    await castVote('abc123', { voterId: 'lee', name: 'Lee', optionId: 'b' });
    stored = { ...stored, closesAt: Date.now() + 60 * 1000 };
    refuseAtCommit();
    runTransaction.mockClear();
    await expect(castVote('abc123', pick)).rejects.toThrow(PICKS_CLOSED);
    expect(runTransaction).toHaveBeenCalledTimes(1);
    await expect(renameVote('abc123', 'lee', 'Leo')).rejects.toThrow(PICKS_CLOSED);
  });
});

describe('bet shape checks before writing (betFieldsError)', () => {
  const options = (count) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, label: `Option ${index + 1}` }));
  const prop = { schemaVersion: 2, type: 'prop', typeLabel: 'Prop', question: 'When?', stake: '', closesAt: null, line: null };

  test('Create refuses 11 options and a bad closesAt before any write', async () => {
    await expect(saveBet(null, { ...prop, options: options(11) })).rejects.toMatchObject({ code: 'invalid-bet', message: 'Props can have up to ten options.' });
    await expect(saveBet(null, { ...prop, options: options(2), closesAt: -1 })).rejects.toMatchObject({ code: 'invalid-bet', message: 'Couldn’t save this bet. Try again.' });
    await expect(saveBet(null, { ...prop, options: options(2), closesAt: '2026-12-01' })).rejects.toMatchObject({ code: 'invalid-bet' });
    expect(runTransaction).not.toHaveBeenCalled();
  });

  test('Create saves 10 options with a future closesAt', async () => {
    stored = null;
    const code = await saveBet(null, { ...prop, options: options(10), closesAt: Date.now() + 3600000 });
    expect(code).toMatch(/^[a-z2-9]{6}$/);
    expect(tx.set).toHaveBeenCalledTimes(1);
  });

  test('an edit refuses a bad closesAt or 11 options, and takes now, later or none', async () => {
    await expect(saveBet('abc123', { closesAt: 0 })).rejects.toMatchObject({ code: 'invalid-bet' });
    await expect(saveBet('abc123', { closesAt: 'soon' })).rejects.toMatchObject({ code: 'invalid-bet' });
    await expect(saveBet('abc123', { options: options(11) })).rejects.toThrow('Props can have up to ten options.');
    expect(runTransaction).not.toHaveBeenCalled();
    for (const closesAt of [Date.now(), Date.now() + 3600000, null]) {
      await saveBet('abc123', { closesAt });
      expect(stored.closesAt).toBe(closesAt);
    }
  });

  test('an edit of other fields on a bet with an odd stored closesAt still saves', async () => {
    stored = { ...stored, closesAt: 'legacy' };
    await saveBet('abc123', { stake: '$5' });
    expect(stored.stake).toBe('$5');
  });
});
