// Missing surfaces (H10, #269):
//  - a room without a floor (`floor: null`) or with nothing over it: neither the floor above's slab, a roof, nor a deck,
//    terrace or balcony above it (a carport under the ground floor's deck, #524);
//  - a stretch of a room's edge with no wall on it and no room beyond (a hole in the envelope; an opening is part
//    of its wall, so a door or window never counts; a floor opening beside it is an open side too), and the near-misses where two walls almost meet.
import { areaText, lenText } from '../display-units.ts';
import type { Floor, House, P2, Rect } from '../spec.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import { analyzeWalls, wallSegment, nearestOnSeg } from '../../geom/wall-graph.ts';
import { baseSlabRects } from '../../geom/base-slab.ts';
import { stackOf } from '../outbuild.ts';
import { levels, shapeOf } from '../../geom/site-features.ts';
import { inside, type P } from '../../geom/site-shape.ts';
import { roofFloor } from '../../geom/site.ts';
import { finding } from './items.ts';
import type { Finding, InspectSeverity } from './types.ts';

const STEP = 0.25;
/** A room edge this close to a wall's centre line, beyond half its thickness, lies on it. */
const ON_WALL = 0.06;
/** Uncovered runs shorter than this are drawing slack. */
const MIN_GAP = 0.2;
/** Uncovered area under nothing smaller than this is ignored. */
const MIN_AREA = 0.5;

const inRect = (p: P2, r: number[], g = 1e-6) => p[0] >= r[0] - g && p[0] <= r[2] + g && p[1] >= r[1] - g && p[1] <= r[3] + g;

function outline(room: Floor['rooms'][number]): P2[] {
  if (room.points?.length) return room.points;
  if (room.rects.length === 1) { const [x0, y0, x1, y1] = room.rects[0]; return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }
  return [];   // several rects: their union's edges are found per rect below
}

