import ResultCard from './ResultCard';
import ResultActions from './ResultActions';
import { REVEAL_COPY } from './reveal';
import ProBadge from './ProBadge';

// The settled view on /b/ and the legacy tally: who won, then what to do with it
// (ResultActions). Takes a buildReveal() result. A count-only legacy bet keeps the plain result card.
// A called-off bet has no result to share, so it gets no buttons.
// `badge`, the viewer's own Pro badge, follows a headline about them.
// `children` (the creator's Undo, useCreatorTools) go last, so nothing moves
// when the Undo runs out.
const ABOUT_VIEWER = new Set(['you-won', 'you-solo']);

export default function SettledReveal({ bet, code, reveal, user = null, voterId = user?.uid, badge = null, children = null }) {
  return (
    <>
      {reveal.kind === 'legacy' ? <ResultCard bet={bet} voterId={voterId} /> : (
        <section className={`reveal reveal-${reveal.kind}`} data-land="" aria-label="Settled result">
          {reveal.eyebrow && <p className="reveal-eyebrow">{reveal.eyebrow}</p>}
          {/* Focusable from script only: after a settle ad, focus lands here. */}
          <h2 className="reveal-headline" tabIndex={-1}>
            {reveal.headline}
            {ABOUT_VIEWER.has(reveal.kind) && <ProBadge badge={badge} />}
          </h2>
          <p className="reveal-subline">{reveal.subline}</p>
          {reveal.stake && <p className="reveal-stake">{REVEAL_COPY.stake(reveal.stake)}</p>}
        </section>
      )}
      {reveal.kind !== 'called-off' && <ResultActions bet={bet} code={code} user={user} voterId={voterId} startBet={reveal.startBet} />}
      {children}
    </>
  );
}
