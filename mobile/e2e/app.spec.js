import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // Preview checks must never send texts or change prod data.
  await page.route(/(?:googleapis\.com|firebaseio\.com|firebaseapp\.com)/, (route) => route.abort());
});

test('shared mobile home, create slides, stake and creator gate', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('home.png'), animations: 'disabled', scale: 'css' });
  await page.getByRole('link', { name: 'Start a bet', exact: true }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByRole('button', { name: /Money Line/ }).click();
  await expect(page.getByLabel('Option A')).toBeVisible();
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByLabel('Option A').fill('Bears');
  await page.getByLabel('Option B').fill('Packers');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');
  await expect(page.locator('.create-pane.is-leaving')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('stake.png'), animations: 'disabled', scale: 'css' });
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Phone +1', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /send code/i })).toBeDisabled();
  expect(errors).toEqual([]);
});

test('a tap where a stake chip lands, while the stake step is still sliding in, never picks another chip', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const toStake = async () => {
    await page.goto('/new');
    await page.getByRole('button', { name: /Money Line/ }).click();
    await page.getByLabel(/Question/).fill('QA h2h 2?');
  };
  await toStake();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.locator('.create-pane.is-leaving')).toHaveCount(0);
  const coffee = await page.getByRole('button', { name: 'Coffee', exact: true }).boundingBox();
  for (const ms of [40, 100]) {
    await toStake();
    await page.getByRole('button', { name: 'Next', exact: true }).click({ noWaitAfter: true });
    await page.waitForTimeout(ms);
    // Mid-slide this spot has Bragging rights (or nothing) passing under it.
    await page.mouse.click(coffee.x + coffee.width / 2, coffee.y + coffee.height / 2);
    await expect(page.locator('.create-pane.is-leaving')).toHaveCount(0);
    const pressed = await page.locator('.stake-suggestions button[aria-pressed="true"]').allTextContents();
    expect(pressed.filter((name) => name !== 'Coffee')).toEqual([]);
  }
  // Once it has landed the same tap picks Coffee.
  await page.mouse.click(coffee.x + coffee.width / 2, coffee.y + coffee.height / 2);
  await expect(page.getByRole('button', { name: 'Coffee', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Stake', { exact: true })).toHaveValue('Coffee');
  expect(errors).toEqual([]);
});

test('direct routes retain all bet types, My bets and missing-link recovery', async ({ page }) => {
  for (const [type, label] of [['money-line', /Option A/], ['over-under', /Line/], ['prop', /Question/]]) {
    await page.goto(`/new/${type}`);
    await expect(page.getByLabel(label, { exact: true })).toBeVisible();
  }
  await page.goto('/bets');
  await expect(page.getByRole('textbox', { name: 'Phone +1', exact: true })).toBeVisible();
  await page.goto('/missing');
  await expect(page.getByRole('link', { name: /home/i })).toBeVisible();
});

test('browser back walks the create steps and keeps the draft', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Start a bet', exact: true }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByRole('button', { name: /Money Line/ }).click();
  await expect(page).toHaveURL(/\/new#step-2$/);
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/\/new#step-3$/);
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');

  // The same history back the iOS swipe and Android back button use.
  await page.goBack();
  await expect(page).toHaveURL(/\/new#step-2$/);
  await expect(page.getByLabel(/Question/)).toHaveValue('Who takes the win?');
  await page.goForward();
  await expect(page.getByLabel('Stake', { exact: true })).toHaveValue('$20 pot');

  // On-screen back is a history back too, down to the type picker, then home.
  await page.locator('.create-pane:not(.is-leaving)').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/new#step-2$/);
  await page.locator('.create-pane:not(.is-leaving)').getByRole('button', { name: 'Back' }).click();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.getByRole('button', { name: /Money Line/ })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();

  // A refresh on a step hash starts Create over cleanly.
  await page.goto('/new/prop#step-3');
  await expect(page).toHaveURL(/\/new\/prop$/);
  await expect(page.getByLabel(/Option 1/)).toBeVisible();
  expect(errors).toEqual([]);
});

// `serverTime`: settles come back with settledAt null, as the real settleBet
// returns them before the server time arrives, so the Undo countdown runs.
// Without it settledAt is a number, as an older build wrote: no Undo, like a
// settle already saved past its window.
// The creator's bet page keeps Pick the winner, the close time, Stop voting
// and Call off in the Manage bet sheet. Opens it and taps `row`.
const manageBet = (page) => page.getByRole('button', { name: 'Manage bet', exact: true });
const manageSheet = (page) => page.getByRole('dialog', { name: 'Manage bet' });
async function tapManageRow(page, row) {
  await manageBet(page).click();
  await manageSheet(page).getByRole('button', { name: row, exact: true }).click();
}

async function mockCrew(page, { votes, share, patch, serverTime = false } = {}) {
  const bet = {
    id: 'crew123', code: 'crew123', schemaVersion: 2, type: 'money-line',
    question: 'Who takes the win?', stake: '$20 pot', status: 'open',
    createdByID: 'jack', createdByName: 'Jack',
    options: [{ id: 'a', label: 'Bears' }, { id: 'b', label: 'Packers' }],
    votes: votes || [{ voterId: 'jack', name: 'Jack', optionId: 'a' }, { voterId: 'sam', name: 'Sam', optionId: 'b' }],
    ...patch,
  };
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
    body: `import { buildSettlement } from ${JSON.stringify(new URL('./settlement.js', route.request().url()).href)};
      import { cleanName, withVotes } from ${JSON.stringify(new URL('./votes.js', route.request().url()).href)};
      // Kept in sessionStorage so a settle survives page.goto within the test.
      // The seeded picks sit in the bet's legacy votes array; picks made here
      // go in per-voter docs (bets/{code}/votes/{uid}), and every read gets
      // both merged, as the real api does (docs/VOTE-SECURITY.md).
      let bet = JSON.parse(sessionStorage.getItem('crew-bet') || 'null') || ${JSON.stringify(bet)};
      let docs = JSON.parse(sessionStorage.getItem('crew-votes') || '{}');
      const merged = () => withVotes(bet, Object.values(docs));
      const listeners = new Set();
      const publish = () => {
        sessionStorage.setItem('crew-bet', JSON.stringify(bet));
        sessionStorage.setItem('crew-votes', JSON.stringify(docs));
        listeners.forEach(cb => cb(merged()));
        return merged();
      };
      export const subscribeBet = (code, cb) => { listeners.add(cb); cb(merged()); return () => listeners.delete(cb); };
      export const subscribeMyBets = (uid, cb) => { cb([merged()]); return () => {}; };
      export const hydrateBet = async b => b;
      export const createBet = async () => 'crew123';
      export const saveBet = async () => 'crew123';
      export const castVote = async (code, vote) => {
        docs = { ...docs, [vote.voterId]: { voterId: vote.voterId, name: cleanName(vote.name), optionId: vote.optionId, at: Date.now() } };
        publish();
      };
      // Same side and time on the voter's doc; a pick only in the array is copied over.
      export const renameVote = async (code, voterId, name) => {
        const own = docs[voterId] || { ...merged().votes.find(v => v.voterId === voterId), at: Date.now() };
        docs = { ...docs, [voterId]: { ...own, name: cleanName(name) } };
        publish();
      };
      // The name on the voter's merged pick, or null with no pick.
      export const readVoteName = async (code, voterId) => {
        const mine = merged().votes.filter(v => v.voterId === voterId).pop();
        return mine ? mine.name ?? '' : null;
      };
      export const deleteBet = async () => {};
      export const settleBet = async (code, winnerId) => {
        bet = { ...bet, status: 'closed', winnerId, settledAt: ${serverTime ? 'null' : 123}, settlement: buildSettlement(merged(), winnerId) };
        return publish();
      };
      const save = (next) => {
        bet = next;
        return publish();
      };
      export const undoSettle = async () => {
        window.undoCalls = (window.undoCalls || 0) + 1;
        const { settledAt, settlement, calledOff, ...rest } = bet;
        return save({ ...rest, status: 'open', winnerId: null });
      };
      export const callOffBet = async () => {
        window.callOffCalls = (window.callOffCalls || 0) + 1;
        return save({ ...bet, status: 'closed', calledOff: true, settledAt: null });
      };`,
  }));
  if (share === 'none') {
    // A desktop browser with no share sheet and no clipboard: only manual copying is left.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (Macintosh)' });
    });
    return;
  }
  await page.addInitScript((dismiss) => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ text }) => {
        window.sharedResult = text;
        // Counted across reloads, so a second sheet would show up.
        const shares = JSON.parse(sessionStorage.getItem('e2e-shares') || '[]');
        sessionStorage.setItem('e2e-shares', JSON.stringify([...shares, text]));
        if (dismiss) throw new DOMException('Share canceled', 'AbortError');
      },
    });
  }, share === 'dismiss');
}

