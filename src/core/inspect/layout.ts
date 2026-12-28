// Layout defects (#498), the ones a person sees at a glance in a plan and the geometric detectors miss:
//  - doors      a door's swing or the way through it (its width x 0.8 m on both sides) taken by furniture, its leaf
//               hitting another wall, two doors whose swings collide. #394's check (feasibility-checks.ts).
//  - windows    tall furniture (above the sill) in front of a window. #394's check.
//  - walkway    from each door into a room, no 60 cm wide free way to the room's main free area (and so to its
//               other doors): a flood fill on a 5 cm grid with the furniture and walls as obstacles.
//  - placement  furniture standing outside every room, or through a wall (part of it in the next room or outdoors).
// Severity: a blocked entrance door is high, another blocked door or walkway medium, a covered window low.
import type { Floor, House, Item, P2 } from '../spec.ts';
import { floorScene, footprint, penetration, rotatedRect, type Body, type BodyOptions, type FloorScene, type Poly } from '../../geom/clearance.ts';
import { BOATS } from '../../geom/boats.ts';
import { onDeck } from '../../geom/site-features.ts';
import { roomGeometry, type RoomGeometry } from '../../geom/room-geometry.ts';
import { openingSpan, pointAt, wallFrame } from '../../geom/openings.ts';
import { wallId } from '../../geom/wall-graph.ts';
import { ruleLimit } from '../rules.ts';
import { byRules } from './by-rule.ts';
import { doorConflicts, isHabitable, windowChecks } from '../feasibility-checks.ts';
import { showLength } from '../display-units.ts';
import { CLIP_TOL, finding } from './items.ts';
import { r3, type Box3, type Finding } from './types.ts';

/** How far the way through a door runs on each side of the wall, metres. */
export const PASSAGE = 0.8;
/** The narrowest free way a person needs, metres. */
export const WALKWAY = 0.6;
const CELL = 0.05;
/** Rooms smaller than this (a closet, a WC) get no walkway check: one steps into them, not through them. */
const SMALL_ROOM = 2;
/** A share of a thing this big across a wall is not drawing tolerance. */
const THROUGH = 0.1;

const cm = (m: number) => showLength(m, v => `${Math.round(v * 100)} cm`);
const metres = (m: number) => showLength(m);
const lowerFirst = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

interface Room { key: string; name: string; g: RoomGeometry }
interface Ctx { detail?: boolean; house: House; f: Floor; sc: FloorScene; rooms: Room[]; items: Map<string, Item>; bodies: Map<string, Body> }

const thingName = (c: Ctx, id: string) => {
  const b = c.bodies.get(id), it = b && c.items.get(b.uid);
  const type = (b?.type ?? id).replace(/_/g, ' '), own = typeof it?.id === 'string' ? ` (${it.id})` : '';
  return `the ${it?.name ? lowerFirst(String(it.name)) : (/^(tv|pc)$/.test(type) ? type.toUpperCase() : type) + own}`;
};
const doorName = (name: string) => (/door|dörr/i.test(name) ? `the ${lowerFirst(name)}` : `the door "${name}"`);
const roomAt = (c: Ctx, p: P2) => c.rooms.find(r => r.g.contains(p));

const bounds = (p: Poly) => [Math.min(...p.map(v => v[0])), Math.min(...p.map(v => v[1])), Math.max(...p.map(v => v[0])), Math.max(...p.map(v => v[1]))];
function boxOf(c: Ctx, shapes: Poly[], z1: number): Box3 {
  const b = shapes.filter(s => s.length).map(bounds);
  return [Math.min(...b.map(q => q[0])), Math.min(...b.map(q => q[1])), c.f.z, Math.max(...b.map(q => q[2])), Math.max(...b.map(q => q[3])), c.f.z + z1];
}

/** Inside a polygon of either winding (even-odd), so a non-convex block outline works too. */
function insidePoly(poly: Poly, p: P2): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Whether a point is within r of a polygon (or in it). Squared distances: it runs for every grid cell. */
function nearPoly(x: number, y: number, poly: Poly, r: number): boolean {
  const r2 = r * r;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
    const ex = x - a[0] - dx * t, ey = y - a[1] - dy * t;
    if (ex * ex + ey * ey < r2) return true;
  }
  return insidePoly(poly, [x, y]);
}
function segCrossesPoly(poly: Poly, p: P2, q: P2): boolean {
  const o = (a: P2, b: P2, r: P2) => (b[0] - a[0]) * (r[1] - a[1]) - (b[1] - a[1]) * (r[0] - a[0]);
  return poly.some((v, i) => { const w = poly[(i + 1) % poly.length]; return o(p, q, v) * o(p, q, w) < 0 && o(v, w, p) * o(v, w, q) < 0; });
}

