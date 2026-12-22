'use client';

import { useEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from './createMotion';
import Link from '../platform/Link';
import { useParams } from '../platform/navigation';
import { FiCheckCircle, FiSlash } from 'react-icons/fi';
import { BetFacts, Brand } from './ProductUI';
import { castVote, readVoteName, renameVote } from './api';
import { useLiveBet } from './useLiveBet';
import { rememberName, savedName, useIdentity } from './identity';
import {
  formatCloses,
  friendlyError,
  hasVote,
  optionVoteLabel,
  questionOf,
  statusLabel,
  tallyCounts,
  typeLabelOf,
  voteFor,
  votingOpen,
  withOptimisticVote,
} from './model';
import Bars from './Bars';
import BetGone from './BetGone';
import FriendlyLoader, { useMinHold } from './FriendlyLoader';
import { CLOSE_SKEW_MS, closesAtMs, isFinished } from './betStatus';
import { rememberBet } from './notificationStore';
import SettledReveal from './SettledReveal';
import ResultsMenu from './ResultsMenu';
import ResultTextCard from './ResultTextCard';
import { resultTextsEnabled } from './resultTexts';
import ProBadge from './ProBadge';
import { useProBadge } from './useEntitlement';
import NameEdit from './NameEdit';
import { isCreateNetworkError } from './createErrors';
import { useCloseTick } from './closeTime';
import { NAME_BLOCKED, NAME_PLACEHOLDER, NAME_REQUIRED } from './nameEditCopy';
import { friendlyName, hasBlockedContent } from './contentFilter';
import { BetSafetyLinks, HiddenBet, useHiddenCreator } from './BetSafety';
import { cleanName, NAME_MAX } from './votes';
import { CLOSED_LINE_CREATOR, useCreatorTools } from './useCreatorTools';

const LOAD_ERROR = 'Could not open this bet.';
// The invite caption when the creator views their own bet.
export const CREATOR_INVITE_CAPTION = 'You started this friendly wager';
export const CREATOR_SETTLED_CAPTION = 'You settled this friendly wager';
// How long after the closed block (and its empty live region) mounts the
// late-pick note goes in, so assistive tech has the region before its text
// arrives and announces it.
export const LATE_NOTE_DELAY_MS = 100;

const NAME_ERROR_ID = 'voter-name-error';
// How long a name save may show Saving… before the form gives up and shows
// the save error. A later success still lands.
export const RENAME_WAIT_MS = 10000;
// How long the server check for a rename that timed out or hit the network
// may take. Saving… always ends within RENAME_WAIT_MS + RENAME_RECONCILE_MS.
export const RENAME_RECONCILE_MS = 3000;

// A rename that may have landed even though its answer never came back.
function isNetworkError(err) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return isCreateNetworkError(err);
}

// The bet with this voter's pick showing `name`, while a rename is saving.
function withName(bet, voterId, name) {
  if (!bet || name === null || !Array.isArray(bet.votes)) return bet;
  return {
    ...bet,
    votes: bet.votes.map((vote) => (vote.voterId === voterId ? { ...vote, name } : vote)),
  };
}

