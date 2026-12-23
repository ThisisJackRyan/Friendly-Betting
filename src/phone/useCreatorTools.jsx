'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import UndoSettle from './UndoSettle.jsx';
import { undoRemainingMs } from './undoSettle.js';
import BottomSheet, { SheetActions, SheetConfirm } from './BottomSheet';
import { buildReveal } from './reveal';
import { prefersReducedMotion } from './createMotion';
import { useInviteShare } from '../ads/useInviteShare';
import { useSettleAd } from '../ads/useSettleAd';
import { canShowInterstitial, preloadInterstitial } from '../ads/adService';
import { focusIsFree } from '../ads/AdThanks';
import CloseTimeEditor from './CloseTimeEditor';
import { CLOSE_TIME_COPY, closedOnSchedule, useCloseTick } from './closeTime';

// The creator's tools for one bet, shared by the tally (TallyScreen, the
// legacy /Bet/ route) and the bet page (/b/, VoteScreen): Text the crew (and
// the share sheet after Create), the push opt-in sheet, Pick the winner,
// Stop voting, Call off, the close-time editor and Undo, with
// their ad gates and thank-yous. Each screen places the pieces. Everything
// that asks the creator something opens in one BottomSheet.

const INVITE_LABEL = 'Text the crew';

// The bet page's one way into the creator's other tools (the Manage bet
// sheet): the button under Text the crew and the sheet's title.
export const MANAGE_BET_LABEL = 'Manage bet';

// The Call off confirm. The reveal after keeps REVEAL_COPY.calledOffSub.
const CALL_OFF_COPY = 'Nobody wins this one.';
const CALL_OFF_FAILED = 'Couldn\u2019t call off this bet. Try again.';

// The settle entry point.
const PICK_WINNER_LABEL = 'Pick the winner';

// Under the question once picks are closed and the bet isn't settled: the
// creator's own next step, or what everyone else is waiting on.
export const CLOSED_LINE = 'Picks are closed. The final call is coming.';
export const CLOSED_LINE_CREATOR = 'Picks are closed. Pick the winner when you know.';

// How long the page waits for a save's answer once a snapshot shows the bet
// is over.
const HOLD_MS = 2000;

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