// ---- doors ---------------------------------------------------------------------------------------------------

/** How deep a door's leaf swings into another wall, counting only beyond its own wall's face: a wall that meets the
 *  door's own at a corner or a T, or carries on in line with it (a leaf that opens 180° lies in it), is not hit. */
function wallDepth(c: Ctx, z: FloorScene['doors'][number], wallIdOf: string): number {
  const wi = Number(/walls\[(\d+)\]/.exec(z.id)?.[1] ?? -1), own = c.f.walls[wi];
  if (!own) return 0;
  const door = c.f.doors.find(d => d.src === z.id);
  if (!door) return 0;
  const s = wallFrame(own, wi).seg, h = door.hinge;
  let n: P2 = [-s.dir[1], s.dir[0]];
  const mid = z.swing.reduce((a, v) => [a[0] + v[0] / z.swing.length, a[1] + v[1] / z.swing.length], [0, 0]);
  if ((mid[0] - h[0]) * n[0] + (mid[1] - h[1]) * n[1] < 0) n = [-n[0], -n[1]];
  // the swing beyond the face: clip the fan by the half-plane (p - hinge) . n >= t/2
  const side = (v: P2) => (v[0] - h[0]) * n[0] + (v[1] - h[1]) * n[1] - s.thickness / 2;
  const clipped: P2[] = [];
  z.swing.forEach((v, k) => {
    const w = z.swing[(k + 1) % z.swing.length], sv = side(v), sw = side(w);
    if (sv >= 0) clipped.push(v);
    if ((sv >= 0) !== (sw >= 0)) { const t = sv / (sv - sw); clipped.push([v[0] + (w[0] - v[0]) * t, v[1] + (w[1] - v[1]) * t]); }
  });
  if (clipped.length < 3) return 0;
  return Math.max(0, ...c.sc.pieces.filter(p => p.wall.id === wallIdOf).map(p => penetration(clipped, p.body) ?? 0));
}

function doorFindings(c: Ctx): { out: Finding[]; blocked: Map<string, Set<string>> } {
  const out: Finding[] = [], blocked = new Map<string, Set<string>>();
  const byDoor = new Map<string, ReturnType<typeof doorConflicts>>();
  for (const k of doorConflicts(c.f, c.sc)) byDoor.set(k.door, [...(byDoor.get(k.door) ?? []), k]);
  const pairs = new Set<string>();
  for (const [src, ks] of byDoor) {
    const z = c.sc.doors.find(d => d.id === src)!, door = c.f.doors.find(d => d.src === src), name = doorName(z.name);
    // furniture in the swing or the way through: the deepest reach of each thing, its swing first
    const things = new Map<string, { zone: 'swing' | 'passage'; depth: number }>();
    for (const k of ks) {
      if (k.by.kind === 'wall' || k.by.kind === 'door-swing' || k.by.depth <= 0.02) continue;
      const cur = things.get(k.by.id);
      if (!cur || (k.zone === 'swing' && cur.zone === 'passage') || (k.zone === cur.zone && k.by.depth > cur.depth)) things.set(k.by.id, { zone: k.zone, depth: k.by.depth });
    }
    if (things.size) {
      const hits = [...things].sort((a, b) => b[1].depth - a[1].depth);
      blocked.set(src, new Set(hits.map(h => h[0])));
      const outer = !!door?.outer;
      const parts = hits.map(([id, h]) => `${thingName(c, id)} stands ${cm(h.depth)} into ${h.zone === 'swing' ? 'where it swings open' : 'the way through it'}`);
      out.push(finding('doors', outer ? 'high' : 'medium', hits[0][1].depth, {
        ref: src, floor: c.f.id, what: 'blocked', ids: [src, ...hits.map(h => h[0])], uids: hits.map(h => c.bodies.get(h[0])?.uid).filter((u): u is string => !!u),
        reason: `${name[0].toUpperCase()}${name.slice(1)}${outer ? ', a way in from outside,' : ''} is blocked: ${list(parts)}`,
        box: boxOf(c, [z.swing, z.passage, ...hits.map(h => c.bodies.get(h[0])?.shape ?? [])], z.height), interior: true,
        ...(c.detail ? { reaches: hits.map(([id, h]): [string, number] => [id, r3(h.depth)]) } : {}),
      }));
    }
    const leaves = c.sc.doors.filter(d => d.id === src);   // a double door: a zone for each leaf
    const walls = ks.filter(k => k.by.kind === 'wall').map(k => ({ id: k.by.id, depth: Math.max(...leaves.map(l => wallDepth(c, l, k.by.id))) })).filter(w => w.depth > CLIP_TOL).sort((a, b) => b.depth - a.depth);
    if (walls.length) out.push(finding('doors', 'medium', walls[0].depth, {
      ref: src, floor: c.f.id, what: 'wall', ids: [src, ...walls.map(w => w.id)],
      reason: `${name[0].toUpperCase()}${name.slice(1)} hits a wall when it opens: its leaf swings ${cm(walls[0].depth)} into the wall beside it`,
      box: boxOf(c, [z.swing], z.height), interior: true,
      ...(c.detail ? { reaches: walls.map((w): [string, number] => [w.id, r3(w.depth)]) } : {}),
    }));
    for (const k of ks.filter(k => k.by.kind === 'door-swing' && k.by.depth > 0.02)) {
      const pair = [src, k.by.id].sort().join('|');
      if (pairs.has(pair)) continue;
      pairs.add(pair);
      const o = c.sc.doors.find(d => d.id === k.by.id)!;
      out.push(finding('doors', 'medium', k.by.depth, {
        ref: src, floor: c.f.id, what: `swing:${k.by.id}`, ids: [src, k.by.id],
        reason: `${name[0].toUpperCase()}${name.slice(1)} and ${doorName(o.name)} hit each other when both open (their swings overlap by ${cm(k.by.depth)})`,
        box: boxOf(c, [z.swing, o.swing], Math.max(z.height, o.height)), interior: true,
      }));
    }
  }
  return { out, blocked };
}

