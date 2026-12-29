// building.from-shed (#746): a shed (or another box-like outbuilding among the garden's things) becomes a real
// building in the same place. It is worked out here as ordinary commands (item.delete, building.add, roof.add,
// opening.add, building.place), so it is one undo step and nothing else in the file is rewritten. What the shed is
// drawn as (src/geom/furniture-shapes.ts) is followed: its outer size, angle, wall height, materials and, for a
// shed, its gable roof with the ridge along its width. Its door and window are added only when asked (doors: true).
import { riseAt } from '../../geom/terrain-drape.ts';
import { standing } from '../../geom/outdoor-level.ts';
import { toSite } from '../frame.ts';
import type { HouseDocument } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { normalize, slug } from '../normalize.ts';
import type { House, Item } from '../spec.ts';

type Command = { op: string; [k: string]: unknown };

export const FROM_SHED_COMMAND = {
  op: 'building.from-shed', fields: ['item', 'name', 'doors', 'side', 'raise'],
  summary: 'make a house of a shed (or a box-like garden thing at least 1.75 m high): a building in the same place with the same outer size, angle, wall height, materials, white corner boards and roof, one floor at the level the shed stood on, one room; the shed is removed and everything else stays. doors: true also adds the door and window a shed is drawn with (else it has none), on its front (+y as the shed is drawn) when the ground leaves that side clear, else on a clear side (side: front, back, left or right chooses; raise: true lifts the floor until the door there is clear, also the default when the ground covers every side). Without doors nothing about the level changes',
  example: '{"op":"building.from-shed","item":"site:shed:old","name":"Old cottage","doors":true}',
};

const fail = (message: string, field?: string): never => { throw new OpError(message, field); };
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
/** The shed's roof as its shape draws it: the ridge 0.32 of the depth above the walls, 0.25 m of overhang. */
export const SHED_ROOF = { rise: 0.32, overhang: 0.25 } as const;
/** The width of its white corner boards. */
export const SHED_CORNER = 0.1;
export const SHED_PITCH = r3((Math.atan(SHED_ROOF.rise * 2) * 180) / Math.PI);

/** A garden thing's outer size and height as it is drawn. */
export function shedSize(it: Item): [number, number, number] {
  const [w, d, h] = it.type === 'shed' ? [2.6, 2.0, 2.1] : [1.0, 0.5, 0.8], s = (it.size ?? []) as number[];
  return [s.length > 0 ? Number(s[0]) : w, s.length > 1 ? Number(s[1]) : d, s.length > 2 ? Number(s[2]) : h];
}

/** Can this garden thing be made a house: a shed, or a plain box big enough to be one. */
export function canBeHouse(it: Item): boolean {
  if (!it.at || it.model || (it.type !== 'shed' && it.type !== 'box')) return false;
  const [w, d, h] = shedSize(it);
  return w > 1 && d > 1 && h >= (it.type === 'shed' ? 1.5 : 1.75);
}

/** The level a garden thing stands on: the ground at its middle, plus its own z (src/build.ts). */
export function itemBase(house: House, it: Item): number {
  const [x, y] = it.at!.map(Number) as [number, number];
  return r3(house.site.grade + (riseAt(house.site, x, y) ?? 0) + Number(standing(house, it).z ?? 0));
}

export const SHED_SIDES = ['front', 'back', 'left', 'right'] as const;
export type ShedSide = (typeof SHED_SIDES)[number];
export interface ShedDoorSide {
  side: ShedSide;
  /** the compass direction it faces on the plan, degrees from north (+y), clockwise */
  bearing: number;
  /** metres the ground just outside the door there stands above the floor; 0 or less: the door is clear */
  cover: number;
}

/** Each side of a shed as a place for its door: how far the ground outside covers it, at the level it stands on. */
export function shedDoorSides(house: House, it: Item): ShedDoorSide[] {
  const [w, d] = shedSize(it), [x, y] = it.at!.map(Number) as [number, number], rot = Number(it.rot ?? 0), floor = itemBase(house, it);
  return SHED_SIDES.map((side) => {
    const along = side === 'front' || side === 'back', span = along ? w : d, half = Math.min(0.9, span - 0.3) / 2, out = 0.15;
    const [nx, ny] = side === 'front' ? [0, 1] : side === 'back' ? [0, -1] : side === 'left' ? [-1, 0] : [1, 0];
    const soil = Math.max(...[-1, -0.5, 0, 0.5, 1].map((k) => {
      const u = along ? k * half : nx * (w / 2 + out), v = along ? ny * (d / 2 + out) : k * half;
      const [sx, sy] = toSite({ at: [x, y], rot }, [u, v]);
      return house.site.grade + (riseAt(house.site, sx, sy) ?? 0);
    }));
    const [ex, ey] = toSite({ at: [0, 0], rot }, [nx, ny]);
    return { side, bearing: r3(((Math.atan2(ex, ey) * 180) / Math.PI + 360) % 360), cover: r3(soil - floor) };
  });
}

export const DOOR_CLEAR = 0.02;
/** Where the door goes when no side is named: the front if clear, else the clearest side; `raise` by what covers it. */
export function shedDoorPlace(sides: ShedDoorSide[], want?: ShedSide, raise?: boolean): { side: ShedSide; raise: number; cover: number } {
  const clear = (s: ShedDoorSide) => s.cover <= DOOR_CLEAR;
  const pick = want ? sides.find((s) => s.side === want)! : raise ? sides[0]! : clear(sides[0]!) ? sides[0]! : sides.reduce((a, b) => (b.cover < a.cover ? b : a));
  const lift = !clear(pick) && (raise === true || (raise === undefined && !want && !sides.some(clear))) ? Math.ceil(pick.cover * 100) / 100 : 0;
  return { side: pick.side, raise: lift, cover: r3(pick.cover - lift) };
}

