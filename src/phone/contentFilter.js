// A small filter for what people type into a bet: the question, the choices,
// the stake and names (App Store guideline 1.2). It blocks slurs, sexual
// terms and threats, matched as whole words after undoing common letter
// swaps (0 for o, 1 for i, @ for a and so on), so "Scunthorpe" or "class"
// still pass. Words that are often names or everyday English are left out
// (Dick, Van Dyke, cock-up, summa cum laude). Friendly trash talk and mild swearing pass too: this is for
// content that would get a bet reported, not for banter.
//
// It runs on the phone, before a save. firestore.rules doesn't check it, so a
// hand-made write can get past it; reports and Hide bets cover that.

export const BLOCKED_COPY = 'Keep it friendly. Take out the word we don’t allow.';

// Whole words, lower case, letters only.
const WORDS = new Set([
  // Slurs
  'nigger', 'niggers', 'nigga', 'niggas', 'nigg', 'chink', 'chinks', 'gook', 'gooks', 'spic', 'spics',
  'wetback', 'wetbacks', 'kike', 'kikes', 'raghead', 'ragheads', 'towelhead', 'towelheads',
  'beaner', 'beaners', 'jigaboo', 'porchmonkey', 'sandnigger',
  'faggot', 'faggots', 'fag', 'fags', 'tranny', 'trannies', 'shemale',
  'retard', 'retards', 'retarded',
  // Sexual
  'porn', 'porno', 'pornhub', 'xxx', 'blowjob', 'blowjobs', 'handjob', 'rimjob', 'cumshot', 'creampie',
  'gangbang', 'bukkake', 'dildo', 'dildos', 'anal', 'nudes', 'cunt', 'cunts', 'pussy', 'whore', 'whores',
  'slut', 'sluts', 'tits', 'boobs', 'jizz',
  'rape', 'raped', 'rapist', 'raping', 'molest', 'pedo', 'pedophile', 'paedophile',
  // Threats
  'kys',
]);

// Phrases, matched on the cleaned text with single spaces.
const PHRASES = ['kill yourself', 'kill urself', 'kill yourselves', 'hang yourself'];

const SWAPS = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

// Lower case, letter swaps undone, accents dropped, anything else a space.
export function cleanForFilter(text) {
  return String(text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[0134578@$!]/g, (ch) => SWAPS[ch] ?? ch)
    .replace(/[^a-z]+/g, ' ')
    .trim()
    // Letters spelled out one by one ("k y s") join back into a word.
    .replace(/\b(?:[a-z] )+[a-z]\b/g, (letters) => letters.replace(/ /g, ''));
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
