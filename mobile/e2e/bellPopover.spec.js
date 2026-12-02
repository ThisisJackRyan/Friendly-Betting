import { test, expect } from '@playwright/test';

// The bell's inbox on My bets on a 375px iPhone, where the Account icon sits
// to the right of the bell: the panel stays fully on screen. Same mocking as
// friends.spec.js: identity and api are swapped in the browser, and every
// Google/Firebase request is aborted.
test.use({ viewport: { width: 375, height: 812 } });

test.beforeEach(async ({ page }) => {
  // Preview checks must never send texts or change prod data.
  await page.route(/(?:googleapis\.com|firebaseio\.com|firebaseapp\.com)/, (route) => route.abort());
});

const BET = {
  id: 'live123', code: 'live123', schemaVersion: 2, type: 'money-line', typeLabel: 'Money Line',
  question: 'Who takes the win?', stake: '$20 pot', status: 'open', closesAt: null,
  createdByID: 'jack', createdByName: 'Jack', createdAt: 1,
  options: [{ id: 'a', label: 'Bears' }, { id: 'b', label: 'Packers' }],
  votes: [{ voterId: 'uid-ana', name: 'Ana', optionId: 'b' }],
};

async function mockSignedIn(page) {
  await page.route('**/src/phone/identity.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `const user = { uid: 'jack', providerData: [{ providerId: 'phone' }] };
      export const refreshIdentity = () => {}; export const watchIdentity = () => () => {};
      export const useIdentity = () => user;
      export const useSignedInUser = () => user;
      export const savedName = () => 'Jack';
      export const rememberName = () => {};
      export const creatorName = () => 'Jack';`,
  }));
  await page.route('**/src/phone/api.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `const bets = ${JSON.stringify([BET])};
      export const subscribeBet = (code, cb) => { cb(bets.find((bet) => bet.id === code) || null); return () => {}; };
      export const subscribeMyBets = (uid, cb) => { cb(bets); return () => {}; };
      export const hydrateBet = async b => b;
      export const createBet = async () => 'new123';
      export const saveBet = async () => 'new123';
      export const castVote = async () => {};
      export const renameVote = async () => {};
      export const readVoteName = async () => null;
      export const deleteBet = async () => {};
      export const undoSettle = async () => {};
      export const callOffBet = async () => {};
      export const settleBet = async () => bets[0];`,
  }));
}

test('the bell inbox on My bets stays inside a 375px screen', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockSignedIn(page);
  // The bell only shows once there is a result to track for this person.
  await page.addInitScript(() => {
    // Init scripts run in every frame; some (about:blank, auth iframes) deny storage.
    try {
      localStorage.setItem('fb.results.jack', JSON.stringify({ codes: ['live123'], read: [] }));
    } catch {
      // Not the app's frame.
    }
  });
  await page.goto('/bets');
  await page.getByRole('button', { name: /^Results/ }).click();
  const inbox = page.getByRole('dialog', { name: 'The final word' });
  await expect(inbox).toBeVisible();
  const box = await inbox.boundingBox();
  const { width } = page.viewportSize();
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
