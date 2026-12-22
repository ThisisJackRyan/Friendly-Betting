'use client';

import { useEffect } from 'react';
import { useParams, useRouter } from '../platform/navigation';
import { FiChevronLeft } from 'react-icons/fi';
import { BetFacts } from './ProductUI';
import { useLiveBet } from './useLiveBet';
import { useIdentity } from './identity';
import {
  formatCloses,
  questionOf,
  statusLabel,
  typeLabelOf,
  votingOpen,
} from './model';
import Bars from './Bars';
import BetGone from './BetGone';
import FriendlyLoader, { useMinHold } from './FriendlyLoader';
import SettledReveal from './SettledReveal';
import { rememberBet } from './notificationStore';
import { useProBadge } from './useEntitlement';
import { useCreatorTools } from './useCreatorTools';

const LOAD_ERROR = 'Couldn’t load the crew’s picks. Try again in a bit.';

// The legacy /Bet/:collection/:id tally. The creator's tools live in
// useCreatorTools, shared with the bet page (/b/, VoteScreen).
const TallyScreen = () => {
  const params = useParams() || {};
  const betId = params.code || params.id;
  const router = useRouter();
  const user = useIdentity();
  const proBadge = useProBadge(user?.uid);
  const { bet: liveBet, setBet, failed } = useLiveBet(betId);
  const minElapsed = useMinHold(betId);
  const reveal = minElapsed && liveBet !== undefined;
  const creator = useCreatorTools({ betId, liveBet, setBet, user, ready: reveal, voteLink: true });
  const { bet, settled, error } = creator;

  useEffect(() => {
    document.title = 'The picks · Friendly Bets';
  }, []);

  useEffect(() => {
    if (bet?.votes?.some((vote) => vote.voterId === user?.uid)) rememberBet(user.uid, betId);
  }, [bet, user?.uid, betId]);

  const final = Boolean(settled);
  useEffect(() => {
    if (final) document.title = 'The final word · Friendly Bets';
  }, [final]);

  return (
    <div className="phone screen-push tally-screen">
      <div className="nav-row">
        <button type="button" className="icon-btn" aria-label="Back" onClick={() => router.back()}>
          <FiChevronLeft size={28} />
        </button>
        <h1 className="nav-title">{settled ? 'The final word' : 'The picks'}</h1>
      </div>
      <div className="scroll">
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
        {reveal && bet && (
          <>
            <div className="bet-card-top">
              <span className="chip">{typeLabelOf(bet)}</span>
              {!votingOpen(bet) && (
                <span className={`status ${statusLabel(bet).toLowerCase()}`}>{statusLabel(bet)}</span>
              )}
            </div>
            <h2 className="question-xl">{questionOf(bet)}</h2>
            <div className="vote-meta">
              {bet.closesAt && votingOpen(bet) ? (
                <p className="closes">
                  Picks close {formatCloses(bet.closesAt)}
                  {creator.closeTimeChange}
                </p>
              ) : null}
              {creator.closeTimeSet}
              {!settled && !votingOpen(bet) && <p className="closes">{creator.closedLine}</p>}
            </div>
            {creator.editor}
            <BetFacts bet={bet} />
            <hr className="meta-rule" />
            {settled ? (
              <div ref={creator.resultRef} className="reveal-wrap">
                <SettledReveal bet={bet} code={betId} reveal={settled} voterId={user?.uid} badge={proBadge}>
                  {creator.undo}
                </SettledReveal>
              </div>
            ) : (
              <>
                <div className="results-heading">
                  <h2>The group’s picks</h2>
                  <span>{statusLabel(bet) === 'Open' ? 'Updated live' : 'Final tally'}</span>
                </div>
                <Bars bet={bet} highlightId={bet.winnerId} waiting={votingOpen(bet)} showVoters viewerId={user?.uid} viewerBadge={proBadge} />
              </>
            )}
            {creator.runItBack}
            {creator.errorNote}
            {creator.share}
            {creator.actions}
          </>
        )}
      </div>
      {creator.overlays}
    </div>
  );
};

// Keyed by code: Run it back pushes one tally onto another, which React Router
// renders with the same instance, and the new bet needs a fresh screen.
const KeyedTallyScreen = () => {
  const params = useParams() || {};
  return <TallyScreen key={params.code || params.id} />;
};

export default KeyedTallyScreen;
