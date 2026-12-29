// Floating and clipping items (H10, #269), from the clearance geometry `query violations` uses (geom/clearance.ts):
//  - floating: a thing whose bottom is more than 2 cm above its floor with nothing under it (another thing, a
//    block) and no wall within 6 cm to hang on, and not hung from the ceiling (top near the ceiling, `mount: ceiling`). Lamps and devices hang by design and are left out.
//  - clipping: two things that collide (not stacked, tucked or touching), or a thing inside a wall, beyond 3 cm.
import { areaRaw, showLength } from '../display-units.ts';
import type { Floor, House, Item } from '../spec.ts';
import { ruleLimit } from '../rules.ts';
import { bodyPenetration, comparePair, findPairs, footprint, floorScene, overlapArea, penetration, piecesAt, wallDistances, wallIntrusions, type Body, type BodyOptions, type Poly } from '../../geom/clearance.ts';
import { openingSpan, wallFrame } from '../../geom/openings.ts';
import { r3, WEIGHT, type Box3, type Finding, type InspectSeverity } from './types.ts';

/** A bottom this far above the floor or what is under it floats. */
export const FLOAT_GAP = 0.02;
/** A thing this close to a wall face may hang on it. */
const HANG = 0.06;
/** A top this close to the ceiling (or a ceiling mount / kind) is hung from it, not floating. */
const CEILING_TOUCH = 0.05;
const CEILING_WORDS = new Set(['ceiling', 'pendant', 'chandelier', 'spot_rail', 'spot-rail', 'spotrail', 'track', 'ceiling_fan', 'ceiling-fan', 'fan', 'smoke_detector', 'smoke-detector', 'smoke_alarm', 'detector']);
function ceilingHung(item: Item | undefined, b: Body, ceilingH: number): boolean {
  const raw = (item ?? {}) as Record<string, unknown>;
  const words = [raw.mount, raw.kind, b.type].map(v => String(v ?? '').toLowerCase());
  if (String(raw.mount ?? '').toLowerCase() === 'ceiling') return true;
  if (words.slice(1).some(w => CEILING_WORDS.has(w))) return true;
  return b.z1 >= ceilingH - CEILING_TOUCH;
}
/** Overlaps up to this deep are drawing tolerance, not clipping. */
export const CLIP_TOL = 0.03;

const bounds = (p: Poly) => [Math.min(...p.map(v => v[0])), Math.min(...p.map(v => v[1])), Math.max(...p.map(v => v[0])), Math.max(...p.map(v => v[1]))];
const boxOf = (shapes: Poly[], z0: number, z1: number): Box3 => {
  const b = shapes.map(bounds);
  return [Math.min(...b.map(q => q[0])), Math.min(...b.map(q => q[1])), z0, Math.max(...b.map(q => q[2])), Math.max(...b.map(q => q[3])), z1];
};
const APPROX = new Set(['size-nominal', 'size-default', 'height-nominal', 'model-bounds', 'depth-assumed', 'lamp-nominal']);
const DOWN: Record<InspectSeverity, InspectSeverity> = { high: 'medium', medium: 'low', low: 'low' };
/** A body whose size is a guess (no size or height in the file) makes its finding one step less sure. */
const approx = (bs: Body[], plan = false) => bs.some(b => b.flags.some(f => APPROX.has(f) && !(plan && f === 'height-nominal')));
const sure = (s: InspectSeverity, bs: Body[], plan = false) => (approx(bs, plan) ? DOWN[s] : s);
const guessNote = (bs: Body[], plan = false) => (approx(bs, plan) ? ' (size partly guessed)' : '');
const groupOf = (b: Body, item: Item | undefined) => `${b.kind}:${item?.model ?? b.type}`;

function finding(detector: Finding['detector'], severity: InspectSeverity, size: number, f: Omit<Finding, 'key' | 'detector' | 'severity' | 'size' | 'score'> & { what?: string }): Finding {
  const { what, ...rest } = f;
  return { key: `${detector}:${f.ref}${what ? ':' + what : ''}`, detector, severity, size: r3(size), score: r3(WEIGHT[severity] * Math.max(size, 0.01)), ...rest };
}

function blockShapes(f: Floor): { shape: Poly; top: number }[] {
  return (f.blocks ?? []).map(b => ({ shape: b.points as Poly, top: b.height ?? f.height }));
}

/** A thing standing in a window's opening above its sill (a plant on the sill) is in the wall's hole, not its body. */
function inWindow(f: Floor, index: number, b: Body): boolean {
  const wall = f.walls[index];
  if (!wall) return false;
  const fr = wallFrame(wall, index), s = fr.seg;
  const u = (b.at[0] - s.a[0]) * s.dir[0] + (b.at[1] - s.a[1]) * s.dir[1];
  return wall.ops.some(o => {
    if (o.kind !== 'window') return false;
    const sp = openingSpan(fr, o), sill = o.sill ?? f.sill, head = o.head ?? f.head;
    return u >= sp.from && u <= sp.to && b.z0 >= sill - 0.05 && b.z0 < head;
  });
}

