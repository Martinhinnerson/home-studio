// Which roofs a roof can run into (#889): `joins: <roof name>` on a gable, hip or shed roof whose end lies under a
// higher roof, as a wing of an L- or T-shaped house does. Properties offers the roofs it overlaps; the choice is a
// roof.set with joins (and the ridge turned towards that roof when it ran the other way).
import { roofInfo } from './ops/roof.ts';
import { frameKey } from './frame.ts';
import type { House, Rect } from './spec.ts';

/** Whether roof `i` is of a kind that can run into another roof. */
export function canJoin(house: House, i: number): boolean {
  const r = house.site.roofs[i];
  return !!r && (r.type === 'gable' || r.type === 'hip' || r.type === 'shed') && !r.outline && !r.continues;
}

/** The other roof's outline with its overhang, in the same coordinates as roof `i`'s; null when they stand apart. */
function footOf(house: House, i: number, j: number): { mine: Rect; foot: Rect; higher: boolean } | null {
  const a = roofInfo(house, i), b = roofInfo(house, j), other = house.site.roofs[j];
  if (!a || !b || !other) return null;
  const fa = house.floors.find((f) => f.id === a.floor), fb = house.floors.find((f) => f.id === b.floor);
  if (!fa || !fb || frameKey(fa) !== frameKey(fb)) return null;
  const o = Math.max(other.overhang ?? 0, other.verge ?? 0);
  return { mine: a.rect, foot: [b.rect[0] - o, b.rect[1] - o, b.rect[2] + o, b.rect[3] + o], higher: fb.z + b.ridgeHeight > fa.z + a.ridgeHeight };
}

/** The names of the roofs roof `i` could run into: the higher ones whose outline its walls' rectangle overlaps, not one
 *  that runs into it. */
export function joinChoices(house: House, i: number): string[] {
  if (!canJoin(house, i)) return [];
  const me = house.site.roofs[i]!;
  return house.site.roofs.flatMap((r, j) => {
    if (j === i || r.joins === me.name || r.continues === me.name) return [];
    const f = footOf(house, i, j);
    if (!f?.higher) return [];
    const { mine: m, foot: b } = f;
    const w = Math.min(m[2], b[2]) - Math.max(m[0], b[0]), d = Math.min(m[3], b[3]) - Math.max(m[1], b[1]);
    return w > 1e-3 && d > 1e-3 ? [r.name] : [];
  });
}

/** The ridge direction along which roof `i` reaches into roof `j`'s outline with one end and its ridge line, or null. */
function reaching(house: House, i: number, j: number): 'x' | 'y' | null {
  const f = footOf(house, i, j), me = house.site.roofs[i]!, info = roofInfo(house, i);
  if (!f || !info) return null;
  const { mine: m, foot: b } = f;
  const fits = (axis: 'x' | 'y') => {
    const [e0, e1, lo, hi] = axis === 'x' ? [m[0], m[2], b[0], b[2]] : [m[1], m[3], b[1], b[3]];
    // the top line: a gable's or hip's ridge in the middle, a shed's high side
    const across = axis === 'x' ? [m[1], m[3], b[1], b[3]] : [m[0], m[2], b[0], b[2]];
    const high = me.type === 'shed' ? ({ s: m[3], n: m[1], w: m[2], e: m[0] } as Record<string, number>)[me.low ?? 's']! : (across[0]! + across[1]!) / 2;
    const end = (e: number) => e >= lo - 1e-3 && e <= hi + 1e-3;
    return (end(e0) || end(e1)) && high > across[2]! && high < across[3]!;
  };
  if (me.type === 'shed') {
    const along: 'x' | 'y' = me.low === 'e' || me.low === 'w' ? 'y' : 'x';
    return fits(along) ? along : null;
  }
  if (fits(info.axis)) return info.axis;
  const turned = info.axis === 'x' ? 'y' : 'x';
  return fits(turned) ? turned : null;
}

/** The roof.set fields that make roof `i` run into the roof named `name`: joins, and the ridge where it has to turn
 *  to reach that roof. */
export function joinFields(house: House, i: number, name: string): { joins: string; ridge?: 'x' | 'y' } {
  const j = house.site.roofs.findIndex((r) => r.name === name), info = roofInfo(house, i);
  const axis = j >= 0 ? reaching(house, i, j) : null;
  return { joins: name, ...(axis && info && axis !== info.axis ? { ridge: axis } : {}) };
}

/** The ends of roof `i` (start, end along its ridge) that lie under the roof it runs into: a hip roof has no hip there
 *  (the plan draws its ridge on to that end). */
export function joinedEnds(house: House, i: number): [boolean, boolean] {
  const me = house.site.roofs[i], info = roofInfo(house, i), j = me?.joins ? house.site.roofs.findIndex((r) => r.name === me.joins) : -1;
  const f = j >= 0 ? footOf(house, i, j) : null;
  if (!f || !info) return [false, false];
  const [e0, e1, lo, hi] = info.axis === 'x' ? [f.mine[0], f.mine[2], f.foot[0], f.foot[2]] : [f.mine[1], f.mine[3], f.foot[1], f.foot[3]];
  return [e0 >= lo - 1e-3 && e0 <= hi + 1e-3, e1 >= lo - 1e-3 && e1 <= hi + 1e-3];
}