const VoteScreen = () => {
  const params = useParams();
  const code = params?.code;
  const user = useIdentity();
  const proBadge = useProBadge(user?.uid);
  const { bet: liveBet, setBet, failed } = useLiveBet(code);
  const minElapsed = useMinHold(code);
  const reveal = minElapsed && liveBet !== undefined;
  // The creator's tools (useCreatorTools). Its bet stays as it was at the tap
  // while a settle ad is up, so this screen does too.
  const creator = useCreatorTools({ betId: code, liveBet, setBet, user, ready: reveal, manage: true });
  const { bet, settled } = creator;
  // Bets from a person this viewer hid (BetSafety) show only that they're hidden.
  const hidden = useHiddenCreator(bet && !creator.isCreator ? bet.createdByID : '');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  // The name this browser has on file, read once on mount like `name`.
  const [nameOnFile, setNameOnFile] = useState('');
  // A side was tapped with the name blank; cleared on any edit to the name.
  const [nameMissing, setNameMissing] = useState(false);
  // Counts blank taps, so each one can be announced again.
  const [namePrompts, setNamePrompts] = useState(0);
  const [pendingId, setPendingId] = useState(null);
  // The pick just cast, counted in the tally until a snapshot records it.
  const [optimistic, setOptimistic] = useState(null);
  // That pick once castVote has saved it, until a snapshot records it: the
  // live listener can answer seconds later (two round trips on rules without
  // per-voter docs), and the pick is the voter's own to rename meanwhile.
  const [savedPick, setSavedPick] = useState(null);
  const [saving, setSaving] = useState(false);
  // A name just saved on the voter's pick, shown until a snapshot has it.
  const [renamed, setRenamed] = useState(null);
  // A pick or rename refused for coming in after the close time
  // (picks-closed in api.js): the bet reads as closed here from then on, even
  // when this phone's clock is a little behind the server's.
  const [lateClosed, setLateClosed] = useState(false);
  // Why, in words (PICKS_CLOSED in api.js), shown with the closed state.
  const [lateNote, setLateNote] = useState('');
  const lateNoteRef = useRef(null);
  // The note as put into the live region, after LATE_NOTE_DELAY_MS: { text, key }.
  const [lateShown, setLateShown] = useState(null);
  const lateKey = useRef(0);
  // The close time the page had when it went late-closed, and since then.
  const lateFrom = useRef(null);
  const betRef = useRef(bet);
  betRef.current = bet;
  const alive = useRef(true);
  // The name save waiting on a snapshot to confirm it, if any.
  const renameWait = useRef(null);
  const renameSeq = useRef(0);
  const nameInput = useRef(null);

  useEffect(() => {
    document.title = 'Make your call · Friendly Bets';
    setName(savedName());
    setNameOnFile(cleanName(savedName()));
  }, []);

  useEffect(() => {
    setError('');
    setPendingId(null);
    setOptimistic(null);
    setSavedPick(null);
    setRenamed(null);
    setLateClosed(false);
    setLateNote('');
    setNameMissing(false);
  }, [code]);

  const recorded = hasVote(bet, optimistic);
  useEffect(() => {
    if (recorded) setOptimistic(null);
  }, [recorded]);

  // The voter's pick as the snapshot has it; `existing` also counts the pick
  // castVote saved before the snapshot shows it.
  const listed = voteFor(bet, user?.uid);
  const existing = listed || (savedPick && savedPick.voterId === user?.uid ? savedPick : null);
  useEffect(() => {
    if (listed && savedPick) setSavedPick(null);
  }, [listed, savedPick]);
  const storedName = existing?.name || '';
  const storedRef = useRef(null);
  storedRef.current = existing ? storedName : null;
  useEffect(() => {
    if (renamed !== null && storedName === renamed) setRenamed(null);
  }, [renamed, storedName]);
  // A snapshot with the new name means the write is on the server, even if
  // the transaction's own answer is slow to come back, or only comes after
  // the save timed out.
  useEffect(() => {
    const wait = renameWait.current;
    if (wait && existing && storedName === wait.name) wait.done();
  }, [existing, storedName]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      renameWait.current?.stop();
      renameWait.current = null;
    };
  }, []);
  const tally = withName(withOptimisticVote(bet, optimistic), user?.uid, renamed);
  // The creator's view drops the picks and stakes row and the helper line
  // until there is a first pick (their own included).
  const pickCount = tally ? tallyCounts(tally).reduce((total, row) => total + row.count, 0) : 0;
  const creatorNoPicks = creator.isCreator && !settled && pickCount === 0;
  // The creator picks under the name they have on file, with no name field.
  // With none on file they get the field, as voters do. Create stores
  // 'Friend' for a creator with no name, which is not one.
  // The creator's name as friends see it: blank when it has a blocked word.
  const shownCreatorName = friendlyName(String(bet?.createdByName || '').trim(), '');
  const fileCreatorName = bet?.createdByName && bet.createdByName !== 'Friend' ? cleanName(bet.createdByName) : '';
  // A saved name with a blocked word (from before the filter) counts as no
  // name, so the creator gets the name field.
  const creatorAccountName = creator.isCreator
    ? friendlyName(nameOnFile || cleanName(user?.displayName || '') || fileCreatorName, '')
    : '';
  const selectedId = pendingId || existing?.optionId || null;
  const selected = (bet?.options || []).find((option) => option.id === selectedId);
  // Flips to closed at the cutoff even with no new snapshot.
  useCloseTick(bet?.closesAt);
  // Reopened by the creator: a late-closed page opens again only for a close
  // time that changed and is clearly ahead (removed, or more than
  // CLOSE_SKEW_MS out). A Stop voting snapshot (closesAt about now) that lands
  // after the refusal keeps it closed, and is remembered so a later removal
  // still counts as a change.
  const closesAtNow = closesAtMs(bet);
  useEffect(() => {
    if (!lateClosed || !bet || closesAtNow === lateFrom.current) return;
    const clearlyAhead = closesAtNow == null || closesAtNow - Date.now() > CLOSE_SKEW_MS;
    if (clearlyAhead && votingOpen(bet)) {
      setLateClosed(false);
      setLateNote('');
    } else {
      lateFrom.current = closesAtNow;
    }
  }, [lateClosed, bet, closesAtNow]);
  const open = bet ? votingOpen(bet) && !lateClosed : false;
  // The pill shows only once picks stop, and agrees with a late refusal too.
  const status = lateClosed && statusLabel(bet) === 'Open' ? 'Closed' : statusLabel(bet);
  const showVoted = Boolean(selected);
  // Only a recorded pick on a bet that isn't settled or called off, from a
  // real (anonymous) account.
  const offerResultText = resultTextsEnabled() && Boolean(listed) && !isFinished(bet)
    && Boolean(user) && !user.isLocal;

  useEffect(() => {
    if (existing) rememberBet(user.uid, code);
  }, [existing, user?.uid, code]);

  // The closed heading ("Picks are closed. The final call is coming.").
  const closedShown = Boolean(bet) && !showVoted && !open && !settled;
  // A late note sits under that heading; for a voter who already picked
  // (a late rename) it takes the error spot. Gone once the bet is settled.
  const lateUnderHeading = Boolean(lateNote) && closedShown;
  const lateInErrorSpot = Boolean(lateNote) && !closedShown && !settled;
  useEffect(() => {
    if (!lateUnderHeading) {
      setLateShown(null);
      return undefined;
    }
    // A fresh key each time, so a repeat of the same line is announced again.
    const timer = setTimeout(() => {
      lateKey.current += 1;
      setLateShown({ text: lateNote, key: lateKey.current });
    }, LATE_NOTE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [lateUnderHeading, lateNote]);
  useEffect(() => {
    const node = lateNoteRef.current;
    if (!lateShown || typeof node?.scrollIntoView !== 'function') return;
    node.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });
  }, [lateShown]);

  const final = Boolean(settled);
  const ownBet = Boolean(bet?.createdByID) && bet.createdByID === user?.uid;
  const inviteCaption = creator.isCreator
    ? (settled ? CREATOR_SETTLED_CAPTION : CREATOR_INVITE_CAPTION)
    : (settled ? 'settled this friendly wager' : 'has a friendly wager for you');
  useEffect(() => {
    if (final) document.title = 'The final word · Friendly Bets';
  }, [final]);

  // Firestore here keeps writes in memory only, so closing or reloading the
  // tab before castVote resolves loses the pick. While it is in flight, ask
  // the browser to confirm leaving (browsers show their own generic prompt).
  useEffect(() => {
    if (!saving) return undefined;
    const holdPage = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', holdPage);
    return () => window.removeEventListener('beforeunload', holdPage);
  }, [saving]);

  const codeRef = useRef(code);
  codeRef.current = code;

  // The pick only shows as made ("You’re on ...") once castVote resolves, so
  // a voter never leaves believing an unsaved pick counted. Until then the
  // choice buttons stay up, disabled by `saving`.
  const choose = async (optionId) => {
    if (!bet || !user || !open || saving) return;
    // Every pick carries a name. A blank one stops here, before any save.
    const trimmed = creatorAccountName || cleanName(nameInput.current?.value ?? name);
    if (!trimmed) {
      setNameMissing(true);
      setNamePrompts((count) => count + 1);
      nameInput.current?.focus();
      return;
    }
    setNameMissing(false);
    if (!creatorAccountName && hasBlockedContent(trimmed)) {
      setError(NAME_BLOCKED);
      nameInput.current?.focus();
      return;
    }
    setSaving(true);
    setError('');
    if (!creatorAccountName) {
      if (trimmed !== name) setName(trimmed);
      rememberName(trimmed);
    }
    const pick = { voterId: user.uid, name: trimmed, optionId };
    const pickCode = code;
    try {
      await castVote(pickCode, pick);
      if (alive.current && codeRef.current === pickCode) {
        setPendingId(optionId);
        setOptimistic(pick);
        setSavedPick(pick);
      }
    } catch (err) {
      setPendingId(null);
      setOptimistic(null);
      setSavedPick(null);
      if (err?.code === 'picks-closed') {
        lateFrom.current = closesAtMs(betRef.current);
        setLateClosed(true);
        setLateNote(err.message);
      } else {
        setError(friendlyError(err, 'Your pick didn’t stick. Give it another go.'));
      }
    } finally {
      setSaving(false);
    }
  };

  // Only the name changes; the side stays whatever the bet records. Done as
  // soon as renameVote resolves or a snapshot shows the new name. After
  // RENAME_WAIT_MS with neither, or on a network error, the server is asked
  // once (readVoteName, capped at RENAME_RECONCILE_MS): the new name there is
  // a success, anything else (a failed or hung read too) is the save error.
  // Other errors fail at once. A later success still lands: the screen shows
  // it, and the name is remembered whether the answer or a snapshot brings
  // it. Only the newest save is remembered, so a late answer or snapshot for
  // an older name never replaces a newer one.
  const saveName = (next) => new Promise((resolve, reject) => {
    let settled = false;
    let checking = false;
    let timer = null;
    const seq = ++renameSeq.current;
    const landed = () => {
      // A newer save owns the remembered name.
      if (seq !== renameSeq.current) return;
      rememberName(next);
      if (alive.current) setName(next);
    };
    const release = () => {
      if (renameWait.current === wait) renameWait.current = null;
    };
    // After a time out, a late answer or snapshot still remembers the name.
    const late = () => {
      release();
      landed();
    };
    const finish = (err, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // A timed out save keeps waiting for its snapshot.
      if (!timedOut) release();
      if (err) {
        if (alive.current) setRenamed(null);
        // Late: the name form closes with the rest of the pick controls, so
        // the page says why.
        if (err.code === 'picks-closed' && alive.current) {
          lateFrom.current = closesAtMs(betRef.current);
          setLateClosed(true);
          setLateNote(err.message);
        }
        reject(err);
        return;
      }
      landed();
      resolve();
    };
    // NameEdit shows its own save error for any failure, this one included.
    const reconcile = (err = new Error()) => {
      if (settled || checking) return;
      checking = true;
      clearTimeout(timer);
      timer = setTimeout(() => finish(err, true), RENAME_RECONCILE_MS);
      Promise.resolve()
        .then(() => readVoteName(code, user.uid))
        .then(
          (stored) => (stored === next ? finish() : finish(err, true)),
          () => finish(err, true),
        );
    };
    const wait = {
      name: next,
      done: () => (settled ? late() : finish()),
      stop: () => clearTimeout(timer),
    };
    timer = setTimeout(() => reconcile(), RENAME_WAIT_MS);
    renameWait.current = wait;
    setRenamed(next);
    if (storedRef.current === next) wait.done();
    renameVote(code, user.uid, next).then(
      () => (settled ? late() : finish()),
      (err) => (isNetworkError(err) ? reconcile(err) : finish(err)),
    );
  });

  return (
    <main className="phone focus-column">
      <header className="vote-header">
        <Link href="/" aria-label="Friendly Bets home">
          <Brand />
        </Link>
        <ResultsMenu />
      </header>
      <div className="scroll screen-fade vote-screen">
        {!reveal && <FriendlyLoader />}
        {reveal && bet === null && (
          <BetGone>
            {(error || failed) && (
              <p className="form-error" role="alert">
                {error || LOAD_ERROR}
              </p>
            )}
          </BetGone>
        )}
        {reveal && bet && hidden && <HiddenBet bet={bet} code={code} />}
        {reveal && bet && !hidden && (
          <>
            <div className="bet-card-top">
              <span className="chip">{typeLabelOf(bet)}</span>
              {!open && <span className={`status ${status.toLowerCase()}`}>{status}</span>}
            </div>
            {/* A called-off bet has no invite header; the result card below
                says it all. */}
            {settled?.kind !== 'called-off' && (
              <div className={creator.isCreator ? 'invite-line invite-line--creator' : 'invite-line'}>
                <span className="invite-avatar" aria-hidden="true">
                  {(shownCreatorName || 'F').charAt(0).toUpperCase()}
                </span>
                {/* The creator's header drops their own name, so their Pro
                    badge sits after the avatar instead. */}
                {creator.isCreator && ownBet && <ProBadge badge={proBadge} />}
                <p>
                  {!creator.isCreator && (
                    <span className="inviter">
                      {shownCreatorName || 'A friend'}
                      {ownBet && <ProBadge badge={proBadge} />}
                    </span>
                  )}
                  <span className="invite-caption">{inviteCaption}</span>
                </p>
              </div>
            )}
            <h1 className="question-xl">{questionOf(bet)}</h1>
            <div className="vote-meta">
              {bet.closesAt && open ? (
                <p className="closes">
                  Picks close {formatCloses(bet.closesAt)}
                </p>
              ) : null}
              {!settled && !open && creator.canSettle && <p className="closes">{CLOSED_LINE_CREATOR}</p>}
            </div>
            {!creatorNoPicks && <BetFacts bet={tally} />}
            <hr className="meta-rule" />

            {settled && (
              <div ref={creator.resultRef} className="reveal-wrap">
                <SettledReveal bet={bet} code={code} reveal={settled} voterId={user?.uid} badge={proBadge}>
                  {creator.undo}
                </SettledReveal>
              </div>
            )}
            {creator.runItBack}

            {showVoted && !settled && (
              <div className="voted-in">
                <p className="youre-on">
                  <FiCheckCircle size={22} aria-hidden="true" />
                  {"You’re on "}
                  <strong>{optionVoteLabel(bet, selected)}</strong>
                </p>
                {existing && open && <NameEdit current={renamed ?? storedName} onSave={saveName} />}
                <Bars bet={tally} highlightId={selectedId} showVoters viewerId={user?.uid} viewerBadge={proBadge} />
                {!creator.isCreator && (
                  <p className="form-footnote">Your result lands here when your friend settles. Come back on this browser.</p>
                )}
                {offerResultText && <ResultTextCard code={code} />}
              </div>
            )}

            {!showVoted && open && (
              <>
                <div className="pick-heading">
                  <h2>What’s your call?</h2>
                </div>
                {/* The creator with a name on file picks under it, no field. */}
                {!creatorAccountName && (
                  <>
                    <label className="field" htmlFor="voter-name">
                      <span className="field-label">Your name</span>
                      <input
                        id="voter-name"
                        ref={nameInput}
                        value={name}
                        placeholder={NAME_PLACEHOLDER}
                        autoComplete="nickname"
                        maxLength={NAME_MAX}
                        aria-required="true"
                        aria-invalid={nameMissing ? true : undefined}
                        aria-describedby={nameMissing ? NAME_ERROR_ID : undefined}
                        onChange={(event) => {
                          setName(event.target.value);
                          setNameMissing(false);
                          if (error === NAME_BLOCKED) setError('');
                        }}
                      />
                    </label>
                    {/* Always mounted so the note is announced as it appears,
                        even when focus does not move. A fresh node per blank tap
                        (keyed) lets a repeat tap announce again. */}
                    <div className="field-status" role="status" aria-live="polite">
                      {nameMissing && (
                        <p key={namePrompts} id={NAME_ERROR_ID} className="form-error field-error">
                          {NAME_REQUIRED}
                        </p>
                      )}
                    </div>
                  </>
                )}
                <div
                  className={
                    (bet.options || []).length === 2 ? 'choices choices-centered' : 'choices'
                  }
                >
                  {(bet.options || []).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className="choice press"
                      disabled={!user || saving}
                      onClick={() => choose(option.id)}
                    >
                      {optionVoteLabel(bet, option)}
                    </button>
                  ))}
                </div>
                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
                {!user && <p className="muted">Connecting…</p>}
                {!creatorNoPicks && <p className="form-footnote">One pick. No account needed.</p>}
              </>
            )}

            {!showVoted && !open && !settled && (
              <div className="voted-in">
                {/* The creator's closed line is in the meta line above. */}
                {!creator.canSettle && (
                  <p className="youre-on">
                    <FiSlash className="state-icon" size={16} aria-hidden="true" />
                    Picks are closed. The final call is coming.
                  </p>
                )}
                {/* Always here with the closed block, empty and taking no space
                    until a late refusal's note goes in. */}
                <div className="late-pick-status" role="status" aria-live="polite">
                  {lateShown && (
                    <p key={lateShown.key} className="late-pick-note" ref={lateNoteRef}>
                      {lateShown.text}
                    </p>
                  )}
                </div>
                <Bars bet={bet} showVoters viewerId={user?.uid} viewerBadge={proBadge} />
              </div>
            )}
            {((error && (showVoted || !open)) || lateInErrorSpot) && (
              <p className="form-error" role="alert">
                {error || lateNote}
              </p>
            )}
            {creator.errorNote}
            {creator.isCreator && open && creator.share}
            {creator.actions}
            {!creator.isCreator && <BetSafetyLinks bet={bet} code={code} />}
          </>
        )}
      </div>
      {creator.overlays}
    </main>
  );
};

// Keyed by code: Run it back opens one bet page from another, which React
// Router renders with the same instance, and the new bet needs a fresh screen.
const KeyedVoteScreen = () => {
  const params = useParams();
  return <VoteScreen key={params?.code} />;
};

export default KeyedVoteScreen;
