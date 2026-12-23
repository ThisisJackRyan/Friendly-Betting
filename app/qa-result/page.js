'use client';

// TEMPORARY: the settled bet page with a made-up bet, to look at on the preview.
import { useEffect, useState } from 'react';
import Link from '../../src/platform/Link';
import { BetFacts, Brand } from '../../src/phone/ProductUI';
import SettledReveal from '../../src/phone/SettledReveal';
import UndoSettle from '../../src/phone/UndoSettle.jsx';
import { BetSafetyLinks } from '../../src/phone/BetSafety';
import { buildReveal } from '../../src/phone/reveal';
import { buildSettlement } from '../../src/phone/settlement';

const OPEN = {
  id: 'qa', code: 'qa', schemaVersion: 2, type: 'money-line', typeLabel: 'Money Line', question: 'Making a bet',
  stake: 'Bragging rights', createdByID: 'jack', createdByName: 'Jack', status: 'open',
  options: [{ id: 'a', label: 'Yes' }, { id: 'b', label: 'No' }],
  votes: [{ voterId: 'maya', name: 'Maya', optionId: 'a' }, { voterId: 'zed', name: 'Zed', optionId: 'b' }],
};

export default function Page() {
  const [view, setView] = useState(null);
  useEffect(() => {
    const as = new URLSearchParams(window.location.search).get('as') || 'jack';
    const now = Date.now();
    const settled = {
      ...OPEN, status: 'closed', winnerId: 'a', settlement: buildSettlement(OPEN, 'a'),
      settledAt: { seconds: Math.floor(now / 1000), nanoseconds: 0 },
    };
    const off = as.endsWith('-off');
    const uid = as.replace('-off', '');
    setView({
      bet: off ? { ...settled, calledOff: true } : settled,
      user: uid === 'jack' ? { uid, providerData: [{ providerId: 'phone' }] } : { uid, isAnonymous: true, providerData: [] },
    });
  }, []);
  if (!view) return null;
  const { bet, user } = view;
  const mine = user.uid === 'jack';
  return (
    <main className="phone focus-column">
      <header className="vote-header"><Link href="/"><Brand /></Link></header>
      <div className="scroll screen-fade vote-screen">
        <div className="bet-card-top"><span className="chip">Money Line</span><span className="status settled">Settled</span></div>
        <div className={mine ? 'invite-line invite-line--creator' : 'invite-line'}>
          <span className="invite-avatar" aria-hidden="true">J</span>
          <p><span className="invite-caption">You settled this friendly wager</span></p>
        </div>
        <h1 className="question-xl">{bet.question}</h1>
        <div className="vote-meta" />
        <BetFacts bet={bet} />
        <hr className="meta-rule" />
        <div className="reveal-wrap">
          <SettledReveal bet={bet} code="qa" reveal={buildReveal({ bet, viewerId: user.uid })} user={user}>
            {mine && <UndoSettle bet={bet} localAt={null} busy={false} error="" onUndo={() => {}} />}
          </SettledReveal>
        </div>
        {!mine && <BetSafetyLinks bet={bet} code="qa" />}
      </div>
    </main>
  );
}
