'use client';

// TEMPORARY, for looking at the sheets on the preview. Removed in the next commit.
import { useEffect, useState } from 'react';
import { useCreatorTools } from '../../src/phone/useCreatorTools';

const user = { uid: 'qa', phoneNumber: '+15555555555', isAnonymous: false, providerData: [{ providerId: 'phone' }] };

export default function QaSheets() {
  const [bet, setBet] = useState(null);
  useEffect(() => {
    const count = Number(new URLSearchParams(window.location.search).get('n')) || 2;
    const labels = count === 2 ? ['Yes', 'No'] : Array.from({ length: count }, (_, i) => `Friend number ${i + 1}`);
    setBet({
      id: 'qa-sheets', code: 'qa-sheets', schemaVersion: 2, type: count === 2 ? 'money-line' : 'prop', question: 'Making a bet',
      createdByID: 'qa', createdByName: 'Jack', status: 'open', stake: '$20 pot', closesAt: null,
      options: labels.map((label, i) => ({ id: `o${i}`, label })),
      votes: [{ voterId: 'sam', name: 'Sam', optionId: 'o0' }, { voterId: 'maya', name: 'Maya', optionId: 'o1' }],
    });
  }, []);
  const tools = useCreatorTools({ betId: 'qa-sheets', liveBet: bet, setBet, user, ready: true, manage: true });
  if (!bet) return null;
  return (
    <main className="phone focus-column">
      <div className="scroll vote-screen" style={{ paddingTop: 24 }}>
        <h1 className="question-xl">{bet.question}</h1>
        <h2>What’s your call?</h2>
        <div className="choices">
          {bet.options.slice(0, 2).map((option) => <button key={option.id} type="button" className="choice press">{option.label}</button>)}
        </div>
        {tools.errorNote}
        {tools.share}
        {tools.actions}
      </div>
      {tools.overlays}
    </main>
  );
}
