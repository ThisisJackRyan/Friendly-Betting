import { useEffect, useState } from 'react';
import { adLog, errText } from './adLog';

// The privacy options entry point Google's UMP asks for (US state regulations
// and GDPR messages in AdMob > Privacy & messaging). initAds() notes UMP's
// privacyOptionsRequirementStatus after each consent request; while it is
// REQUIRED, the app shows a Privacy choices button (HelpLinks, Account sheet)
// that opens Google's privacy options form, where people can change or
// withdraw their choice (opt out of sale or sharing in US states).
//
// The last status is kept on the device, so the button still shows on a
// launch where the consent request fails or never runs (offline, Pro, ads off).

export const PRIVACY_OPTIONS_KEY = 'fb.ads.privacyOptions.v1';

function stored() {
  try {
    return localStorage.getItem(PRIVACY_OPTIONS_KEY) === 'REQUIRED';
  } catch {
    return false;
  }
}

let required = stored();
const listeners = new Set();
// Told the new canRequestAds after the form closes (adService registers it).
let onConsentChange = null;
// The form while it is up, so a second tap doesn't ask for another.
let open = null;

// Only a real answer from UMP changes the saved status.
export function notePrivacyOptions(status) {
  if (status !== 'REQUIRED' && status !== 'NOT_REQUIRED') return;
  try {
    localStorage.setItem(PRIVACY_OPTIONS_KEY, status);
  } catch {
    // No storage: this launch only.
  }
  const next = status === 'REQUIRED';
  if (next === required) return;
  required = next;
  listeners.forEach((listener) => listener(required));
}

export function privacyOptionsRequired() {
  return required;
}

export function watchPrivacyOptions(onChange) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function setConsentChangeHandler(handler) {
  onConsentChange = handler;
}

// True while the Privacy choices button should show, kept live.
export function usePrivacyOptionsRequired() {
  const [value, setValue] = useState(required);
  useEffect(() => {
    setValue(required);
    return watchPrivacyOptions(setValue);
  }, []);
  return value;
}

// The same limit initAds() gives a consent request, which can go unanswered.
export const PRIVACY_REQUEST_TIMEOUT_MS = 6000;

function withLimit(promise) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`consent request timed out after ${PRIVACY_REQUEST_TIMEOUT_MS}ms`)), PRIVACY_REQUEST_TIMEOUT_MS);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

// Opens Google's privacy options form. The consent info is refreshed first
// (the form needs it this launch) and read again after, so a withdrawn
// consent stops ads at once. If that second read fails, ads stop for this
// launch too, since the person may have just withdrawn. Never throws.
export function showPrivacyOptions() {
  if (open) return open;
  open = (async () => {
    let shown = false;
    try {
      const { AdMob } = await import('@capacitor-community/admob');
      try {
        const before = await withLimit(AdMob.requestConsentInfo());
        notePrivacyOptions(before?.privacyOptionsRequirementStatus);
      } catch (err) {
        adLog(`privacy options: consent refresh error: ${errText(err)}`);
      }
      await AdMob.showPrivacyOptionsForm();
      shown = true;
      adLog('privacy options form closed');
      const info = await withLimit(AdMob.requestConsentInfo());
      notePrivacyOptions(info?.privacyOptionsRequirementStatus);
      onConsentChange?.(Boolean(info?.canRequestAds));
    } catch (err) {
      adLog(`privacy options form error: ${errText(err)}`);
      if (shown) onConsentChange?.(false);
    } finally {
      open = null;
    }
  })();
  return open;
}

export function __resetPrivacyOptionsForTests() {
  required = false;
  open = null;
  listeners.clear();
  try {
    localStorage.removeItem(PRIVACY_OPTIONS_KEY);
  } catch {
    // nothing
  }
}
