import { isProEntitlement } from '../phone/entitlement';

// Pro members never see ads (on native, only with real ad IDs; see proSkipsAds in adService.js).
// The ad service asks synchronously, so this reads
// a cache that the entitlement listener (src/phone/useEntitlement.js) keeps
// current. Expiry is checked on every call.
let entitlement = null;
let markKnown;
let known;

function resetKnown() {
  known = new Promise((resolve) => { markKnown = resolve; });
}
resetKnown();

export function setProEntitlement(next) {
  entitlement = next || null;
}

export function isPro() {
  return isProEntitlement(entitlement, Date.now());
}

// The listener calls this once the signed-in user's entitlement has loaded,
// or once auth says nobody is signed in, so isPro() is no longer a guess.
export function noteProKnown() {
  markKnown();
}

// For the [ads] start log only: the cached entitlement's plan string ('pro',
// 'founder') or 'none'. Never any other field. Never throws.
export function proPlanForLog() {
  try {
    const plan = entitlement?.plan;
    return typeof plan === 'string' && plan ? plan : 'none';
  } catch {
    return 'none';
  }
}

// Resolves true once isPro() is known, or false after waitMs, whichever
// comes first. Never rejects.
export function whenProKnown(waitMs) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), waitMs); });
  return Promise.race([known.then(() => true), timeout]).finally(() => clearTimeout(timer));
}

// Tests only.
export function __resetProForTests() {
  entitlement = null;
  resetKnown();
}
