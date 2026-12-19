'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from '../platform/Link';
import { useParams, usePathname, useRouter } from '../platform/navigation';
import { FiChevronLeft, FiFlag, FiHome, FiMessageCircle, FiShield, FiX } from 'react-icons/fi';
import { FlowProgress, PageIntro } from './ProductUI';
import { saveBet } from './api';
import { isOnlyBetBy } from './firstBet';
import {
  CodeBody,
  PersonCheck,
  PhoneAlert,
  PhoneBody,
  SendButton,
  VerifyButton,
  useCreatorPhone,
} from './AuthSlides';
import { useCreateChrome } from './createChrome';
import { armHomeArrival, prefersReducedMotion, SLIDE_MS } from './createMotion';
import { AUTH_COPY, CREATE_STEP, adjacentCreateStep, isCreator } from './creatorSession';
import { creatorName, useIdentity } from './identity';
import { buildDraft, closesHasPassed, closesInputValue, DEFAULT_CLOSES, parseCloses, PROP_MAX_OPTIONS, stakeBlocked, TYPE_META } from './model';
import { BLOCKED_COPY } from './contentFilter';
import { CLOSE_TIME_COPY } from './closeTime';
import { CREATE_ERROR_ACTION, createSaveError } from './createErrors';
import { refreshEntitlement } from './useEntitlement';
import CreateSaveError from './CreateSaveError';
import ProSheet from './ProSheet';
import { PRO_ROW } from './proConfig';
import { markFreshBet } from './freshBet';
import { clearTallyFallback, markTallyFallback, takeTallyFallback } from './tallyFallback';
import { checkFirstBet, firstBetCheckPossible } from './pushOptIn';
import CreatePick from './CreatePick';
import Landing from './Landing';
import AppHeader from './AppHeader';
import { preloadInterstitial } from '../ads/adService';

const COPY = {
  newBet: 'New bet',
  stake: 'Stake',
  stakeHint: 'Skip if it\u2019s just bragging rights.',
  stakePlaceholder: 'Pizza, coffee, bragging rights',
  questionPlaceholder: 'Who shows up last?',
  linePlaceholder: '13.5',
  propMaya: 'Maya',
  propSam: 'Sam',
  next: 'Next',
  textFriends: 'Text friends',
  sending: 'Getting it ready\u2026',
  closesPlaceholder: 'No cutoff',
  closesPast: 'Pick a time that hasn\u2019t passed yet.',
};

const CLOSES_ERROR_ID = 'closes-error';

// Each Create step after the one Create opened on is its own `#step-N` history
// entry on this same page, pushed through the platform router (a same-document
// hash navigation in both Next and React Router, so the draft in state survives).
// The iOS swipe, Android back, browser back, and the on-screen back all pop it.
// Making the bet hands off to its live tally in place of these entries (see
// leaveForTally), so no way back lands on a step that already sent.
const STEP_HASH = /^#step-(\d+)$/;

// How long leaveForTally waits for its walk back to land. A WebView can drop
// the traversal (no popstate), so the tally then replaces the current entry.
export const TALLY_HANDOFF_FALLBACK_MS = 1000;

// How long after a fallback handoff a late walk back is still put right.
export const LATE_WALK_GUARD_MS = 3000;

// How long Cancel stays in place after the close time field blurs. On iOS a
// tap blurs the field (closing the picker) before its click lands, so without
// this the click would land on Remove close time, which swaps in on blur.
export const CLOSE_TIME_CANCEL_GRACE_MS = 400;

function stepFromHash(hash) {
  const match = STEP_HASH.exec(hash || '');
  return match ? Number(match[1]) : null;
}

// Removes the armed late walk guard, if any.
let disarmLateWalk = null;

