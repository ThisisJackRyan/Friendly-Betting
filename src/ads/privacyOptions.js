import { useEffect, useState } from 'react';
import { adLog, errText } from './adLog';

// The privacy options entry point Google's UMP asks for (US state regulations
// and GDPR messages in AdMob > Privacy & messaging). initAds() notes UMP's
// privacyOptionsRequirementStatus after each consent request; while it is
// REQUIRED, the app shows a Privacy choices link (HelpLinks, Account sheet)
// that opens Google's privacy options form, where people can change or
// withdraw their choice (opt out of sale or sharing in US states).

let required = false;
const listeners = new Set();

export function notePrivacyOptions(status) {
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

// True while the Privacy choices link should show, kept live.
export function usePrivacyOptionsRequired() {
  const [value, setValue] = useState(required);
  useEffect(() => {
    setValue(required);
    return watchPrivacyOptions(setValue);
  }, []);
  return value;
}

// Opens Google's privacy options form. Never throws.
export async function showPrivacyOptions() {
  try {
    const { AdMob } = await import('@capacitor-community/admob');
    await AdMob.showPrivacyOptionsForm();
    adLog('privacy options form closed');
  } catch (err) {
    adLog(`privacy options form error: ${errText(err)}`);
  }
}

export function __resetPrivacyOptionsForTests() {
  required = false;
  listeners.clear();
}
