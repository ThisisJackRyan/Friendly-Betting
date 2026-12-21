import { BLOCKED_COPY, cleanForFilter, friendlyName, hasBlockedContent } from './contentFilter';

test('blocks slurs, sexual terms and threats as whole words, in any case', () => {
  expect(hasBlockedContent('Who is the bigger RETARD')).toBe(true);
  expect(hasBlockedContent('send nudes')).toBe(true);
  expect(hasBlockedContent('just kill yourself')).toBe(true);
  expect(hasBlockedContent('kys')).toBe(true);
});

test('undoes common letter swaps and spacing tricks', () => {
  expect(cleanForFilter('P0rn!')).toBe('porn');
  expect(hasBlockedContent('you slut!')).toBe(true);
  expect(hasBlockedContent('porn!!')).toBe(true);
  expect(hasBlockedContent('kill yourself!')).toBe(true);
  expect(hasBlockedContent('$lut')).toBe(true);
  expect(cleanForFilter('k.y.s')).toBe('kys');
  expect(hasBlockedContent('p0rn')).toBe(true);
  expect(hasBlockedContent('k.y.s')).toBe(true);
  expect(hasBlockedContent('wh0re')).toBe(true);
});

test('lets ordinary bets and banter through', () => {
  [
    'Will Alex finally break 90?',
    'Coffee on the loser',
    'Who wins the Scunthorpe game?',
    'Is the class trip on Friday?',
    'Does Jake bomb the exam?',
    'Over 3.5 goals',
    'Loser buys a damn pizza',
    'Analysis paralysis wins again',
    'Garage spic and span all week?',
    'Who has a fag break first?',
    'Fields of oilseed rape',
    'Most anal retentive roommate',
    'Who cocks it up first?',
    'Does Dick Van Dyke win?',
    'Graduates summa cum laude',
    'Final score 7-1-7-5?',
    'It’s a lock, $5 says so',
    'Over 8008 steps',
    'Any chink in their armor?',
    'Super Bowl XXX rematch',
    'Most blue tits at the feeder',
    '',
  ].forEach((text) => expect(hasBlockedContent(text)).toBe(false));
});

test('checks every text it gets, lists included', () => {
  expect(hasBlockedContent('fine', ['fine', 'porn'], '')).toBe(true);
  expect(hasBlockedContent('fine', ['yes', 'no'], 'tacos')).toBe(false);
});

test('the message is short, plain and has no em dash', () => {
  expect(BLOCKED_COPY).not.toMatch(/—/);
  expect(BLOCKED_COPY.length).toBeLessThan(60);
});

test('friendlyName keeps a fine name and swaps a blocked one for Friend', () => {
  expect(friendlyName('Maya')).toBe('Maya');
  expect(friendlyName('p0rn king')).toBe('Friend');
});
