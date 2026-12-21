// The Help page text (app/support), the Support URL in App Store Connect.
// Same shape as privacyPolicy.js: each section is a heading and a list of
// blocks. Keep it in step with how the app works.
export function support(legal) {
  const { contactEmail } = legal;
  return {
    title: 'Help',
    intro: [
      `Questions, problems or feedback? Email ${contactEmail} and we’ll reply by email.`,
    ],
    sections: [
      {
        heading: 'Report a bet or a person',
        body: [
          `On a bet a friend sent you, tap Report this bet, or email ${contactEmail} with the bet’s link and what’s wrong. We review every report and remove bets, and close accounts, that break our Terms.`,
          'To stop seeing someone’s bets, open one of their bets and tap the Hide bets link with their name at the bottom. They aren’t told.',
        ],
      },
      {
        heading: 'Delete your account',
        body: [
          'Sign in, tap the person icon on My bets, then Delete account. This removes your number, the bets you made and your picks on open bets. On finished bets your picks stay, without your name.',
        ],
      },
      {
        heading: 'Money',
        body: [
          'Friendly Bets never collects, holds or pays out money. A stake is a label the creator types, like coffee or bragging rights.',
        ],
      },
    ],
  };
}
