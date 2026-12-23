'use client';

// TEMPORARY, for looking at the sheets on the preview. Removed in the next commit.
import { useEffect, useState } from 'react';
import { useCreatorTools } from '../../src/phone/useCreatorTools';

const user = { uid: 'qa', phoneNumber: '+15555555555', isAnonymous: false, providerData: [{ providerId: 'phone' }] };

export default function QaSheets() {
  const [bet, setBet] = useState(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    window.__qaAd = Number(params.get('ad')) || 0;
    const slow = Number(params.get('slow')) || 1;
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      return animate.call(this, frames, { ...options, duration: options.duration * slow });
    };
    const out = document.createElement('pre');
    out.style.cssText = 'position:fixed;top:0;right:0;z-index:2147483647;pointer-events:none;font-size:10px;background:#fff;margin:0;max-width:60%;white-space:pre-wrap';
    if (params.get('log')) document.body.appendChild(out);
    let start = 0; let last = ''; let lines = [];
    window.addEventListener('click', (event) => { start = performance.now(); last = ''; lines = [`CLICK ${event.target.textContent.slice(0, 24)}`]; }, true);
    const tick = () => {
      const sheet = document.querySelector('.sheet'); const scrim = document.querySelector('.sheet-scrim');
      const now = Math.round(performance.now() - start);
      const row = sheet ? `y${Math.round(window.innerHeight - sheet.getBoundingClientRect().top)} h${sheet.offsetHeight} scrim${Number(getComputedStyle(scrim).opacity).toFixed(2)}${getComputedStyle(scrim).visibility === 'hidden' ? 'x' : ''} ${sheet.querySelector('h2').textContent}` : 'none';
      if (row !== last) { lines.push(`${now} ${row}`); last = row; out.textContent = lines.join('\n'); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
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
