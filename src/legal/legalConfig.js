// The details the Privacy Policy and Terms pages show. /privacy and /terms are a real 404 until every field here is
// filled (legalReady), so a blank never reaches a reader.
export const LEGAL = {
  // The date the current versions take effect, as it should read on the page,
  // e.g. 'January 5, 2027'. Change it whenever the text changes.
  effectiveDate: 'December 14, 2026',
  // Where people reach you about privacy, reports and deletion. Shown publicly.
  contactEmail: 'thisisjackryan1@gmail.com',
  // A postal address for legal notices, on one line.
  mailingAddress: '1834 Platt St., Manhattan, KS',
  // The US state whose law governs the Terms, e.g. 'Missouri'.
  governingState: 'Kansas',
  // The youngest age allowed to use Friendly Bets.
  minimumAge: 13,
};

const REQUIRED = ['effectiveDate', 'contactEmail', 'mailingAddress', 'governingState'];

export function legalReady(legal = LEGAL) {
  return REQUIRED.every((key) => String(legal[key] ?? '').trim() !== '')
    && Number.isInteger(legal.minimumAge) && legal.minimumAge >= 13;
}
