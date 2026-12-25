// Checks for doors with two leaves and doors that slide (#357): a pocket door needs wall beside it for its leaf,
// with no other opening there; a sliding leaf needs the wall it parks on; a narrow double door is doubtful.
// Warnings only, shown by `health` and in the opening's inspector. Pure.
import { doorFrame } from '../geom/door-forms.ts';
import { openingSpan, positionAlong, resolveOpening, solidSpans, wallFrame } from '../geom/openings.ts';
import { analyzeWalls } from '../geom/wall-graph.ts';
import { lenText } from './display-units.ts';
import type { Door, Floor, House } from './spec.ts';

export type DoorFormCode = 'double-narrow' | 'pocket-room' | 'pocket-opening' | 'pocket-curved' | 'slide-room';
export interface DoorFormIssue {
  code: DoorFormCode; floor: string; id: string; name: string; message: string;
  /** metres: what is needed and what there is */
  need: number; have: number;
}

/** A double door narrower than this has leaves too narrow to walk through one at a time, metres. */
export const DOUBLE_MIN = 1.0;

export function doorFormIssues(floor: Floor): DoorFormIssue[] {
  const out: DoorFormIssue[] = [];
  const doors = floor.doors.filter((d) => d.form);
  if (!doors.length) return out;
  const graph = analyzeWalls(floor.walls);
  for (const d of doors) {
    const push = (code: DoorFormCode, need: number, have: number, message: string) =>
      out.push({ code, floor: floor.id, id: d.src, name: d.name, need, have, message: `${d.name}: ${message}` });
    if (d.form === 'double') {
      if (d.width < DOUBLE_MIN - 1e-6) push('double-narrow', DOUBLE_MIN, d.width, `a double door ${lenText(d.width, 2)} wide has leaves too narrow to walk through; ${lenText(DOUBLE_MIN, 2)} or more is usual`);
      continue;
    }
    if (d.form !== 'pocket' && d.form !== 'sliding') continue;
    const i = floor.walls.findIndex((w) => d.src.startsWith(`${w.src}.openings[`));
    if (i < 0) continue;
    const wall = floor.walls[i];
    if (wall.arc) {
      if (d.form === 'pocket') push('pocket-curved', d.width, 0, 'a pocket door cannot slide into a curved wall');
      continue;
    }
    const f = wallFrame(wall, i), along = (p: Door['hinge']) => positionAlong(f, p).offset;
    const hinge = along(d.hinge), free = along(d.free), toStart = hinge < free;
    // the free wall beyond the hinge jamb, the way the leaf slides
    const room = (stretches: { from: number; to: number }[]) => Math.max(0, toStart
      ? hinge - Math.max(0, ...stretches.filter((s) => s.from < hinge - 1e-3).map((s) => Math.min(s.to, hinge)))
      : Math.min(f.length, ...stretches.filter((s) => s.to > hinge + 1e-3).map((s) => Math.max(s.from, hinge))) - hinge);
    // a surface leaf runs on one face: a wall meeting from the other face is not in its way
    const side = positionAlong(f, doorFrame(d).at(d.width / 2, 1)).side;
    const solids = solidSpans(floor.walls, i, graph).filter((s) => {
      if (d.form !== 'sliding' || s.kind !== 'stem') return true;
      const other = graph.segments[s.by.index];
      const far = [other.a, other.b].map((p) => positionAlong(f, p)).sort((a, b) => b.distance - a.distance)[0];
      return far.side === side;
    });
    // the wall itself ends where the first joining wall or the wall's end is
    const walled = room(solids);
    if (d.form === 'sliding') {
      if (walled < d.width - 0.02) push('slide-room', d.width, walled, `the sliding leaf needs ${lenText(d.width, 2)} of wall beside the door to park on, and has ${lenText(walled, 2)}; slide it the other way or move the door`);
      continue;
    }
    if (walled < d.width - 0.02) push('pocket-room', d.width, walled, `a pocket door needs ${lenText(d.width, 2)} of wall beside it for the leaf, and has ${lenText(walled, 2)}; slide it the other way or move the door`);
    const openings = wall.ops.filter((o) => resolveOpening(o, floor).sill < d.height - 1e-3).map((o) => openingSpan(f, o))
      .filter((s) => Math.abs((s.from + s.to) / 2 - (hinge + free) / 2) > 0.01);
    const clear = room(openings);
    if (clear < Math.min(d.width - 0.02, walled - 1e-3)) push('pocket-opening', d.width, clear, `another opening is in the way of the pocket door's leaf: ${lenText(clear, 2)} of wall to it, ${lenText(d.width, 2)} needed`);
  }
  return out;
}

export const houseDoorFormIssues = (house: House): DoorFormIssue[] => house.floors.flatMap(doorFormIssues);
