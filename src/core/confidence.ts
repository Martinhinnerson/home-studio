// How much of a house is checked (#317): per floor and overall, the share of wall lengths, wall heights and opening
// sizes that are confirmed or measured, and the most uncertain geometry. Every percentage comes with the sentence that
// names its denominator. Pure: reads the raw house.
import { lenRaw } from './display-units.ts';
import { roomInside } from '../geom/room-inside.ts';
import { normalize } from './normalize.ts';
import { isVerified, provenanceOf, SOURCED_KINDS, type ProvenanceKind } from './provenance.ts';
import { roomGeometry } from '../geom/room-geometry.ts';

type P2 = [number, number];
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Walls at most this long are ignored: stubs, jambs and returns are not worth a measurement. */
export const MIN_WALL_LENGTH = 0.3;

export interface Metric {
  id: 'wall-length' | 'wall-height' | 'opening-width' | 'opening-height';
  label: string;
  total: number;
  verified: number;        // confirmed + measured
  sourced: number;         // imported, specified or live: has a source, not checked on site
  estimated: number;
  byKind: Partial<Record<ProvenanceKind, number>>;
  percent: number | null;  // verified / total, whole percent; null when total is 0
  denominator: string;     // "12 of 30 wall lengths (every wall ... > 0.3 m)"
}
export interface UncertainWall { id: string; floor: string; length: number; height: number; lengthKind: ProvenanceKind; heightKind: ProvenanceKind }
export interface UncertainRoom {
  id: string; floor: string; name?: string; area: number; areaKind: ProvenanceKind;
  edges: number; uncertainEdges: number;   // boundary edges (> 0.3 m), and those along a wall whose length is not verified or with no wall
  uncertainLength: number;                 // metres of boundary that depend on such walls
  why: string;
}
export interface FloorConfidence { floor: string; metrics: Metric[]; walls: UncertainWall[]; rooms: UncertainRoom[] }
export interface Confidence { version: 1; overall: Metric[]; floors: FloorConfidence[]; legend: string }

const LEGEND = 'verified = confirmed (the owner checked it) or measured; sourced = imported, specified or live (has a source, not checked on site); estimated = hand-drawn or guessed. Calculated values (areas) are not counted.';

const WALLS = `counting outer and inner walls with length > ${lenRaw(MIN_WALL_LENGTH)}`;
const META: Record<Metric['id'], { label: string; counting: string }> = {
  'wall-length': { label: 'wall lengths', counting: WALLS },
  'wall-height': { label: 'wall heights', counting: `${WALLS}; a wall without its own top takes its floor's height` },
  'opening-width': { label: 'opening widths', counting: 'counting every door, window and open passage' },
  'opening-height': { label: 'opening heights', counting: 'counting every door, window and open passage' },
};
const IDS = Object.keys(META) as Metric['id'][];

class Tally {
  total = 0; byKind: Partial<Record<ProvenanceKind, number>> = {};
  add(k: ProvenanceKind) { this.total++; this.byKind[k] = (this.byKind[k] ?? 0) + 1; }
  merge(o: Tally) { this.total += o.total; for (const [k, n] of Object.entries(o.byKind)) this.byKind[k as ProvenanceKind] = (this.byKind[k as ProvenanceKind] ?? 0) + n!; }
}
function metric(id: Metric['id'], t: Tally, scope: string): Metric {
  const verified = (Object.entries(t.byKind) as [ProvenanceKind, number][]).filter(([k]) => isVerified(k)).reduce((s, [, n]) => s + n, 0);
  const sourced = (Object.entries(t.byKind) as [ProvenanceKind, number][]).filter(([k]) => SOURCED_KINDS.includes(k)).reduce((s, [, n]) => s + n, 0);
  const estimated = t.total - verified - sourced;
  return {
    id, label: META[id].label, total: t.total, verified, sourced, estimated, byKind: t.byKind,
    percent: t.total ? Math.round((verified / t.total) * 100) : null,
    denominator: `${verified} of ${t.total} ${META[id].label}${scope ? ` ${scope}` : ''} are confirmed or measured (${META[id].counting})`,
  };
}

const wallEnds = (w: any): [P2, P2] | null => {
  try { return Array.isArray(w) ? [[+w[0], +w[1]], [+w[2], +w[3]]] : [[+w.from[0], +w.from[1]], [+w.to[0], +w.to[1]]]; } catch { return null; }
};