export function itemFindings(house: House, opts: BodyOptions = {}): Finding[] {
  const out: Finding[] = [], over = ruleLimit(house, 'floating'), into = ruleLimit(house, 'overlap'), inWall = ruleLimit(house, 'in-wall');
  for (const f of house.floors) {
    const scene = floorScene(f, { models: house.models, ...opts });
    const items = new Map<string, Item>([...f.furniture, ...f.devices, ...f.lamps].map(i => [i.uid, i]));
    const blocks = blockShapes(f);

    // floating
    for (const b of scene.bodies) {
      if (b.kind !== 'furniture' || b.covering || b.z0 <= over) continue;
      // what is under it: the highest top below its bottom among the things and blocks its footprint overlaps
      let under = 0;
      let stacked = false;
      for (const o of scene.bodies) {
        if (o === b || bodyPenetration(b, o) == null) continue;
        if (o.z1 <= b.z0 + FLOAT_GAP) under = Math.max(under, o.z1);
        else if (o.z0 < b.z0) { const p = comparePair(b, o); if (p?.kind === 'stacked' && p.above === b.id) stacked = true; }   // set into it (a toaster on a kitchen run)
      }
      if (stacked) continue;
      if (ceilingHung(items.get(b.uid), b, f.height)) continue;
      for (const k of blocks) if (k.top <= b.z0 + FLOAT_GAP && penetration(b.shape, k.shape) != null) under = Math.max(under, k.top);
      for (const w of scene.pieces) if (w.top !== undefined && w.top <= b.z0 + FLOAT_GAP && penetration(b.shape, w.body) != null) under = Math.max(under, w.top);   // stands on a low wall
      const gap = b.z0 - under;
      if (gap <= Math.max(over, 1e-3)) continue;
      if (wallDistances(b.shape, piecesAt(scene.pieces, b.z0), HANG).length) continue;   // hangs on a wall (a wall cabinet, a shelf)
      const severity = sure(gap >= 0.3 ? 'high' : gap >= 0.05 ? 'medium' : 'low', [b]);
      out.push(finding('floating', severity, gap, {
        ref: b.id, place: b.src !== b.id ? b.src : undefined, floor: f.id, ids: [b.id], uids: [b.uid],
        reason: `${b.type} floats ${showLength(gap, (v) => `${Math.round(v * 100)} cm`)} above ${under ? 'what is under it' : 'the floor'} with nothing under it${guessNote([b])}`,
        box: boxOf([b.shape], f.z + under, f.z + b.z1), group: `floating:${f.id}:${groupOf(b, items.get(b.uid))}`, interior: true,
      }));
    }

    // clipping: things into each other
    for (const p of findPairs(scene)) {
      if (p.kind !== 'collision' || p.depth <= into || p.vertical <= into) continue;
      const a = scene.bodies.find(x => x.id === p.a)!, b = scene.bodies.find(x => x.id === p.b)!;
      const depth = Math.min(p.depth, p.vertical);
      const severity = sure(depth >= 0.15 ? 'high' : depth >= 0.06 ? 'medium' : 'low', [a, b]);
      out.push(finding('clipping', severity, depth, {
        ref: a.id, place: a.src !== a.id ? a.src : undefined, floor: f.id, ids: [a.id, b.id], uids: [a.uid, b.uid], what: b.id,
        reason: `${a.type} ${a.id} and ${b.type} ${b.id} intersect by ${showLength(depth, (v) => `${Math.round(v * 100)} cm`)} (${areaRaw(r3(overlapArea(a.shape, b.shape)))} in plan)${guessNote([a, b])}`,
        box: boxOf([a.shape, b.shape], f.z + Math.min(a.z0, b.z0), f.z + Math.max(a.z1, b.z1)),
        group: `clipping:${f.id}:${groupOf(a, items.get(a.uid))}+${groupOf(b, items.get(b.uid))}`, interior: true,
      }));
    }
    // clipping: things into walls (a window's wall included, as `query violations` counts it)
    for (const b of scene.bodies) {
      if (b.covering) continue;
      for (const w of wallIntrusions(footprint(b), piecesAt(scene.pieces, b.z0))) {
        if (w.depth <= inWall || inWindow(f, w.wall.index, b)) continue;
        const severity = sure(w.depth >= 0.15 ? 'high' : w.depth >= 0.06 ? 'medium' : 'low', [b], true);
        out.push(finding('clipping', severity, w.depth, {
          ref: b.id, place: b.src !== b.id ? b.src : undefined, floor: f.id, ids: [b.id, w.wall.id], uids: [b.uid], what: w.wall.id,
          reason: `${b.type} goes ${showLength(w.depth, (v) => `${Math.round(v * 100)} cm`)} into wall ${w.wall.id}${guessNote([b], true)}`,
          box: boxOf([b.shape], f.z + b.z0, f.z + Math.max(b.z1, 1)), group: `clipping:${f.id}:${groupOf(b, items.get(b.uid))}+wall`, interior: true,
        }));
      }
    }
  }
  return out;
}

export { finding };
