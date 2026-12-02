'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '../platform/Link';
import { FiShare2 } from 'react-icons/fi';
import { callOffBet, saveBet, settleBet, undoSettle } from './api';
import { canSettleBet, isBetCreator } from './creatorSession';
import { isFinished } from './betStatus';
import {
  friendlyError,
  optionVoteLabel,
  questionOf,
  tallyCounts,
  voteFor,
  votingOpen,
} from './model';
import { formatInvite } from './inviteCopy';
import { voteUrl } from './routes';
import { hasShareSheet, openShareSheet, shareMessage } from './share';
import { takeFirstBet, takeFreshBet } from './freshBet';
import { noteOptInShown, shouldOfferPushOptIn } from './pushOptIn';
import PushOptInSheet from './PushOptInSheet';
import { buildSettlement, settlementOf } from './settlement';
import ResultCard from './ResultCard';
import RunItBack from './RunItBack';
import UndoSettle from './UndoSettle.jsx';
import { undoRemainingMs } from './undoSettle.js';
import ConfirmDialog from './ConfirmDialog';
import { buildReveal } from './reveal';
import { prefersReducedMotion } from './createMotion';
import { useInviteShare } from '../ads/useInviteShare';
import { useSettleAd } from '../ads/useSettleAd';
import { canShowInterstitial, preloadInterstitial } from '../ads/adService';
import { focusIsFree } from '../ads/AdThanks';
import CloseTimeEditor from './CloseTimeEditor';
import { CLOSE_TIME_COPY, useCloseTick } from './closeTime';

// The creator's tools for one bet, shared by the tally (TallyScreen, the
// legacy /Bet/ route) and the bet page (/b/, VoteScreen): Text the crew (and
// the share sheet after Create), the push opt-in sheet, Pick the winner,
// Stop voting, Call off, the close-time editor, Undo and Run it back, with
// their ad gates, dialogs and thank-yous. Each screen places the pieces.

const INVITE_LABEL = 'Text the crew';

// The Call off confirm. The reveal after keeps REVEAL_COPY.calledOffSub.
const CALL_OFF_COPY = 'Nobody wins this one.';
const CALL_OFF_FAILED = 'Couldn\u2019t call off this bet. Try again.';

// The settle entry point.
const PICK_WINNER_LABEL = 'Pick the winner';

// Under the question once picks are closed and the bet isn't settled: the
// creator's own next step, or what everyone else is waiting on.
export const CLOSED_LINE = 'Picks are closed. The final call is coming.';
export const CLOSED_LINE_CREATOR = 'Picks are closed. Pick the winner when you know.';

const UNDO_TOO_LATE = 'Too late to undo.';
const UNDO_FAILED = 'Couldn\u2019t undo that. Try again.';

// "Too late" only when the window really is over: this screen's countdown ran
// out before the failure came back, or undoSettle measured the server
// settledAt past the rules' window. A rules refusal with time still on the
// clock is a failed undo the creator can try again.
function undoErrorCopy(err, expired) {
  if (expired || err?.message === UNDO_TOO_LATE) return UNDO_TOO_LATE;
  if (err?.code === 'permission-denied') return UNDO_FAILED;
  return friendlyError(err, UNDO_FAILED);
}

// Stop voting's own line for a rules refusal, as Call off does.
function stopErrorCopy(err) {
  if (err?.code === 'permission-denied') return CLOSE_TIME_COPY.stopFailed;
  return friendlyError(err, CLOSE_TIME_COPY.stopFailed);
}

// Call off's own line for a rules refusal, not the generic save one.
function callOffErrorCopy(err) {
  if (err?.code === 'permission-denied') return CALL_OFF_FAILED;
  return friendlyError(err, CALL_OFF_FAILED);
}

const SHARE_NOTE = {
  shared: 'Pick who gets it.',
  sms: 'Opening Messages.',
  copied: 'Copied. Paste it into a text.',
  aborted: 'Saved. Text when you\u2019re ready.',
  manual: 'Copy the message below.',
};