test('making a bet lands on its bet page, opens the share sheet once, and back goes home', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { votes: [], share: 'dismiss' });
  const shares = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('e2e-shares') || '[]'));
  const invite = 'New bet:\nWho takes the win?\n\nStakes:\n$20 pot\n\nPick your side:\nhttp://127.0.0.1:5173/b/crew123';

  await page.goto('/');
  await page.getByRole('link', { name: 'Start a bet', exact: true }).click();
  await page.getByRole('button', { name: /Money Line/ }).click();
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByLabel('Option A').fill('Bears');
  await page.getByLabel('Option B').fill('Packers');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Step 3 of 3')).toBeVisible();
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');
  await page.getByRole('button', { name: 'Text friends', exact: true }).click();

  // No recap step: the bet page takes Create's place, with the creator's
  // own pick and the invite on one page. No tally until they pick.
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'The group’s picks' })).toHaveCount(0);
  const button = page.getByRole('button', { name: 'Text the crew', exact: true });
  await expect(button).toHaveClass(/cta/);
  // The plain green button, no halo; Manage bet under it.
  await expect(page.locator('.is-nudge, .cta-nudge')).toHaveCount(0);
  await expect(manageBet(page)).toHaveAttribute('aria-haspopup', 'dialog');
  // No link under the invite: no raw vote URL, and no Wanna vote? (the creator picks right here).
  await expect(page.locator('.tally-share a')).toHaveCount(0);
  await expect(page.locator('.tally-share')).not.toContainText('/b/crew123');
  // Chrome-less: no tab bar.
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  await expect(page.getByText('Saved. Text when you’re ready.')).toBeVisible();
  expect(await shares()).toEqual([invite]);
  await page.screenshot({ path: testInfo.outputPath('tally-after-create.png'), animations: 'disabled', scale: 'css' });

  // The button sends the very same text.
  await button.click();
  await expect.poll(shares).toEqual([invite, invite]);

  // A reload never opens it again.
  await page.reload();
  await expect(button).toBeVisible();
  await expect(page.getByText('Saved. Text when you’re ready.')).toHaveCount(0);
  expect(await shares()).toHaveLength(2);

  // Back (the iOS swipe and Android back use the same history) skips Create.
  await page.goBack();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();
  // Forward returns to the bet page, again with no sheet.
  await page.goForward();
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(button).toBeVisible();
  expect(await shares()).toHaveLength(2);
  // Past the bet page, forward is only ever a fresh Create, never the sent step.
  await page.goForward();
  await expect(page).toHaveURL(/\/new$/);
  await expect(page.getByRole('button', { name: /Money Line/ })).toBeVisible();
  expect(await shares()).toHaveLength(2);
  expect(errors).toEqual([]);
});

// Makes a bet from Home with the first history.go call (Create's walk back to
// the tally) dropped, or held for `delay` ms before it runs.
async function makeBetWithWalkBack(page, { delay = null } = {}) {
  await page.addInitScript((wait) => {
    const go = History.prototype.go;
    let first = true;
    History.prototype.go = function (delta) {
      if (!first) return go.call(this, delta);
      first = false;
      if (wait != null) window.setTimeout(() => go.call(this, delta), wait);
    };
  }, delay);
  await mockCrew(page, { votes: [], share: 'dismiss' });
  await page.goto('/');
  await page.getByRole('link', { name: 'Start a bet', exact: true }).click();
  await page.getByRole('button', { name: /Money Line/ }).click();
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Step 3 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Text friends', exact: true }).click();
}

