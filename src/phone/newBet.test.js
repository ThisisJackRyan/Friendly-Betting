import { betFieldsError } from './newBet';
import { PROP_MAX_OPTIONS, PROP_TOO_MANY } from './model';
import { CREATE_ERROR_COPY } from './createErrors';

// The client and server mirror of firestore.rules validOptions and
// validClosesAt.
const options = (count) => Array.from({ length: count }, (_, index) => ({ id: `p${index}`, label: `Option ${index + 1}` }));

test('up to PROP_MAX_OPTIONS options pass, one more is refused with the prop copy', () => {
  expect(PROP_MAX_OPTIONS).toBe(10);
  expect(betFieldsError({ options: options(2) })).toBeNull();
  expect(betFieldsError({ options: options(10) })).toBeNull();
  expect(betFieldsError({ options: options(11) })).toMatchObject({ code: 'invalid-bet', message: PROP_TOO_MANY });
  expect(PROP_TOO_MANY).toBe('Props can have up to ten options.');
});

test('options that are not a list are refused with the save copy', () => {
  expect(betFieldsError({ options: 'a,b' })).toMatchObject({ code: 'invalid-bet', message: CREATE_ERROR_COPY.failed });
  expect(betFieldsError({ options: null })).toMatchObject({ code: 'invalid-bet' });
});

test('closesAt: missing, null and epoch ms above 0 pass', () => {
  expect(betFieldsError({})).toBeNull();
  expect(betFieldsError({ closesAt: null })).toBeNull();
  expect(betFieldsError({ closesAt: undefined })).toBeNull();
  expect(betFieldsError({ closesAt: Date.now() })).toBeNull();
  expect(betFieldsError({ closesAt: Date.now() + 3600000 })).toBeNull();
});

test.each([
  ['negative', -5],
  ['0', 0],
  ['NaN', Number.NaN],
  ['a string', '2026-12-01T17:00'],
  ['a bool', true],
  ['an object', { seconds: 1 }],
])('closesAt %s is refused with the save copy', (_label, closesAt) => {
  expect(betFieldsError({ closesAt })).toMatchObject({ code: 'invalid-bet', message: CREATE_ERROR_COPY.failed });
});

test('an edit without options or closesAt is not checked for them', () => {
  expect(betFieldsError({ question: 'Still on?', stake: 'pizza' })).toBeNull();
  expect(betFieldsError(null)).toBeNull();
});
