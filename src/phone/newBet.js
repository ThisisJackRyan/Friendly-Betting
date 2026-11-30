// How a new bet doc is built, shared by the client create (createBet in
// api.js) and the server create route (src/server/createBet.js), so both
// write the same shape. No Firebase imports.

import { PROP_MAX_OPTIONS, PROP_TOO_MANY } from './model';
import { CREATE_ERROR_COPY } from './createErrors';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export function makeCode(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

// The doc for bets/{code}: the creator's fields, then the keys every new bet
// starts with (open, no winner, no votes), which the fields can't override.
export function newBetDoc(fields, code, createdAt = Date.now()) {
  return {
    ...fields,
    schemaVersion: 2,
    code,
    status: 'open',
    winnerId: null,
    votes: [],
    createdAt,
  };
}

// What firestore.rules (validOptions, validClosesAt) refuse in a creator's
// write, checked first so a bad save fails here with app copy: options a list
// of at most PROP_MAX_OPTIONS, closesAt null or epoch ms above 0. Only keys
// present are checked, so an edit (saveBet) that leaves them out passes.
// Returns an Error with code 'invalid-bet', or null.
export function betFieldsError(fields) {
  const invalid = (message) => Object.assign(new Error(message), { code: 'invalid-bet' });
  if (fields && 'options' in fields) {
    if (!Array.isArray(fields.options)) return invalid(CREATE_ERROR_COPY.failed);
    if (fields.options.length > PROP_MAX_OPTIONS) return invalid(PROP_TOO_MANY);
  }
  if (fields && fields.closesAt != null) {
    const { closesAt } = fields;
    if (typeof closesAt !== 'number' || !(closesAt > 0)) return invalid(CREATE_ERROR_COPY.failed);
  }
  return null;
}
