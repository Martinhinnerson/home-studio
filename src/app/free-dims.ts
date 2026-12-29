// A floor's fixed plan dimensions (`plan_dimensions`, docs/format.md) in the drawn plan (#920): laid out, hit and
// selected with the saved dimensions that follow the house (plan-autodims.ts), so the Select tool picks them too:
// drag the line further out or in, change the offset in the bar, delete. Their ends are fixed points, so the figure
// is the distance between them and is not typed (#453). Pure: tested in test/free-dims.test.ts.

import type { HouseDocument } from '../core/document.ts';
import type { SavedDim } from './plan-autodims-layout.ts';

/** A fixed dimension's key in the drawing: this prefix and its place in the floor's list. */
export const FREE = 'free:';
type P = [number, number];
export interface FreeDim { a: P; b: P; offset: number }

const point = (p: unknown): p is P => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
export const validFree = (d: any): d is FreeDim =>
  !!d && point(d.a) && point(d.b) && Number.isFinite(d.offset) && Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) > 0;

/** A floor's `plan_dimensions` as written, as the drawing lays them out; ones it cannot draw are left out. */
export function freeDims(list: unknown): SavedDim[] {
  if (!Array.isArray(list)) return [];
  return list.flatMap((d, i) => validFree(d)
    ? [{ id: FREE + i, free: true, p: [[...d.a], [...d.b]] as [P, P], offset: d.offset, value: Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) }]
    : []);
}

export type FreeChange = { offset: number } | { remove: true };

/** Change the floor's fixed dimension under `key` (FREE + its index): a new offset (to the millimetre), or gone;
 *  with the last one gone the list goes too. False, and nothing written, when there is no such dimension. */
export function editFree(doc: HouseDocument, fi: number, key: string, change: FreeChange): boolean {
  if (!key.startsWith(FREE)) return false;
  const path = ['floors', fi, 'plan_dimensions'], i = Number(key.slice(FREE.length));
  const list = doc.get(path);
  if (!Array.isArray(list) || !Number.isInteger(i) || !validFree(list[i])) return false;
  if ('remove' in change) {
    if (list.length === 1) doc.remove(path);
    else doc.remove([...path, i]);
  } else {
    if (!Number.isFinite(change.offset)) return false;
    doc.set([...path, i, 'offset'], Math.round(change.offset * 1000) / 1000 + 0);
  }
  return true;
}
