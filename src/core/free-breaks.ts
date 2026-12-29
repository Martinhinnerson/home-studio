// What free editing (#914) lets an edit leave behind, for the house check (rule-check.ts): a door or window that runs
// off its wall, into another wall or has too little wall beside it, two walls whose corner an edit pulled apart, two rooms
// in the same place, a constraint that does not hold.
// The editor and `edit` make such edits unless asked to refuse them (HouseDocument.free); these say what they left.
// Pure: a document in, lists out.
import type { HouseDocument } from './document.ts';
import { floorIssues, openingSrc, wallSrc, widthOf } from './edit-ops.ts';
import { DEFAULT_LIMITS, FLUSH, shortLenText, solidSpans } from '../geom/openings.ts';
import { lenText } from './display-units.ts';
import { listConstraints } from './constraints.ts';
import type { House, P2 } from './spec.ts';
import { analyzeWalls } from '../geom/wall-graph.ts';
import { overlapArea, penetration } from '../geom/clearance.ts';
import { convexPieces } from '../geom/roof-faces.ts';

export interface HostIssue { floor: string; wall: string; opening: string; kind: string; code: 'outside-host' | 'blocked'; message: string }

/** The doors and windows of the file that run off their wall's ends or into another wall. The house builds each where
 *  it fits nearest (normalize), so only the file's own places tell. */
export function openingHostIssues(doc: HouseDocument): HostIssue[] {
  const raw = doc.raw(), out: HostIssue[] = [];
  let house: House;
  try { house = doc.house(); } catch { return out; }
  house.floors.forEach((f, fi) => {
    const g = analyzeWalls(f.walls);
    for (const [k, codes] of floorIssues(house, raw, fi)) {
      const [wi, j] = k.split(':').map(Number) as [number, number];
      const o = raw.floors[fi].walls[wi]?.openings?.[j];
      for (const code of ['outside-host', 'blocked'] as const) {
        const message = codes.get(code);
        if (!message || (code === 'blocked' && !deepIn(f.walls, wi, g, +o?.offset, widthOf(raw, fi, o)))) continue;
        out.push({ floor: f.id, wall: wallSrc(raw, { fi, wi }), opening: openingSrc(raw, { fi, wi, j }), kind: String(o?.type ?? 'window'), code, message });
        break;
      }
    }
  });
  return out;
}

/** A door or window flush with a wall's face, or a centimetre or two into it, is drawn so on purpose: not a break. */
const IN_WALL = 0.02;
function deepIn(walls: House['floors'][number]['walls'], wi: number, g: ReturnType<typeof analyzeWalls>, off: number, width: number): boolean {
  if (!Number.isFinite(off) || !Number.isFinite(width)) return true;
  return solidSpans(walls, wi, g).some((s) => Math.min(s.to, off + width) - Math.max(s.from, off) > IN_WALL);
}

export interface ClearanceIssue { floor: string; wall: string; opening: string; kind: string;
  /** the opening it stands too close to; none: too close to another wall or to its own wall's end */
  other?: string; message: string }

/** The doors and windows of the file with less wall than is needed to another wall, their wall's ends or the next door
 *  or window (#938). Two openings too close are listed once, as a pair; two that touch, with no sliver of wall between
 *  them (a door and its side light), are drawn so on purpose, as one flush against a joining wall is, and not listed. */
export function openingClearanceIssues(doc: HouseDocument): ClearanceIssue[] {
  const raw = doc.raw(), out: ClearanceIssue[] = [], jamb = DEFAULT_LIMITS.jamb;
  let house: House;
  try { house = doc.house(); } catch { return out; }
  house.floors.forEach((f, fi) => {
    const issues = floorIssues(house, raw, fi);
    for (const [k, codes] of issues) {
      const [wi, j] = k.split(':').map(Number) as [number, number];
      const ops = raw.floors[fi].walls[wi]?.openings ?? [], o = ops[j];
      const at = { floor: f.id, wall: wallSrc(raw, { fi, wi }), opening: openingSrc(raw, { fi, wi, j }), kind: String(o?.type ?? 'window') };
      const end = codes.get('end-clearance');
      if (end) out.push({ ...at, message: end });
      if (!codes.has('neighbour-clearance')) continue;
      for (let i = 0; i < j; i++) {
        if (!issues.get(`${wi}:${i}`)?.has('neighbour-clearance')) continue;
        const a = +ops[i].offset, b = +o.offset, gap = Math.max(a - b - widthOf(raw, fi, o), b - a - widthOf(raw, fi, ops[i]));
        if (!(gap >= FLUSH && gap < jamb - 1e-6)) continue;
        const other = openingSrc(raw, { fi, wi, j: i });
        out.push({ ...at, other, message: `only ${shortLenText(gap)} of wall between it and ${other}, need ${lenText(jamb, 2)}` });
      }
    }
  });
  return out;
}

export interface OpenJoint { floor: string; a: string; b: string; at: P2; gap: number }

