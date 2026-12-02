import { Capacitor } from '@capacitor/core';

// Debug lines for the native app's ad flow, prefixed "[ads]" so they are easy
// to find in the Xcode console. Silent on the web. Never throws.
// Callers pass decisions only: no uids, phones, names or tokens.
export function adLog(message) {
  try {
    if (!Capacitor.isNativePlatform()) return;
    console.info(`[ads] ${message}`);
  } catch {
    // Logging is never worth a failure.
  }
}

// A short, loggable error message.
export function errText(err) {
  try {
    const text = String(err?.message || 'unknown');
    return text.length > 120 ? `${text.slice(0, 120)}...` : text;
  } catch {
    return 'unknown';
  }
}