export interface ShedPlan { name: string; commands: Command[]; change: Record<string, unknown> }

export function planFromShed(doc: HouseDocument, c: Command): ShedPlan {
  const raw: any = doc.raw();
  const uid = typeof c.item === 'string' && c.item ? c.item : fail('item is the shed\'s id (site:shed:old)', 'item');
  if (c.doors !== undefined && typeof c.doors !== 'boolean') fail('doors is true or false', 'doors');
  if (c.side !== undefined && !SHED_SIDES.includes(c.side as ShedSide)) fail(`side is ${SHED_SIDES.join(', ')}`, 'side');
  if (c.raise !== undefined && typeof c.raise !== 'boolean') fail('raise is true or false', 'raise');
  if (c.doors !== true && (c.side !== undefined || c.raise !== undefined)) fail('side and raise say where the door goes: give doors: true', c.side !== undefined ? 'side' : 'raise');
  const house = normalize(raw), it = house.site.outdoor.find((x) => x.uid === uid || x.id === uid);
  if (!it) return fail('there is no such thing outdoors. Inspect the current revision for IDs', 'item');
  if (!canBeHouse(it)) return fail('only a shed, or a box more than 1 m each way and at least 1.75 m high, can be made a house', 'item');
  const taken = new Set<string>(), ids = new Set<string>();
  for (const f of raw.floors ?? []) { ids.add(String(f?.id)); if (f?.building) taken.add(String(f.building).toLowerCase()); }
  let name: string;
  if (c.name !== undefined) {
    name = typeof c.name === 'string' && c.name.trim() ? c.name.trim() : fail('name is the new building\'s name', 'name');
    if (taken.has(name.toLowerCase())) fail(`there is already a building '${name}'`, 'name');
  } else {
    const stem = String(it.name ?? (it.type === 'shed' ? 'Shed' : 'Outbuilding')).trim();
    name = stem;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} ${n}`;
  }
  const stemId = slug(name).replace(/[^\w-]/g, '_').replace(/^[^A-Za-z]+/, '').slice(0, 30) || 'building';
  let id = stemId;
  for (let n = 2; ids.has(id); n++) id = `${stemId}_${n}`;

  const [w, d, h] = shedSize(it), [x, y] = it.at!.map(Number) as [number, number], rot = Number(it.rot ?? 0);
  const isShed = it.type === 'shed';
  const material = String(it.material ?? (isShed ? 'boards' : 'oak'));
  const height = r3(isShed ? h : h - 0.25);
  const thickness = Math.min(0.12, r3(Math.min(w, d) / 8));
  const door = c.doors === true && isShed ? shedDoorPlace(shedDoorSides(house, it), c.side as ShedSide | undefined, c.raise as boolean | undefined) : null;
  const floorZ = r3(itemBase(house, it) + (door?.raise ?? 0));
  const commands: Command[] = [
    { op: 'item.delete', id: it.uid },
    { op: 'building.add', building: name, id, rect: [r3(x - w / 2), r3(y - d / 2), r3(x + w / 2), r3(y + d / 2)], z: floorZ, height, thickness, facade: material },
    isShed
      ? { op: 'roof.add', floor: id, type: 'gable', ridge: 'x', pitch: SHED_PITCH, overhang: SHED_ROOF.overhang, material: String(it.roof ?? 'roof_tiles'), gables: material, gutters: false, name: `${name} roof` }
      : { op: 'roof.add', floor: id, type: 'flat', overhang: 0, material, name: `${name} roof` },
  ];
  // the white boards a shed is drawn with on its corners (#885)
  if (isShed) commands.push({ op: 'floor.set', floor: id, corner_boards: { material: 'white', width: SHED_CORNER } });
  // the door in the middle of its side, 0.9 m wide; the window beside it when the side is wide enough and clear
  if (door) {
    const along = door.side === 'front' || door.side === 'back', span = along ? w : d, sign = door.side === 'front' || door.side === 'right' ? 1 : -1;
    const wall = `${id}.walls[${{ back: 0, right: 1, front: 2, left: 3 }[door.side]}]`;
    const at = (k: number): [number, number] => (along ? [r3(x + k), r3(y + sign * (d / 2 - thickness / 2))] : [r3(x + sign * (w / 2 - thickness / 2)), r3(y + k)]);
    commands.push({ op: 'opening.add', wall, kind: 'door', width: Math.min(0.9, r3(span - 0.3)), at: at(0), head: r3(Math.min(1.9, height - 0.05)) });
    if (span > 2.4 && door.cover <= 1) commands.push({ op: 'opening.add', wall, kind: 'window', width: 0.6, at: at(span / 2 - 0.55), sill: 1.0, head: 1.6 });
  }
  if (rot) {
    const [u, v] = toSite({ at: [0, 0], rot }, [x, y]);
    commands.push({ op: 'building.place', building: name, at: [r3(x - u), r3(y - v)], rot: r3(((rot % 360) + 360) % 360), keep_z: true });
  }
  return { name, commands, change: { building: name, floor: id, from: it.uid, doors: !!door, ...(door ? { side: door.side, raised: door.raise, ...(door.cover > DOOR_CLEAR ? { covered: door.cover } : {}) } : {}) } };
}