// ---- windows -------------------------------------------------------------------------------------------------

function windowFindings(c: Ctx): Finding[] {
  return windowChecks(c.f, c.sc, isHabitable, ruleLimit(c.house, 'window-covered')).blocked.map(w => {
    const room = c.rooms.find(r => `${c.f.id}/${r.key}` === w.room), b = c.bodies.get(w.by);
    const half = w.width / 2;
    return finding('windows', 'low', w.covers * w.width, {
      ref: w.window, floor: c.f.id, what: w.by, ids: [w.window, w.by], uids: b ? [b.uid] : undefined, group: `windows:${c.f.id}:${b?.type ?? w.by}`,
      reason: `${thingName(c, w.by)[0].toUpperCase()}${thingName(c, w.by).slice(1)} (${metres(w.height)} tall) stands in front of a window${room ? ` in the ${room.name}` : ''}, covering ${Math.round(w.covers * 100)}% of its width`,
      box: boxOf(c, [[[w.at[0] - half, w.at[1] - half], [w.at[0] + half, w.at[1] + half]], b?.shape ?? []], Math.max(w.height, 1.5)), interior: true,
    });
  });
}

// ---- walkways ------------------------------------------------------------------------------------------------

interface Entry { /** an opening between two parts of one room */ within?: boolean; id: string; /** "the bedroom door"; an opening without a leaf: "" (named by the room beyond) */ label: string; outer: boolean; mid: P2; along: P2; into: P2; width: number; face: number }