// A walk back that was only delayed, not dropped, can land after the fallback
// put the tally in place: on the hashless entry Create opened on, which would
// show a fresh Create over the bet just made. Within LATE_WALK_GUARD_MS, that
// landing gets the tally put in its place (the end state the walk was for, so
// back then leaves Create's opener). That is a normal handoff's end state, with
// only forward step entries spent, so it clears the fallback note too: Forward
// then opens a fresh Create, not Home. It lives at module level because Create
// unmounts once the tally opens. The first popstate decides: any other
// landing is the user moving on, so it disarms and replaces nothing.
function armLateWalkGuard(router, pathname, href) {
  disarmLateWalk?.();
  let timer;
  const disarm = () => {
    window.removeEventListener('popstate', onPop);
    window.clearTimeout(timer);
    if (disarmLateWalk === disarm) disarmLateWalk = null;
  };
  function onPop() {
    disarm();
    if (window.location.pathname !== pathname || stepFromHash(window.location.hash) != null) return;
    // After the router has handled the same popstate.
    window.setTimeout(() => {
      clearTallyFallback();
      router.replace(href);
    }, 0);
  }
  disarmLateWalk = disarm;
  window.addEventListener('popstate', onPop);
  timer = window.setTimeout(disarm, LATE_WALK_GUARD_MS);
}

const SKIP_WHEN_CREATOR = [CREATE_STEP.phone, CREATE_STEP.code];

const EMPTY_FIELDS = {
  question: '',
  stake: '',
  closes: DEFAULT_CLOSES,
  optionA: 'Yes',
  optionB: 'No',
  line: '',
  overLabel: 'Over',
  underLabel: 'Under',
  propOptions: ['', ''],
};

function draftInput(state) {
  return {
    question: state.question,
    stake: state.stake,
    closesAt: parseCloses(state.closes),
    optionA: state.optionA,
    optionB: state.optionB,
    line: state.line,
    overLabel: state.overLabel,
    underLabel: state.underLabel,
    propOptions: state.propOptions,
  };
}

