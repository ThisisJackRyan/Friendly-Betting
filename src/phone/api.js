import { buildSettlement } from './settlement';
import { withVotes } from './votes';

const V = (list) => list.map(([name, optionId]) => ({ voterId: name.toLowerCase(), name, optionId }));
const base = { schemaVersion: 2, status: 'open', closesAt: null, createdByID: 'maya', createdByName: 'Maya' };
const ML = { type: 'money-line', typeLabel: 'Money Line' };
const OU = { type: 'over-under', typeLabel: 'Over-Under' };
const PR = { type: 'prop', typeLabel: 'Prop' };
const LATE = { ...base, ...ML, question: 'Will Sam be on time?', stake: 'Loser buys pizza',
  options: [{ id: 'a', label: 'On time' }, { id: 'b', label: 'Fashionably late' }] };
const TACOS = { ...base, ...OU, question: 'How many tacos can Theo eat?', stake: 'Bragging rights', line: 9.5,
  options: [{ id: 'over', label: 'Over' }, { id: 'under', label: 'Under' }] };
const MOVIE = { ...base, ...PR, question: 'Who falls asleep first on movie night?', stake: 'Winner picks the next movie',
  options: [{ id: 'p0', label: 'Theo' }, { id: 'p1', label: 'Priya' }, { id: 'p2', label: 'Leo' }, { id: 'p3', label: 'Zoe' }] };
const CAMP = { ...base, ...ML, question: 'Does the tent survive the weekend?', stake: 'Loser packs the car',
  options: [{ id: 'a', label: 'Still standing' }, { id: 'b', label: 'Flat by Saturday' }] };
const KARAOKE = { ...base, ...PR, question: 'Who sings first at karaoke?', stake: 'Loser buys coffee',
  options: [{ id: 'p0', label: 'Leo' }, { id: 'p1', label: 'Zoe' }, { id: 'p2', label: 'Owen' }] };
const lateVotes = V([['Theo', 'b'], ['Priya', 'b'], ['Leo', 'a'], ['Maya', 'b'], ['Owen', 'b'], ['Zoe', 'a']]);
const tacoVotes = V([['Priya', 'over'], ['Leo', 'under'], ['Maya', 'over'], ['Zoe', 'over'], ['Owen', 'under']]);
const movieVotes = V([['Maya', 'p2'], ['Priya', 'p0'], ['Owen', 'p2'], ['Theo', 'p1'], ['Eli', 'p2'], ['Leo', 'p3']]);
const settle = (bet, id, at) => { const b = withVotes(bet, []); return { ...b, status: 'closed', winnerId: id, settledAt: at, settlement: buildSettlement(b, id) }; };
const DAY = 86400000;
const now = Date.now();
const BETS = {
  'c-fresh': { ...LATE, votes: [] },
  'c-late': { ...LATE, votes: lateVotes },
  'v-late': { ...LATE, votes: lateVotes },
  'v-late-in': { ...LATE, votes: [...lateVotes, ...V([['Nora', 'b']])] },
  'v-late-won': settle({ ...LATE, votes: [...lateVotes, ...V([['Nora', 'b']])] }, 'b', now - 3 * DAY),
  'c-late-won': settle({ ...LATE, votes: lateVotes }, 'b', now - 3 * DAY),
  'v-tacos': { ...TACOS, votes: tacoVotes },
  'v-tacos-in': { ...TACOS, votes: [...tacoVotes, ...V([['Nora', 'over']])] },
  'c-tacos': { ...TACOS, votes: tacoVotes },
  'v-tacos-won': settle({ ...TACOS, votes: [...tacoVotes, ...V([['Nora', 'over']])] }, 'over', now - 3 * DAY),
  'v-movie': { ...MOVIE, votes: movieVotes },
  'v-movie-in': { ...MOVIE, votes: [...movieVotes, ...V([['Nora', 'p2']])] },
  'c-movie': { ...MOVIE, votes: movieVotes },
  'v-movie-won': settle({ ...MOVIE, votes: [...movieVotes, ...V([['Nora', 'p2']])] }, 'p2', now - 3 * DAY),
};
Object.entries(BETS).forEach(([code, bet]) => { bet.id = code; bet.code = code; bet.createdAt = now; });
const MINE = [
  { ...BETS['c-late'], createdAt: now },
  { ...BETS['c-tacos'], createdAt: now - 1 },
  { ...settle({ ...MOVIE, votes: movieVotes }, 'p2', now - 3 * DAY), id: 'm1', code: 'm1', createdAt: now - 2 },
  { ...settle({ ...CAMP, votes: V([['Maya', 'a'], ['Theo', 'b'], ['Zoe', 'a'], ['Eli', 'b']]) }, 'b', now - 9 * DAY), id: 'm2', code: 'm2', createdAt: now - 3 },
  { ...settle({ ...KARAOKE, votes: V([['Maya', 'p1'], ['Priya', 'p1'], ['Leo', 'p2'], ['Owen', 'p0']]) }, 'p1', now - 12 * DAY), id: 'm3', code: 'm3', createdAt: now - 4 },
];
const get = (code) => BETS[code] || null;
export const PICKS_CLOSED = 'Picks closed before yours went in.';
export const CLOSE_SKEW_MS = 0;
export const CREATE_TIMEOUT_MS = 12000;
export const readVoteDocs = async () => [];
export const subscribeBet = (code, cb) => { cb(get(code)); return () => {}; };
export const subscribeMyBets = (uid, cb) => { cb(MINE); return () => {}; };
export const hydrateBet = async (b) => b;
export const createBet = async () => 'c-fresh';
export const saveBet = async () => 'c-fresh';
export const castVote = async () => {};
export const renameVote = async () => {};
export const readVoteName = async () => null;
export const settleBet = async (code, id) => settle(get(code), id, null);
export const undoSettle = async (code) => get(code);
export const callOffBet = async (code) => get(code);
export const deleteBet = async () => {};