/** The ways into each room: its doors and the openings without a leaf, with the direction into the room. */
function entries(c: Ctx): Map<string, Entry[]> {
  const out = new Map<string, Entry[]>();
  const add = (e: Omit<Entry, 'into'>) => {
    const n: P2 = [-e.along[1], e.along[0]];
    const sides = [1, -1].map(sg => { const into: P2 = [n[0] * sg, n[1] * sg]; return { into, r: roomAt(c, [e.mid[0] + into[0] * (e.face + 0.15), e.mid[1] + into[1] * (e.face + 0.15)]) }; });
    sides.forEach(({ into, r }, k) => {
      if (!r) return;
      const beyond = sides[1 - k].r;
      const within = !e.label && beyond?.key === r.key;   // a passage inside one room: not "from the X into the X" (#560)
      const label = e.label || (within ? `the passage within the ${r.name}` : beyond ? `the opening from the ${beyond.name}` : 'the opening to the outside');
      out.set(r.key, [...(out.get(r.key) ?? []), { ...e, label, into, ...(within ? { within } : {}) }]);
    });
  };
  for (const d of c.f.doors) {
    const dx = d.free[0] - d.hinge[0], dy = d.free[1] - d.hinge[1], l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    const wi = Number(/walls\[(\d+)\]/.exec(d.src)?.[1] ?? -1), t = c.f.walls[wi] ? wallFrame(c.f.walls[wi], wi).seg.thickness : 0.12;
    add({ id: d.src, label: doorName(d.name), outer: d.outer, mid: [(d.hinge[0] + d.free[0]) / 2, (d.hinge[1] + d.free[1]) / 2], along: [dx / l, dy / l], width: l, face: t / 2 });
  }
  c.f.walls.forEach((w, wi) => {
    const fr = wallFrame(w, wi);
    w.ops.forEach((op, j) => {
      if (op.kind !== 'open' || (op.sill && op.sill > 0)) return;
      const s = openingSpan(fr, op);
      add({ id: `${c.f.id}.walls[${wi}].openings[${j}]`, label: '', outer: false, mid: pointAt(fr, (s.from + s.to) / 2), along: fr.seg.dir, width: s.width, face: fr.seg.thickness / 2 });
    });
  });
  return out;
}

/** label: what to call it in a message (a thing, the stairs); walls go unnamed */
interface Ob { id: string; item: boolean; label?: string; poly: Poly; bb: number[] }

