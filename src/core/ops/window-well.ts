// A window well (#890) as part of opening.add and opening.set: `window_well: true` gives the window or door one with the
// usual measures (also in place of its own), a mapping changes the keys it names (null: back to the usual), null or false takes it away.
import type { HouseDocument } from '../document.ts';
import { OpError, type OpeningT } from '../edit-ops.ts';
import { wellProblem } from '../window-well.ts';
import { wallFrame } from '../../geom/openings.ts';
import type { Opening, Wall } from '../spec.ts';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function setWindowWell(doc: HouseDocument, t: OpeningT, v: unknown): void {
  const path = ['floors', t.fi, 'walls', t.wi, 'openings', t.j, 'window_well'];
  const o = (doc.raw() as any).floors?.[t.fi]?.walls?.[t.wi]?.openings?.[t.j];
  if (!isObj(o)) throw new OpError('there is no such opening', 'opening');
  const had = o.window_well;
  if (v === null || v === false) { if (had !== undefined) doc.remove(path); return; }
  const why = wellProblem(v, ((o.type as string | undefined) ?? 'window') as 'window');
  if (why) throw new OpError(why, 'window_well');
  if (v === true) { if (had !== true) doc.set(path, true); return; }
  const next: Record<string, unknown> = isObj(had) ? { ...had } : {};
  for (const [k, x] of Object.entries(v as object)) if (x === null || x === undefined) delete next[k]; else next[k] = x;
  if (!Object.keys(next).length) { if (had !== true) doc.set(path, true); return; }
  if (!isObj(had)) doc.set(path, next);
  else for (const [k, x] of Object.entries(v as object)) {
    if (x === null || x === undefined) { if (had[k] !== undefined) doc.remove([...path, k]); }
    else if (had[k] !== x) doc.set([...path, k], x);
  }
}

/** Which entry of the file an opening of a normalized wall is ("basement.walls[0].openings[1]"): the wall has them by their
 *  place along it, the file in any order. Null when the file has other openings than the wall. */
export function openingSrc(raw: any, wall: Wall, op: Opening): string | null {
  const m = /^(.*)\.walls\[(\d+)\]$/.exec(wall.src), list = m && raw?.floors?.find((f: any) => String(f?.id) === m[1])?.walls?.[Number(m[2])]?.openings;
  if (op.src) return op.src;
  if (!Array.isArray(list) || list.length !== wall.ops.length) return null;
  const sign = wallFrame(wall, Number(m![2])).sign, order = list.map((_, j) => j).sort((p, q) => (Number(list[p]?.offset) - Number(list[q]?.offset)) * sign);
  const j = order[wall.ops.indexOf(op)];
  return j === undefined ? null : `${wall.src}.openings[${j}]`;
}
