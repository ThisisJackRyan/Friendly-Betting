import { hasBlockedContent } from './contentFilter';

// Every on-screen string for the voter lists under the bars.
// An unnamed voter (no name given, or a deleted account) is "a friend";
// two or more collapse into one count.
export const VOTER_LIST_COPY = {
  friends: (count) => (count === 1 ? 'a friend' : `${count} friends`),
  more: (count) => `+${count} more`,
  pickedBy: (list) => `Picked by ${list}`,
};

// Names shown before the "+N more" control.
export const VOTER_PREVIEW = 5;

// The name a vote shows, or '' when it has none or a blocked word.
function shownName(vote) {
  const name = typeof vote?.name === 'string' ? vote.name.trim() : '';
  return name && !hasBlockedContent(name) ? name : '';
}

// Who picked each side, read from the embedded votes. Legacy bets that only
// kept over/under counts have no votes, so every side comes back empty.
export function votersByOption(bet) {
  const votes = Array.isArray(bet?.votes) ? bet.votes : [];
  const sides = {};
  votes.forEach((vote) => {
    if (!vote?.optionId) return;
    const side = (sides[vote.optionId] ||= { names: [], unnamed: 0 });
    // A name with a blocked word (saved before the filter) counts as unnamed.
    const name = shownName(vote);
    if (name) side.names.push(name);
    else side.unnamed += 1;
  });
  return sides;
}

// Where `viewerId`'s own name sits in votersByOption(bet)[optionId].names,
// or -1: the one name a Pro badge may follow.
export function viewerNameIndex(bet, optionId, viewerId) {
  if (!viewerId) return -1;
  const named = (Array.isArray(bet?.votes) ? bet.votes : [])
    .filter((vote) => vote?.optionId === optionId && shownName(vote));
  return named.findIndex((vote) => vote.voterId === viewerId);
}

function joinList(parts) {
  try {
    return new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(parts);
  } catch {
    return parts.join(', ');
  }
}

// "Picked by Jake, Maya, and 2 more" for the names a reader can see.
export function voterListLabel(shown, hidden, unnamed) {
  const parts = [...shown];
  if (hidden) parts.push(`${hidden} more`);
  if (unnamed) parts.push(VOTER_LIST_COPY.friends(unnamed));
  return VOTER_LIST_COPY.pickedBy(joinList(parts));
}
