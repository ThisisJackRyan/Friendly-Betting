// A small filter for what people type into a bet: the question, the choices,
// the stake and names (App Store guideline 1.2). It blocks slurs, sexual
// terms and threats, matched as whole words after undoing common letter
// swaps (0 for o, 1 for i, @ for a and so on), so "Scunthorpe" or "class"
// still pass. Words that are often names or everyday English are left out
// (Dick, Van Dyke, cock-up, summa cum laude, a chink in the armor, Super
// Bowl XXX, blue tits, spic and span, a fag break, oilseed rape, anal
// retentive). Friendly trash talk and mild swearing pass too: this is for
// content that would get a bet reported, not for banter.
//
// It runs on the phone, before a save. firestore.rules doesn't check it, so a
// hand-made write can get past it; reports and Hide bets cover that.

export const BLOCKED_COPY = 'Keep it friendly. Take out the word we don’t allow.';

// Whole words, lower case, letters only.
const WORDS = new Set([
  // Slurs
  'nigger', 'niggers', 'nigga', 'niggas', 'nigg', 'gook', 'gooks',
  'wetback', 'wetbacks', 'kike', 'kikes', 'raghead', 'ragheads', 'towelhead', 'towelheads',
  'beaner', 'beaners', 'jigaboo', 'porchmonkey', 'sandnigger',
  'faggot', 'faggots', 'tranny', 'trannies', 'shemale',
  'retard', 'retards', 'retarded',
  // Sexual
  'porn', 'porno', 'pornhub', 'blowjob', 'blowjobs', 'handjob', 'rimjob', 'cumshot', 'creampie',
  'gangbang', 'bukkake', 'dildo', 'dildos', 'nudes', 'cunt', 'cunts', 'pussy', 'whore', 'whores',
  'slut', 'sluts', 'boobs', 'jizz',
  'raped', 'rapist', 'raping', 'molest', 'pedo', 'pedophile', 'paedophile',
  // Threats
  'kys',
]);

// Phrases, matched on the cleaned text with single spaces.
const PHRASES = ['kill yourself', 'kill urself', 'kill yourselves', 'hang yourself'];

const DIGIT_SWAPS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b' };
const SYMBOL_SWAPS = { '@': 'a', $: 's', '!': 'i' };

// Lower case, accents and apostrophes dropped, letter swaps undone, anything
// else a space. A word with no letters (a score, a price, a time) keeps its
// digits as digits, so "7-1-7-5" is never read as a word. A symbol counts as
// a letter only before a letter or digit ("p@rn", "$lut"), so a closing "!"
// is still punctuation.
export function cleanForFilter(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['‘’`]/g, '')
    .split(/\s+/)
    .map((token) => {
      if (!/[a-z]/.test(token)) return '';
      return token
        .replace(/[0134578]/g, (ch) => DIGIT_SWAPS[ch])
        .replace(/[@$!](?=[a-z0-9])/g, (ch) => SYMBOL_SWAPS[ch]);
    })
    .join(' ')
    .replace(/[^a-z]+/g, ' ')
    .trim()
    // Letters spelled out one by one ("k y s") join back into a word.
    .replace(/\b(?:[a-z] )+[a-z]\b/g, (letters) => letters.replace(/ /g, ''));
}

// A name to show, or Friend when the saved name has a blocked word (a name
// saved before the filter, say).
export function friendlyName(name, fallback = 'Friend') {
  return hasBlockedContent(name) ? fallback : name;
}

// True when any of the texts has a blocked word or phrase.
export function hasBlockedContent(...texts) {
  return texts.flat().some((text) => {
    const clean = cleanForFilter(text);
    if (!clean) return false;
    if (clean.split(' ').some((word) => WORDS.has(word))) return true;
    const padded = ` ${clean} `;
    return PHRASES.some((phrase) => padded.includes(` ${phrase} `));
  });
}
