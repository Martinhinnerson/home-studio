// Escape during a drag (#866): what is dragged goes back to where it was before the press, nothing is written, and
// the key does nothing else: it does not also close a list or a dialog, deselect or leave the tool. Every drag
// registers here while it runs; the listener is on the window in the capture phase, so no other Escape comes first.
// The drawing's tools register once (main.ts: the gesture's owner gets cancel()).

const drags: (() => boolean)[] = [];
let spent = false;      // a drag was given up and its press is not over: its release is no click

/** `giveUp` puts the drag back and says so; false: it has nothing to give up. Returns what takes it off the list. */
export function dragEscape(giveUp: () => boolean): () => void {
  drags.push(giveUp);
  return () => { const i = drags.lastIndexOf(giveUp); if (i >= 0) drags.splice(i, 1); };
}

type Key = { key: string; repeat?: boolean; preventDefault(): void; stopImmediatePropagation(): void };

/** True: the key was a drag's. The newest drag is asked first; a held key does not go on to deselect. */
export function escapeDrag(e: Key): boolean {
  if (e.key !== 'Escape') return false;
  if (!(spent && e.repeat)) {
    spent = false;
    for (let i = drags.length - 1; i >= 0 && !spent; i--) spent = drags[i]!();
    if (!spent) return false;
  }
  e.preventDefault();
  e.stopImmediatePropagation();
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', escapeDrag, true);
  window.addEventListener('pointerdown', () => { spent = false; }, true);
  window.addEventListener('click', (e) => {
    if (spent && e.detail) { e.preventDefault(); e.stopImmediatePropagation(); }
    spent = false;
  }, true);
}
