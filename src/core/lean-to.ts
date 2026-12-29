// A lean-to that continues the roof it leans on (#858): `continues: <roof name>` on a shed roof. The file keeps the
// relation and no numbers: its pitch and eaves are worked out here from the other roof each time the house is read, so
// every consumer sees a plain `pitch` and `eave`, and the two slopes lie in one plane whatever changes the main roof
// (a handle, a command, an edit by hand). normalize() calls continueRoofs(); the commands (ops/roof.ts) and Properties
// ask leanSide() which slope a roof could continue.
import { gambrelOf } from '../geom/gambrel.ts';
import { ceilingOf } from '../geom/site.ts';
import { frameKey } from './frame.ts';
import { lenText } from './display-units.ts';
import { mainFloors } from './outbuild.ts';
import type { Floor, House, Rect, Roof, Side } from './spec.ts';

/** How far off the main roof's wall line the lean-to's high side may stand (m), and the least it runs along it. */
const GAP = 0.05, ALONG = 0.1;
const HIGH: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };
const NAMES: Record<Side, string> = { n: 'north', s: 'south', e: 'east', w: 'west' };
type Part = Pick<House, 'floors'> & { site: Pick<House['site'], 'roofs'> };

const floorOf = (r: Roof, floors: Floor[]): Floor | undefined => {
  if (r.floor) return floors.find((f) => f.id === r.floor);
  const own = mainFloors(floors);
  return own.length ? own.reduce((a, f) => (f.z > a.z ? f : a)) : undefined;
};
function boxOf(r: Roof, floor: Floor): Rect | null {
  if (r.rect) return r.rect;
  const q = floor.walls.filter((w) => w.outer).map((w) => w.rect);
  return q.length ? [Math.min(...q.map((b) => b[0])), Math.min(...q.map((b) => b[1])), Math.max(...q.map((b) => b[2])), Math.max(...q.map((b) => b[3]))] : null;
}
/** The sides a roof has eaves on. */
function eavesOf(r: Roof, [x0, y0, x1, y1]: Rect): Side[] {
  if (r.type === 'hip') return ['s', 'n', 'w', 'e'];
  if (r.type === 'shed') return [r.low ?? 's'];
  if (r.type === 'flat') return [];
  return (r.ridge ?? (x1 - x0 >= y1 - y0 ? 'x' : 'y')) === 'x' ? ['s', 'n'] : ['w', 'e'];
}
/** On side `s` of `main`: how far out from its wall line `lean` begins and ends, and whether it runs along all of that side. */
function beside(main: Rect, lean: Rect, s: Side): { from: number; to: number; along: number; whole: boolean } {
  const c = s === 'e' || s === 'w' ? 0 : 1, k = 1 - c, dir = s === 'n' || s === 'e' ? 1 : -1, wall = main[dir > 0 ? c + 2 : c]!;
  const ends = [(lean[c]! - wall) * dir, (lean[c + 2]! - wall) * dir];
  return { from: Math.min(...ends), to: Math.max(...ends), along: Math.min(main[k + 2]!, lean[k + 2]!) - Math.max(main[k]!, lean[k]!),
    whole: lean[k]! <= main[k]! + GAP && lean[k + 2]! >= main[k + 2]! - GAP };
}

/** Why roof `m` is not one that another can continue, in words; null when it is. */
function unfit(m: Roof): string | null {
  if (m.type === 'flat' || m.pitch <= 0) return `'${m.name}' is flat: it has no slope to continue`;
  if (m.outline) return `'${m.name}' follows curved walls: only a roof over a rectangle can be continued`;
  if ((m.ridge_offset ?? null) !== null || (m.other_pitch ?? null) !== null) return `'${m.name}' has its ridge off centre or a pitch per side: a lean-to cannot continue it yet`;
  if (m.continues) return `'${m.name}' itself continues '${m.continues}': continue that one`;
  return null;
}

/** The side of roof `m` whose slope roof `i` lies below, as a lean-to does: the side it is to slope down to. Its own
 *  low side when that is one of them; null: it stands against no eaves of `m`. */
export function leanSide(house: Part, i: number, m: number): Side | null {
  const lean = house.site.roofs[i], main = house.site.roofs[m];
  if (!lean || !main || lean === main || unfit(main)) return null;
  const fl = floorOf(lean, house.floors), fm = floorOf(main, house.floors);
  if (!fl || !fm || frameKey(fl) !== frameKey(fm)) return null;
  const a = boxOf(lean, fl), b = boxOf(main, fm);
  if (!a || !b) return null;
  const sides = eavesOf(main, b).filter((s) => {
    const at = beside(b, a, s), c = s === 'e' || s === 'w' ? 0 : 1, deep = (b[c + 2]! - b[c]!) / (main.type === 'shed' ? 1 : 2);
    return at.from <= GAP && at.from >= -deep && at.to > GAP && at.along >= ALONG;
  });
  return sides.find((s) => s === lean.low) ?? sides[0] ?? null;
}

