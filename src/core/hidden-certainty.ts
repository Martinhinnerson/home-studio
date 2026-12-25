// Confirmed hidden runs in the certainty guard (#654, #362): `confirmed: [position, depth, size]` on a run holds for every
// edit that passes the guard (commands, the editor, proposals, building.refresh), as it does for walls and items.
// Where a run is: its path and z, or the wall it is in and its along (or points) and z. Depth: depth and side.
import type { HouseDocument, Path } from './document.ts';
import { HIDDEN_QUANTITIES, parseRun, type HiddenRun } from './hidden.ts';
import { at as framed, type Frame } from './rigid.ts';

const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

export interface HiddenAt { run: HiddenRun; path: Path; floor: string; value: any; wall: any; wallIndex: number }

/** Every run of a raw house by its id, with the wall it is in (when it is there). One that does not parse is left out:
 *  loading the house refuses it anyway. */
export function hiddenRuns(raw: any): Map<string, HiddenAt> {
  const out = new Map<string, HiddenAt>();
  list(raw?.floors).forEach((f, fi) => list(f?.hidden).forEach((value, i) => {
    let run: HiddenRun;
    try { run = parseRun(value, 'hidden run'); } catch { return; }
    const ref = run.in_wall?.wall;
    const wallIndex = ref === undefined ? -1 : list(f.walls).findIndex((w, wi) => w?.id === ref || `${f.id}.walls[${wi}]` === ref);
    out.set(run.id, { run, path: ['floors', fi, 'hidden', i], floor: String(f.id), value, wall: list(f.walls)[wallIndex], wallIndex });
  }));
  return out;
}

const ends = (w: any) => JSON.stringify(Array.isArray(w) ? w.slice(0, 4) : [...(w?.from ?? []), ...(w?.to ?? [])]);
/** The same wall before and after: by its id, or (without one before) the same line or the same place. */
function sameWall(a: HiddenAt, b: HiddenAt): boolean {
  if (!a.wall || !b.wall) return a.run.in_wall?.wall === b.run.in_wall?.wall;
  if (a.wall.id) return b.wall.id === a.wall.id;
  return ends(a.wall) === ends(b.wall) || (a.run.in_wall!.wall === b.run.in_wall!.wall && a.wallIndex === b.wallIndex);
}

const rounded = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === 'number' ? r3(x) : x));
function measure(r: HiddenRun, q: string, frames: Frame[]): string {
  if (q === 'size') return rounded(r.size ?? null);
  if (q === 'depth') return rounded([r.in_wall?.depth ?? null, r.in_wall?.side ?? null]);
  const path = r.path && frames.reduce((p, f) => p.map((x) => framed(f, x) as [number, number]), r.path);
  return rounded([path ?? null, r.z ?? null, r.in_wall ? r.in_wall.points ?? r.in_wall.along : null]);
}

/** A run's quantity for people. */
export function showRun(r: HiddenRun, q: string): string {
  if (q === 'size') return r.size === undefined ? 'none' : `${r3(r.size)} m`;
  if (q === 'depth') return r.in_wall?.depth === undefined ? 'none' : `${r3(r.in_wall.depth)} m${r.in_wall.side ? ` from the ${r.in_wall.side}` : ''}`;
  return r.in_wall ? `in ${r.in_wall.wall} at ${rounded(r.in_wall.points ?? r.in_wall.along)}${r.z === undefined ? '' : `, height ${rounded(r.z)}`}` : `path ${rounded(r.path)}${r.z === undefined ? '' : `, height ${rounded(r.z)}`}`;
}

export interface HiddenDiff { id: string; quantity: string; changed: boolean; unmarked: boolean; from: string; to: string }

/** What happened to the confirmed quantities of each run. `moved` gives the rigid moves a run is expected to have made,
 *  `swapped` the runs a mirror turned left and right on. */
export function compareRuns(before: any, after: any, moved: (id: string) => Frame[], swapped: (id: string) => boolean) {
  const changes: HiddenDiff[] = [], deleted: { id: string; confirmed: string[] }[] = [];
  const now = hiddenRuns(after);
  for (const [id, was] of hiddenRuns(before)) {
    const confirmed = HIDDEN_QUANTITIES.filter((q) => was.run.confirmed?.includes(q));
    if (!confirmed.length) continue;
    const is = now.get(id);
    if (!is) { deleted.push({ id, confirmed }); continue; }
    for (const q of confirmed) {
      let then = was.run;
      if (swapped(id) && then.in_wall?.side) then = { ...then, in_wall: { ...then.in_wall, side: then.in_wall.side === 'left' ? 'right' : 'left' } };
      const changed = measure(then, q, moved(id)) !== measure(is.run, q, []) || (q === 'position' && !sameWall(was, is));
      changes.push({ id, quantity: q, changed, unmarked: !is.run.confirmed?.includes(q), from: showRun(was.run, q), to: showRun(is.run, q) });
    }
  }
  return { changes, deleted };
}

/** Takes the `confirmed` mark off the quantities an unlock without reconfirm changed. */
export function dropRunMarks(doc: HouseDocument, drop: { id: string; quantity: string }[]): void {
  const runs = hiddenRuns(doc.raw());
  for (const id of new Set(drop.map((d) => d.id))) {
    const at = runs.get(id);
    if (!at?.run.confirmed) continue;
    const keep = at.run.confirmed.filter((q) => !drop.some((d) => d.id === id && d.quantity === q));
    if (keep.length === at.run.confirmed.length) continue;
    if (keep.length) doc.set([...at.path, 'confirmed'], keep); else doc.remove([...at.path, 'confirmed']);
  }
}
