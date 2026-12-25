// The plan read from a sketch (#419) as ordinary edit commands: walls, their doors and windows, the rooms, each with
// its sizes marked guessed unless the sketch or the person gave them (never confirmed). Used on a copy by the server's
// check and by the editor's "Add", which makes them one undo step. Pure.
import type { HouseDocument } from '../core/document.ts';
import { applyCommands, type EditCommand } from './commands.ts';
import type { SketchPlan } from '../agent/task-protocol.ts';

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** Where the plan's 0, 0 goes on a floor: clear to the east of what the floor has, else where the house begins. */
export function sketchPlace(raw: any, fi: number): { at: [number, number]; beside: boolean } {
  const extent = (floor: any): number[][] => [
    ...(floor?.walls ?? []).flatMap((w: any) => (Array.isArray(w) ? [[w[0], w[1]], [w[2], w[3]]] : [w.from, w.to])),
    ...(floor?.rooms ?? []).flatMap((r: any) => r.points ?? (r.rects ?? (r.rect ? [r.rect] : [])).flatMap((q: any) => [[q[0], q[1]], [q[2], q[3]]])),
    ...(floor?.blocks ?? []).flatMap((b: any) => b.points ?? (b.rect ? [[b.rect[0], b.rect[1]], [b.rect[2], b.rect[3]]] : [])),
  ].map((p: any) => [Number(p?.[0]), Number(p?.[1])]).filter((p) => p.every(Number.isFinite));
  const own = extent(raw.floors?.[fi]);
  if (own.length) return { at: [r3(Math.max(...own.map((p) => p[0]!)) + 2), r3(Math.min(...own.map((p) => p[1]!)))], beside: true };
  const all = (raw.floors ?? []).flatMap(extent) as number[][];
  return { at: all.length ? [r3(Math.min(...all.map((p) => p[0]!))), r3(Math.min(...all.map((p) => p[1]!)))] : [0, 0], beside: false };
}

/** Add the plan to floor `fi`, inside the caller's one edit. Nothing that is there is changed: no wall is split. */
export function addSketch(doc: HouseDocument, fi: number, plan: SketchPlan, at: [number, number]): void {
  const floor = String(doc.raw().floors[fi].id);
  const first = (doc.raw().floors[fi].walls ?? []).length, rooms = (doc.raw().floors[fi].rooms ?? []).length;
  const move = (p: [number, number]): [number, number] => [r3(p[0] + at[0]), r3(p[1] + at[1])];
  const batch = (ops: EditCommand[]) => { for (let i = 0; i < ops.length; i += 60) applyCommands(doc, ops.slice(i, i + 60)); };
  batch(plan.walls.map((w): EditCommand => ({ op: 'wall.add', floor, from: move(w.from), to: move(w.to), ...(w.outer ? { outer: true } : {}) })));
  const count = new Map<number, number>();
  const openings = plan.openings.map((o) => {
    const j = count.get(o.wall) ?? 0;
    count.set(o.wall, j + 1);
    return { o, ref: `${floor}.walls[${first + o.wall}]`, j };
  });
  batch(openings.map(({ o, ref }): EditCommand => ({ op: 'opening.add', wall: ref, kind: o.kind, width: o.width, centre: o.centre, ...(o.sill !== undefined ? { sill: o.sill } : {}), ...(o.head !== undefined ? { head: o.head } : {}) })));
  batch(plan.rooms.map((r): EditCommand => ({ op: 'room.add', floor, name: r.name, points: r.points.map(move) })));
  const keys = (doc.raw().floors[fi].rooms ?? []).slice(rooms).map((r: any) => String(r.key));
  const guess = (id: string): EditCommand => ({ op: 'guess', id, quantities: 'all' }) as unknown as EditCommand;
  batch([
    ...plan.walls.flatMap((w, i) => (w.read ? [] : [guess(`${floor}.walls[${first + i}]`)])),
    ...openings.flatMap(({ o, ref, j }) => (o.read ? [] : [guess(`${ref}.openings[${j}]`)])),
    ...plan.rooms.flatMap((r, i) => (r.read ? [] : [guess(`${floor}/${keys[i]}`)])),
  ]);
}
