// The Terms of Service text, in the same shape as privacyPolicy.js.
export function termsOfService(legal) {
  const { contactEmail, mailingAddress, governingState, minimumAge } = legal;
  return {
    title: 'Terms of Service',
    intro: [
      'These terms are an agreement between you and Friendly Bets (“we” and “us”) about using the Friendly Bets app and friendly-bets.com. By using Friendly Bets, you agree to them. If you don’t agree, please don’t use it.',
    ],
    sections: [
      {
        heading: 'What Friendly Bets is',
        body: [
          'Friendly Bets is a way to make friendly predictions with people you know and keep score. It is not a gambling service. We never collect, hold, move or pay out money or anything else of value, and we don’t arrange or enforce stakes.',
          'Any stake on a bet, like a coffee or bragging rights, is between you and your friends. You’re responsible for following the laws where you live. Don’t use Friendly Bets to run or promote gambling for money.',
        ],
      },
      {
        heading: 'Who can use it',
        body: [
          `You must be at least ${minimumAge} years old to use Friendly Bets. If you’re under 18, you need a parent’s or guardian’s permission.`,
        ],
      },
      {
        heading: 'Your account',
        body: [
          'You sign in with your phone number to create bets. Use a number that’s yours, and keep your phone secure, because anyone with it may be able to sign in as you. You can delete your account at any time in the app: tap the person icon on My bets, then Delete account.',
        ],
      },
      {
        heading: 'Your content',
        body: [
          'You own the bets, choices, stakes and names you add. You give us permission to store, show and share them as needed to run Friendly Bets, including showing a bet to anyone who has its link. You’re responsible for what you post.',
        ],
      },
      {
        heading: 'Rules for using Friendly Bets',
        body: [
          'Don’t use Friendly Bets to:',
          { list: [
            'Harass, threaten, bully or hurt anyone, or post hateful, sexual or violent content.',
            'Bet on anything illegal or harmful, or encourage anyone to break the law.',
            'Post someone else’s private information, or use a phone number that isn’t yours.',
            'Pretend to be someone else, or send spam.',
            'Break, overload or get around the security of Friendly Bets.',
          ] },
          `To report a bet or a person, email ${contactEmail} with the bet’s link. We review reports and may remove content or close accounts that break these rules.`,
        ],
      },
      {
        heading: 'Pro and ads',
        body: [
          'The free version shows ads. Pro, when offered, is a monthly subscription that removes ads and adds extra features. Pro renews every month until you cancel. If you buy it in the app, Apple or Google bills you under their terms, and you cancel in your phone’s settings. If you buy it on friendly-bets.com, you cancel on the site. We’ll show the price before you buy, and you can cancel at any time to stop the next renewal.',
        ],
      },
      {
        heading: 'Privacy',
        body: [
          'Our Privacy Policy explains what we collect and how we use it.',
        ],
      },
      {
        heading: 'If you got the app from the App Store',
        body: [
          'These terms are between you and Friendly Bets, not Apple. Apple has no duty to provide support or maintenance for the app and isn’t responsible for any claims about it, including product claims, legal compliance or intellectual property. If the app fails to meet any warranty, you may tell Apple, and Apple may refund the price you paid for it, if any. Apple and its subsidiaries are third-party beneficiaries of these terms and may enforce them against you.',
        ],
      },
      {
        heading: 'Changes and ending your use',
        body: [
          'We may change or stop any part of Friendly Bets. We may suspend or close an account that breaks these terms. You can stop using Friendly Bets and delete your account at any time.',
          'If we change these terms, we’ll post the new version here with a new effective date. If you keep using Friendly Bets after that, you accept the new terms.',
        ],
      },
      {
        heading: 'Disclaimers',
        body: [
          'Friendly Bets is provided as is, without warranties of any kind. We don’t promise it will always be available or free of errors. We aren’t responsible for what users post, or for whether anyone pays or honors a stake.',
        ],
      },
      {
        heading: 'Limit on our liability',
        body: [
          'To the extent the law allows, we aren’t liable for indirect, incidental or consequential damages, and our total liability to you for any claim is limited to the amount you paid us in the 12 months before the claim, or $50 if you paid nothing.',
        ],
      },
      {
        heading: 'Governing law',
        body: [
          `These terms are governed by the laws of the State of ${governingState}, United States, without regard to its conflict of law rules.`,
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