// voterId: the creator's, so the preview reads their own win as the reveal will.
function SettlePicker({ bet, voterId, saving, onPick, onCancel, pickerRef }) {
  const [picked, setPicked] = useState(null);
  const preview = (bet.options || []).some((option) => option.id === picked) ? {
    ...bet, status: 'closed', winnerId: picked, settlement: buildSettlement(bet, picked),
  } : null;
  return (
    <div className="settle" ref={pickerRef}>
      <p className="field-label">Who won?</p>
      <p className="field-hint">Call the outcome. We’ll give the crew the final word.</p>
      {(bet.options || []).map((option) => (
        <button key={option.id} type="button" className="choice press" aria-pressed={picked === option.id} disabled={saving} onClick={() => setPicked(option.id)}>
          {optionVoteLabel(bet, option)}
        </button>
      ))}
      {preview && <>
        <ResultCard bet={preview} voterId={voterId} preview />
        <p className="field-hint">This locks the result. Friends see who won next time they open the bet.</p>
        <button type="button" className="cta press" disabled={saving} onClick={() => onPick(picked)}>{saving ? 'Settling…' : 'Settle & notify'}</button>
      </>}
      <button type="button" className="text-link" disabled={saving} onClick={onCancel}>Not yet</button>
    </div>
  );
}


