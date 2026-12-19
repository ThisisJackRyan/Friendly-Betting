// Report a bet and hide bets from a person (BetSafety.jsx, VoteScreen).
// Plain and short, no em dashes (noPlaceholders.test.jsx).
export const SAFETY_COPY = {
  report: 'Report this bet',
  reportSubject: 'Report a bet',
  reportBody: (link) => `Bet: ${link}\n\nWhat’s wrong:\n`,
  hide: (name) => `Hide bets from ${name}`,
  hideTitle: (name) => `Hide bets from ${name}?`,
  hideBody: 'Their bets won’t open here, and they won’t be told.',
  hideConfirm: 'Hide bets',
  hideCancel: 'Cancel',
  hiddenTitle: (name) => `You hid bets from ${name}`,
  unhide: 'Show their bets again',
  someone: 'this person',
};