test('a walk back the WebView drops still opens the bet page, and back goes home', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await makeBetWithWalkBack(page);
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toBeVisible();

  // The spent steps are still behind the bet page: back skips them to home.
  await page.goBack();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a walk back that lands after the fallback leaves the bet page up, and back goes home', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await makeBetWithWalkBack(page, { delay: 1500 });
  await expect(page).toHaveURL(/\/b\/crew123$/);
  // Past the late landing, the bet page is still the page.
  await page.waitForTimeout(1200);
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('after Create, the creator picks on the same page and keeps the tally with names and the tools', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { votes: [], share: 'dismiss' });
  const shares = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('e2e-shares') || '[]'));

  await page.goto('/');
  await page.getByRole('link', { name: 'Start a bet', exact: true }).click();
  await page.getByRole('button', { name: /Money Line/ }).click();
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByLabel('Option A').fill('Bears');
  await page.getByLabel('Option B').fill('Packers');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');
  await page.getByRole('button', { name: 'Text friends', exact: true }).click();
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toBeVisible();
  // The vote first: no tally or voter names until the creator picks.
  await expect(page.locator('.bars, .voter-list')).toHaveCount(0);
  // 0 picks: no picks and stakes row, no helper line, no name field.
  await expect(page.locator('.bet-facts')).toHaveCount(0);
  await expect(page.getByText('One pick. No account needed.')).toHaveCount(0);
  await expect(page.getByLabel(/Your name/)).toHaveCount(0);
  await expect(manageBet(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick the winner', exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('creator-bet-page.png'), animations: 'disabled', scale: 'css' });

  await page.getByRole('button', { name: 'Bears', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await expect(page.locator('.voted-in .voter-list')).toContainText('Jack');
  await expect(page.getByRole('button', { name: 'Text the crew', exact: true })).toBeVisible();
  await expect(page.locator('.bet-facts')).toContainText('1 pick');
  await manageBet(page).click();
  const sheet = manageSheet(page);
  for (const row of ['Pick the winner', 'Set close time', 'Stop voting', 'Call off', 'Cancel']) {
    await expect(sheet.getByRole('button', { name: row, exact: true })).toBeVisible();
  }
  await page.screenshot({ path: testInfo.outputPath('manage-bet-sheet.png'), animations: 'disabled', scale: 'css' });
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(manageBet(page)).toBeFocused();
  await expect(page.getByRole('link', { name: 'Wanna vote?', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'See the picks', exact: true })).toHaveCount(0);
  // Picking never reopens the share sheet, nor does a reload.
  expect(await shares()).toHaveLength(1);
  await page.reload();
  await expect(page.locator('.voted-in .voter-list')).toContainText('Jack');
  expect(await shares()).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a bet called off by status alone shows the reveal on the bet page and blocks voting', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // No calledOff flag, a future close time and zero picks: everything that
  // would light up the open-bet invite for the creator.
  await mockCrew(page, { votes: [], share: 'dismiss', patch: { status: 'called-off', closesAt: Date.now() + 86400000 } });

  await page.goto('/b/crew123');
  const reveal = page.getByRole('region', { name: 'Settled result' });
  await expect(reveal).toContainText('This bet was called off.');
  await expect(reveal).toContainText('Nobody won this one.');
  await expect(page.getByRole('button', { name: 'Text the crew', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Wanna vote?', exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Picks close/)).toHaveCount(0);
  await expect(page.locator('.is-nudge, .cta-nudge')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pick the winner', exact: true })).toHaveCount(0);
  // No invite header: no creator avatar and no repeat of the result lines.
  await expect(page.locator('.invite-line, .invite-avatar')).toHaveCount(0);
  await expect(page.getByText('This bet was called off.')).toHaveCount(1);
  await expect(page.getByText('Nobody won this one.')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'What’s your call?' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Bears', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Packers', exact: true })).toHaveCount(0);
  await expect(page.getByText(/^Picks close/)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('vote-called-off.png'), animations: 'disabled', scale: 'css' });
  expect(await page.evaluate(() => sessionStorage.getItem('e2e-shares'))).toBeNull();
  expect(errors).toEqual([]);
});

test('with no share sheet and no clipboard, the bet page shows the whole invite to copy', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { votes: [], share: 'none' });
  await page.goto('/b/crew123');
  const card = page.locator('.tally-share');
  await expect(card).toBeVisible();
  await expect(card.locator('.manual-message')).toHaveCount(0);
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect(card.getByText('Copy the message below.')).toBeVisible();
  await expect(card.locator('.manual-message')).toHaveText(
    'New bet:\nWho takes the win?\n\nStakes:\n$20 pot\n\nPick your side:\nhttp://127.0.0.1:5173/b/crew123',
  );
  // No raw vote URL to tap, and no link at all under the invite.
  await expect(card.locator('a')).toHaveCount(0);
  expect(page.url()).toMatch(/\/b\/crew123$/);
  expect(errors).toEqual([]);
});

// Ads are off in this dev server (NEXT_PUBLIC_ADS_ENABLED unset). For the ad
// tests, the browser gets a copy of src/ads/config.js with the flag on, the
// same module swap mockCrew uses. Nothing in the app knows about it.
async function enableAds(page, { lastShownAt, cappedToday } = {}) {
  await page.route('**/src/ads/config.js*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /export function adsEnabled\([^)]*\) \{[\s\S]*?\n\}/,
      'export function adsEnabled() { return true; }',
    );
    if (!body.includes('return true;')) throw new Error('adsEnabled not found in config.js');
    await route.fulfill({ response, body });
  });
  if (lastShownAt) {
    // An interstitial a moment ago: the minimum interval skips the next one.
    await page.addInitScript((at) => {
      // Init scripts also run on about:blank, which has no storage.
      if (location.origin === 'null') return;
      localStorage.setItem('fb.ads.caps.v1', JSON.stringify({ day: '', counts: {}, lastShownAt: at }));
    }, lastShownAt);
  }
  if (cappedToday) {
    // This placement already hit its daily limit today (an hour ago, so the
    // interval is not what skips it).
    await page.addInitScript((placement) => {
      if (location.origin === 'null') return;
      const now = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      localStorage.setItem('fb.ads.caps.v1', JSON.stringify({ day, counts: { [placement]: 99 }, lastShownAt: Date.now() - 3600000 }));
    }, cappedToday);
  }
}

const crewInvite = 'New bet:\nWho takes the win?\n\nStakes:\n$20 pot\n\nPick your side:\nhttp://127.0.0.1:5173/b/crew123';
const crewShares = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('e2e-shares') || '[]'));
const thanksLine = 'Thanks for watching. That keeps Friendly free.';

