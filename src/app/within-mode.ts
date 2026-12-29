// How the building round the home (#917, site.within) is shown: Whole, See-through, Cut above the home, or Off. A choice
// of this browser as the other surroundings are, never in the house's file. Show ▸ Building round the home sets it; the
// editor's 3D, the plan and Live read it. A saved view or a film may show it another way meanwhile (showWithinMode,
// #924): that is not kept, so the next house opened, or the next visit, has the person's own choice.
import { WITHIN_MODES, type WithinMode } from '../core/within.ts';

const KEY = 'home-studio:building-round';
const read = (): WithinMode => {
  try { const v = localStorage.getItem(KEY); return (WITHIN_MODES as readonly string[]).includes(v ?? '') ? v as WithinMode : 'whole'; } catch { return 'whole'; }
};
let own = read(), mode = own;
const listeners = new Set<() => void>();

export const withinMode = (): WithinMode => mode;
/** The person's own choice, kept in this browser. */
export function setWithinMode(next: WithinMode): void {
  own = next;
  try { next === 'whole' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, next); } catch { /* storage unavailable */ }
  showWithinMode(next);
}
/** Show it so for now, without keeping it; nothing given: the person's own choice again. */
export function showWithinMode(next: WithinMode = own): void {
  if (next === mode) return;
  mode = next;
  for (const f of [...listeners]) f();
}
/** Told of every change; the answer stops it. */
export function onWithinMode(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }
