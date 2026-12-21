import { isSettled } from './betStatus';
import { isBetCreator } from './creatorSession';
import { creatorName } from './identity';
import { DEFAULT_CLOSES, parseCloses, questionOf, typeLabelOf } from './model';
import { hasBlockedContent } from './contentFilter';

// "Run it back": the creator of a bet settled with a winner starts the same
// bet again. Never a called-off bet, never a voter (making a bet needs the
// phone-verified creator), never a bet with nothing to copy, and never one
// with a blocked word (made before the filter, contentFilter.js).
export function canRunItBack(user, bet) {
  return isSettled(bet) && isBetCreator(user, bet)
    && Boolean(questionOf(bet)) && (bet.options || []).length >= 2
    && !hasBlockedContent(
      questionOf(bet),
      (bet.options || []).map((option) => option?.label || ''),
      String(bet.stake || ''),
      String(bet.line ?? ''),
    );
}

// The new bet's fields for saveBet(null, fields): the question, stake, type
// and sides of the old one, the close time Create starts a new bet with, and
// the creator the way Create sets it. Only these keys, so nothing from the
// old bet's result (status, winnerId, votes, settlement, codes, times, result
// texts) comes along. createBet adds the code, open status and empty votes.
export function rematchFields(bet, creator, code) {
  const fields = {
    schemaVersion: 2,
    type: bet.type,
    typeLabel: typeLabelOf(bet),
    question: questionOf(bet),
    stake: String(bet.stake || '').trim(),
    closesAt: parseCloses(DEFAULT_CLOSES),
    options: (bet.options || []).map((option) => ({ id: option.id, label: option.label })),
    line: bet.line ?? null,
    rematchOf: { code: bet.code || code },
    createdByID: creator.uid,
    createdByName: creatorName(creator),
  };
  if (creator.email) fields.createdByEmail = creator.email;
  return fields;
}

const PERMISSION_DENIED = ['permission-denied', 'firestore/permission-denied'];

// Saves the rematch and returns its id. The live Firestore create rule may
// not allow the rematchOf key yet, so a permission-denied save is tried once
// more without it: the rematch still works, just without the link.
export async function saveRematch(saveBet, bet, creator, code) {
  const fields = rematchFields(bet, creator, code);
  try {
    return await saveBet(null, fields);
  } catch (err) {
    if (!PERMISSION_DENIED.includes(err?.code) || !('rematchOf' in fields)) throw err;
    const { rematchOf, ...withoutLink } = fields;
    return saveBet(null, withoutLink);
  }
}
