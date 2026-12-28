// "Shed" of the Building tool (#861): a small one-room building with a door and a gable roof, placed with one click.
// DOM-free: only ordinary building, roof and opening commands, so it is one step of undo. The sizes are the ones a
// placed shed is drawn with (core/ops/from-shed.ts).
import { toSite } from '../core/frame.ts';
import { SHED_PITCH, SHED_ROOF } from '../core/ops/from-shed.ts';
import { slug } from '../core/normalize.ts';
import type { EditCommand } from './commands.ts';
import { r3, type P } from './snap.ts';

export const SHED = { width: 2.6, depth: 2.0, height: 2.1, thickness: 0.12, door: 0.9, head: 1.9 } as const;

/** The outline of a shed centred on `at`, turned `rot` degrees. */
export const shedRing = (at: P, rot: number): P[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const)
  .map(([u, v]) => toSite({ at, rot }, [(u * SHED.width) / 2, (v * SHED.depth) / 2]) as P);

/** `raw`: the house file, for a floor id that is free. The door is in the middle of the side towards +y (before `rot`). */
export function shedCommands(raw: { floors?: any[] }, name: string, at: P, rot: number): EditCommand[] {
  const ids = new Set((raw.floors ?? []).map((f) => String(f?.id)));
  const stem = slug(name).replace(/[^\w-]/g, '_').replace(/^[^A-Za-z]+/, '').slice(0, 30) || 'shed';
  let id = stem;
  for (let n = 2; ids.has(id); n++) id = `${stem}_${n}`;
  const { width: w, depth: d, height, thickness, door, head } = SHED, [x, y] = at;
  const commands: Record<string, unknown>[] = [
    { op: 'building.add', building: name, id, rect: [r3(x - w / 2), r3(y - d / 2), r3(x + w / 2), r3(y + d / 2)], height, thickness, facade: 'boards' },
    { op: 'roof.add', floor: id, type: 'gable', ridge: 'x', pitch: SHED_PITCH, overhang: SHED_ROOF.overhang, material: 'roof_tiles', gables: 'boards', gutters: false, name: `${name} roof` },
    { op: 'opening.add', wall: `${id}.walls[2]`, kind: 'door', width: door, at: [r3(x), r3(y + d / 2 - thickness / 2)], head },
  ];
  if (rot % 360) {
    const [u, v] = toSite({ at: [0, 0], rot }, [x, y]);
    commands.push({ op: 'building.place', building: name, at: [r3(x - u), r3(y - v)], rot: r3(((rot % 360) + 360) % 360), keep_z: true });
  }
  return commands as unknown as EditCommand[];
}
