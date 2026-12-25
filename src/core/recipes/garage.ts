// The garage recipe: a detached garage beside the house with its opening, a door to the house side and a roof,
// on clear ground with a clear drive up to it. The car opening is a real door with an overhead style (sectional,
// #527) that opens on the inside, and with an entity a lift device in it (#537) that drives the door.
import type { P2, Side } from '../spec.ts';
import { unknownMaterials, unknownMaterialText } from '../ops/material.ts';
import { obstacles, type Box } from './outdoor.ts';
import { fail, r3, readHouse, type Recipe, type Values } from './common.ts';

const DIR: Record<Side, P2> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };
const OPPOSITE: Record<Side, Side> = { n: 's', s: 'n', e: 'w', w: 'e' };
/** The wall (building.add writes them south, east, north, west) that faces a way. */
const WALL: Record<Side, number> = { s: 0, e: 1, n: 2, w: 3 };
const SIZES = { '1': { width: 3.6, door: 2.5 }, '2': { width: 6.2, door: 5 } };
const THICK = 0.2;

function plan(text: string, v: Values) {
  const ctx = readHouse(text), house = ctx.house;
  if (!house.floors.some(f => f.walls.length)) fail('impossible', 'missing: a house to stand beside. Draw it first (wall.add, room.add)');
  if (v.facade !== undefined) {
    const bad = unknownMaterials({ materials: ctx.raw.materials, x: { material: v.facade } })[0];
    if (bad) fail('invalid_input', `--facade: ${unknownMaterialText(bad).replace(/^x\.material: /, '')}`);
  }
  const size = SIZES[v.cars as '1' | '2'], width = v.width ?? size.width, depth = v.depth, door = v['door-width'] ?? size.door;
  if (door > width - 2 * THICK - 0.2) fail('impossible', `a ${door} m opening needs a garage at least ${r3(door + 2 * THICK + 0.2)} m wide, not ${width}`);
  if (v.side === undefined && v.at === undefined) fail('ambiguous', 'say where the garage stands: --side n, s, e or w of the house (or --at x,y)', (['n', 's', 'e', 'w'] as const).map(side => ({ side })));
  let at: P2 | undefined;
  if (v.at !== undefined) {
    const p = (v.at as string[]).map(Number);
    if (p.length !== 2 || !p.every(Number.isFinite)) fail('invalid_input', '--at is the centre of the garage: x,y in metres');
    at = p as P2;
  }
  const faces: Side = v.faces ?? v.side ?? fail('ambiguous', 'with --at say which way the opening faces: --faces n, s, e or w', (['n', 's', 'e', 'w'] as const).map(f => ({ faces: f })));
  const horizontal = faces === 'n' || faces === 's';
  const w = horizontal ? width : depth, h = horizontal ? depth : width;   // along x, along y
  const blocked = obstacles(house, ctx.raw.site?.plot !== undefined);
  const rectAt = (c: P2): Box => [r3(c[0] - w / 2), r3(c[1] - h / 2), r3(c[0] + w / 2), r3(c[1] + h / 2)];
  const apron = (q: Box): Box => faces === 'n' ? [q[0], q[3], q[2], r3(q[3] + v.apron)] : faces === 's' ? [q[0], r3(q[1] - v.apron), q[2], q[1]]
    : faces === 'e' ? [q[2], q[1], r3(q[2] + v.apron), q[3]] : [r3(q[0] - v.apron), q[1], q[0], q[3]];
  const check = (c: P2) => {
    const q = rectAt(c);
    return [...blocked.in(q), ...(v.apron > 0 ? blocked.in(apron(q), false).map(s => 'drive: ' + s) : [])];
  };
  let rect: Box | undefined, why: string[] = [];
  if (at) {
    why = check(at);
    if (!why.length) rect = rectAt(at);
  } else {
    const side = v.side as Side, fp = house.site.footprint, d = DIR[side];
    const mid: P2 = [(fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2];
    const out: P2 = d[0] ? [d[0] > 0 ? fp[2] + v.gap + w / 2 : fp[0] - v.gap - w / 2, mid[1]] : [mid[0], d[1] > 0 ? fp[3] + v.gap + h / 2 : fp[1] - v.gap - h / 2];
    for (let i = 0; i <= 40 && !rect; i++) {
      const s = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.5;
      const c: P2 = d[0] ? [out[0], out[1] + s] : [out[0] + s, out[1]];
      const hit = check(c);
      if (!hit.length) rect = rectAt(c); else if (i === 0) why = hit;
    }
  }
  if (!rect) fail('impossible', `no clear ground for a ${r3(w)} x ${r3(h)} m garage${at ? ` at ${at.join(',')}` : ` on the ${v.side} side`}: ${why.slice(0, 4).join(', ')}. Try another --side or --faces, a larger --gap, or --apron 0`);

  const names = new Set(house.floors.map(f => f.building).filter(Boolean)), ids = new Set(house.floors.map(f => f.id));
  let name = 'Garage', id = 'garage';
  for (let n = 2; names.has(name) || ids.has(id); n++) { name = `Garage ${n}`; id = `garage-${n}`; }
  const q = rect!;
  const len = (s: Side) => (s === 'n' || s === 's' ? q[2] - q[0] : q[3] - q[1]) - THICK;
  const ops: Record<string, unknown>[] = [
    { op: 'building.add', building: name, id, rect: q, height: v.height, thickness: THICK, floor_material: 'concrete', ...(v.facade !== undefined ? { facade: v.facade } : {}) },
    { op: 'opening.add', wall: `${id}.walls[${WALL[faces]}]`, kind: 'door', style: 'sectional', width: door, centre: r3(len(faces) / 2),
      door: { name: 'Garage door', opens: OPPOSITE[faces] } },
  ];
  if (v.entity !== undefined) {                       // the lift device that drives the door: a cover or contact sensor drawn in the opening
    const cx = (q[0] + q[2]) / 2, cy = (q[1] + q[3]) / 2, along = horizontal ? [door, 0.05] : [0.05, door];
    const edge: P2 = faces === 'n' ? [cx, q[3] - THICK - 0.04] : faces === 's' ? [cx, q[1] + THICK + 0.04] : faces === 'e' ? [q[2] - THICK - 0.04, cy] : [q[0] + THICK + 0.04, cy];
    ops.push({ op: 'device.add', floor: id, kind: 'lift', name: 'Garage door lift', entity: v.entity, at: edge, size: [...along, 2.1], lift: 2.0 });
  }
  // the walk-in door: on the side towards the house, else on a side wall
  const toHouse = v.side ? OPPOSITE[v.side as Side] : OPPOSITE[faces];
  const personSide: Side = toHouse !== faces ? toHouse : horizontal ? 'w' : 'n';
  if (v['side-door'] === 'yes') ops.push({ op: 'opening.add', wall: `${id}.walls[${WALL[personSide]}]`, kind: 'door', width: 0.9, centre: r3(Math.min(1, len(personSide) / 2)) });
  if (v.roof !== 'none') ops.push({ op: 'roof.add', floor: id, type: v.roof, name: `${name} roof`, ...(v.roof === 'gable' ? { pitch: 20, ridge: horizontal ? 'y' : 'x' } : {}) });
  return { recipe: 'garage', ops: ops as any,
    creates: [`a detached ${r3(w)} x ${r3(h)} m garage (building ${name}, floor ${id}) with concrete floor`, `a ${door} m sectional garage door facing ${faces}`,
      ...(v['side-door'] === 'yes' ? [`a 0.9 m door on its ${personSide} wall`] : []), ...(v.roof !== 'none' ? [`a ${v.roof} roof`] : [])],
    notes: { rect: q, faces, apron: v.apron ? apron(q) : null, car_opening: 'a door with style sectional (opens on the inside)', ground: house.site.terrain ? 'sloped: set on the highest ground under it; see building.pad' : 'flat' } };
}

export const garage: Recipe = {
  name: 'garage',
  summary: 'a detached garage for one or two cars beside the house, with car opening, side door and roof, on clear ground with a clear drive',
  params: [
    { name: 'side', type: 'choice', choices: ['n', 's', 'e', 'w'], help: 'which side of the house it stands on (needed unless --at)' },
    { name: 'at', type: 'list', help: 'its centre x,y instead of --side' },
    { name: 'faces', type: 'choice', choices: ['n', 's', 'e', 'w'], help: 'the way the car opening faces; left out: away from the house (as --side)' },
    { name: 'cars', type: 'choice', choices: ['1', '2'], default: '1', help: 'room for one (3.6 m wide) or two (6.2 m)' },
    { name: 'width', type: 'length', unit: 'm', min: 2.8, max: 10, help: 'outside width across the opening' },
    { name: 'depth', type: 'length', unit: 'm', min: 4.5, max: 10, default: 6, help: 'outside length, the way a car drives in' },
    { name: 'door-width', type: 'length', unit: 'm', min: 2.2, max: 6, help: 'car opening; left out: 2.5 (one car) or 5' },
    { name: 'height', type: 'length', unit: 'm', min: 2.2, max: 4, default: 2.5, help: 'wall height' },
    { name: 'gap', type: 'length', unit: 'm', min: 0, max: 30, default: 2, help: 'from the house, with --side' },
    { name: 'apron', type: 'length', unit: 'm', min: 0, max: 20, default: 5, help: 'clear drive required in front of the opening; 0: not checked' },
    { name: 'roof', type: 'choice', choices: ['gable', 'flat', 'none'], default: 'gable', help: 'roof type; a gable has a 20 degree pitch (change it with roof.set)' },
    { name: 'side-door', type: 'choice', choices: ['yes', 'no'], default: 'yes', help: 'a walk-in door' },
    { name: 'facade', type: 'text', help: 'facade material id or #rrggbb' },
    { name: 'entity', type: 'text', help: 'the garage door\'s cover or contact sensor entity: adds a lift device in the opening' },
  ],
  prerequisites: ['a house with walls', 'clear ground for the garage and the drive: no house, building, garden feature (lawn is fine) or thing, inside the plot when one is set'],
  creates: ['one detached building floor (building.add)', 'the sectional garage door (opening.add, style sectional) and the side door, a lift device with --entity (device.add)', 'a roof (roof.add)'],
  plan,
};
