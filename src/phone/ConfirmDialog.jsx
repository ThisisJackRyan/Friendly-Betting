'use client';

import BottomSheet, { SheetConfirm } from './BottomSheet';

// Confirm before a step that can't be taken back (deleting a bet or an
// account, hiding someone's bets), in the app's one bottom sheet: it slides up
// on phones and is a centered dialog from 768px. "Keep it" takes focus on
// open; Escape, the scrim and a swipe down keep things as they are. While the
// action is in flight both buttons are disabled so the outcome always lands
// here. Keep it mounted and flip `open`, so it can slide away. The rest goes
// to SheetConfirm.
const ConfirmDialog = ({ open, title, busy = false, onCancel, ...confirm }) => (
  <BottomSheet open={open} step="confirm" title={title} busy={busy} onClose={onCancel}>
    <SheetConfirm busy={busy} onCancel={onCancel} {...confirm} />
  </BottomSheet>
);

export default ConfirmDialog;
