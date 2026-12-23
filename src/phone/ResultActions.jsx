'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '../platform/Link';
import { FiShare2 } from 'react-icons/fi';
import { focusIsFree } from '../ads/AdThanks';
import { voteUrl } from './routes';
import { shareMessage } from './share';
import { shareImage } from './imageShare';
import { formatResultMessage } from './settlement';
import { winnerCardText } from './winnerCard';
import { renderWinnerCard } from './winnerCardImage';
import { REVEAL_COPY } from './reveal';
import BottomSheet, { SheetActions } from './BottomSheet';
import { CLOSE_TIME_COPY } from './closeTime';
import { RUN_IT_BACK_COPY, useRunItBack } from './useRunItBack';

// The settled bet's one way into everything but Share the result: the
// outlined button under it and the title of the sheet it opens.
export const MORE_LABEL = 'More';

// Draws the card when the page is idle, or shortly after where there is no
// requestIdleCallback (Safari). Returns the cancel.
function whenIdle(work) {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(work, { timeout: 1000 });
    return () => window.cancelIdleCallback?.(id);
  }
  const id = setTimeout(work, 200);
  return () => clearTimeout(id);
}

// What a settled bet offers, laid out like the open bet's page: one green
// button (Share the result) and one outlined button (More), whose sheet holds
// the rest: Share as image, the creator's Run it back, and Start a bet after a
// loss (`startBet`). With only one of those there is no menu to open: it is
// the outlined button itself. A tap in the sheet closes it, then runs; the
// outlined button shows the wait, and what came of it shows under the buttons.
//
// Share the result goes as text, and for a settled bet with a known result
// Share as image sends the winner card. The card is drawn once the screen is
// idle, so a tap can usually open the share sheet straight away; a tap before
// that draws it first. The app shares the PNG through its native share sheet,
// whatever its web view can do; where the image cannot go, shareImage falls
// back to the result text. The card is the one `voterId`, the viewer, would
// share (winnerCardText).
export default function ResultActions({ bet, code, user = null, voterId = user?.uid || null, startBet = false }) {
  const [state, setState] = useState('');
  const [busy, setBusy] = useState('');
  const [menu, setMenu] = useState(false);
  const card = useRef(null);
  const outlined = useRef(null);
  const rematch = useRunItBack({ bet, code, user, returnFocus: () => outlined.current?.focus({ preventScroll: true }) });
  const message = formatResultMessage(bet, voteUrl(bet.code || code));
  const viewerId = voterId || null;
  const cardText = winnerCardText(bet, viewerId);
  // A card drawn for one viewer is never shared by another.
  const cardKey = cardText ? JSON.stringify([viewerId, cardText]) : '';
  const drawCard = () => {
    if (!card.current) card.current = renderWinnerCard(bet, viewerId).catch(() => null);
    return card.current;
  };

  useEffect(() => {
    card.current = null;
    if (!cardKey) return undefined;
    return whenIdle(drawCard);
    // The card only changes when its text or its viewer does.
  }, [cardKey]);

  const share = async () => {
    if (busy) return;
    setBusy('text');
    try {
      setState(await shareMessage(message));
    } catch {
      setState('manual');
    } finally {
      setBusy('');
    }
  };
  const shareCard = async () => {
    if (busy) return;
    setBusy('image');
    try {
      const outcome = await shareImage(await drawCard(), { text: message });
      setState(`image-${outcome}`);
    } catch {
      setState('image-failed');
    } finally {
      setBusy('');
    }
  };
  const notes = {
    shared: 'The group chat gets the final word.',
    sms: 'Your result is ready in Messages.',
    copied: 'Result copied. Drop it in the group chat.',
    aborted: 'All good. The result’s here when you’re ready.',
    manual: 'Copy this into the group chat.',
    'image-downloaded': 'Image saved. Drop it in the group chat.',
    'image-failed': 'Couldn’t make the image. Share the result instead.',
  };
  notes['image-shared'] = notes.shared;
  notes['image-aborted'] = notes.aborted;

  // As the sheet closes, focus goes back to the outlined button: at once, or
  // after a row's wait, which disables it. Not if something else has taken it;
  // focus still in the sheet sliding away is on its way out.
  const waiting = busy === 'image' || rematch.saving;
  const refocus = useRef(false);
  useEffect(() => {
    if (menu || waiting || !refocus.current) return;
    refocus.current = false;
    if (focusIsFree() || document.activeElement.closest('.sheet-layer[data-closing]')) outlined.current?.focus({ preventScroll: true });
  }, [menu, waiting]);

  const extras = [
    cardText && { key: 'image', label: 'Share as image', onClick: shareCard, disabled: Boolean(busy) },
    rematch.available && { key: 'rematch', label: rematch.label, onClick: rematch.run },
    startBet && { key: 'start', label: REVEAL_COPY.startBet, href: '/new' },
  ].filter(Boolean);
  const menued = extras.length > 1;
  const closeMenu = () => {
    refocus.current = true;
    setMenu(false);
  };
  const pick = (run) => {
    closeMenu();
    run();
  };

  let second = null;
  if (menued || extras[0]?.onClick) {
    second = (
      <button
        ref={outlined}
        type="button"
        className="secondary press manage-bet-button"
        aria-haspopup={menued ? 'dialog' : undefined}
        aria-expanded={(menued && menu) || undefined}
        aria-busy={waiting || undefined}
        disabled={waiting || (!menued && extras[0].disabled)}
        onClick={menued ? () => setMenu(true) : extras[0].onClick}
      >
        {waiting && RUN_IT_BACK_COPY.busy}
        {!waiting && (menued ? MORE_LABEL : extras[0].label)}
      </button>
    );
  } else if (extras.length) {
    second = <Link className="secondary press manage-bet-button" href={extras[0].href}>{extras[0].label}</Link>;
  }

  return (
    <>
      <div className="tally-share">
        <button type="button" className="cta press" disabled={Boolean(busy)} onClick={share}>
          <FiShare2 size={18} aria-hidden="true" />
          {busy === 'text' ? 'Getting it ready…' : 'Share the result'}
        </button>
      </div>
      {second && <div className="tally-creator-actions">{second}</div>}
      {(state || rematch.error) && (
        <div className="result-notes">
          {state && <p className="share-note" role="status">{notes[state]}</p>}
          {state === 'manual' && <p className="manual-message">{message}</p>}
          {rematch.error}
        </div>
      )}
      <BottomSheet open={menued && menu} step="more" home="more" title={MORE_LABEL} onClose={closeMenu}>
        <div className="manage-rows">
          {extras.map(({ key, label, href, onClick, disabled }) => (href ? (
            <Link key={key} className="manage-row press" href={href} onClick={() => setMenu(false)}>{label}</Link>
          ) : (
            <button key={key} type="button" className="manage-row press" disabled={disabled} onClick={() => pick(onClick)}>{label}</button>
          )))}
          <SheetActions>
            <button type="button" className="text-link sheet-cancel" onClick={closeMenu}>
              {CLOSE_TIME_COPY.cancel}
            </button>
          </SheetActions>
        </div>
      </BottomSheet>
      {rematch.sheet}
    </>
  );
}
