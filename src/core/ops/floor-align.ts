// wall.align-floor (#774): move walls of a floor so that they line up with those of another floor of the same
// building (core/floor-align.ts), each as wall.move would: joined walls and rooms follow.
import type { HouseDocument } from '../document.ts';
import { floorIndex, line, moveWall, OpError, parseWallRef, wallSrc } from '../edit-ops.ts';
import { FLOOR_TICK, IN_LINE, outerWallsOff, wallAgainst } from '../floor-align.ts';
import { referenceFloor } from '../overlay.ts';

export type FloorAlignCommand = { op: 'wall.align-floor'; floor: string; with: string; walls?: unknown; as?: string };

export const FLOOR_ALIGN_COMMANDS = [
  { op: 'wall.align-floor', fields: ['floor', 'with', 'walls'], summary: `move walls of \`floor\` into line with the floor \`with\` (above, below or a floor id of the same building): outer walls by their outer faces, inner walls by their centre lines; joined walls and rooms follow. Without walls: every outer wall off by more than 5 mm and at most ${FLOOR_TICK} m. Reports moved, and left (walls that could not be lined up: of two on one straight line the longer wins)`, example: '{"op":"wall.align-floor","floor":"basement","with":"above"}' },
];

export function floorAlignCommand(doc: HouseDocument, c: FloorAlignCommand) {
  const fi = floorIndex(doc.raw(), String(c.floor)), id = String(doc.raw().floors[fi].id);
  const ref = referenceFloor(doc.house(), id, String(c.with));
  const own = doc.house().floors.find((f) => f.id === id);
  if (!ref || (ref.building ?? null) !== (own?.building ?? null)) throw new OpError(`there is no floor '${c.with}' to line up with in the building of '${id}'`, 'with');
  if (c.walls !== undefined && !Array.isArray(c.walls)) throw new OpError('walls is a list of walls', 'walls');
  const wis: number[] = c.walls
    ? (c.walls as unknown[]).map((w) => {
      const t = parseWallRef(doc.raw(), String(w), 'walls');
      if (t.fi !== fi) throw new OpError(`${w} is not a wall of floor '${id}'`, 'walls');
      return t.wi;
    })
    : outerWallsOff(doc.house(), id, ref.id).filter((w) => Math.abs(w.match.off) <= FLOOR_TICK).map((w) => w.index);
  // What each wall is to do is worked out before anything moves, so it does what was listed, and the longest wall
  // comes first whatever order the walls were named in (of two on one straight line, the longer one wins).
  const house = doc.house(), mid = (wi: number): [number, number] => { const [a, b] = line(doc.raw().floors[fi].walls[wi]); return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; };
  const plan = [...new Set(wis)].flatMap((wi) => {
    const m = wallAgainst(house, id, wi, ref.id);
    if (!m || Math.abs(m.off) <= IN_LINE) return [];
    const [a, b] = line(doc.raw().floors[fi].walls[wi]), length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [{ wi, m, length, n: [-(b[1] - a[1]) / length, (b[0] - a[0]) / length] as const, was: mid(wi) }];
  }).sort((p, q) => q.length - p.length || p.wi - q.wi);
  /** How far wall `p` still has to go, across itself, as `d` stands. */
  const togo = (d: HouseDocument, p: (typeof plan)[number]) => {
    const [a, b] = line(d.raw().floors[fi].walls[p.wi]);
    return (p.m.by[0] - ((a[0] + b[0]) / 2 - p.was[0])) * p.n[0] + (p.m.by[1] - ((a[1] + b[1]) / 2 - p.was[1])) * p.n[1];
  };
  const there = (d: HouseDocument, p: (typeof plan)[number]) => Math.abs(togo(d, p)) <= IN_LINE;
  // One at a time, round after round: a wall may have no room to move until its neighbour has. A move that would take
  // a wall already in line out of it again is not made.
  const rooms = new Set<string>();
  for (let again = true; again;) {
    again = false;
    for (const p of plan) {
      if (there(doc, p)) continue;
      const k = togo(doc, p), by: [number, number] = [p.n[0] * k, p.n[1] * k], trial = doc.clone();
      try { moveWall(trial, { fi, wi: p.wi }, by); } catch (e) { if (e instanceof OpError) continue; throw e; }
      if (!there(trial, p) || plan.some((q) => there(doc, q) && !there(trial, q))) continue;
      for (const r of moveWall(doc, { fi, wi: p.wi }, by).rooms ?? []) rooms.add(r);
      again = true;
    }
  }
  const name = (wi: number) => wallSrc(doc.raw(), { fi, wi });
  const moved = plan.filter((p) => there(doc, p)).map((p) => ({ wall: name(p.wi), by: p.m.by, off: p.m.off }));
  const left = plan.filter((p) => !there(doc, p)).map((p) => ({ wall: name(p.wi), off: Math.round(p.m.off * togo(doc, p) / (p.m.by[0] * p.n[0] + p.m.by[1] * p.n[1]) * 1000) / 1000 }));
  return { floor: id, with: ref.id, moved, ...(left.length ? { left } : {}), ...(rooms.size ? { rooms: [...rooms] } : {}) };
}
