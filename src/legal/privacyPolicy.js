// The Privacy Policy text. Each section is a heading and a list of blocks: a
// string is a paragraph, { list: [...] } is a bulleted list. Keep it in step
// with what the app really does (docs/DEVELOPMENT.md, docs/ADS.md,
// docs/PUSH.md, docs/result-texts.md and src/server/deleteAccount.js).
export function privacyPolicy(legal) {
  const { contactEmail, mailingAddress, minimumAge } = legal;
  return {
    title: 'Privacy Policy',
    intro: [
      'Friendly Bets lets friends make a bet, text the link to their group and pick a side. This policy explains what we collect in the Friendly Bets app and on friendly-bets.com, how we use it and the choices you have. In this policy, “we” and “us” mean Friendly Bets.',
      'Friendly Bets never collects, holds or pays out money for a bet.',
    ],
    sections: [
      {
        heading: 'What we collect',
        body: [
          { list: [
            'Your phone number, when you sign in to create bets. We use it to send you a sign-in code and to keep your account.',
            'What you create: each bet’s question, choices, stake, close time and result.',
            'Picks: the choice you make on a bet and the name you add to it, if any. You can pick without an account. We give your device an anonymous ID so your pick stays yours.',
            'A phone number for a result text, if you ask for one on a bet. We use it for at most one text about the result, and we delete it when the bet is settled.',
            'A notification token, if you turn on notifications, so we can tell you when a bet you made or picked on changes.',
            'Usage data from Google Analytics for Firebase, such as which screens you open, an app instance ID and, on the website, cookies. We use it to see how Friendly Bets is used and to improve it.',
            'Device and usage data that our hosting providers record to run and protect the service, such as IP address, device type, operating system, app version and error logs.',
          ] },
          'The app also keeps a few things on your device, such as the name you last used and the bets you opened, so you don’t have to enter them again.',
        ],
      },
      {
        heading: 'How we use it',
        body: [
          { list: [
            'To run Friendly Bets: create and share bets, record picks, show the live tally and settle bets.',
            'To sign you in and keep your account secure.',
            'To send the texts and notifications you ask for.',
            'To show ads in the free version, and to provide Pro if you buy it.',
            'To find and fix problems, understand how the app is used, and prevent abuse.',
          ] },
          'We don’t sell your personal information.',
        ],
      },
      {
        heading: 'Who can see your bets',
        body: [
          'There is no public feed or search. Anyone who has a bet’s link can see that bet, its choices, its picks and the names added to them. Share a link only with people you want to see it.',
        ],
      },
      {
        heading: 'Ads',
        body: [
          'The free app shows ads from Google AdMob. Google may collect device data, such as your device’s advertising identifier, to show and measure ads. On iPhone, the app asks before any tracking, and you can change your answer at any time in Settings > Privacy & Security > Tracking. If you don’t allow tracking, you still see ads, but they aren’t personalized by tracking you across apps.',
        ],
      },
      {
        heading: 'Payments',
        body: [
          'If you buy Pro in the app, Apple or Google handles the payment. If you buy it on friendly-bets.com, Stripe handles it. We never see your full card number.',
        ],
      },
      {
        heading: 'Service providers',
        body: [
          'We use these companies to run Friendly Bets. They handle data only to provide their service to us:',
          { list: [
            'Google Firebase, for sign-in, the database, notifications and analytics.',
            'Vercel, for hosting friendly-bets.com.',
            'Google AdMob, for ads.',
            'Stripe, for payments on the website.',
            'An SMS provider, for result texts.',
          ] },
          'We share personal data only with providers that are required to protect it at least as well as this policy does. We may also share information if the law requires it, or to protect the safety of our users or others.',
        ],
      },
      {
        heading: 'How long we keep it, and deleting it',
        body: [
          'We keep your account and your bets for as long as your account exists.',
          'You can delete your account in the app at any time: tap the person icon on My bets, then Delete account. This removes your sign-in and phone number, the bets you made (with their picks and links), your picks on friends’ open bets, your notification tokens and any result-text numbers you saved. Your name is cleared from settled bets. We keep only a record that the account was deleted, with no name or number in it.',
          'If you picked on a bet without an account, the person who made the bet can delete it, or you can email us and we’ll remove your pick.',
          'Our hosting providers keep server logs for a limited time and then delete them.',
        ],
      },
      {
        heading: 'Your choices and rights',
        body: [
          `You can ask us for a copy of your data, ask us to correct or delete it, or withdraw any permission you gave us, by emailing ${contactEmail}. You can turn notifications and tracking off at any time in your phone’s settings. Depending on where you live, you may have other rights under local law, and we’ll honor them.`,
        ],
      },
      {
        heading: 'Children',
        body: [
          `Friendly Bets is not for children under ${minimumAge}, and we don’t knowingly collect their information. If you think a child under ${minimumAge} has used Friendly Bets, email us and we’ll delete their data.`,
        ],
      },
      {
        heading: 'Security',
        body: [
          'We protect your data with access controls and encryption in transit. No system is perfectly secure, so we can’t promise that your data will never be exposed.',
        ],
      },
      {
        heading: 'Changes to this policy',
        body: [
          'If we change this policy, we’ll post the new version here with a new effective date. If a change is significant, we’ll also tell you in the app.',
        ],
      },
      {
        heading: 'Contact us',
        body: [
          `Email ${contactEmail} or write to us at ${mailingAddress}.`,
        ],
      },
    ],
  };
}
