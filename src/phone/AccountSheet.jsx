'use client';

import { useEffect, useState } from 'react';
import { FiChevronRight } from 'react-icons/fi';
import BottomSheet, { SheetConfirm } from './BottomSheet';
import PushSettingsRow from './PushSettingsRow';
import { ACCOUNT_COPY, accountPhone } from './accountCopy';
import { proPrivacyUrl, proTermsUrl, supportUrl } from './proConfig';
import { showPrivacyOptions, usePrivacyOptionsRequired } from '../ads/privacyOptions';

// The Account sheet from the person icon on My bets (AccountMenu), and its
// Log out? step, in the app's one bottom sheet. Keep it mounted and flip
// `open`, so it can slide away. A member (`phone` set) gets the Signed in
// line, Log out (behind the Log out? step) and the quiet Delete account row;
// an anonymous app user gets the title and Notifications. Everyone gets the
// Privacy and Terms links, which open outside the app (Safari on iOS).
// `pushUid` is whose Notifications setting the row shows ('' for none).
export default function AccountSheet({ open, member, phone = '', pushUid = '', onClose, onLogOut, onDeleteAccount }) {
  const [step, setStep] = useState('account');
  // Back from Log out?: its row takes focus again.
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (open) return;
    setStep('account');
    setBack(false);
  }, [open]);

  // Privacy and Terms: the live friendly-bets.com pages, or the build's own
  // URLs (the same ones as the Pro sheet).
  const legalLinks = [
    [ACCOUNT_COPY.help, supportUrl()],
    [ACCOUNT_COPY.privacy, proPrivacyUrl()],
    [ACCOUNT_COPY.terms, proTermsUrl()],
  ]
    .filter(([, href]) => href)
    .map(([label, href]) => (
      <a key={label} className="account-legal-link" href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    ));
  // Google's privacy options form, while its consent tool asks for an entry
  // point (src/ads/privacyOptions.js; only ever true in the app).
  const privacyChoices = usePrivacyOptionsRequired();
  if (privacyChoices) {
    legalLinks.push(
      <button key="privacy-choices" type="button" className="account-legal-link account-legal-button" onClick={showPrivacyOptions}>
        {ACCOUNT_COPY.privacyChoices}
      </button>,
    );
  }

  const account = (
    <div className="account-sheet">
      {member && phone && <p className="account-sheet-phone">{ACCOUNT_COPY.signedInAs(accountPhone(phone))}</p>}
      <PushSettingsRow uid={pushUid} />
      {member && (
        <>
          <button type="button" className="account-row press" data-autofocus={back || undefined} onClick={() => setStep('logOut')}>
            {ACCOUNT_COPY.logOut}
          </button>
          <button type="button" className="account-delete-row press" onClick={onDeleteAccount}>
            <span>{ACCOUNT_COPY.deleteRow}</span>
            <FiChevronRight size={18} aria-hidden="true" />
          </button>
        </>
      )}
      {legalLinks.length > 0 && <div className="account-legal-links">{legalLinks}</div>}
    </div>
  );

  return (
    <BottomSheet
      open={open}
      step={step}
      title={step === 'logOut' ? ACCOUNT_COPY.logOutTitle : ACCOUNT_COPY.title}
      onClose={onClose}
    >
      {step === 'logOut' ? (
        <SheetConfirm
          copy={ACCOUNT_COPY.logOutBody}
          confirmLabel={ACCOUNT_COPY.logOutConfirm}
          confirmClassName="dialog-primary"
          cancelLabel={ACCOUNT_COPY.logOutCancel}
          onConfirm={onLogOut}
          onCancel={() => {
            setBack(true);
            setStep('account');
          }}
        />
      ) : account}
    </BottomSheet>
  );
}
