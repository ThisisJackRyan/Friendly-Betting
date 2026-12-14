import { useCallback, useEffect, useRef, useState } from 'react';
import AdThanks, { useThanksExit } from './AdThanks';
import { canTrySettleAd, runSettleAd } from './settleGate';
import { THANKS_AUTO_CONTINUE_MS } from './useInviteShare';

// The settle ad on Pick the winner. mayShow() is the synchronous precheck.
// run(open) maybe shows an ad and the thank-you, then calls open() to open the
// winner picker; it never calls it once the screen has gone away. Render
// `thanks` once; it is null unless the thank-you is up or sliding out, and
// `thanksUp` is true only while it is up. onThanksClose, if given, runs as the
// thank-you closes, right before open().
export function useSettleAd() {
  const [pending, setPending] = useState(null);
  const [leaving, leave] = useThanksExit();
  const mounted = useRef(true);
  const current = useRef(null);
  const shown = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      current.current?.cancel();
      current.current = null;
    };
  }, []);

  const run = useCallback((open, { onThanksClose } = {}) => {
    if (!mounted.current) return Promise.resolve(false);
    return runSettleAd({
      // A skip or timeout can land after the tally is gone.
      open: () => {
        if (mounted.current) open();
      },
      showThanks: (thanks) => {
        if (!mounted.current) {
          thanks.cancel();
          return;
        }
        shown.current += 1;
        const up = { ...thanks, key: shown.current };
        current.current = { ...up, onThanksClose };
        setPending(up);
      },
    });
  }, []);

  const onContinue = useCallback(() => {
    const thanks = current.current;
    current.current = null;
    // Same tick as open(), so the picker opens under the thank-you as it
    // slides out.
    setPending(null);
    leave(thanks);
    thanks?.onThanksClose?.();
    thanks?.proceed();
  }, [leave]);

  // No share follows, so no tap is needed: it continues by itself on every
  // platform. No button label: there is no existing neutral one, so the whole
  // layer is the control (see AdThanks).
  const shownThanks = pending || leaving;
  const thanks = shownThanks ? (
    <AdThanks
      key={shownThanks.key}
      onContinue={onContinue}
      leaving={!pending}
      autoContinueMs={THANKS_AUTO_CONTINUE_MS}
    />
  ) : null;

  return { mayShow: canTrySettleAd, run, thanks, thanksUp: Boolean(pending) };
}
