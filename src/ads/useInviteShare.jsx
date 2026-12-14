import { useCallback, useEffect, useRef, useState } from 'react';
import AdThanks, { useThanksExit } from './AdThanks';
import { runInviteShare } from './inviteGate';

// How long the thank-you stays up before the share opens by itself (native
// only: the web always waits for a tap).
export const THANKS_AUTO_CONTINUE_MS = 1500;

// The tally's one invite share flow. share(open) runs open() through the ad
// gate and resolves its result, or null if the screen went away first.
// Render `thanks` once; it is null unless the thank-you is up or sliding out.
// `thanksUp` is true only while it is up (not while it slides out).
// onThanksClose, if given, runs as the thank-you closes, before the share.
export function useInviteShare({ continueLabel } = {}) {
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

  // A skip or timeout can land after the tally is gone: never open the share
  // over another screen.
  const share = useCallback((open, { onThanksClose } = {}) => runInviteShare({
    share: () => (mounted.current ? open() : null),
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
  }), []);

  const onContinue = useCallback(() => {
    const thanks = current.current;
    current.current = null;
    if (!mounted.current) {
      thanks?.cancel();
      return;
    }
    setPending(null);
    leave(thanks);
    thanks?.onThanksClose?.();
    // Synchronous, inside the tap when there was one.
    thanks?.proceed();
  }, [leave]);

  // The web waits for a tap, so it shows the labeled button. The app moves on
  // by itself before anyone could tap, so it shows no button: the whole layer
  // is the control (see AdThanks), still a tap or Enter to go sooner.
  // Once it continues it stays a moment to slide out, inert, with the same
  // label so it looks the same as it goes.
  const shownThanks = pending || leaving;
  const thanks = shownThanks ? (
    <AdThanks
      key={shownThanks.key}
      onContinue={onContinue}
      leaving={!pending}
      autoContinueMs={shownThanks.requireTap ? 0 : THANKS_AUTO_CONTINUE_MS}
      label={shownThanks.requireTap ? continueLabel : undefined}
    />
  ) : null;

  return { share, thanks, thanksUp: Boolean(pending) };
}