/** Distance and overlap of a wall with a room edge, both parallel within ~3°: is the wall along the edge? */
function along(a: P2, b: P2, w: [P2, P2]): boolean {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
  if (len < 1e-9) return false;
  const ux = dx / len, uy = dy / len;
  const d = (p: P2) => Math.abs((p[0] - a[0]) * uy - (p[1] - a[1]) * ux);
  const t = (p: P2) => (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
  if (d(w[0]) > 0.25 || d(w[1]) > 0.25) return false;
  const lo = Math.max(0, Math.min(t(w[0]), t(w[1]))), hi = Math.min(len, Math.max(t(w[0]), t(w[1])));
  return hi - lo > 0.3 * Math.min(1, len);
}

function roomEdges(room: any): [P2, P2][] {
  if (Array.isArray(room.points) && room.points.length >= 3) {
    const p = room.points as P2[];
    return p.map((q, i) => [q, p[(i + 1) % p.length]] as [P2, P2]);
  }
  const rects: number[][] = Array.isArray(room.rects) ? room.rects : [];
  const inside = (x: number, y: number, skip: number[]) => rects.some((r) => r !== skip && x > r[0] + 1e-6 && x < r[2] - 1e-6 && y > r[1] + 1e-6 && y < r[3] - 1e-6);
  const out: [P2, P2][] = [];
  for (const r of rects) {
    const es: [P2, P2][] = [[[r[0], r[1]], [r[2], r[1]]], [[r[2], r[1]], [r[2], r[3]]], [[r[2], r[3]], [r[0], r[3]]], [[r[0], r[3]], [r[0], r[1]]]];
    for (const e of es) if (!inside((e[0][0] + e[1][0]) / 2, (e[0][1] + e[1][1]) / 2, r)) out.push(e);
  }
  return out;
}

export function confidenceReport(raw: any, opts: { floor?: string } = {}): Confidence {
  let house: ReturnType<typeof normalize> | null = null;
  try { house = normalize(raw); } catch { /* a draft that does not load: the outlines' own areas */ }
  const floors: FloorConfidence[] = [];
  const total = new Map<Metric['id'], Tally>(IDS.map((i) => [i, new Tally()]));
  for (const f of Array.isArray(raw.floors) ? raw.floors : []) {
    if (!isObj(f) || (opts.floor !== undefined && String(f.id) !== opts.floor)) continue;
    const fid = String(f.id);
    const tallies = new Map<Metric['id'], Tally>(IDS.map((i) => [i, new Tally()]));
    const floorH = provenanceOf(f, 'floor', 'height').kind;
    const walls: UncertainWall[] = [];
    const lengthKinds: { ends: [P2, P2]; kind: ProvenanceKind }[] = [];
    const defaultH = typeof f.height === 'number' ? f.height : 2.5;
    (Array.isArray(f.walls) ? f.walls : []).forEach((w: any, wi: number) => {
      const ends = wallEnds(w);
      if (!ends) return;
      const length = Math.hypot(ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]);
      if (length > MIN_WALL_LENGTH) {
        const lk = provenanceOf(w, 'wall', 'length').kind;
        let hk = provenanceOf(w, 'wall', 'height').kind;
        const ownTop = isObj(w) && (w.top !== undefined || w.height !== undefined);
        if (!ownTop && !isVerified(hk) && !SOURCED_KINDS.includes(hk)) hk = floorH;
        tallies.get('wall-length')!.add(lk); tallies.get('wall-height')!.add(hk);
        lengthKinds.push({ ends, kind: lk });
        const id = isObj(w) && typeof w.id === 'string' && w.id ? w.id : `${fid}.walls[${wi}]`;
        if (!isVerified(lk) || !isVerified(hk)) walls.push({ id, floor: fid, length: r2(length), height: r2(isObj(w) && typeof (w.height ?? w.top) === 'number' ? w.height ?? w.top : defaultH), lengthKind: lk, heightKind: hk });
      } else lengthKinds.push({ ends, kind: 'estimated' });
      for (const o of isObj(w) && Array.isArray(w.openings) ? w.openings : []) {
        tallies.get('opening-width')!.add(provenanceOf(o, 'opening', 'width').kind);
        tallies.get('opening-height')!.add(provenanceOf(o, 'opening', 'height').kind);
      }
    });
    walls.sort((a, b) => b.length - a.length);
    const rooms: UncertainRoom[] = [];
    (Array.isArray(f.rooms) ? f.rooms : []).forEach((r: any, ri: number) => {
      if (!isObj(r)) return;
      const edges = roomEdges(r).filter(([a, b]) => Math.hypot(b[0] - a[0], b[1] - a[1]) > MIN_WALL_LENGTH);
      let area = 0;
      try {
        const shape = { rects: Array.isArray(r.rects) ? r.rects : undefined, points: Array.isArray(r.points) ? r.points : undefined } as any;
        const built = house?.floors.find((x) => x.id === fid);
        area = built ? roomInside(built, shape).area : roomGeometry(shape).area;
      } catch { return; }
      const areaKind = provenanceOf(r, 'room', 'area').kind;
      let uncertainEdges = 0, uncertainLength = 0, noWall = 0;
      for (const [a, b] of edges) {
        const hits = lengthKinds.filter((k) => along(a, b, k.ends));
        if (!hits.length) { noWall++; uncertainEdges++; uncertainLength += Math.hypot(b[0] - a[0], b[1] - a[1]); }
        else if (hits.some((k) => !isVerified(k.kind))) { uncertainEdges++; uncertainLength += Math.hypot(b[0] - a[0], b[1] - a[1]); }
      }
      if (isVerified(areaKind) || !uncertainEdges) return;
      const id = typeof r.id === 'string' && r.id ? r.id : r.key !== undefined ? `${fid}/${r.key}` : `${fid}.rooms[${ri}]`;
      rooms.push({
        id, floor: fid, ...(typeof r.name === 'string' ? { name: r.name } : {}), area: r2(area), areaKind, edges: edges.length, uncertainEdges, uncertainLength: r1(uncertainLength),
        why: `${uncertainEdges} of ${edges.length} boundary edges (${r1(uncertainLength)} m) run along walls whose length is not confirmed or measured${noWall ? `, ${noWall} with no wall at all` : ''}`,
      });
    });
    rooms.sort((a, b) => b.uncertainLength - a.uncertainLength);
    const scope = `on ${fid}`;
    floors.push({ floor: fid, metrics: IDS.map((i) => metric(i, tallies.get(i)!, scope)), walls, rooms });
    for (const i of IDS) total.get(i)!.merge(tallies.get(i)!);
  }
  return { version: 1, overall: IDS.map((i) => metric(i, total.get(i)!, floors.length === 1 ? `on ${floors[0].floor}` : 'on all floors')), floors, legend: LEGEND };
}