function obstacles(c: Ctx): Ob[] {
  const rect = (r: number[]): Poly => [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
  const obs: Ob[] = c.sc.pieces.map(p => ({ id: p.wall.id, item: false, poly: p.body, bb: [] }));
  for (const b of c.sc.bodies) if (!b.covering && b.kind !== 'lamp' && b.z0 < 1.0 && b.z1 > 0.1) for (const poly of footprint(b)) obs.push({ id: b.id, item: true, label: thingName(c, b.id), poly, bb: [] });   // a U-shaped sofa's parts, not its box
  for (const k of c.f.blocks ?? []) obs.push({ id: k.src, item: false, label: k.name ? `the ${lowerFirst(k.name)}` : 'the built-in block', poly: k.points as Poly, bb: [] });
  for (const st of c.f.stairs) obs.push({ id: st.src, item: false, label: 'the stairs', poly: rect(st.rect.map(Number)), bb: [] });
  for (const w of c.f.wells ?? []) if (w.kind !== 'hatch') for (const r of w.rects)
    obs.push({ id: w.src, item: false, label: w.kind === 'void' ? 'the opening in the floor' : 'the stair opening', poly: rect(r), bb: [] });
  const R = ruleLimit(c.house, 'walkway') / 2;
  for (const o of obs) { const b = bounds(o.poly); o.bb = [b[0] - R, b[1] - R, b[2] + R, b[3] + R]; }
  return obs;
}

function walkwayFindings(c: Ctx, blocked: Map<string, Set<string>>): Finding[] {
  const out: Finding[] = [], wide = ruleLimit(c.house, 'walkway'), passage = ruleLimit(c.house, 'door-blocked'), R = wide / 2, obs = obstacles(c), ways = entries(c);
  for (const room of c.rooms) {
    const es = ways.get(room.key) ?? [];
    if (!es.length || room.g.area < SMALL_ROOM) continue;
    const [x0, y0, x1, y1] = room.g.bounds, nx = Math.max(1, Math.ceil((x1 - x0) / CELL)), ny = Math.max(1, Math.ceil((y1 - y0) / CELL));
    const near = obs.filter(o => o.bb[0] <= x1 && o.bb[2] >= x0 && o.bb[1] <= y1 && o.bb[3] >= y0);
    // -1 outside the room, -2 too close to something, else the component
    const comp = new Int32Array(nx * ny).fill(-1), by = new Map<number, Ob[]>();
    const centre = (i: number): P2 => [x0 + (i % nx + 0.5) * CELL, y0 + (Math.floor(i / nx) + 0.5) * CELL];
    for (let i = 0; i < nx * ny; i++) if (room.g.contains(centre(i))) comp[i] = 0;
    for (const o of near) {
      const i0 = Math.max(0, Math.floor((o.bb[0] - x0) / CELL)), i1 = Math.min(nx - 1, Math.floor((o.bb[2] - x0) / CELL));
      const j0 = Math.max(0, Math.floor((o.bb[1] - y0) / CELL)), j1 = Math.min(ny - 1, Math.floor((o.bb[3] - y0) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * nx + i;
        if (comp[k] === -1 || !nearPoly(x0 + (i + 0.5) * CELL, y0 + (j + 0.5) * CELL, o.poly, R)) continue;
        comp[k] = -2;
        if (o.label) by.set(k, [...(by.get(k) ?? []), o]);
      }
    }
    const sizes = [0];
    for (let i = 0; i < nx * ny; i++) {
      if (comp[i] !== 0) continue;
      const k = sizes.length, stack = [i];
      comp[i] = k; let n = 0;
      while (stack.length) {
        const j = stack.pop()!, x = j % nx;
        n++;
        for (const q of [x > 0 ? j - 1 : -1, x < nx - 1 ? j + 1 : -1, j - nx, j + nx]) if (q >= 0 && q < nx * ny && comp[q] === 0) { comp[q] = k; stack.push(q); }
      }
      sizes.push(n);
    }
    const main = sizes.indexOf(Math.max(...sizes.slice(1)));
    if (main < 1 || sizes[main] * CELL * CELL < 0.5) continue;
    const cellAt = (p: P2) => { const i = Math.floor((p[0] - x0) / CELL), j = Math.floor((p[1] - y0) / CELL); return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : j * nx + i; };
    /** the things in the cells next to the given components that are too close to walk past */
    const around = (ks: Set<number>) => {
      const ids = new Set<Ob>();
      for (let i = 0; i < nx * ny; i++) {
        if (!ks.has(comp[i])) continue;
        const x = i % nx;
        for (const q of [x > 0 ? i - 1 : -1, x < nx - 1 ? i + 1 : -1, i - nx, i + nx]) for (const id of by.get(q) ?? []) ids.add(id);
      }
      return ids;
    };
    for (const e of es) {
      // the cells just inside: the opening's width, up to the passage's depth from the wall face
      const reached = new Set<number>(), front = new Set<Ob>();
      for (let s = 0; s <= passage + 1e-9; s += CELL) for (let u = -e.width / 2; u <= e.width / 2 + 1e-9; u += CELL) {
        const p: P2 = [e.mid[0] + e.into[0] * (e.face + s) + e.along[0] * u, e.mid[1] + e.into[1] * (e.face + s) + e.along[1] * u], i = cellAt(p);
        if (i < 0) continue;
        if (comp[i] > 0) reached.add(comp[i]);
        for (const id of by.get(i) ?? []) front.add(id);
      }
      if (reached.has(main)) continue;
      const where: Poly = rotatedRect([e.mid[0] + e.into[0] * (e.face + passage / 2), e.mid[1] + e.into[1] * (e.face + passage / 2)], e.width, passage, Math.atan2(e.into[1], e.into[0]) * 180 / Math.PI - 90);
      let hit: Ob[];
      const why = (os: Ob[]) => (os.length ? `: ${list(os.map(o => o.label!))} ${os.length > 1 || os[0].label === 'the stairs' ? 'are' : 'is'} in the way` : ' (it is too narrow there)');
      let reason: string;
      if (!reached.size) {
        hit = [...front];
        reason = `Just inside ${e.label}${e.within ? '' : ` into the ${room.name}`} there is no ${cm(wide)} wide free space${why(hit)}`;
      } else {
        const a = around(reached), b = around(new Set([main]));
        hit = [...a].filter(o => b.has(o));
        if (!hit.length) hit = [...a];
        reason = `From ${e.label} there is no ${cm(wide)} wide way to the rest of the ${room.name}${why(hit)}`;
      }
      // the door finding already names the furniture standing at the door
      const known = blocked.get(e.id);
      if (known && hit.length && hit.every(o => known.has(o.id))) continue;
      const ids = hit.map(o => o.id), shapes = hit.map(o => o.poly);
      out.push(finding('walkway', e.outer ? 'high' : 'medium', wide, {
        ref: e.id, floor: c.f.id, what: room.key, ids: [e.id, ...ids], uids: ids.map(i => c.bodies.get(i)?.uid).filter((u): u is string => !!u),
        reason, box: boxOf(c, [where, ...shapes], 2), interior: true,
      }));
    }
  }
  return out;
}

// ---- placement -----------------------------------------------------------------------------------------------

function placementFindings(c: Ctx): Finding[] {
  const out: Finding[] = [];
  if (!c.rooms.length) return out;
  const inBalcony = (p: P2) => (c.f.balconies ?? []).some(b => p[0] >= b.rect[0] && p[0] <= b.rect[2] && p[1] >= b.rect[1] && p[1] <= b.rect[3]);
  for (const b of c.sc.bodies) {
    if (b.kind !== 'furniture' || b.covering) continue;
    const name = thingName(c, b.id), Name = name[0].toUpperCase() + name.slice(1);
    const home = roomAt(c, b.at);
    if (!home) {
      if (Object.hasOwn(BOATS, b.type)) continue;      // a boat belongs out of doors, in the water or beside it (#852)
      if (inBalcony(b.at) || onDeck(c.house, c.f.z, b.at)) continue;
      out.push(finding('placement', 'medium', Math.min(b.size[0], b.size[1]), {
        ref: b.id, place: b.src !== b.id ? b.src : undefined, floor: c.f.id, what: 'outside', ids: [b.id], uids: [b.uid],
        reason: `${Name} stands outside every room on the ${/floor|plan|våning/i.test(c.f.name) ? lowerFirst(c.f.name) : `${c.f.name || c.f.id} floor`}`, box: boxOf(c, [b.shape], Math.max(b.z1, 1)), interior: true,
      }));
      continue;
    }
    // sample the footprint: the share of it on the far side of a wall from its middle
    const [bx0, by0, bx1, by1] = bounds(b.shape);
    let n = 0;
    const across = new Map<string, { n: number; rooms: Set<string> }>();
    for (let x = bx0 + CELL / 2; x < bx1; x += CELL) for (let y = by0 + CELL / 2; y < by1; y += CELL) {
      const p: P2 = [x, y];
      if (!insidePoly(b.shape, p)) continue;
      n++;
      if (home.g.contains(p)) continue;
      const wall = c.sc.pieces.find(w => segCrossesPoly(w.body, b.at, p) || insidePoly(w.body, p));
      if (!wall) continue;   // an open edge between rooms: no wall to go through
      const a = across.get(wall.wall.id) ?? { n: 0, rooms: new Set<string>() };
      a.n++; a.rooms.add(roomAt(c, p)?.name ?? '');
      across.set(wall.wall.id, a);
    }
    for (const [wid, a] of across) {
      const share = a.n / Math.max(1, n);
      if (share < THROUGH || share * (b.size[0] * b.size[1]) < 0.02) continue;
      const piece = c.sc.pieces.filter(p => p.wall.id === wid), depth = Math.max(0, ...piece.map(p => penetration(b.shape, p.body) ?? 0));
      const other = [...a.rooms].filter(r => r && r !== home.name), outdoors = a.rooms.has('');
      const to = other.length ? `into the ${list(other)}` : outdoors ? 'to the outside' : 'out of the room';
      out.push(finding('placement', share >= 0.25 ? 'high' : 'medium', Math.max(depth, share * Math.min(b.size[0], b.size[1])), {
        ref: b.id, place: b.src !== b.id ? b.src : undefined, floor: c.f.id, what: wid, ids: [b.id, wid], uids: [b.uid],
        reason: `${Name} in the ${home.name} goes through the wall ${to}: ${Math.round(share * 100)}% of it is on the other side`,
        box: boxOf(c, [b.shape], Math.max(b.z1, 1)), interior: true,
      }));
    }
  }
  return out;
}

/** Every layout defect on every floor. */
export function layoutFindings(house: House, opts: BodyOptions & { detail?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  for (const f of house.floors) {
    const sc = floorScene(f, { models: house.models, ...opts, passageDepth: ruleLimit(house, 'door-blocked') });
    const rooms: Room[] = [];
    for (const r of f.rooms) try { rooms.push({ key: r.key, name: r.name || r.key, g: roomGeometry(r) }); } catch { /* an invalid outline */ }
    const c: Ctx = { detail: opts.detail, house, f, sc, rooms, items: new Map([...f.furniture, ...f.devices, ...f.lamps].map(i => [i.uid, i])), bodies: new Map(sc.bodies.map(b => [b.id, b])) };
    const d = doorFindings(c);
    out.push(...d.out, ...windowFindings(c), ...walkwayFindings(c, d.blocked), ...placementFindings(c));
  }
  return byRules(house, out);
}