/** The roof that roof `i` leans on, when it is a lean-to beside one it can continue: its index. */
export function leansOn(house: Part, i: number): number | null {
  const lean = house.site.roofs[i];
  if (lean?.type !== 'shed' || !lean.rect && !lean.continues || lean.joins) return null;
  if (lean.continues) return house.site.roofs.findIndex((r) => r.name === lean.continues);
  if (house.site.roofs.some((r) => r.continues === lean.name)) return null;
  const all = house.site.roofs.flatMap((_, m) => { const s = leanSide(house, i, m); return s ? [{ m, own: s === lean.low }] : []; });
  return (all.find((x) => x.own) ?? all[0])?.m ?? null;
}

const marked = (raw: any, k: string): boolean => {
  const c = raw?.confirmed;
  return c === 'all' || c === k || (Array.isArray(c) && (c.includes(k) || c.includes('all')));
};

/** Works out the pitch and eaves of every roof with `continues`, in place. `raws`: the roofs as the file has them. */
export function continueRoofs(roofs: Roof[], raws: readonly any[], floors: Floor[], stop: (message: string) => never): void {
  const house: Part = { floors, site: { roofs } };
  roofs.forEach((r, i) => {
    const raw = raws[i], given = (k: string) => raw?.[k] !== undefined && raw[k] !== null;
    if (!given('continues')) { delete r.continues; return; }
    if (typeof raw.continues !== 'string' || !raw.continues) stop(`${r.src}.continues: the name of the roof it leans on`);
    if (r.type !== 'shed') stop(`${r.src}.continues: only a shed roof (a lean-to) can continue another roof`);
    if (r.joins) stop(`${r.src}: give joins or continues, not both`);
    for (const k of ['pitch', 'eave']) {
      if (marked(raw, k)) stop(`${r.src}.continues: the ${k} of '${r.name}' is marked confirmed, so it cannot follow another roof`);
      if (given(k)) stop(`${r.src}: its ${k} follows '${raw.continues}': leave ${k} out, or continues`);
    }
  });
  const against: [Roof, Side][] = [];
  roofs.forEach((r, i) => {
    if (!r.continues) return;
    const m = roofs.findIndex((o) => o.name === r.continues), main = roofs[m];
    if (!main) return stop(`${r.src}.continues: no roof is named '${r.continues}' (the roofs: ${roofs.map((o) => o.name).join(', ')})`);
    if (main === r) stop(`${r.src}.continues: a roof cannot continue itself`);
    const why = unfit(main);
    if (why) stop(`${r.src}.continues: ${why}`);
    const side = leanSide(house, i, m);
    if (!side) return stop(`${r.src}.continues: '${r.name}' does not stand against an eaves side of '${main.name}', so the slopes cannot meet`);
    if (side !== r.low) stop(`${r.src}.low: '${r.name}' stands on the ${NAMES[side]} side of '${main.name}', so it slopes down to the ${NAMES[side]} (low: ${side})`);
    const fl = floorOf(r, floors)!, fm = floorOf(main, floors)!, b = boxOf(main, fm)!, at = beside(b, boxOf(r, fl)!, side);
    const half = (side === 'e' || side === 'w' ? b[2] - b[0] : b[3] - b[1]) / 2, gam = gambrelOf(main, half);
    const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);
    r.pitch = gam ? (Math.atan(gam.s1) * 180) / Math.PI : main.pitch;       // a gambrel's eaves lie on its steep lower slope
    if (gam) r.pitch = Math.round(r.pitch * 1e6) / 1e6;
    const slope = tan(r.pitch);
    // the main roof's knee, as the build has it; its dormers and roof windows do not matter for that
    const knee = main.eave === null && fm.ceiling ? ceilingOf(fm, { ...house, site: { roofs: roofs.map((o) => ({ ...o, dormers: undefined, windows: undefined, solar: undefined })) } } as unknown as House)?.knee : null;
    const eave = main.eave ?? (knee || fm.height);
    // the undersides lie in one plane, and so do the tops: every roof is covered 12 cm square to its slope (a gambrel's
    // steep slope too, #877)
    r.eave = fm.z + eave - at.to * slope - fl.z;
    if (r.eave <= 0) stop(`${r.src}.continues: at ${Math.round(r.pitch * 10) / 10}° '${r.name}' would come down to its floor before its low side: make it at least ${lenText(-r.eave / slope + 0.01, 2)} shallower, or the pitch of '${main.name}' lower`);
    against.push([r, HIGH[side]]);
    // along the whole side the main roof ends at its wall, where this one takes over: no overhang or gutter between them
    if (at.whole && at.from >= -GAP && main.type !== 'hip' && !raws[m]?.posts) against.push([main, side]);
  });
  for (const [r, side] of against) r.against = [...new Set([...(r.against ?? []), side])];
}
