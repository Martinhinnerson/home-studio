// What follows a floor's ceiling height (#775). A wall is as high as its floor unless it writes its own `top`.
// A `top` equal to the old ceiling (an import or another tool wrote it out) follows the new one; a lower or
// higher one was meant and stays, and so does one marked confirmed. No floor is moved without being asked:
// `floorLevelGap` says when the ceiling no longer meets the floor above, and which floors would mend it.
import type { HouseDocument } from '../document.ts';
import type { House } from '../spec.ts';
import { DEFAULTS } from '../normalize.ts';
import { marksOf } from '../certainty-format.ts';
import { baseLevel, floorOver, SLAB_MAX, stackOf } from '../outbuild.ts';
import { isRoofLevel } from '../roof-level.ts';
import { wallPlace } from '../human.ts';
import { FLOOR_STRUCTURE } from '../../geom/stair-layout.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const SAME = 0.0015;
export interface OwnWall { floor: string; wall: number; src: string; side?: string; where: string; top: number }
/** A floor and the one over it: their levels, and the metres between this ceiling and that floor. */
export interface Level { z: number; height: number; next: number; gap: number }

export function levelOf(doc: HouseDocument, floorId: string): Level | null {
  try {
    const house = doc.house({ dir: '.' }), f = house.floors.find((x) => x.id === floorId), next = f && floorOver(house.floors, f);
    return f && next ? { z: f.z, height: f.height, next: next.z, gap: r3(next.z - f.z - f.height) } : null;
  } catch { return null; }
}
/** A floor structure's worth of gap: nothing to report, and worth keeping when floors are moved. */
export const isStructure = (gap: number) => gap >= -0.005 && gap <= SLAB_MAX + 1e-9;

export interface CeilingWalls {
  /** the changed ceilings; `before`: how the floor over one stood to it until now (null: none over it) */
  floors: { floor: string; was: number; now: number; before: Level | null }[];
  followed: OwnWall[];       // their own height was the old ceiling: now the new one
  kept: OwnWall[];           // deliberately another height
  confirmed: OwnWall[];      // at the old ceiling, but measured: left as they are
}

const ceilingOf = (raw: any, f: any): number =>
  typeof f?.height === 'number' ? f.height : typeof raw?.defaults?.height === 'number' ? raw.defaults.height : DEFAULTS.height;

function isConfirmed(value: any, kind: 'wall' | 'floor', q: string): boolean {
  try { return marksOf(value, kind, kind).confirmed.has(q); } catch { return false; }
}

/** Call before changing ceilings (a floor's height, or the house's default); call what it returns afterwards. It
 *  moves the walls that follow and says which did, or null when no ceiling changed where a wall has its own `top`
 *  or at all. */
export function watchCeilings(doc: HouseDocument): () => CeilingWalls | null {
  const snap = () => ((doc.raw().floors ?? []) as any[]).filter((f) => f && !isRoofLevel(f)).map((f) => ({
    id: String(f.id), height: ceilingOf(doc.raw(), f),
    tops: ((f.walls ?? []) as any[]).map((w) => (typeof w?.top === 'number' ? w.top as number : null)),
  }));
  const before = snap(), untouched = doc.clone();
  return () => {
    const out: CeilingWalls = { floors: [], followed: [], kept: [], confirmed: [] };
    for (const was of before) {
      const raw = doc.raw();
      const fi = (raw.floors as any[]).findIndex((f) => String(f?.id) === was.id);
      if (fi < 0) continue;
      const now = ceilingOf(raw, raw.floors[fi]);
      if (Math.abs(now - was.height) < SAME) continue;
      out.floors.push({ floor: was.id, was: r3(was.height), now: r3(now), before: levelOf(untouched, was.id) });
      was.tops.forEach((top, wi) => {
        const wall = (doc.raw().floors as any[])[fi].walls?.[wi];
        if (top === null || !wall) return;
        const at = wallPlace(doc.raw(), fi, wi);
        const own = (h: number): OwnWall => ({ floor: was.id, wall: wi, src: `${was.id}.walls[${wi}]`, ...(at.side ? { side: at.side } : {}), where: at.ref, top: r3(h) });
        if (Math.abs(top - was.height) >= SAME) out.kept.push(own(top));
        else if (isConfirmed(wall, 'wall', 'height')) out.confirmed.push(own(top));
        else {
          if (Math.abs((wall.top ?? NaN) - now) >= SAME) doc.set(['floors', fi, 'walls', wi, 'top'], r3(now));
          out.followed.push(own(now));
        }
      });
    }
    return out.floors.length ? out : null;
  };
}

export interface LevelGap {
  floor: string;
  next: { floor: string; name: string };
  /** metres between this ceiling and the next floor's level: negative when the ceiling reaches above it */
  gap: number;
  /** the floor that moves to mend it: `next`, or this floor itself when it is a cellar */
  subject: { floor: string; name: string };
  /** every floor that moves, bottom up: the subject and those over it, or for a cellar those under it */
  moves: string[];
  /** how far they move (up is positive) */
  by: number;
  /** the gap the move leaves between the ceiling and the floor above */
  leaves: number;
  commands: { op: 'floor.set'; floor: string; z: number }[];
  /** floors among them whose level is marked confirmed: they cannot be moved */
  confirmed: string[];
}

/** Null when the next floor of the same building sits on this one's ceiling, with at most a floor structure
 *  between, or when there is none over it. Floors that stand beside each other (split levels) are left alone.
 *  A building's base floor stays where it is: under it this floor and the cellars below move, over it the next
 *  floor and those above. The move leaves `keep`, the gap there was before the ceiling changed, when that was a
 *  floor structure (0 for a house drawn flush); else FLOOR_STRUCTURE, what a default stair climbs past. */
export function floorLevelGap(raw: any, house: House, floorId: string, keep?: number): LevelGap | null {
  const f = house.floors.find((x) => x.id === floorId);
  if (!f) return null;
  const stack = stackOf(house.floors, f), next = floorOver(house.floors, f);
  if (!next) return null;
  const gap = r3(next.z - f.z - f.height);
  if (isStructure(gap)) return null;
  const leaves = keep !== undefined && isStructure(keep) ? r3(Math.max(0, keep)) : FLOOR_STRUCTURE;
  const cellar = f.z < baseLevel(house.floors, f, house.site.grade) - SAME;
  const move = stack.filter((o) => (cellar ? o.z <= f.z + SAME : o.z >= next.z - SAME)).sort((a, b) => a.z - b.z);
  const subject = cellar ? f : next, by = r3(cellar ? gap - leaves : leaves - gap);
  const entry = (id: string) => (raw.floors as any[]).find((x) => String(x?.id) === id);
  return {
    floor: floorId, next: { floor: next.id, name: next.name }, gap,
    subject: { floor: subject.id, name: subject.name }, moves: move.map((o) => o.id), by, leaves,
    commands: move.map((o) => ({ op: 'floor.set' as const, floor: o.id, z: r3(o.z + by) })),
    confirmed: move.filter((o) => isConfirmed(entry(o.id), 'floor', 'z')).map((o) => o.id),
  };
}

/** floorLevelGap on a document that may not build (then there is nothing to say). */
export function levelGapOf(doc: HouseDocument, floorId: string, keep?: number): LevelGap | null {
  try { return floorLevelGap(doc.raw(), doc.house({ dir: '.' }), floorId, keep); } catch { return null; }
}