test('with ads off (the default), Text the crew shares directly as before', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await page.goto('/b/crew123');
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect.poll(() => crewShares(page)).toEqual([crewInvite]);
  await expect(page.getByText('Saved. Text when you’re ready.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('with ads on, the house ad, then the thank-you, then the share from its tap', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await enableAds(page);
  await page.goto('/b/crew123');
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();

  const ad = page.getByRole('dialog', { name: 'Ad', exact: true });
  await expect(ad).toBeVisible();
  expect(await crewShares(page)).toEqual([]);
  await ad.getByRole('button', { name: 'Close ad' }).click();
  await expect(ad).toHaveCount(0);

  // A web page with navigator.share: the thank-you waits for a tap, so the
  // share sheet opens inside a user gesture.
  const thanks = page.getByRole('dialog', { name: thanksLine });
  await expect(thanks).toBeVisible();
  await expect(thanks).toContainText(thanksLine);
  await page.waitForTimeout(2000);
  await expect(thanks).toBeVisible();
  expect(await crewShares(page)).toEqual([]);
  const box = await thanks.getByRole('button', { name: 'Text the crew', exact: true }).boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: testInfo.outputPath('ad-thanks.png'), animations: 'disabled', scale: 'css' });
  await thanks.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect(thanks).toHaveCount(0);
  await expect.poll(() => crewShares(page)).toEqual([crewInvite]);
  await expect(page.getByText('Saved. Text when you’re ready.')).toBeVisible();

  // The invite placement allows one ad a session: the next tap shares directly.
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect.poll(() => crewShares(page)).toEqual([crewInvite, crewInvite]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('with ads on but an ad shown a moment ago, Text the crew skips the ad and shares directly', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await enableAds(page, { lastShownAt: Date.now() });
  await page.goto('/b/crew123');
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect.poll(() => crewShares(page)).toEqual([crewInvite]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('with ads on, the share sheet after Create goes through the ad and thank-you too', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { votes: [], share: 'dismiss' });
  await enableAds(page);
  await page.goto('/new/money-line');
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByLabel('Option A').fill('Bears');
  await page.getByLabel('Option B').fill('Packers');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');
  await page.getByRole('button', { name: 'Text friends', exact: true }).click();
  await expect(page).toHaveURL(/\/b\/crew123$/);

  const ad = page.getByRole('dialog', { name: 'Ad', exact: true });
  await expect(ad).toBeVisible();
  await ad.getByRole('button', { name: 'Close ad' }).click();
  const thanks = page.getByRole('dialog', { name: thanksLine });
  await expect(thanks).toBeVisible();
  expect(await crewShares(page)).toEqual([]);
  await thanks.click();
  await expect.poll(() => crewShares(page)).toEqual([crewInvite]);
  await expect(page.getByText('Saved. Text when you’re ready.')).toBeVisible();
  expect(errors).toEqual([]);
});

// Pick the winner on the bet page, Packers wins (Sam's pick).
async function settleOnPackers(page) {
  await page.goto('/b/crew123');
  await tapManageRow(page, 'Pick the winner');
  await page.getByRole('button', { name: 'Packers', exact: true }).click();
  await page.getByRole('button', { name: 'Settle & notify', exact: true }).click();
}

const settledRegion = (page) => page.getByRole('region', { name: 'Settled result' });

test('settle with ads off (the default): straight to the reveal as before', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await settleOnPackers(page);
  await expect(settledRegion(page)).toContainText('Packers won');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(await crewShares(page)).toEqual([]);
  expect(errors).toEqual([]);
});

test('Pick the winner with ads on: the house ad, the thank-you, then the picker; the settle has no ad and the full 30s Undo', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install();
  await mockCrew(page, { share: 'dismiss', serverTime: true });
  await enableAds(page);
  await page.goto('/b/crew123');
  await tapManageRow(page, 'Pick the winner');

  const ad = page.getByRole('dialog', { name: 'Ad', exact: true });
  await expect(ad).toBeVisible();
  await expect(page.getByText('Who won?')).toHaveCount(0);
  await expect(manageSheet(page)).toHaveCount(0);
  await expect(manageBet(page)).toBeDisabled();
  await ad.getByRole('button', { name: 'Close ad' }).click();
  await expect(ad).toHaveCount(0);

  const thanks = page.getByRole('dialog', { name: thanksLine });
  await expect(thanks).toBeVisible();
  // No button text; the whole layer is the control, named by the line.
  await expect(thanks.getByRole('button', { name: thanksLine })).toBeFocused();
  await expect(page.getByText('Who won?')).toHaveCount(0);
  // It continues by itself after 1.5 s, with no tap.
  await page.clock.runFor(1600);
  await expect(thanks).toHaveCount(0);
  await expect(page.getByText('Who won?')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Bears', exact: true })).toBeFocused();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fb.ads.caps.v1')).counts)).toEqual({ settle: 1 });

  await page.getByRole('button', { name: 'Packers', exact: true }).click();
  await page.getByRole('button', { name: 'Settle & notify', exact: true }).click();
  await expect(settledRegion(page)).toContainText('Packers won');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
  await expect(page.locator('.undo-settle-count')).toHaveText('30s');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  // Not later either.
  await page.clock.runFor(31000);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('fb.ads.caps.v1')).counts)).toEqual({ settle: 1 });

  // Share the result was not opened by the ad flow; it still takes a tap.
  expect(await crewShares(page)).toEqual([]);
  await page.getByRole('button', { name: 'Share the result', exact: true }).click();
  await expect.poll(() => crewShares(page)).toHaveLength(1);
  expect((await crewShares(page))[0]).toContain('Winning pick:\nPackers\n\nStakes:\n$20 pot\n');
  expect(errors).toEqual([]);
});

test('with ads on, a settle with no Undo (an older settledAt) still has no ad after Settle & notify', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await enableAds(page);
  await page.goto('/b/crew123');
  await tapManageRow(page, 'Pick the winner');
  const ad = page.getByRole('dialog', { name: 'Ad', exact: true });
  await ad.getByRole('button', { name: 'Close ad' }).click();
  await page.getByRole('dialog', { name: thanksLine }).click();
  await page.getByRole('button', { name: 'Packers', exact: true }).click();
  await page.getByRole('button', { name: 'Settle & notify', exact: true }).click();
  await expect(settledRegion(page)).toContainText('Packers won');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('after a settle the creator can Undo for 30s, back to the open bet', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.clock.install();
  await mockCrew(page, { share: 'dismiss', serverTime: true });
  await settleOnPackers(page);
  await expect(settledRegion(page)).toContainText('Packers won');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  await expect(page.locator('.undo-settle-count')).toHaveText('30s');
  await page.screenshot({ path: testInfo.outputPath('undo-countdown.png'), animations: 'disabled', scale: 'css' });
  // Undo sits last, right under Share the result and More.
  const more = page.getByRole('button', { name: 'More', exact: true });
  await expect(more).toBeVisible();
  const moreBox = await more.boundingBox();
  const undoBox = await undo.boundingBox();
  expect(undoBox.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height);
  await page.clock.runFor(10000);
  await expect(page.locator('.undo-settle-count')).toHaveText('20s');

  await undo.click();
  await expect(settledRegion(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share the result', exact: true })).toHaveCount(0);
  await expect(more).toHaveCount(0);
  await expect(page.locator('.voted-in .voter-list').first()).toContainText('Jack');
  await manageBet(page).click();
  await expect(manageSheet(page).getByRole('button', { name: 'Pick the winner', exact: true })).toBeVisible();
  await expect(manageSheet(page).getByRole('button', { name: 'Call off', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => window.undoCalls)).toBe(1);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('crew-bet')))).toMatchObject({ status: 'open', winnerId: null });

  // Settled again, the Undo runs out after 30s.
  await settleOnPackers(page);
  await expect(undo).toBeVisible();
  const before = await more.boundingBox();
  await page.clock.runFor(30000);
  await expect(undo).toHaveCount(0);
  // Nothing moves as it goes.
  expect(await more.boundingBox()).toEqual(before);
  await expect(settledRegion(page)).toContainText('Packers won');
  expect(errors).toEqual([]);
});