/** Each rect's own edges; the seams shared with the room's other rects are skipped sample by sample below. */
function edges(room: Floor['rooms'][number]): [P2, P2][] {
  const o = outline(room);
  if (o.length) return o.map((p, i) => [p, o[(i + 1) % o.length]]);
  const out: [P2, P2][] = [];
  for (const r of room.rects) {
    const [x0, y0, x1, y1] = r;
    out.push([[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]);
  }
  return out;
}

/** The roofs' covered rects in plan: a roof's own rect, else its floor's outer walls; with the overhang. */
function roofRects(house: House): Rect[] {
  return house.site.roofs.map(r => {
    let rect = r.rect ?? null;
    if (!rect) {
      const f = roofFloor(r, house);
      const ws = f?.walls.filter(w => w.outer) ?? [];
      if (!ws.length) return null;
      rect = [Math.min(...ws.map(w => w.rect[0])), Math.min(...ws.map(w => w.rect[1])), Math.max(...ws.map(w => w.rect[2])), Math.max(...ws.map(w => w.rect[3]))];
    }
    const o = r.overhang ?? 0;
    return [rect[0] - o, rect[1] - o, rect[2] + o, rect[3] + o] as Rect;
  }).filter((r): r is Rect => !!r);
}

export function surfaceFindings(house: House): Finding[] {
  const out: Finding[] = [];
  const roofs = roofRects(house);
  for (const f of house.floors) {
    const segs = f.walls.map((w, i) => wallSegment(w, i));
    const wellRects = (f.wells ?? []).flatMap(w => w.rects as number[][]);
    const geoms = f.rooms.map(r => { try { return roomGeometry(r); } catch { return null; } });
    const above = stackOf(house.floors, f).filter(o => o.z > f.z + 0.5).sort((a, b) => a.z - b.z)[0];
    const slab = above ? [...baseSlabRects({ walls: above.walls, rooms: above.rooms, wells: [] }), ...(above.wells ?? []).flatMap(w => w.rects)] : [];
    // decks, terraces and balconies whose top is above this floor: a roof over what is under them (#524)
    const decks: P[][] = [
      // the floor above's rooms (their floors; not one with floor: null) and outer walls: a slab over this floor
      ...(above ? [...above.rooms.filter(r => r.floor !== null).flatMap(r => (r.points?.length ? [r.points as P[]] : r.rects.map(([a, c, d, e]) => [[a, c], [d, c], [d, e], [a, e]] as P[]))),
                   ...above.walls.filter(w => w.outer).map(w => { const [a, c, d, e] = w.rect; return [[a, c], [d, c], [d, e], [a, e]] as P[]; })] : []),
      ...(house.site.features ?? []).filter(x => (x.type === 'deck' || x.type === 'terrace') && levels(x, house).top > f.z + 0.5).map(x => shapeOf(x)),
      ...stackOf(house.floors, f).filter(o => o.z > f.z + 0.5).flatMap(o => (o.balconies ?? []).map(b => { const [a, c, d, e] = b.rect; return [[a, c], [d, c], [d, e], [a, e]] as P[]; })),
    ].filter(q => q.length >= 3);
    f.rooms.forEach((room, ri) => {
      const g = geoms[ri];
      if (!g) return;
      const ref = `${f.id}/${room.key}`, name = room.name || room.key, [x0, y0, x1, y1] = g.bounds;
      const roomBox = [x0, y0, f.z, x1, y1, f.z + f.height] as [number, number, number, number, number, number];
      if (room.floor === null) out.push(finding('surfaces', 'medium', Math.sqrt(g.area), { ref, place: room.src, floor: f.id, ids: [ref, room.key], what: 'floor',
        reason: `${name} has no floor surface (floor: null)`, box: roomBox, interior: true }));
      // over it: the floor above's slab (and its stair openings), else a roof
      let open = 0;
      for (let x = x0 + STEP / 2; x < x1; x += STEP) for (let y = y0 + STEP / 2; y < y1; y += STEP) {
        const p: P2 = [x, y];
        if (!g.contains(p) || slab.some(r => inRect(p, r)) || roofs.some(r => inRect(p, r)) || decks.some(q => inside(p, q))) continue;
        open += STEP * STEP;
      }
      if (open >= MIN_AREA && f.above !== 'closed') {   // `above: closed`: a neighbour's slab lies over it (#629)
        const severity: InspectSeverity = open >= g.area * 0.5 ? 'high' : 'medium';
        out.push(finding('surfaces', severity, Math.sqrt(open), { ref, place: room.src, floor: f.id, ids: [ref, room.key], what: 'ceiling',
          reason: `${name} is open to the sky over ${areaText(open, 1)} (no floor, roof, deck or balcony above)`, box: roomBox, interior: false }));
      }
      // its edges: each stretch on a wall, or open to another room
      for (const [a, b] of edges(room)) {
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (len < 1e-6) continue;
        const n = Math.max(1, Math.ceil(len / STEP)), dir: P2 = [(b[0] - a[0]) / len, (b[1] - a[1]) / len], nrm: P2 = [dir[1], -dir[0]];
        let run = 0, start = 0, best: { len: number; from: number } | null = null;
        const flush = (i: number) => { const l = run * len / n; if (l >= MIN_GAP && (!best || l > best.len)) best = { len: l, from: start }; run = 0; void i; };
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) / n, p: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          const walled = segs.some(s => nearestOnSeg(s, p).d <= s.thickness / 2 + ON_WALL);
          // a floor opening (void, hatch, stairwell) is a room's open side too: it has its balustrade or none by choice (#515)
          const beyond = [1, -1].some(k => { const q: P2 = [p[0] + nrm[0] * 0.15 * k, p[1] + nrm[1] * 0.15 * k]; return geoms.some((o, j) => j !== ri && o?.contains(q)) || wellRects.some(r => inRect(q, r)); });
          // a seam between the room's own rects: its own floor lies on both sides
          const seam = !outline(room).length && [1, -1].every(k => g.contains([p[0] + nrm[0] * 0.15 * k, p[1] + nrm[1] * 0.15 * k]));
          if (walled || beyond || seam) { flush(i); continue; }
          if (!run) start = t;
          run++;
        }
        flush(n);
        if (best) {
          const { len: l, from } = best as { len: number; from: number };
          const p0: P2 = [a[0] + (b[0] - a[0]) * from, a[1] + (b[1] - a[1]) * from], p1: P2 = [p0[0] + dir[0] * l, p0[1] + dir[1] * l];
          out.push(finding('surfaces', l >= 0.6 ? 'high' : 'medium', l, { ref, place: room.src, floor: f.id, ids: [ref, room.key], what: `edge@${p0.map(v => v.toFixed(2)).join(',')}`,
            reason: `${name}'s edge has no wall for ${lenText(l, 2)} from (${p0.map(v => v.toFixed(2)).join(', ')}) and no room beyond`,
            box: [Math.min(p0[0], p1[0]), Math.min(p0[1], p1[1]), f.z, Math.max(p0[0], p1[0]), Math.max(p0[1], p1[1]), f.z + f.height], interior: false, from: nrm }));
        }
      }
    });
    // walls that nearly meet: a slit in the wall
    for (const d of analyzeWalls(f.walls).diagnostics) {
      if (d.code !== 'near-miss') continue;
      const at = d.at ?? segs[d.walls[0].index].a;
      out.push(finding('surfaces', 'medium', 0.05, { ref: d.walls[0].id, floor: f.id, ids: d.walls.map(w => w.id), what: 'near-miss',
        reason: d.message, box: [at[0] - 0.3, at[1] - 0.3, f.z, at[0] + 0.3, at[1] + 0.3, f.z + f.height], interior: false }));
    }
  }
  return out;
}
