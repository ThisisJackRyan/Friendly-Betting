'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from '../platform/Link';
import { FiAward, FiBell, FiX } from 'react-icons/fi';
import { subscribeBet } from './api';
import { useIdentity } from './identity';
import { markResultRead, watchResults } from './notificationStore';
import { isHiddenCreator, watchHidden } from './hiddenCreators';
import { notificationFor } from './settlement';
import { stakeKind } from './reveal';
import useMediaQuery from './useMediaQuery';

// Bell-only Results (narrow phones with the Account icon): the pill on the
// bell shows the count, and the button's name says it.
export const bellCount = (count) => (count >= 10 ? '9+' : String(count));
export const bellLabel = (count) => {
  if (count <= 0) return 'Results';
  return count >= 10 ? 'Results, 9 or more new' : `Results, ${count} new`;
};

export const unreadBadge = (count) => `${count > 9 ? '9+' : count} new`;

// The Results inbox, opened from a header button. It sits in the header row
// instead of floating, so it never covers the screen's own buttons.
function ResultInbox({ uid, compact }) {
  const [saved, setSaved] = useState({ codes: [], read: [] });
  const [results, setResults] = useState({});
  const [errors, setErrors] = useState({});
  const [retry, setRetry] = useState(0);
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const trigger = useRef(null);
  const panel = useRef(null);
  const panelId = useId();
  const titleId = useId();
  const bellOnly = useMediaQuery('(max-width: 449px)') && compact;

  useEffect(() => watchResults(uid, setSaved), [uid]);
  // Whose bet each code is, so results from a person hidden here (BetSafety)
  // leave the bell, and come back if they're shown again.
  const [creators, setCreators] = useState({});
  const [, setHiddenTick] = useState(0);
  useEffect(() => watchHidden(() => setHiddenTick((tick) => tick + 1)), []);
  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);

  // A tap outside the panel closes it, without pulling focus back.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event) => {
      if (!wrap.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  // Read receipts should not restart Firestore listeners.
  const codesKey = JSON.stringify(saved.codes);
  useEffect(() => {
    setResults({});
    setErrors({});
    const stops = JSON.parse(codesKey).map((code) =>
      subscribeBet(code, (bet, error) => {
        setErrors((current) => ({ ...current, [code]: Boolean(error) }));
        if (!error) {
          setResults((current) => ({ ...current, [code]: notificationFor(bet, uid) }));
          setCreators((current) => ({ ...current, [code]: bet?.createdByID || '' }));
        }
      }),
    );
    return () => stops.forEach((stop) => stop());
  }, [uid, codesKey, retry]);

  const notices = Object.entries(results)
    .filter(([code, notice]) => notice && !isHiddenCreator(creators[code]))
    .map(([, notice]) => notice)
    .sort((a, b) => b.at - a.at);
  const unread = notices.filter((notice) => !saved.read.includes(notice.id));
  const failed = Object.values(errors).some(Boolean);
  if (!saved.codes.length) return null;

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  return (
    <div
      ref={wrap}
      className="results-menu"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close();
      }}
    >
      <span className="sr-only" role="status">
        {unread.length ? `${unread.length} new ${unread.length === 1 ? 'result' : 'results'}` : ''}
      </span>
      <button
        ref={trigger}
        type="button"
        className={bellOnly ? 'header-results bell-only press' : 'header-results press'}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((value) => !value)}
        aria-label={bellOnly ? bellLabel(unread.length) : undefined}
      >
        {bellOnly && unread.length > 0 && (
          <span className="bell-count" aria-hidden="true">{bellCount(unread.length)}</span>
        )}
        <FiBell aria-hidden="true" />
        Results
        {unread.length > 0 && <span>{unreadBadge(unread.length)}</span>}
      </button>
      {open && (
        <section
          ref={panel}
          tabIndex={-1}
          id={panelId}
          role="dialog"
          className="result-inbox"
          aria-labelledby={titleId}
        >
          <div className="result-inbox-heading">
            <h2 id={titleId}>The final word</h2>
            <button type="button" className="icon-btn" aria-label="Close results" onClick={close}>
              <FiX aria-hidden="true" />
            </button>
          </div>
          {failed && (
            <div className="result-inbox-error" role="alert">
              Some results couldn’t load.{' '}
              <button type="button" className="text-link" onClick={() => setRetry((value) => value + 1)}>
                Try again
              </button>
            </div>
          )}
          {!notices.length && (
            <p className="result-inbox-empty">
              {failed
                ? 'Your picks are still in. Check back in a bit.'
                : 'Your picks are in. Results land here when your friend settles.'}
            </p>
          )}
          <ul>
            {notices.map((notice) => (
              <li key={notice.id}>
                <Link
                  href={`/b/${notice.code}`}
                  className={saved.read.includes(notice.id) ? '' : 'unread'}
                  onClick={() => {
                    markResultRead(uid, notice.id);
                    setOpen(false);
                  }}
                >
                  <span className="result-notice-title">
                    <FiAward aria-hidden="true" />
                    {notice.title}
                    {!saved.read.includes(notice.id) && (
                      <span className="notice-dot" aria-label="Unread" />
                    )}
                  </span>
                  <span>{notice.question}</span>
                  <strong>{notice.outcome}</strong>
                  <span>At stake: {notice.stake}</span>
                  {(!notice.won || stakeKind(notice.stake) === 'bragging') && (
                    <small>{notice.oneLiner}</small>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// `compact` (AppHeader with the Account icon) makes the button bell-only at
// 449px and under; wider, it is the full Results button.
export default function ResultsMenu({ compact = false }) {
  const user = useIdentity();
  return user?.uid ? <ResultInbox key={user.uid} uid={user.uid} compact={compact} /> : null;
}