test('Call off on an open bet: confirm, then the called-off result', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await page.goto('/b/crew123');
  await expect(manageBet(page)).toBeVisible();

  await tapManageRow(page, 'Call off');
  await expect(manageSheet(page)).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'Call off this bet?' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(dialog).toContainText('Nobody wins this one.');
  await page.screenshot({ path: testInfo.outputPath('call-off-confirm.png'), animations: 'disabled', scale: 'css' });
  await dialog.getByRole('button', { name: 'Keep it', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(manageBet(page)).toBeFocused();
  expect(await page.evaluate(() => window.callOffCalls)).toBeUndefined();

  await tapManageRow(page, 'Call off');
  await dialog.getByRole('button', { name: 'Call off bet', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(settledRegion(page)).toContainText('This bet was called off.');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect(manageBet(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pick the winner', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Text the crew', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share the result', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share as image', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.callOffCalls)).toBe(1);

  // The vote page shows it called off with no picks to make and nothing to share.
  await page.goto('/b/crew123');
  await expect(settledRegion(page)).toContainText('This bet was called off.');
  await expect(page.locator('.invite-line')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share the result', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share as image', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Bears', exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('settle with ads on but the settle ad capped for today: the picker opens at once, then the reveal', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await enableAds(page, { cappedToday: 'settle' });
  await settleOnPackers(page);
  await expect(settledRegion(page)).toContainText('Packers won');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Jack is the creator: the preview reads his own win as the reveal will.
for (const [side, winner, ping, headline, subline, previewLines] of [
  ['Bears', 'Jack', 'You called it.', 'You called it.', 'Solo win. Time for everyone else to pay up.', ['You called it.', 'Solo win. Time for everyone else to pay up.']],
  ['Packers', 'Sam', 'This one’s settled.', 'Sam won.', 'Not your day. Get ’em next time.', ['Sam won the $20 pot', 'Time for everyone else to pay up.']],
]) {
  test(`settle in the app: ${winner} wins, with the right participant ping`, async ({ page }, testInfo) => {
    page.on('pageerror', (error) => console.error('App preview error:', error.message));
    await mockCrew(page);
    await page.goto('/b/crew123');
    await tapManageRow(page, 'Pick the winner');
    await page.getByRole('button', { name: side, exact: true }).click();
    const preview = page.getByRole('region', { name: 'Result preview' });
    await expect(preview.getByRole('heading', { level: 2 })).toHaveText(previewLines[0]);
    await expect(preview).toContainText(previewLines[1]);
    await expect(preview).not.toContainText('Bragging rights, secured.');
    await page.getByRole('button', { name: 'Settle & notify', exact: true }).click();
    const reveal = page.getByRole('region', { name: 'Settled result' });
    await expect(reveal).toContainText(`${side} won`);
    await expect(reveal).toContainText(subline);
    await expect(reveal).toContainText('Stakes: $20 pot');
    // The reveal replaces the per-side breakdown and voter lists.
    await expect(page.locator('.bars, .voter-list')).toHaveCount(0);
    // Only the viewer who lost gets the way back in, in the More sheet.
    const moreSheet = page.getByRole('dialog', { name: 'More', exact: true });
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await expect(moreSheet.locator('.manage-row')).toHaveText(['Share as image', 'Run it back', ...(winner === 'Jack' ? [] : ['Start a bet'])]);
    await page.keyboard.press('Escape');
    await expect(moreSheet).toHaveCount(0);
    // Nothing floats over the settled screen; Results lives in the header now.
    await expect(page.locator('.results-trigger, .result-toast')).toHaveCount(0);
    await expect(reveal.getByRole('heading', { name: headline, exact: true })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const header = await page.locator('.vote-header').boundingBox();
    await expect.poll(async () => (await page.getByRole('region', { name: 'Settled result' }).boundingBox()).y).toBeGreaterThanOrEqual(header.y + header.height + 8);
    await page.screenshot({ path: testInfo.outputPath('settled.png'), animations: 'disabled', scale: 'css' });
    await page.getByRole('button', { name: 'Share the result', exact: true }).click();
    const shared = await page.evaluate(() => window.sharedResult);
    expect(shared).toContain(`Bet settled:\nWho takes the win?\n\nWinning pick:\n${side}\n\nStakes:\n$20 pot\n\nSee who called it:\n`);
    expect(shared).toMatch(/\nhttps?:\/\/[^\s]+\/b\/crew123\?s=settled$/);

    // The vote link's header carries Results, with the unread count and the participant line.
    await page.goto('/b/crew123');
    const results = page.locator('.vote-header').getByRole('button', { name: 'Results 1 new' });
    await results.click();
    const inbox = page.getByRole('dialog', { name: 'The final word' });
    await expect(inbox).toContainText(ping);
    await expect(inbox.getByRole('link', { name: new RegExp(ping) })).toHaveAttribute('href', '/b/crew123');
    await page.keyboard.press('Escape');
    await expect(inbox).toHaveCount(0);
    await expect(page.locator('.vote-header').getByRole('button', { name: /^Results/ })).toBeFocused();
  });
}

// The app as Capacitor runs it: a native platform, with the App plugin's back
// button and minimize recorded on window so a test can press back.
async function mockNative(page) {
  await page.addInitScript(() => {
    window.CapacitorCustomPlatform = { name: 'android' };
  });
  await page.route('**/node_modules/.vite/deps/@capacitor_app.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `const handlers = {};
      window.minimized = 0;
      window.appEmit = (event, data) => (handlers[event] || new Set()).forEach((callback) => callback(data));
      window.appListens = (event) => Boolean(handlers[event]?.size);
      export const App = {
        addListener: async (event, callback) => {
          (handlers[event] ||= new Set()).add(callback);
          return { remove: async () => handlers[event].delete(callback) };
        },
        getLaunchUrl: async () => undefined,
        minimizeApp: async () => { window.minimized += 1; },
      };`,
  }));
}

const tab = (page, name) => page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name, exact: true });
const androidBack = (page) => page.evaluate(() => window.appEmit('backButton', { canGoBack: window.history.length > 1 }));
const appIndex = (page) => page.evaluate(() => window.history.state?.idx);

test('tabs are roots: Home has nothing behind it after switching tabs', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page);
  await page.goto('/bets');
  await tab(page, 'Home').click();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await tab(page, 'My bets').click();
  await expect(page).toHaveURL(/\/bets$/);
  await tab(page, 'Home').click();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  expect(await appIndex(page)).toBe(0);

  // The history back the iOS swipe uses never lands on My bets.
  await page.goBack();
  await expect(page).not.toHaveURL(/\/bets$/);
  expect(errors).toEqual([]);
});

test('a bet opened from My bets backs out to My bets, and Home from Create unwinds', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page);
  await page.goto('/');
  await tab(page, 'My bets').click();
  await expect(page).toHaveURL(/\/bets$/);
  expect(await appIndex(page)).toBe(0);
  await page.getByRole('link', { name: /Who takes the win\?/ }).click();
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/bets$/);
  await expect(tab(page, 'My bets')).toHaveAttribute('aria-current', 'page');

  // Home from a Create step walks back to the first entry rather than pushing.
  await tab(page, 'Create').click();
  await page.getByRole('button', { name: /Money Line/ }).click();
  await expect(page).toHaveURL(/\/new#step-2$/);
  expect(await appIndex(page)).toBe(2);
  const createHome = page.locator('.create-pane:not(.is-leaving)').getByRole('link', { name: 'Home', exact: true });
  const homeColors = await createHome.evaluate((el) => {
    const root = getComputedStyle(document.documentElement);
    const probe = (value) => {
      const span = document.createElement('span');
      span.style.color = value;
      document.body.appendChild(span);
      const color = getComputedStyle(span).color;
      span.remove();
      return color;
    };
    return {
      link: getComputedStyle(el).color,
      icon: getComputedStyle(el.querySelector('svg')).color,
      ink: probe(root.getPropertyValue('--ink').trim()),
      accent: probe(root.getPropertyValue('--accent').trim()),
    };
  });
  expect(homeColors.ink).toBe('rgb(32, 59, 46)');
  expect(homeColors.link).toBe(homeColors.ink);
  expect(homeColors.icon).toBe(homeColors.ink);
  expect(homeColors.link).not.toBe(homeColors.accent);
  await createHome.click();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  await expect(page.getByRole('heading', { level: 1, name: /A little rivalry/ })).toBeVisible();
  expect(await appIndex(page)).toBe(0);
  await page.goBack();
  await expect(page).not.toHaveURL(/127\.0\.0\.1:5173\/(?:bets|new.*)$/);
  expect(errors).toEqual([]);
});

test('making a bet from My bets lands on its bet page, and back returns to My bets', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { votes: [], share: 'dismiss' });
  await page.goto('/bets');
  await tab(page, 'Create').click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByRole('button', { name: /Money Line/ }).click();
  await page.getByLabel(/Question/).fill('Who takes the win?');
  await page.getByLabel('Option A').fill('Bears');
  await page.getByLabel('Option B').fill('Packers');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByLabel('Stake', { exact: true }).fill('$20 pot');
  await page.getByRole('button', { name: 'Text friends', exact: true }).click();
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/bets$/);
  expect(errors).toEqual([]);
});

test('in the app, Android back on Home minimizes and on My bets goes Home', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page);
  await mockNative(page);
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => window.appListens?.('backButton'))).toBe(true);

  // Home -> My bets -> a bet -> back -> Home.
  await tab(page, 'My bets').click();
  await expect(page).toHaveURL(/\/bets$/);
  await page.getByRole('link', { name: /Who takes the win\?/ }).click();
  await expect(page).toHaveURL(/\/b\/crew123$/);
  await androidBack(page);
  await expect(page).toHaveURL(/\/bets$/);
  expect(await page.evaluate(() => window.minimized)).toBe(0);
  await androidBack(page);
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  expect(await appIndex(page)).toBe(0);
  expect(await page.evaluate(() => window.minimized)).toBe(0);
  await androidBack(page);
  await expect.poll(() => page.evaluate(() => window.minimized)).toBe(1);
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);

  // Even with app entries behind Home, back there leaves the app.
  await page.evaluate(() => {
    window.history.pushState({ ...window.history.state, idx: 1 }, '', '/');
  });
  await androidBack(page);
  await expect.poll(() => page.evaluate(() => window.minimized)).toBe(2);
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  expect(errors).toEqual([]);
});

// Pro (docs/PRO.md). The entitlement module is swapped like api.js, so the
// app sees a Pro member without Firestore.
async function mockEntitlement(page, { plan = null } = {}) {
  await page.route('**/src/phone/entitlementApi.js*', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `const plan = ${JSON.stringify(plan)};
      export const subscribeEntitlement = (uid, cb) => { cb(uid === 'jack' ? plan : null); return () => {}; };
      export const fetchEntitlement = async (uid) => (uid === 'jack' ? plan : null);`,
  }));
}

// The paywall flag is off in this dev server; flip it in a copy of proConfig.js.
async function enablePaywall(page) {
  await page.route('**/src/phone/proConfig.js*', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /export function proPaywallEnabled\(\) \{[\s\S]*?\n\}/,
      'export function proPaywallEnabled() { return true; }',
    );
    if (!body.includes('proPaywallEnabled() { return true; }')) throw new Error('proPaywallEnabled not found in proConfig.js');
    await route.fulfill({ response, body });
  });
}

test('a Pro member sees their badge, and with ads on Text the crew shares with no ad', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await mockEntitlement(page, { plan: { plan: 'pro', source: 'mock', expiresAt: null } });
  await enableAds(page);
  await page.goto('/b/crew123');
  const own = page.locator('.voter-name', { hasText: 'Jack' });
  await expect(own.locator('.pro-badge')).toHaveText('Pro');
  // Their own name in the tally, and after the avatar on the bet page's
  // header, which drops the creator's own name.
  await expect(page.locator('.invite-line > .pro-badge')).toHaveText('Pro');
  await expect(page.locator('.inviter')).toHaveCount(0);
  await expect(page.locator('.pro-badge')).toHaveCount(2);
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect.poll(() => crewShares(page)).toEqual([crewInvite]);
  await expect(page.getByText('Saved. Text when you’re ready.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-house-ad-host]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('tally-pro-no-ad.png'), animations: 'disabled', scale: 'css' });
  expect(errors).toEqual([]);
});

test('without Pro the same bet page has no badge and still shows the ad', async ({ page }) => {
  await mockCrew(page, { share: 'dismiss' });
  await mockEntitlement(page, { plan: null });
  await enableAds(page);
  await page.goto('/b/crew123');
  await expect(page.locator('.voter-name', { hasText: 'Jack' })).toBeVisible();
  await expect(page.locator('.pro-badge')).toHaveCount(0);
  await page.getByRole('button', { name: 'Text the crew', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Ad', exact: true })).toBeVisible();
});

test('the paywall at /pro: a 404 with the flag off, the Pro sheet with it on', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockEntitlement(page);
  await page.goto('/pro');
  await expect(page.getByRole('heading', { name: 'Lost that one.' })).toBeVisible();

  await enablePaywall(page);
  await page.goto('/pro');
  const sheet = page.getByRole('dialog', { name: 'All the bets. None of the ads.' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByText('Friends always play free.')).toBeVisible();
  await expect(sheet.locator('.pro-benefits li.is-highlighted')).toHaveText('No ads, ever');
  await expect(sheet.locator('.pro-price-amount')).toHaveText('$3/mo');
  await expect(sheet.locator('.pro-price-note')).toHaveText('Billed monthly. Cancel anytime.');
  await expect(sheet.getByRole('radio')).toHaveCount(0);
  await expect(sheet.getByText('Pro renews at $3/mo until you cancel in Settings.', { exact: true })).toBeVisible();
  await expect(sheet).not.toContainText('Founder');
  // No mock purchase in this build: the main button waits.
  await expect(sheet.getByRole('button', { name: 'Coming soon' })).toBeDisabled();
  await sheet.getByRole('button', { name: 'Maybe later' }).click();
  await expect(sheet).toHaveCount(0);
  expect(errors).toEqual([]);
});

// The sheet's measurements from the UX spec, at the two phone widths.
const SHEET_SIZES = [
  { width: 393, height: 852, hero: 200, headline: '32px', pad: 24 },
  { width: 360, height: 780, hero: 180, headline: '28px', pad: 20 },
];

for (const size of SHEET_SIZES) {
  test(`the Pro sheet layout at ${size.width}x${size.height}`, async ({ page }, testInfo) => {
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: size.width, height: size.height });
    await mockEntitlement(page);
    await enablePaywall(page);
    await page.goto('/pro');
    const sheet = page.locator('.pro-sheet');
    await expect(sheet.locator('.pro-price')).toBeVisible();
    // Let the slide-up finish before measuring.
    await expect.poll(() => sheet.evaluate((el) => el.getAnimations().length)).toBe(0);
    const m = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
      const close = document.querySelector('.pro-sheet-close');
      const circle = getComputedStyle(close, '::before');
      return {
        sheet: box('.pro-sheet'),
        hero: box('.pro-sheet-hero'),
        headline: getComputedStyle(document.querySelector('.pro-sheet-headline')).fontSize,
        bodyPad: parseFloat(getComputedStyle(document.querySelector('.pro-sheet-body')).paddingLeft),
        close: box('.pro-sheet-close'),
        closeColor: getComputedStyle(close).color,
        circle: [circle.width, circle.height, circle.borderRadius],
        rows: Array.from(document.querySelectorAll('.pro-benefits li')).map((li) => li.getBoundingClientRect().height),
        icons: Array.from(document.querySelectorAll('.pro-benefits li svg')).map((svg) => svg.getBoundingClientRect().width),
        price: box('.pro-price'),
        priceSize: getComputedStyle(document.querySelector('.pro-price-amount')).fontSize,
        lastRow: document.querySelector('.pro-benefits li:last-child').getBoundingClientRect().toJSON(),
        finePrint: box('.pro-fine-print'),
        plans: document.querySelectorAll('.pro-plan, .pro-sheet input').length,
        main: box('.pro-sheet-main'),
        later: box('.pro-sheet-later'),
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(m.scrollWidth).toBeLessThanOrEqual(size.width);
    expect(m.sheet.width).toBe(size.width);
    expect(m.sheet.bottom).toBe(size.height);
    expect(m.hero.height).toBe(size.hero);
    expect(m.headline).toBe(size.headline);
    expect(m.bodyPad).toBe(size.pad);
    expect([m.close.width, m.close.height]).toEqual([44, 44]);
    expect(m.close.right).toBeLessThanOrEqual(size.width);
    expect(m.close.top).toBeGreaterThanOrEqual(m.sheet.top);
    expect(m.closeColor).toBe('rgb(32, 59, 46)');
    expect(m.circle).toEqual(['36px', '36px', '50%']);
    expect(m.rows).toEqual([44, 44, 44, 44, 44]);
    expect(m.icons).toEqual([24, 24, 24, 24, 24]);
    // One price block under the rows, body width, above the fine print.
    expect(m.plans).toBe(0);
    expect(m.price.width).toBe(size.width - 2 * size.pad);
    expect(m.price.left).toBe(size.pad);
    expect(m.price.top).toBeGreaterThanOrEqual(m.lastRow.bottom);
    expect(m.finePrint.top).toBeGreaterThanOrEqual(m.price.bottom);
    expect(m.priceSize).toBe('22px');
    // Pinned: the main button and Maybe later are on screen without scrolling.
    expect(m.main.height).toBe(56);
    expect(m.later.height).toBeGreaterThanOrEqual(44);
    expect(m.later.bottom).toBeLessThanOrEqual(size.height);
    await page.screenshot({ path: testInfo.outputPath(`pro-sheet-${size.width}.png`), animations: 'disabled', scale: 'css' });
    expect(errors).toEqual([]);
  });
}

// The hero headline's lines, as the words on each (by each word's top
// edge), plus whether it overflows its box or the hero.
function headlineLines() {
  const headline = document.querySelector('.pro-sheet-headline');
  const text = headline.firstChild;
  const words = [];
  const pattern = /\S+/g;
  let match;
  while ((match = pattern.exec(text.data))) {
    const range = document.createRange();
    range.setStart(text, match.index);
    range.setEnd(text, match.index + match[0].length);
    words.push({ word: match[0], top: Math.round(range.getClientRects()[0].top) });
  }
  const lines = [];
  words.forEach(({ word, top }) => {
    const line = lines.find((l) => Math.abs(l.top - top) < 4);
    if (line) line.words.push(word);
    else lines.push({ top, words: [word] });
  });
  const box = headline.getBoundingClientRect();
  const hero = document.querySelector('.pro-sheet-hero').getBoundingClientRect();
  return {
    lines: lines.sort((a, b) => a.top - b.top).map((l) => l.words.join(' ')),
    overflow: headline.scrollWidth > headline.clientWidth || box.left < hero.left || box.right > hero.right,
  };
}

for (const size of SHEET_SIZES) {
  test(`the Pro sheet headline at ${size.width} wide: "ads." is never alone on a line`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await mockEntitlement(page);
    await enablePaywall(page);
    await page.goto('/pro');
    const headline = page.locator('.pro-sheet-headline');
    await expect(headline).toBeVisible();
    await expect.poll(() => page.locator('.pro-sheet').evaluate((el) => el.getAnimations().length)).toBe(0);
    expect(await headline.evaluate((el) => getComputedStyle(el).textWrap)).toBe('balance');
    // Balanced, then without balance (the no-break space alone holds it).
    for (const wrap of ['balance', 'wrap']) {
      await headline.evaluate((el, value) => { el.style.textWrap = value; }, wrap);
      const m = await page.evaluate(headlineLines);
      expect(m.lines.join(' '), wrap).toBe('All the bets. None of the ads.');
      expect(m.lines.at(-1), wrap).toMatch(/\bthe ads\.$/);
      expect(m.overflow, wrap).toBe(false);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  });
}

test('My bets with the paywall on: the Go Pro chip right of the heading, and Friends locked', async ({ page }, testInfo) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({ width: 393, height: 852 });
  await mockCrew(page);
  await mockEntitlement(page);
  await enablePaywall(page);
  await page.goto('/bets');
  const chip = page.locator('.go-pro-chip');
  await expect(chip).toHaveText('Go Pro');
  const m = await page.evaluate(() => {
    const chipBox = document.querySelector('.go-pro-chip').getBoundingClientRect();
    const tap = getComputedStyle(document.querySelector('.go-pro-chip'), '::after');
    const title = document.querySelector('.bets-heading h1').getBoundingClientRect();
    return { chip: chipBox.toJSON(), title: title.toJSON(), tapTop: tap.top, tapBottom: tap.bottom };
  });
  expect(m.chip.height).toBe(32);
  expect(m.chip.left).toBeGreaterThan(m.title.left);
  expect(m.chip.right).toBeLessThanOrEqual(393);
  expect([m.tapTop, m.tapBottom]).toEqual(['-7.5px', '-7.5px']);
  await page.screenshot({ path: testInfo.outputPath('my-bets-go-pro-chip.png'), animations: 'disabled', scale: 'css' });

  await page.getByRole('group', { name: 'Filter bets by status' }).getByRole('button', { name: /^Friends/ }).click();
  const sheet = page.getByRole('dialog', { name: 'All the bets. None of the ads.' });
  await expect(sheet.locator('.pro-benefits li.is-highlighted')).toHaveText('Head-to-head stats with friends');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Per-voter vote docs (docs/VOTE-SECURITY.md): the seeded picks are in the
// bet's legacy array, a pick made here goes in the voter's own doc, and the
// tally reads both merged. Jack picks, renames (same side, capped at 30), and
// the tally shows the new name next to Sam's array pick.
test('a pick and a name edit land in the tally, merged with the older picks', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Jack as a friend on Maya's bet: the creator has no name field.
  await mockCrew(page, { votes: [{ voterId: 'sam', name: 'Sam', optionId: 'b' }], share: 'dismiss', patch: { createdByID: 'maya', createdByName: 'Maya' } });

  await page.goto('/b/crew123');
  const name = page.getByLabel(/Your name/);
  await expect(name).toHaveAttribute('maxlength', '30');
  // A blank name stops the pick and says why, right under the field.
  await name.fill('  ');
  await page.getByRole('button', { name: 'Bears', exact: true }).click();
  await expect(page.getByText('Add your name to make your pick.')).toBeVisible();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toBeFocused();
  await expect(page.getByText(/You’re on/)).toHaveCount(0);
  await name.fill('Jack');
  await expect(page.getByText('Add your name to make your pick.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Bears', exact: true }).click();
  await expect(page.getByText(/You’re on/)).toContainText('Bears');

  await page.getByRole('button', { name: 'Edit your name, currently Jack' }).click();
  const edit = page.getByRole('textbox', { name: 'Your name' });
  await expect(edit).toHaveAttribute('maxlength', '30');
  await edit.fill('Jackie');
  await page.getByRole('button', { name: 'Save name', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit your name, currently Jackie' })).toBeVisible();
  await expect(page.getByText(/You’re on/)).toContainText('Bears');
  const docs = await page.evaluate(() => JSON.parse(sessionStorage.getItem('crew-votes')));
  expect(docs.jack).toMatchObject({ voterId: 'jack', name: 'Jackie', optionId: 'a' });
  expect(Object.keys(docs)).toEqual(['jack']);

  await page.goto('/b/crew123');
  await expect(page.getByRole('list', { name: 'Picked by Jackie' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Picked by Sam' })).toBeVisible();
  await expect(page.getByText('2 picks')).toBeVisible();
  expect(errors).toEqual([]);
});

// /b/{code} is the one bet link: an old /t/ link (a result text, a deep link)
// lands on it with its query kept, in place of the /t/ entry.
test('an old /t/ link redirects to /b/ and keeps ?s=', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mockCrew(page, { share: 'dismiss' });
  await page.goto('/');
  await page.goto('/t/crew123?s=settled');
  await expect(page).toHaveURL(/\/b\/crew123\?s=settled$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Who takes the win?' })).toBeVisible();
  await expect(page.locator('.voted-in .voter-list').first()).toContainText('Jack');
  await expect(page.getByRole('navigation', { name: 'Primary' })).toHaveCount(0);
  // A replace: back skips the /t/ entry.
  await page.goBack();
  await expect(page).toHaveURL(/127\.0\.0\.1:5173\/$/);
  expect(errors).toEqual([]);
});
