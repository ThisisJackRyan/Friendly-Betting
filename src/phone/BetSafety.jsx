'use client';

import { useEffect, useState } from 'react';
import { friendlyName } from './contentFilter';
import ConfirmDialog from './ConfirmDialog';
import { LEGAL } from '../legal/legalConfig';
import { PROD_ORIGIN } from '../platform/origin';
import { SAFETY_COPY } from './safetyCopy';
import { hideCreator, isHiddenCreator, unhideCreator, watchHidden } from './hiddenCreators';

// Whose bets: the creator's name as the bet shows it.
export function creatorLabel(bet) {
  // 'Friend' is what a creator with no name gets, so it names no one.
  const name = String(bet?.createdByName || '').trim();
  return name && name !== 'Friend' ? friendlyName(name, SAFETY_COPY.someone) : SAFETY_COPY.someone;
}

// An email to the contact address with the bet's link (App Store 1.2: report
// offensive content). Opens the mail app, in the app and on the site.
export function reportHref(code) {
  const link = `${PROD_ORIGIN}/b/${encodeURIComponent(code)}`;
  const subject = encodeURIComponent(SAFETY_COPY.reportSubject);
  const body = encodeURIComponent(SAFETY_COPY.reportBody(link));
  return `mailto:${LEGAL.contactEmail}?subject=${subject}&body=${body}`;
}

// True while this bet's creator is hidden here. Read on every render, so a
// hidden person's bet never draws for a frame first; a change re-renders.
export function useHiddenCreator(id) {
  const [, setTick] = useState(0);
  useEffect(() => watchHidden(() => setTick((tick) => tick + 1)), []);
  return Boolean(id) && typeof window !== 'undefined' && isHiddenCreator(id);
}

// Quiet Report and Hide links at the foot of a bet someone else made.
export function BetSafetyLinks({ bet, code }) {
  const [confirming, setConfirming] = useState(false);
  const name = creatorLabel(bet);
  return (
    <div className="bet-safety">
      <a className="safety-link" href={reportHref(code)}>
        {SAFETY_COPY.report}
      </a>
      {bet?.createdByID && (
        <button type="button" className="safety-link" onClick={() => setConfirming(true)}>
          {SAFETY_COPY.hide(name)}
        </button>
      )}
      {confirming && (
        <ConfirmDialog
          title={SAFETY_COPY.hideTitle(name)}
          copy={SAFETY_COPY.hideBody}
          confirmLabel={SAFETY_COPY.hideConfirm}
          cancelLabel={SAFETY_COPY.hideCancel}
          cancelClassName="dialog-keep dialog-cancel"
          onConfirm={() => {
            hideCreator(bet.createdByID);
            setConfirming(false);
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

// What a hidden person's bet shows instead of the bet.
export function HiddenBet({ bet, code }) {
  const name = creatorLabel(bet);
  return (
    <div className="bet-hidden">
      <h1 className="screen-title">{SAFETY_COPY.hiddenTitle(name)}</h1>
      <button type="button" className="secondary press" onClick={() => unhideCreator(bet.createdByID)}>
        {SAFETY_COPY.unhide}
      </button>
      <div className="bet-safety">
        <a className="safety-link" href={reportHref(code)}>
          {SAFETY_COPY.report}
        </a>
      </div>
    </div>
  );
}