// Who won? in the sheet. voterId: the creator's, so the preview reads their own
// win as the reveal will.
function SettlePicker({ bet, voterId, saving, error, onPick, onCancel, pickerRef }) {
  const [picked, setPicked] = useState(null);
  const preview = (bet.options || []).some((option) => option.id === picked) ? {
    ...bet, status: 'closed', winnerId: picked, settlement: buildSettlement(bet, picked),
  } : null;
  return (
    <div className="settle" ref={pickerRef}>
      <p className="sheet-copy">Call the outcome. We’ll give the crew the final word.</p>
      {(bet.options || []).map((option) => (
        <button key={option.id} type="button" className="choice press" aria-pressed={picked === option.id} disabled={saving} onClick={() => setPicked(option.id)}>
          {optionVoteLabel(bet, option)}
        </button>
      ))}
      {preview && (
        <div data-reveal>
          <ResultCard bet={preview} voterId={voterId} preview />
          <p className="sheet-copy">This locks the result. Friends see who won next time they open the bet.</p>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <SheetActions>
        {preview && (
          <button type="button" className="cta press" disabled={saving} onClick={() => onPick(picked)}>{saving ? 'Settling…' : 'Settle & notify'}</button>
        )}
        <button type="button" className="text-link sheet-cancel" disabled={saving} onClick={onCancel}>Not yet</button>
      </SheetActions>
    </div>
  );
}

// betId: the route's code. liveBet and setBet: from useLiveBet(betId).
// ready: the screen is past its loader (gates the push opt-in sheet).
// voteLink: the tally's Wanna vote? link under Text the crew, for a creator
// who hasn't picked. The bet page leaves it out: the creator picks right there.
// manage: the bet page's layout. Text the crew (no halo) and a Manage bet
// button; Pick the winner (while picks are open), the close time, Stop
// voting, Reopen voting and Call off move into the Manage bet sheet. Once
// picks stop, Pick the winner is the green button over Manage bet.
export function useCreatorTools({ betId, liveBet, setBet, user, ready, voteLink = false, manage = false }) {
  // The bet as it was at the Settle & notify tap, until the sheet has turned
  // into the winner page. The save's own snapshot can land first; the page
  // under the sheet must not change before it is covered.
  const [heldBet, setHeldBet] = useState(null);
  const bet = heldBet || liveBet;
  // Not for long, though: with the bet already over (or gone) and no answer
  // to the save, the page shows what the server says.
  const answered = useRef(false);
  const outdated = Boolean(heldBet) && (!liveBet || isFinished(liveBet));
  useEffect(() => {
    if (!outdated) return undefined;
    const timer = setTimeout(() => {
      if (!answered.current) setHeldBet(null);
    }, HOLD_MS);
    return () => clearTimeout(timer);
  }, [outdated]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [shareState, setShareState] = useState('');
  const [sharing, setSharing] = useState(false);
  // When this screen's settle saved, for the Undo countdown (UndoSettle).
  const [settledLocalAt, setSettledLocalAt] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  // The sheet's step: '' (closed), 'rows' (the Manage bet menu, manage only),
  // 'editor' (the close time), 'stop', 'callOff' or 'settle' (Who won?).
  const [step, setStep] = useState('');
  // The Stop voting or Call off confirm in the sheet.
  const [confirm, setConfirm] = useState({ busy: false, error: '' });
  const [editorBusy, setEditorBusy] = useState(false);
  const callOffTrigger = useRef(null);
  const stopTrigger = useRef(null);
  const pickWinnerButton = useRef(null);
  // The legacy tally's ways into the close-time editor: Set close time or
  // Change in the meta line, or Reopen voting in the link row once picks stop.
  const closeTimeTrigger = useRef(null);
  const reopenTrigger = useRef(null);
  const resultRef = useRef(null);
  // The element that scrolls the screen's content: Who won? grows over it.
  const pageRef = useRef(null);
  const sheetRef = useRef(null);
  // Set when it did, so the winner page is in place with no scroll of its own.
  const landed = useRef(false);
  const inviteButton = useRef(null);
  const manageButton = useRef(null);
  // The editor's title, fixed as it opens: a save or the clock can change
  // what it would be called while it is up.
  const editorTitle = useRef('');
  // Set by an editor save, so its onClose closes the whole sheet.
  const sheetSaved = useRef(false);
  // Set as the sheet closes: finds what gets focus once it has.
  const focusAfterSheet = useRef(null);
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
  // The menu's Pick the winner is trying an ad: the sheet is away, and its
  // scrim stays up until Who won? slides in.
  const [sheetHolding, setSheetHolding] = useState(false);
  // The menu came back from the close-time editor: focus that row again.
  const [backFromEditor, setBackFromEditor] = useState(false);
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
    setHeldBet(bet);
    answered.current = false;
    setError('');
    setUndoError('');
    try {
      const settled = await settleBet(betId, winnerId);
      setSettledLocalAt(Date.now());
      revealSettlement.current = true;
      if (settled) setBet(settled);
      answered.current = true;
      // It is saved: nothing the motion does may read as a failed settle.
      landed.current = Boolean(await sheetRef.current?.become(pageRef.current).catch(() => false));
      leaveStep('settle');
    } catch (err) {
      setError(friendlyError(err, 'Could not settle this bet.'));
    } finally {
      setHeldBet(null);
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

  const openStep = (next) => {
    focusAfterSheet.current = null;
    setError('');
    setConfirm({ busy: false, error: '' });
    setBackFromEditor(next === 'rows' && step === 'editor');
    if (next === 'editor') editorTitle.current = closeTimeTitle();
    setStep(next);
  };

  // Closes the sheet on any step. Focus goes back to what opened it: on the
  // bet page that is Manage bet, or Pick the winner once picks stop.
  const closeSheet = () => {
    const from = step;
    focusAfterSheet.current = () => {
      if (from === 'settle') return pickWinnerButton.current || manageButton.current;
      if (manage) return manageButton.current;
      if (from === 'stop') return stopTrigger.current;
      if (from === 'callOff') return callOffTrigger.current;
      return closeTimeTrigger.current || reopenTrigger.current;
    };
    setError('');
    setStep('');
  };

  // After a save: closes the sheet unless it has moved on from that step.
  const leaveStep = (from) => setStep((current) => (current === from ? '' : current));

  const confirmCallOff = async () => {
    if (confirm.busy) return;
    setConfirm({ busy: true, error: '' });
    try {
      const off = await callOffBet(betId);
      setBet(off);
      leaveStep('callOff');
      setConfirm({ busy: false, error: '' });
    } catch (err) {
      setConfirm({ busy: false, error: callOffErrorCopy(err) });
    }
  };

  // Ends picks now by moving closesAt to this moment. The bet stays open for
  // the creator to pick the winner or call it off.
  const confirmStopVoting = async () => {
    if (confirm.busy) return;
    setConfirm({ busy: true, error: '' });
    const closesAt = Date.now();
    try {
      await saveBet(betId, { closesAt });
      showClosesAt(closesAt);
      // Stop voting is gone now; the next move is picking the winner.
      focusAfterSheet.current = () => pickWinnerButton.current;
      leaveStep('stop');
      setConfirm({ busy: false, error: '' });
    } catch (err) {
      setConfirm({ busy: false, error: stopErrorCopy(err) });
    }
  };

  // A saved close time shows right away; the snapshot brings the same value.
  const showClosesAt = (closesAt) => {
    setBet((current) => (current ? { ...current, closesAt } : current));
  };

  const openPicker = () => openStep('settle');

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
        if (!mounted.current) return;
        setSettleAdUp(false);
        setSheetHolding(false);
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
  // Only the picker can stay up on a bet that closed with no winner yet; the
  // rest needs one that isn't finished.
  const sheetUp = Boolean(step) && (step === 'settle' ? canSettle : canCallOff);
  const settling = sheetUp && step === 'settle';
  // A sheet that went away because the bet changed stays closed.
  useEffect(() => {
    if (step && !sheetUp) setStep('');
  }, [step, sheetUp]);
  useEffect(() => {
    if (sheetUp || !focusAfterSheet.current) return;
    // Pick the winner may only render once the new close time does.
    const target = focusAfterSheet.current();
    if (!target) return;
    focusAfterSheet.current = null;
    target.focus({ preventScroll: true });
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

  // Until the thank-you has slid out too, so focus never moves into a screen
  // still under it.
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
    // On its way: it mounts once the sheet is back.
    if (settling && !pickerRef.current) return;
    focusAfterThanks.current = null;
    // The first winner choice, if the picker opened. Its sheet takes focus
    // when it comes up under the thank-you; that counts as free too.
    const picker = pickerRef.current;
    const onSheet = Boolean(picker) && document.activeElement === picker.closest('[role="dialog"]');
    if (focusIsFree() || onSheet) picker?.querySelector('.choice')?.focus({ preventScroll: true });
  });

  // A layout effect, so it is in place before the winner page is first drawn.
  useLayoutEffect(() => {
    if (!result || settling || saving || !revealSettlement.current) return;
    const card = resultRef.current;
    const scroller = card?.closest('.scroll');
    // Scroll only this screen: scrollIntoView also moves overflow-hidden
    // ancestors in the app shell, which can tuck the result under its header.
    const top = scroller && Math.max(0, scroller.scrollTop + card.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 16);
    if (scroller && landed.current) {
      // At once, over the stylesheet's own smooth scrolling.
      scroller.style.scrollBehavior = 'auto';
      scroller.scrollTop = top;
      scroller.style.scrollBehavior = '';
    } else {
      scroller?.scrollTo?.({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
    landed.current = false;
    revealSettlement.current = false;
  }, [result, settling, saving]);

  const isCreator = isBetCreator(user, bet);

  // The inline Change after "Picks close ...", while picks are open.
  const closeTimeChange = !manage && canStopVoting && (
    <>
      {' '}
      <button
        ref={closeTimeTrigger}
        type="button"
        className="text-link close-time-toggle"
        aria-label={CLOSE_TIME_COPY.change}
        disabled={locked}
        onClick={() => openStep('editor')}
      >
        {CLOSE_TIME_COPY.changeShort}
      </button>
    </>
  );

  // Set close time, for an open bet with none.
  const closeTimeSet = !manage && Boolean(bet) && !bet.closesAt && canStopVoting && (
    <p className="closes">
      <button
        ref={closeTimeTrigger}
        type="button"
        className="text-link close-time-toggle"
        disabled={locked}
        onClick={() => openStep('editor')}
      >
        {CLOSE_TIME_COPY.set}
      </button>
    </p>
  );

  // Inside SettledReveal, for the creator.
  const undo = isCreator && (
    <UndoSettle bet={bet} localAt={settledLocalAt} busy={undoing} error={undoError} onUndo={onUndo} />
  );

  // The picker shows its own error, in the sheet.
  const errorNote = error && !settling && (
    <p className="form-error" role="alert">
      {error}
    </p>
  );

  // The bet page drops the nudge halo: the plain green button is enough.
  const halo = nudge && !manage;
  const share = Boolean(bet) && votingOpen(bet) && (
    <div className={halo ? 'tally-share is-nudge' : 'tally-share'}>
      {message && shareState === 'manual' && <p className="manual-message">{message}</p>}
      {shareNote ? <p className="share-note">{shareNote}</p> : null}
      <button ref={inviteButton} type="button" className={halo ? 'cta press cta-nudge' : 'cta press'} disabled={sharing || locked} onClick={onShare}>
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

  // The Manage bet menu's rows. Each step opens in the same sheet, with the
  // same move. Pick the winner still calls startSettling inside the tap, so
  // the settle ad keeps its user gesture: the sheet goes away for the ad and
  // the scrim waits for the picker.
  const sheetPickWinner = () => {
    if (locked) return;
    if (settleAd.mayShow()) {
      setSheetHolding(true);
      setStep('');
    }
    startSettling();
  };
  // A save closes the sheet. The editor's own Cancel goes back to the rows,
  // or closes the sheet where it opened without them (the legacy tally).
  const sheetEditorSaved = (closesAt) => {
    sheetSaved.current = true;
    showClosesAt(closesAt);
  };
  const sheetEditorClosed = () => {
    const saved = sheetSaved.current;
    sheetSaved.current = false;
    if (saved || !manage) {
      closeSheet();
      return;
    }
    openStep('rows');
  };
  const hasCloseTime = Boolean(bet?.closesAt);
  const sheetRows = () => (
    <div className="manage-rows">
      {canStopVoting ? (
        <>
          <button type="button" className="manage-row press" disabled={locked} onClick={sheetPickWinner}>
            {PICK_WINNER_LABEL}
          </button>
          <button type="button" data-autofocus={backFromEditor || undefined} className="manage-row press" disabled={locked} onClick={() => openStep('editor')}>
            {hasCloseTime ? CLOSE_TIME_COPY.change : CLOSE_TIME_COPY.set}
          </button>
          <button type="button" className="manage-row press" disabled={locked} onClick={() => openStep('stop')}>
            {CLOSE_TIME_COPY.stop}
          </button>
        </>
      ) : (
        <>
          <button type="button" data-autofocus={backFromEditor || undefined} className="manage-row press" disabled={locked} onClick={() => openStep('editor')}>
            {CLOSE_TIME_COPY.reopen}
          </button>
          {/* A close time that passed on its own, not one Stop voting set. */}
          {closedOnSchedule(bet) && (
            <button type="button" className="manage-row press" disabled={locked} onClick={() => openStep('editor')}>
              {CLOSE_TIME_COPY.change}
            </button>
          )}
        </>
      )}
      <button type="button" className="manage-row manage-row-danger press" disabled={locked} onClick={() => openStep('callOff')}>
        Call off
      </button>
      <SheetActions>
        <button type="button" className="text-link sheet-cancel" onClick={closeSheet}>
          {CLOSE_TIME_COPY.cancel}
        </button>
      </SheetActions>
    </div>
  );
  const closeTimeTitle = () => {
    if (manage) return MANAGE_BET_LABEL;
    if (!canStopVoting) return CLOSE_TIME_COPY.reopen;
    return hasCloseTime ? CLOSE_TIME_COPY.change : CLOSE_TIME_COPY.set;
  };
  const steps = {
    rows: () => [MANAGE_BET_LABEL, sheetRows()],
    editor: () => [
      editorTitle.current,
      <CloseTimeEditor bet={bet} code={betId} disabled={locked} onBusy={setEditorBusy} onSaved={sheetEditorSaved} onClose={sheetEditorClosed} />,
    ],
    stop: () => [
      CLOSE_TIME_COPY.stopTitle,
      <SheetConfirm
        copy={CLOSE_TIME_COPY.stopCopy}
        confirmLabel={CLOSE_TIME_COPY.stop}
        busyLabel={CLOSE_TIME_COPY.stopBusy}
        busy={confirm.busy}
        error={confirm.error}
        onConfirm={confirmStopVoting}
        onCancel={closeSheet}
      />,
    ],
    callOff: () => [
      'Call off this bet?',
      <SheetConfirm
        copy={CALL_OFF_COPY}
        confirmLabel="Call off bet"
        busyLabel="Calling off…"
        busy={confirm.busy}
        error={confirm.error}
        onConfirm={confirmCallOff}
        onCancel={closeSheet}
      />,
    ],
    settle: () => [
      'Who won?',
      <SettlePicker bet={bet} voterId={user?.uid} saving={saving} error={error} onPick={confirmSettle} onCancel={closeSheet} pickerRef={pickerRef} />,
    ],
  };
  const [sheetTitle, sheetBody] = sheetUp ? steps[step]() : ['', null];
  const sheet = (
    <BottomSheet
      ref={sheetRef}
      open={sheetUp}
      step={step}
      holding={sheetHolding}
      title={sheetTitle}
      busy={saving || confirm.busy || editorBusy}
      onClose={closeSheet}
    >
      {sheetBody}
    </BottomSheet>
  );

  const manageActions = (
    <>
      {canCallOff && (
        <div className="tally-creator-actions manage-actions">
          {/* Once picks stop, Pick the winner is the one green button. */}
          {!canStopVoting && (
            <button
              ref={pickWinnerButton}
              type="button"
              className="cta press tally-pick-winner"
              disabled={locked}
              onClick={startSettling}
            >
              {PICK_WINNER_LABEL}
            </button>
          )}
          <button
            ref={manageButton}
            type="button"
            className="secondary press manage-bet-button"
            aria-haspopup="dialog"
            aria-expanded={sheetUp || undefined}
            disabled={locked}
            onClick={() => openStep('rows')}
          >
            {MANAGE_BET_LABEL}
          </button>
        </div>
      )}
    </>
  );

  const actions = manage ? manageActions : (
    <>
      {canSettle && (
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
                  onClick={() => openStep('stop')}
                >
                  {CLOSE_TIME_COPY.stop}
                </button>
              )}
              {!canStopVoting && (
                <button
                  ref={reopenTrigger}
                  type="button"
                  className="text-link close-time-toggle"
                  disabled={locked}
                  onClick={() => openStep('editor')}
                >
                  {CLOSE_TIME_COPY.reopen}
                </button>
              )}
              <button
                ref={callOffTrigger}
                type="button"
                className="text-link tally-call-off"
                disabled={locked}
                onClick={() => openStep('callOff')}
              >
                Call off
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );

  const overlays = (
    <>
      {optIn === 'show' && ready && bet && <PushOptInSheet onDone={closeOptIn} />}
      {sheet}
      {invite.thanks}
      {settleAd.thanks}
    </>
  );

  return {
    bet,
    settled,
    isCreator,
    canSettle,
    error,
    closedLine: canSettle ? CLOSED_LINE_CREATOR : CLOSED_LINE,
    resultRef,
    pageRef,
    closeTimeChange,
    closeTimeSet,
    undo,
    errorNote,
    share,
    actions,
    overlays,
  };
}
