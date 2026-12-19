// Hide bets from a person (App Store guideline 1.2: block abusive users). The
// people hidden are kept on this phone or browser only, as the creator IDs of
// their bets. A hidden person's bets don't open here (VoteScreen shows that
// they're hidden, with a way to undo it) and their results leave the bell.
// Nothing is written to the database, so they are never told.

const KEY = 'fb.hidden.v1';
const CHANGED = 'friendly-hidden-changed';
let memory = null;

function valid(value) {
  return Array.isArray(value) && value.every((id) => typeof id === 'string' && id);
}

export function hiddenCreators() {
  if (memory) return memory;
  try {
    const value = JSON.parse(localStorage.getItem(KEY) || '[]');
    memory = valid(value) ? value : [];
  } catch {
    memory = [];
  }
  return memory;
}

function write(list) {
  memory = list;
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // No storage: hidden for this visit only.
  }
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGED));
}

export function isHiddenCreator(id) {
  return Boolean(id) && hiddenCreators().includes(id);
}

export function hideCreator(id) {
  if (!id || isHiddenCreator(id)) return;
  write([...hiddenCreators(), id]);
}

export function unhideCreator(id) {
  if (!id || !isHiddenCreator(id)) return;
  write(hiddenCreators().filter((other) => other !== id));
}

// Calls onChange() whenever the hidden list changes, here or in another tab.
export function watchHidden(onChange) {
  const onStorage = (event) => {
    if (event.key === KEY || event.key === null) {
      memory = null;
      onChange();
    }
  };
  window.addEventListener(CHANGED, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(CHANGED, onChange);
    window.removeEventListener('storage', onStorage);
  };
}

// For tests: forget the cached list.
export function resetHiddenForTest() {
  memory = null;
}