/** Corners an edit pulled apart: a free end of one wall that lies on the line of another wall with a free end, past
 *  that wall's ends, as when a wall is moved past the end of a neighbour and their joint opens (the neighbour stays,
 *  edit-ops moveWalls). Loose ends in line by chance further off than the longer wall is long are left alone. */
export function openJoints(house: House): OpenJoint[] {
  const out: OpenJoint[] = [];
  for (const f of house.floors) {
    if (f.walls.length < 2) continue;
    const g = analyzeWalls(f.walls), seen = new Set<string>();
    const loose = (i: number) => g.ends[i]!.some((e) => e.kind === 'free');
    const free = g.ends.flatMap((pair, i) => pair.filter((e) => e.kind === 'free' && g.segments[i]!.length > 0.01).map((e) => ({ i, at: e.at as P2 })));
    for (const e of free) g.segments.forEach((s, k) => {
      const d = g.segments[e.i]!;
      if (k === e.i || s.length <= 0.01 || !loose(k) || s.angled || d.angled || Math.abs(s.dir[0] * d.dir[1] - s.dir[1] * d.dir[0]) < 0.1) return;
      const rel: P2 = [e.at[0] - s.a[0], e.at[1] - s.a[1]];
      if (Math.abs(rel[0] * s.dir[1] - rel[1] * s.dir[0]) > 0.01) return;                 // not on the other's line
      const u = rel[0] * s.dir[0] + rel[1] * s.dir[1], gap = u < 0 ? -u : u - s.length;
      if (gap < 0.01 || gap > Math.max(s.length, d.length)) return;                     // on it, or far off
      const key = `${e.i}|${k}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ floor: f.id, a: f.walls[e.i]!.src, b: f.walls[k]!.src, at: [Math.round(e.at[0] * 1e3) / 1e3, Math.round(e.at[1] * 1e3) / 1e3], gap: Math.round(gap * 1e3) / 1e3 });
    });
  }
  return out;
}

export interface RoomOverlap { floor: string; a: string; b: string; names: [string, string]; ids: [string, string]; area: number; box: [number, number, number, number] }

/** Two rooms may share a wall's thickness; from this deep (m) and this large (m²) they are in the same place. */
const ROOM_DEEP = 0.3, ROOM_SHARED = 0.1;
/** Rooms of a floor that lie over each other, as when a wall is moved over the whole room beside it: that one stays as
 *  it is (followRooms) and the other grows over it. */
export function roomOverlaps(house: House): RoomOverlap[] {
  const out: RoomOverlap[] = [];
  for (const f of house.floors) {
    if (f.rooms.length < 2) continue;
    const rooms = f.rooms.map((r) => {
      const box = r.rects.reduce((b, q) => [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] as [number, number, number, number], [Infinity, Infinity, -Infinity, -Infinity] as [number, number, number, number]);
      let made: P2[][] | null = null;
      return { r, box, pieces: () => (made ??= r.points ? convexPieces(r.points) as P2[][] : r.rects.map(([a, b, c, d]): P2[] => [[a, b], [c, b], [c, d], [a, d]])) };
    });
    rooms.forEach((a, i) => rooms.slice(i + 1).forEach((b) => {
      const box: [number, number, number, number] = [Math.max(a.box[0], b.box[0]), Math.max(a.box[1], b.box[1]), Math.min(a.box[2], b.box[2]), Math.min(a.box[3], b.box[3])];
      if (box[2] - box[0] < ROOM_DEEP || box[3] - box[1] < ROOM_DEEP) return;             // side by side, as nearly all are
      let area = 0;
      for (const p of a.pieces()) for (const q of b.pieces()) if ((penetration(p, q) ?? 0) >= ROOM_DEEP) area += overlapArea(p, q);
      if (area < ROOM_SHARED) return;
      out.push({ floor: f.id, a: a.r.src, b: b.r.src, names: [a.r.name, b.r.name], ids: [`${f.id}/${a.r.key}`, `${f.id}/${b.r.key}`], area: Math.round(area * 100) / 100, box });
    }));
  }
  return out;
}

export interface UnmetConstraint { id: string; text: string; message: string; off?: number }

/** The constraints of the file that do not hold now, or cannot be read; a room's wanted area is a wish, never held. */
export function unmetConstraints(doc: HouseDocument): UnmetConstraint[] {
  let rows: ReturnType<typeof listConstraints>['constraints'];
  try { rows = listConstraints(doc).constraints; } catch { return []; }
  return rows.flatMap((r) => {
    if (r.kind === 'area' || (r.holds && !r.problems)) return [];
    const message = r.problems?.length ? r.problems.join('; ') : `constraint ${r.id} (${r.text}) does not hold${r.off !== undefined ? `: it is ${Math.abs(r.off)} ${r.kind === 'offset' ? 'm off in height' : 'm off'}` : ''}`;
    return [{ id: String(r.id), text: r.text, message, ...(r.off !== undefined ? { off: r.off } : {}) }];
  });
}