// betId: the route's code. liveBet and setBet: from useLiveBet(betId).
// ready: the screen is past its loader (gates the push opt-in sheet).
// voteLink: the tally's Wanna vote? link under Text the crew, for a creator
// who hasn't picked. The bet page leaves it out: the creator picks right there.
export function useCreatorTools({ betId, liveBet, setBet, user, ready, voteLink = false }) {
  const bet = liveBet;
  const [error, setError] = useState('');
  const [settling, setSettling] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [shareState, setShareState] = useState('');
  const [sharing, setSharing] = useState(false);
  // When this screen's settle saved, for the Undo countdown (UndoSettle).
  const [settledLocalAt, setSettledLocalAt] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  const [callOff, setCallOff] = useState({ open: false, busy: false, error: '' });
  const callOffTrigger = useRef(null);
  const [stopVoting, setStopVoting] = useState({ open: false, busy: false, error: '' });
  const stopTrigger = useRef(null);
  const pickWinnerButton = useRef(null);
  // The close-time editor opens under the meta line, from Set close time or
  // Change there, or from Reopen voting in the link row once picks stopped.
  const [closeEditor, setCloseEditor] = useState(false);
  const closeTimeTrigger = useRef(null);
  const reopenTrigger = useRef(null);
  const refocusCloseTime = useRef(false);
  const resultRef = useRef(null);
  const inviteButton = useRef(null);
  // Where focus goes once an ad's thank-you has closed: back to Text the
  // crew when it opened the ad (once the share is done and the button is
  // live again), or into the winner picker after the settle ad.
  const focusAfterThanks = useRef(null);
  const revealSettlement = useRef(false);
  // Whether this tab just made this bet (see freshBet): undefined until the
  // first mount takes the note, then true until the share sheet opens once.
  const fresh = useRef(undefined);
  // The push opt-in sheet after the creator's first send (pushOptIn.js):
  // '' (none), 'checking', 'show', then 'done'. While it is checking or up,
  // the auto share waits (the ref, so it holds from the very first effect).
  const [optIn, setOptIn] = useState('');
  const optInHold = useRef(false);
  // Every invite share (the button and the one after Create) goes through the
  // ad gate: maybe an interstitial and a thank-you, then the same share.
  const invite = useInviteShare({
    continueLabel: <><FiShare2 size={18} aria-hidden="true" />{INVITE_LABEL}</>,
  });
  // On Pick the winner: maybe an interstitial and a thank-you, then the
  // picker. True from the tap until the picker opens (or the ad flow ends).
  const settleAd = useSettleAd();
  const [settleAdUp, setSettleAdUp] = useState(false);
  const settleAdBusy = useRef(false);
  const pickerRef = useRef(null);
  // The latest render's user and bet, for a settle ad that ends later.
  const latest = useRef({ user, bet });
  latest.current = { user, bet };

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (fresh.current !== undefined) return;
    fresh.current = takeFreshBet(betId);
    // Always taken, so the note never outlives this arrival.
    const first = takeFirstBet(betId) && fresh.current;
    if (!first) return;
    optInHold.current = true;
    setOptIn('checking');
    // Not cancelled by an effect cleanup: a Strict Mode re-run skips this
    // block (the note is spent), so this one answer must land.
    shouldOfferPushOptIn({ firstBet: true })
      .catch(() => false)
      .then((show) => {
        if (!mounted.current) return;
        if (show) {
          noteOptInShown();
          setOptIn('show');
          return;
        }
        optInHold.current = false;
        setOptIn('done');
      });
  }, [betId]);

  // The creator's own unsettled bet: load the next likely ad, once per bet.
  // Right after Create that is the invite (the share sheet opens by itself),
  // otherwise the settle ad on Pick the winner. Never for anyone else.
  const preloadedFor = useRef('');
  const ownOpenBet = Boolean(bet) && canSettleBet(user, bet) && !isFinished(bet);
  useEffect(() => {
    if (!ownOpenBet || preloadedFor.current === betId) return;
    preloadedFor.current = betId;
    const placement = fresh.current && votingOpen(bet) && canShowInterstitial('invite') ? 'invite' : 'settle';
    preloadInterstitial(placement);
  }, [betId, ownOpenBet]);

  // Either button (or Escape, or the scrim): the sheet goes, then the share.
  const closeOptIn = () => {
    optInHold.current = false;
    setOptIn('done');
  };

  useEffect(() => {
    setError('');
  }, [betId]);

  const confirmSettle = async (winnerId) => {
    if (saving) return;
    if (!canSettleBet(user, bet)) {
      setError('Only the creator can settle this bet.');
      return;
    }
    setSaving(true);
    setError('');
    setUndoError('');
    try {
      const settled = await settleBet(betId, winnerId);
      setSettledLocalAt(Date.now());
      revealSettlement.current = true;
      if (settled) setBet(settled);
      setSettling(false);
    } catch (err) {
      setError(friendlyError(err, 'Could not settle this bet.'));
    } finally {
      setSaving(false);
    }
  };

  // Back to open, within the window.
  const onUndo = async () => {
    if (undoing) return;
    setUndoing(true);
    setUndoError('');
    try {
      const reopened = await undoSettle(betId);
      setSettledLocalAt(null);
      setBet(reopened);
    } catch (err) {
      setUndoError(undoErrorCopy(err, undoRemainingMs(bet, { localAt: settledLocalAt }) <= 0));
    } finally {
      setUndoing(false);
    }
  };

  // Kept the bet: back to the Call off button, as My bets does for Delete.
  const closeCallOff = () => {
    setCallOff({ open: false, busy: false, error: '' });
    callOffTrigger.current?.focus();
  };

  const confirmCallOff = async () => {
    if (callOff.busy) return;
    setCallOff({ open: true, busy: true, error: '' });
    try {
      const off = await callOffBet(betId);
      setBet(off);
      setCallOff({ open: false, busy: false, error: '' });
    } catch (err) {
      setCallOff({ open: true, busy: false, error: callOffErrorCopy(err) });
    }
  };

  // Kept voting open: back to the Stop voting button.
  const closeStopVoting = () => {
    setStopVoting({ open: false, busy: false, error: '' });
    stopTrigger.current?.focus();
  };

  // Ends picks now by moving closesAt to this moment. The bet stays open for
  // the creator to pick the winner or call it off.
  const confirmStopVoting = async () => {
    if (stopVoting.busy) return;
    setStopVoting({ open: true, busy: true, error: '' });
    const closesAt = Date.now();
    try {
      await saveBet(betId, { closesAt });
      showClosesAt(closesAt);
      setStopVoting({ open: false, busy: false, error: '' });
      // Stop voting is gone now; the next move is picking the winner.
      pickWinnerButton.current?.focus();
    } catch (err) {
      setStopVoting({ open: true, busy: false, error: stopErrorCopy(err) });
    }
  };

  // A saved close time shows right away; the snapshot brings the same value.
  const showClosesAt = (closesAt) => {
    setBet((current) => (current ? { ...current, closesAt } : current));
  };

  // After a save or Cancel, focus goes back to whichever link now stands for
  // the close time (see the effect below).
  const closeCloseEditor = () => {
    refocusCloseTime.current = true;
    setCloseEditor(false);
  };

  const openPicker = () => {
    setCloseEditor(false);
    setSettling(true);
  };

  // Pick the winner. With no ad to try, the picker opens inside the tap as
  // before ads. Otherwise the ad (and thank-you if shown) comes first; any
  // skip, timeout or failure opens the picker. Never over a bet that stopped
  // being settleable meanwhile, and never after the tally is gone.
  const startSettling = () => {
    if (settleAdBusy.current) return;
    if (!settleAd.mayShow()) {
      openPicker();
      return;
    }
    settleAdBusy.current = true;
    setSettleAdUp(true);
    let thanked = false;
    settleAd.run(() => {
      if (!canSettleBet(latest.current.user, latest.current.bet)) return;
      if (thanked) focusAfterThanks.current = 'picker';
      openPicker();
    }, { onThanksClose: () => { thanked = true; } })
      .catch(() => {})
      .finally(() => {
        settleAdBusy.current = false;
        if (mounted.current) setSettleAdUp(false);
      });
  };

  const inviteText = () => formatInvite({
    title: questionOf(bet),
    stake: bet.stake,
    url: voteUrl(bet.code || betId),
  });

  // Not async: with no ad to try, shareMessage starts inside this click, so
  // the browser still sees the tap navigator.share needs.
  // Never while a settle is saving or the settle ad is up.
  const onShare = () => {
    if (!bet || sharing || saving || settleAdUp) return;
    const text = inviteText();
    setMessage(text);
    setSharing(true);
    invite.share(() => shareMessage(text), { onThanksClose: () => { focusAfterThanks.current = 'invite'; } })
      .then((result) => {
        if (result != null) setShareState(result);
      })
      .finally(() => setSharing(false));
  };

  // Right after Create, the share sheet opens by itself, once. Only a real
  // sheet: with none (or if the browser refuses it) the invite button waits.
  // After a first bet it waits for the notifications sheet to close.
  useEffect(() => {
    if (!bet || !fresh.current || optInHold.current || !votingOpen(bet)) return;
    fresh.current = false;
    if (!hasShareSheet()) return;
    const text = inviteText();
    setMessage(text);
    setSharing(true);
    invite.share(() => openShareSheet(text))
      .then((result) => {
        if (result != null) setShareState(result);
      })
      .finally(() => setSharing(false));
  }, [bet, optIn]);

  const canSettle = canSettleBet(user, bet);
  // Only an open bet can be called off; a settle can only be undone.
  const canCallOff = canSettle && !isFinished(bet);
  // Picks can be stopped only while they are open; the close time can be set
  // on any bet that isn't finished (a future time reopens stopped picks).
  const canStopVoting = canCallOff && votingOpen(bet);
  useCloseTick(bet?.closesAt);
  const editingCloseTime = closeEditor && canCallOff && !settling;
  useEffect(() => {
    if (!refocusCloseTime.current || editingCloseTime) return;
    refocusCloseTime.current = false;
    (closeTimeTrigger.current || reopenTrigger.current)?.focus();
  });
  const result = settlementOf(bet);
  const settled = buildReveal({ bet, viewerId: user?.uid });
  const shareNote = SHARE_NOTE[shareState];
  // The creator's own open bet with no picks yet: texting the crew is next.
  const nudge = Boolean(bet) && votingOpen(bet) && isBetCreator(user, bet)
    && tallyCounts(bet).every((row) => row.count === 0);
  // The creator's own open bet they haven't picked on yet. `settled` also
  // covers a called-off bet. A pick made on the vote page shows up here once
  // its snapshot does (the vote screen's optimistic pick stays on that screen).
  const offerVote = Boolean(bet) && votingOpen(bet) && !settled && isBetCreator(user, bet)
    && !voteFor(bet, user.uid);

  // While a settle saves or the settle ad is up, the open-bet actions stay in
  // place but are inert.
  const locked = saving || settleAdUp;

  const thanksUp = Boolean(invite.thanks || settleAd.thanks);
  useEffect(() => {
    const target = focusAfterThanks.current;
    if (!target || thanksUp) return;
    if (target === 'invite') {
      // The button is disabled until its share is done.
      if (sharing || locked) return;
      focusAfterThanks.current = null;
      // Not if the user has put focus somewhere else meanwhile.
      if (focusIsFree()) inviteButton.current?.focus({ preventScroll: true });
      return;
    }
    if (target !== 'picker') return;
    focusAfterThanks.current = null;
    // The first winner choice, if the picker opened.
    if (focusIsFree()) pickerRef.current?.querySelector('.choice')?.focus({ preventScroll: true });
  });

  useEffect(() => {
    if (!result || settling || !revealSettlement.current) return;
    const card = resultRef.current;
    const scroller = card?.closest('.scroll');
    // Scroll only this screen: scrollIntoView also moves overflow-hidden
    // ancestors in the app shell, which can tuck the result under its header.
    scroller?.scrollTo?.({
      top: Math.max(0, scroller.scrollTop + card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
    revealSettlement.current = false;
  }, [result, settling]);


  const isCreator = isBetCreator(user, bet);

  // The inline Change after "Picks close ...", while picks are open.
  const closeTimeChange = canStopVoting && !settling && !editingCloseTime && (
    <>
      {' '}
      <button
        ref={closeTimeTrigger}
        type="button"
        className="text-link close-time-toggle"
        aria-label={CLOSE_TIME_COPY.change}
        disabled={locked}
        onClick={() => setCloseEditor(true)}
      >
        {CLOSE_TIME_COPY.changeShort}
      </button>
    </>
  );

  // Set close time, for an open bet with none.
  const closeTimeSet = Boolean(bet) && !bet.closesAt && canStopVoting && !settling && !editingCloseTime && (
    <p className="closes">
      <button
        ref={closeTimeTrigger}
        type="button"
        className="text-link close-time-toggle"
        disabled={locked}
        onClick={() => setCloseEditor(true)}
      >
        {CLOSE_TIME_COPY.set}
      </button>
    </p>
  );

  const editor = editingCloseTime && (
    <CloseTimeEditor bet={bet} code={betId} disabled={locked} onSaved={showClosesAt} onClose={closeCloseEditor} />
  );

  // Inside SettledReveal, for the creator.
  const undo = isCreator && (
    <UndoSettle bet={bet} localAt={settledLocalAt} busy={undoing} error={undoError} onUndo={onUndo} />
  );

  const runItBack = Boolean(settled) && <RunItBack bet={bet} code={betId} user={user} />;

  const errorNote = error && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );

  const share = Boolean(bet) && votingOpen(bet) && (
    <div className={nudge ? 'tally-share is-nudge' : 'tally-share'}>
      {message && shareState === 'manual' && <p className="manual-message">{message}</p>}
      {shareNote ? <p className="share-note">{shareNote}</p> : null}
      <button ref={inviteButton} type="button" className={nudge ? 'cta press cta-nudge' : 'cta press'} disabled={sharing || locked} onClick={onShare}>
        <FiShare2 size={18} aria-hidden="true" />
        {INVITE_LABEL}
      </button>
      {voteLink && offerVote && (
        <Link
          className="text-link tally-vote-link"
          href={`/b/${encodeURIComponent(bet.code || betId)}`}
          aria-disabled={locked ? 'true' : undefined}
          tabIndex={locked ? -1 : undefined}
          onClick={locked ? (event) => event.preventDefault() : undefined}
        >
          Wanna vote?
        </Link>
      )}
    </div>
  );

  const actions = (
    <>
      {canSettle && !settling && (
        <div className="tally-creator-actions">
          {/* Under Text the crew while picks are open; the one green button once they stop. */}
          <button
            ref={pickWinnerButton}
            type="button"
            className={votingOpen(bet) ? 'secondary press tally-pick-winner' : 'cta press tally-pick-winner'}
            disabled={locked}
            onClick={startSettling}
          >
            {PICK_WINNER_LABEL}
          </button>
          {canCallOff && (
            <div className="tally-link-row">
              {canStopVoting && (
                <button
                  ref={stopTrigger}
                  type="button"
                  className="text-link tally-stop-voting"
                  disabled={locked}
                  onClick={() => setStopVoting({ open: true, busy: false, error: '' })}
                >
                  {CLOSE_TIME_COPY.stop}
                </button>
              )}
              {!canStopVoting && !editingCloseTime && (
                <button
                  ref={reopenTrigger}
                  type="button"
                  className="text-link close-time-toggle"
                  disabled={locked}
                  onClick={() => setCloseEditor(true)}
                >
                  {CLOSE_TIME_COPY.reopen}
                </button>
              )}
              <button
                ref={callOffTrigger}
                type="button"
                className="text-link tally-call-off"
                disabled={locked}
                onClick={() => setCallOff({ open: true, busy: false, error: '' })}
              >
                Call off
              </button>
            </div>
          )}
        </div>
      )}
      {canSettle && settling && (
        <SettlePicker bet={bet} voterId={user?.uid} saving={saving} onPick={confirmSettle} onCancel={() => setSettling(false)} pickerRef={pickerRef} />
      )}
    </>
  );

  const overlays = (
    <>
      {optIn === 'show' && ready && bet && <PushOptInSheet onDone={closeOptIn} />}
      {callOff.open && (
        <ConfirmDialog
          title="Call off this bet?"
          copy={CALL_OFF_COPY}
          confirmLabel="Call off bet"
          busyLabel="Calling off…"
          busy={callOff.busy}
          error={callOff.error}
          onConfirm={confirmCallOff}
          onCancel={closeCallOff}
        />
      )}
      {stopVoting.open && (
        <ConfirmDialog
          title={CLOSE_TIME_COPY.stopTitle}
          copy={CLOSE_TIME_COPY.stopCopy}
          confirmLabel={CLOSE_TIME_COPY.stop}
          busyLabel={CLOSE_TIME_COPY.stopBusy}
          busy={stopVoting.busy}
          error={stopVoting.error}
          onConfirm={confirmStopVoting}
          onCancel={closeStopVoting}
        />
      )}
      {invite.thanks}
      {settleAd.thanks}
    </>
  );

  return {
    bet,
    settled,
    isCreator,
    canSettle,
    settling,
    error,
    closedLine: canSettle ? CLOSED_LINE_CREATOR : CLOSED_LINE,
    resultRef,
    closeTimeChange,
    closeTimeSet,
    editor,
    undo,
    runItBack,
    errorNote,
    share,
    actions,
    overlays,
  };
}