const CreateForm = () => {
  const params = useParams();
  const pathname = usePathname();
  const router = useRouter();
  const identity = useIdentity();
  const [linkedUser, setLinkedUser] = useState(null);
  const user = linkedUser || identity;
  const phone = useCreatorPhone();
  const advancedAuth = useRef(false);
  const stepRef = useRef(1);
  const { setHidePhoneTabs, setPinPhoneTabs } = useCreateChrome();
  const rawType = params?.type;
  const routeType = TYPE_META[rawType] ? rawType : null;
  const invalidRoute = Boolean(rawType) && !routeType;

  const [step, setStep] = useState(routeType ? 2 : 1);
  // entries[0] is the hashless entry Create opened on; later ones carry `#step-N`.
  // Forward moves push, so steps in entries only grow and a hash finds its entry.
  const stepHistory = useRef({ entries: [step], index: 0 });
  const onPopRef = useRef(null);
  // Cancels a tally handoff still waiting on its walk back (see leaveForTally).
  const cancelHandoffRef = useRef(null);
  const [leaving, setLeaving] = useState(null);
  const [motion, setMotion] = useState('forward');
  const [hasMoved, setHasMoved] = useState(false);
  const [exitHome, setExitHome] = useState(false);
  const [type, setType] = useState(routeType);
  // The draft renders from state, and every edit also lands in fieldsRef at
  // once, in its own event. Next and Text friends read the ref, so a tap that
  // comes before React re-renders still sends every character and the stake
  // just picked. Only setField writes the draft: no effect ever does.
  const [fields, setFields] = useState(EMPTY_FIELDS);
  const fieldsRef = useRef(EMPTY_FIELDS);
  const { question, stake, closes, optionA, optionB, line, overLabel, underLabel, propOptions } = fields;
  const [error, setError] = useState('');
  // The last failed save (createSaveError). Its button shows only while its
  // line is still the error on screen.
  const [saveFailure, setSaveFailure] = useState(null);
  const [proSheet, setProSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const leavingRef = useRef(false);
  const mountedRef = useRef(false);

  const meta = TYPE_META[type] || null;
  const draft = type ? buildDraft(type, draftInput(fields)) : { ok: false, error: 'Pick a bet type.' };

  const setField = (key, value) => {
    setError('');
    const current = fieldsRef.current;
    const next = { ...current, [key]: typeof value === 'function' ? value(current[key]) : value };
    fieldsRef.current = next;
    setFields(next);
  };

  // The close time lives in state, not in the native field: iOS has no Clear
  // in its picker and can ignore value = '' on a datetime-local input. Cancel
  // (while the field is focused, or just after it blurs) puts back the time from before the picker
  // opened, and Remove close time sets it to none. Both blur the field and
  // remount it with a new key, so iOS draws a fresh input for the state.
  const [closesKey, setClosesKey] = useState(0);
  const [closesFocused, setClosesFocused] = useState(false);
  const closesBeforeRef = useRef(DEFAULT_CLOSES);
  const closesInputRef = useRef(null);
  // True for CLOSE_TIME_CANCEL_GRACE_MS after the field blurs: Cancel stays
  // and Remove stays hidden, so a tap that dismissed the picker still cancels.
  const [closesCancelGrace, setClosesCancelGrace] = useState(false);
  const closesGraceTimerRef = useRef(null);
  const endClosesCancelGrace = () => {
    clearTimeout(closesGraceTimerRef.current);
    closesGraceTimerRef.current = null;
    setClosesCancelGrace(false);
  };
  const startClosesCancelGrace = () => {
    clearTimeout(closesGraceTimerRef.current);
    setClosesCancelGrace(true);
    closesGraceTimerRef.current = setTimeout(endClosesCancelGrace, CLOSE_TIME_CANCEL_GRACE_MS);
  };
  useEffect(() => () => clearTimeout(closesGraceTimerRef.current), []);
  const resetCloses = (value) => {
    closesInputRef.current?.blur();
    setClosesFocused(false);
    // After the blur above, which would start the grace window again.
    endClosesCancelGrace();
    setField('closes', value);
    setClosesKey((key) => key + 1);
  };

  useLayoutEffect(() => {
    setPinPhoneTabs(false);
  }, [setPinPhoneTabs]);

  // The share sheet after Create may open with the invite ad: load it now.
  useEffect(() => {
    preloadInterstitial('invite');
  }, []);

  useEffect(() => {
    if (invalidRoute) router.replace('/new');
  }, [invalidRoute, router]);

  // A refresh (or a return from another page) on a step hash starts Create over
  // on its first step, so the stale hash is dropped instead of adding an entry.
  // Back from a tally whose handoff fell back lands on a spent step: Home.
  useEffect(() => {
    if (!invalidRoute && stepFromHash(window.location.hash) != null) {
      if (takeTallyFallback(pathname)) router.replace('/');
      else router.replace(pathname, { scroll: false });
    }
    // Mount only: later hashes are this form's own entries.
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Left before the tally opened: nothing navigates later.
      cancelHandoffRef.current?.();
    };
  }, []);

  useEffect(() => {
    const onPop = () => onPopRef.current?.();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    const titles = {
      1: COPY.newBet,
      2: meta?.label || COPY.newBet,
      3: COPY.stake,
      4: AUTH_COPY.phoneTitle,
      5: AUTH_COPY.codeTitle,
    };
    document.title = `${titles[step] || COPY.newBet} · Friendly Bets`;
  }, [step, meta]);

  useEffect(() => {
    setHidePhoneTabs(step > 1 || leaving != null);
    return () => setHidePhoneTabs(false);
  }, [step, leaving, setHidePhoneTabs]);

  useEffect(() => {
    if (leaving == null || exitHome) return undefined;
    const id = window.setTimeout(() => setLeaving(null), SLIDE_MS);
    return () => window.clearTimeout(id);
  }, [leaving, step, exitHome]);

  useEffect(() => {
    if (!exitHome) return undefined;
    const id = window.setTimeout(() => router.push('/'), SLIDE_MS);
    return () => window.clearTimeout(id);
  }, [exitHome, router]);

  stepRef.current = step;

  const stepUrl = (next) => `${pathname}#step-${next}`;

  const pushStep = (next) => {
    const trail = stepHistory.current;
    trail.entries = [...trail.entries.slice(0, trail.index + 1), next];
    trail.index = trail.entries.length - 1;
    router.push(stepUrl(next), { scroll: false });
  };

  // Replace semantics: no new entry. The entry Create opened on keeps its URL.
  const replaceStep = (next) => {
    const trail = stepHistory.current;
    trail.entries = trail.entries.map((entry, i) => (i === trail.index ? next : entry));
    if (trail.index > 0) router.replace(stepUrl(next), { scroll: false });
  };

  const show = (next, direction) => {
    setMotion(direction);
    setLeaving(stepRef.current);
    setHasMoved(true);
    setError('');
    setStep(next);
  };

  // Back from the tally goes to wherever Create was opened from: walk back to
  // the hashless entry Create opened on, then put the tally in its place. The
  // step entries ahead of it are only reachable by forward, which opens a
  // fresh Create (see the refresh rule above), never the bet that just sent.
  // If the walk back never lands, the tally replaces the current step entry
  // after TALLY_HANDOFF_FALLBACK_MS. Whichever comes first hands off, once.
  // A fallback leaves a note (spent steps are behind the tally, see the mount
  // effect above) and guards against the walk back landing late.
  const leaveForTally = (id) => {
    const href = `/b/${encodeURIComponent(id)}`;
    const behind = stepHistory.current.index;
    leavingRef.current = true;
    disarmLateWalk?.();
    clearTallyFallback();
    if (behind <= 0) {
      router.replace(href);
      return;
    }
    let timer;
    const cancel = () => {
      window.removeEventListener('popstate', arrive);
      window.clearTimeout(timer);
      cancelHandoffRef.current = null;
    };
    const handOff = () => {
      cancel();
      router.replace(href);
    };
    const fallBack = () => {
      cancel();
      markTallyFallback(pathname);
      armLateWalkGuard(router, pathname, href);
      router.replace(href);
    };
    function arrive() {
      cancel();
      cancelHandoffRef.current = cancel;
      // After the router has handled the same popstate.
      timer = window.setTimeout(handOff, 0);
    }
    cancelHandoffRef.current = cancel;
    window.addEventListener('popstate', arrive);
    timer = window.setTimeout(fallBack, TALLY_HANDOFF_FALLBACK_MS);
    window.history.go(-behind);
  };

  // Makes the bet and opens its live tally, which offers the invite. Once
  // saved, this Create is done: the button stays busy until the tally shows.
  const makeBet = async (creator) => {
    if (savingRef.current || leavingRef.current) return;
    // Checked again here: time passes while the form (or sign-in) is open.
    if (closesHasPassed(fieldsRef.current.closes)) {
      if (stepRef.current !== CREATE_STEP.stake) go(CREATE_STEP.stake);
      setError(COPY.closesPast);
      return;
    }
    const ready = buildDraft(type, draftInput(fieldsRef.current));
    if (!ready.ok) {
      // A blocked word in the question or choices is fixed on details.
      if (ready.error === BLOCKED_COPY && stepRef.current !== CREATE_STEP.details) go(CREATE_STEP.details);
      setError(ready.error);
      return;
    }
    // The stake is checked here, on its own step, where it can be fixed.
    if (stakeBlocked(ready.fields.stake)) {
      if (stepRef.current !== CREATE_STEP.stake) go(CREATE_STEP.stake);
      setError(BLOCKED_COPY);
      return;
    }
    if (!isCreator(creator)) {
      go(CREATE_STEP.phone);
      return;
    }

    const fields = {
      ...ready.fields,
      createdByID: creator.uid,
      createdByName: creatorName(creator),
    };
    if (creator.email) fields.createdByEmail = creator.email;

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const id = await saveBet(null, fields);
      // Left Create mid-save: the bet is in My bets, and no tally opens.
      if (!mountedRef.current) return;
      // Only with push on (native, flag on): was this the creator's first
      // bet? The tally then offers notifications once. A failed or slow
      // lookup says no. With push off there is no lookup and no wait.
      const first = firstBetCheckPossible() ? await checkFirstBet(isOnlyBetBy, creator.uid, id) : false;
      if (!mountedRef.current) return;
      markFreshBet(id, { first });
      leaveForTally(id);
    } catch (err) {
      savingRef.current = false;
      setSaving(false);
      // A spent code can't be used again, so a failed save after sign-in
      // waits on the stake slide, where trying again makes the bet.
      if (stepRef.current !== CREATE_STEP.stake) go(CREATE_STEP.stake);
      const failure = createSaveError(err);
      // The server says Pro ended: catch the local plan up, so the Pro sheet
      // agrees with it.
      if (failure.action === CREATE_ERROR_ACTION.goPro) refreshEntitlement().catch(() => {});
      setSaveFailure(failure);
      setError(failure.message);
    }
  };

  useEffect(() => {
    if (!phone.verifiedUser || advancedAuth.current) return;
    advancedAuth.current = true;
    setLinkedUser(phone.verifiedUser);
    makeBet(phone.verifiedUser);
  }, [phone.verifiedUser]);

  // Forward moves add an entry; a backward move that isn't a history back
  // (nothing of ours behind it) replaces the current one.
  const go = (next) => {
    if (exitHome || next == null || next === step || next < 1 || next > CREATE_STEP.code) return;
    if (next > step) pushStep(next);
    else replaceStep(next);
    show(next, next > step ? 'forward' : 'back');
  };

  // Moves back to `target` through history when it is the entry right behind,
  // so the slide comes from the popstate below like any swipe or Android back.
  const goBackTo = (target) => {
    const trail = stepHistory.current;
    if (trail.index > 0 && trail.entries[trail.index - 1] === target) router.back();
    else go(target);
  };

  onPopRef.current = () => {
    if (leavingRef.current || window.location.pathname !== pathname) return;
    const trail = stepHistory.current;
    const hashStep = stepFromHash(window.location.hash);
    const index = hashStep == null ? 0 : trail.entries.indexOf(hashStep, 1);
    if (index < 0) return;
    const from = trail.index;
    trail.index = index;
    const target = trail.entries[index];
    if (exitHome || target === stepRef.current) return;
    // Same rule as adjacentCreateStep: a verified creator never sees phone or
    // code again, so keep walking past that entry in the same direction.
    if (SKIP_WHEN_CREATOR.includes(target) && isCreator(user)) {
      if (index < from) router.back();
      else window.history.forward();
      return;
    }
    show(target, target < stepRef.current ? 'back' : 'forward');
  };

  const goHome = () => {
    if (exitHome) return;
    armHomeArrival();
    setHidePhoneTabs(true);
    if (prefersReducedMotion()) {
      router.push('/');
      return;
    }
    setMotion('back');
    setLeaving(step);
    setHasMoved(true);
    setExitHome(true);
  };

  const onHomeClick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    goHome();
  };

  const pickType = (id) => {
    if (exitHome) return;
    setType(id);
    pushStep(2);
    show(2, 'forward');
  };

  // With a Create entry behind, back is a history back: the same path as a
  // swipe. On the entry Create opened on, back works as it always has.
  const onBack = (stepNumber) => {
    if (exitHome) return;
    if (stepHistory.current.index > 0) {
      router.back();
      return;
    }
    const prev = adjacentCreateStep(stepNumber, user, -1);
    if (prev == null) {
      goHome();
      return;
    }
    go(prev);
  };

  const updateProp = (index, value) => {
    setField('propOptions', (current) => current.map((item, i) => (i === index ? value : item)));
  };

  const addProp = () => {
    setField('propOptions', (current) => (current.length >= PROP_MAX_OPTIONS ? current : [...current, '']));
  };

  const removeProp = (index) => {
    setField('propOptions', (current) =>
      current.length <= 2 ? current : current.filter((_, i) => i !== index),
    );
  };

  const onDetailsNext = () => {
    const ready = type ? buildDraft(type, draftInput(fieldsRef.current)) : draft;
    if (!ready.ok) {
      setError(ready.error);
      return;
    }
    go(3);
  };

  const titleFor = (stepNumber) => {
    if (stepNumber === CREATE_STEP.details) return meta?.label || COPY.newBet;
    if (stepNumber === CREATE_STEP.stake) return COPY.stake;
    if (stepNumber === CREATE_STEP.phone) return AUTH_COPY.phoneTitle;
    if (stepNumber === CREATE_STEP.code) return AUTH_COPY.codeTitle;
    return COPY.newBet;
  };

  const onSendCode = async () => {
    const sent = await phone.send();
    if (sent) go(CREATE_STEP.code);
  };

  const renderStep = (stepNumber) => {
    let body = null;
    let cta = null;

    if (stepNumber === 1) {
      return (
        <CreatePick
          onBack={() => onBack(1)}
          onHomeClick={onHomeClick}
          onPick={pickType}
          user={user}
          error={error && stepNumber === step ? error : ''}
        />
      );
    }

    if (stepNumber === 2 && meta) {
      body = (
        <>
          <PageIntro title="Put it on the record.">
            Ask the question. Give your friends something to pick.
          </PageIntro>
          <label className="field" htmlFor="question">
            <span className="field-label">
              Question <span className="req">*</span>
            </span>
            <textarea
              id="question"
              rows={3}
              aria-required="true"
              value={question}
              placeholder={COPY.questionPlaceholder}
              onChange={(event) => setField('question', event.target.value)}
            />
          </label>

          {type === 'money-line' && (
            <div className="field-pair">
              <label className="field" htmlFor="option-a">
                <span className="field-label">Option A</span>
                <input
                  id="option-a"
                  value={optionA}
                  onChange={(event) => setField('optionA', event.target.value)}
                />
              </label>
              <label className="field" htmlFor="option-b">
                <span className="field-label">Option B</span>
                <input
                  id="option-b"
                  value={optionB}
                  onChange={(event) => setField('optionB', event.target.value)}
                />
              </label>
            </div>
          )}

          {type === 'over-under' && (
            <>
              <label className="field" htmlFor="line">
                <span className="field-label">
                  Line <span className="req">*</span>
                </span>
                <input
                  id="line"
                  inputMode="decimal"
                  value={line}
                  placeholder={COPY.linePlaceholder}
                  onChange={(event) => setField('line', event.target.value)}
                />
              </label>
              <div className="field-pair">
                <label className="field" htmlFor="over-label">
                  <span className="field-label">Over</span>
                  <input
                    id="over-label"
                    value={overLabel}
                    onChange={(event) => setField('overLabel', event.target.value)}
                  />
                </label>
                <label className="field" htmlFor="under-label">
                  <span className="field-label">Under</span>
                  <input
                    id="under-label"
                    value={underLabel}
                    onChange={(event) => setField('underLabel', event.target.value)}
                  />
                </label>
              </div>
            </>
          )}

          {type === 'prop' && (
            <div className="prop-block">
              {propOptions.map((value, index) => (
                <div className="option-row" key={`option-${index}`}>
                  <label className="field grow" htmlFor={`prop-${index}`}>
                    <span className="field-label">Option {index + 1}</span>
                    <input
                      id={`prop-${index}`}
                      value={value}
                      placeholder={index === 0 ? COPY.propMaya : COPY.propSam}
                      onChange={(event) => updateProp(index, event.target.value)}
                    />
                  </label>
                  {propOptions.length > 2 && (
                    <button
                      type="button"
                      className="icon-btn remove"
                      aria-label={`Remove option ${index + 1}`}
                      onClick={() => removeProp(index)}
                    >
                      <FiX size={22} />
                    </button>
                  )}
                </div>
              ))}
              {propOptions.length < PROP_MAX_OPTIONS && (
                <button type="button" className="secondary press" onClick={addProp}>
                  Add option
                </button>
              )}
            </div>
          )}
        </>
      );
      cta = (
        <button
          type="button"
          className="cta press"
          aria-disabled={draft.ok ? undefined : true}
          onClick={onDetailsNext}
        >
          {COPY.next}
        </button>
      );
    }

    if (stepNumber === 3) {
      const makesBet = adjacentCreateStep(CREATE_STEP.stake, user, 1) == null;
      const closesInvalid = stepNumber === step && error === COPY.closesPast;
      body = (
        <>
          <PageIntro icon={FiFlag} title="What’s on the line?">
            A coffee, dinner, or a well-earned “I told you so.” You decide.
          </PageIntro>
          <p className="field-hint">{COPY.stakeHint}</p>
          <div className="stake-suggestions" aria-label="Suggested stakes">
            {['Bragging rights', 'Coffee', 'Lunch', 'Dinner'].map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                className={stake === suggestion ? 'selected' : ''}
                aria-pressed={stake === suggestion}
                onClick={() => setField('stake', suggestion)}
              >
                {suggestion}
              </button>
            ))}
          </div>
          <div className="field-pair">
            <label className="field" htmlFor="stake">
              <span className="field-label">Stake</span>
              <input
                id="stake"
                value={stake}
                placeholder={COPY.stakePlaceholder}
                onChange={(event) => setField('stake', event.target.value)}
              />
            </label>
            {/* Cancel and Remove sit outside the label: a tap inside it would
                go to the input and open the picker again. */}
            <div className="closes-field">
              <label className="field" htmlFor="closes">
                <span className="field-label">
                  Closes <span className="optional">optional</span>
                </span>
                <span className="closes-control">
                  <input
                    key={closesKey}
                    ref={closesInputRef}
                    id="closes"
                    className="closes-input"
                    type="datetime-local"
                    value={closes}
                    min={closesInputValue(Date.now())}
                    data-empty={closes ? undefined : 'true'}
                    aria-invalid={closesInvalid ? true : undefined}
                    aria-describedby={closesInvalid ? CLOSES_ERROR_ID : undefined}
                    onFocus={() => {
                      closesBeforeRef.current = fieldsRef.current.closes;
                      endClosesCancelGrace();
                      setClosesFocused(true);
                    }}
                    onBlur={() => {
                      setClosesFocused(false);
                      startClosesCancelGrace();
                    }}
                    onChange={(event) => setField('closes', event.target.value)}
                  />
                  {closes ? null : (
                    <span className="closes-placeholder" aria-hidden="true">
                      {COPY.closesPlaceholder}
                    </span>
                  )}
                </span>
              </label>
              {closesFocused || closesCancelGrace ? (
                <button
                  type="button"
                  className="text-link close-time-cancel"
                  // Keeps focus in the field on desktop. Touch blurs first,
                  // so the grace window keeps this button there for the tap.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => resetCloses(closesBeforeRef.current)}
                >
                  {CLOSE_TIME_COPY.cancel}
                </button>
              ) : (
                closes && (
                  <button type="button" className="text-link" onClick={() => resetCloses(DEFAULT_CLOSES)}>
                    {CLOSE_TIME_COPY.clear}
                  </button>
                )
              )}
            </div>
          </div>
        </>
      );
      cta = (
        <button
          type="button"
          className="cta press"
          disabled={saving}
          onClick={() => {
            if (closesHasPassed(fieldsRef.current.closes)) {
              setError(COPY.closesPast);
              return;
            }
            if (!user) {
              setError('Still connecting. Try again in a second.');
              return;
            }
            if (makesBet) makeBet(user);
            else go(adjacentCreateStep(CREATE_STEP.stake, user, 1));
          }}
        >
          {!makesBet ? COPY.next : saving ? COPY.sending : COPY.textFriends}
        </button>
      );
    }

    if (stepNumber === CREATE_STEP.phone) {
      body = (
        <>
          <PageIntro icon={FiShield} title="Your bets, in your corner.">
            Verify your number so you can find your bets and settle the score.
          </PageIntro>
          <PhoneBody
            formatted={phone.formatted}
            onNational={phone.onNational}
            busy={phone.busy}
            check={stepNumber === step ? <PersonCheck containerRef={phone.containerRef} /> : null}
          />
          {stepNumber === step ? <PhoneAlert error={phone.error} code={phone.errorCode} detail={phone.errorDetail} /> : null}
        </>
      );
      cta = <SendButton busy={phone.busy} ready={phone.readyPhone} onSend={onSendCode} />;
    }

    if (stepNumber === CREATE_STEP.code) {
      body = (
        <>
          <PageIntro icon={FiMessageCircle} title="Check your texts.">
            Enter the six-digit code to make it official.
          </PageIntro>
          <CodeBody
            e164={phone.e164}
            otp={phone.otp}
            onOtp={phone.onOtp}
            onResend={() => phone.send()}
            onChangeNumber={() => goBackTo(CREATE_STEP.phone)}
            busy={phone.busy}
            error={stepNumber === step ? phone.error : ''}
          />
          {stepNumber === step ? <PhoneAlert error={phone.error} code={phone.errorCode} detail={phone.errorDetail} /> : null}
        </>
      );
      cta = (
        <VerifyButton
          busy={phone.busy || (saving ? 'verify' : null)}
          ready={phone.readyCode}
          onVerify={() => phone.verify()}
        />
      );
    }

    return (
      <>
        <div className="nav-row">
          <button
            type="button"
            className="icon-btn"
            aria-label="Back"
            onClick={() => onBack(stepNumber)}
          >
            <FiChevronLeft size={28} />
          </button>
          <h1 className="nav-title">{titleFor(stepNumber)}</h1>
          <Link href="/" className="nav-home" aria-label="Home" onClick={onHomeClick}>
            <FiHome size={20} aria-hidden="true" />
          </Link>
        </div>
        <div className="scroll">
          <FlowProgress step={stepNumber} user={user} />
          {body}
          {error && stepNumber === step ? (
            <CreateSaveError
              id={error === COPY.closesPast ? CLOSES_ERROR_ID : undefined}
              error={saveFailure?.message === error ? saveFailure : { message: error }}
              disabled={saving}
              onGoPro={() => setProSheet(true)}
              onRetry={() => {
                if (user) makeBet(user);
              }}
            />
          ) : null}
        </div>
        {cta ? <div className="cta-bar">{cta}</div> : null}
      </>
    );
  };

  if (invalidRoute) return null;

  const paneClass = (stepNumber, active) => {
    const names = ['create-pane', 'form-fill'];
    if (stepNumber === 1) names.push('create-step-pick');
    if (!active) names.push('is-leaving', `slide-${motion}`);
    else if (hasMoved) names.push('is-entering', `slide-${motion}`);
    // Until the slide lands, a tap aimed at a control's place would hit
    // whatever is passing under it (the stake chip to its left, or nothing),
    // so the arriving step takes no taps until then.
    if (active && leaving != null) names.push('is-sliding');
    return names.join(' ');
  };

  return (
    <div className={exitHome ? 'phone create-flow is-exiting' : 'phone create-flow'}>
      <div className="create-viewport">
        {leaving != null && (
          <div
            key={`leave-${leaving}`}
            className={paneClass(leaving, false)}
            aria-hidden="true"
            inert
            data-step={leaving}
          >
            {renderStep(leaving)}
          </div>
        )}
        {exitHome ? (
          <div className="create-pane form-fill is-entering slide-back" data-step="home" inert>
            <AppHeader className="home-preview-header" />
            <Landing quiet />
          </div>
        ) : (
          <div key={step} className={paneClass(step, true)} data-step={step}>
            {renderStep(step)}
          </div>
        )}
      </div>
      {proSheet && (
        <ProSheet
          highlight={PRO_ROW.runItBack}
          onClose={() => setProSheet(false)}
          onDone={() => router.push('/bets')}
        />
      )}
    </div>
  );
};

export default CreateForm;
