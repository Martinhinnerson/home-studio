// The "small cottage" template (#696): one room with a kitchenette, a table and a sofa bed (or a bed, when there is
// space), a bathroom in the north-west corner and the entrance door beside it. The width and depth asked for are
// the OUTSIDE of the walls (people choose it against limits on footprint); the layout works from the centre lines.
// The bathroom has a fixed size; the room takes the rest, so the same layout does for a narrow deep cottage and a
// wide shallow one. Pure; templates.ts writes the file.

import type { Opening, RoomOut, Wall, FloorOut, Say } from './templates.ts';

/** The outside sizes it can be made with, and the largest footprint (width x depth, m²). */
export const SMALL_COTTAGE = { width: { min: 4, max: 8 }, depth: { min: 4.5, max: 8 }, areaMax: 40 } as const;

/** The outer walls' thickness, half of it, and half the partition (10 cm). */
export const SMALL_WALL = 0.2;
const HO = SMALL_WALL / 2, HI = 0.05;
/** The bathroom's partition lines: from the west wall, and down from the north wall. */
const BATH_W = 2.0, BATH_D = 1.8;

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

/** The layout for outer walls whose centre lines are W × D: the south-west one at x = 0 and y = 0. */
export function smallCottageLayout(W: number, D: number, say: Say): Pick<FloorOut, 'walls' | 'rooms' | 'furniture'> & { doorX: number } {
  const by = r2(D - BATH_D);
  const open = (id: string, o: Omit<Opening, 'id'>): Opening => ({ id, ...o });
  // the room's own inside: x from HO to W - HO, y from HO up to the bathroom's wall (the hall part goes on to D)
  const depth = r2(by - HI - HO);
  const bed = depth >= 3.6;                       // a double bed instead of a sofa bed
  const kitchen = r2(Math.min(bed ? 2.4 : 2.0, depth - 0.35)), kitchenFront = r2(W - HO - 0.62);
  const kitchenY = r2(HO + 0.05 + kitchen / 2);

  // windows. Offsets run along each wall from its `from` point: south west to east, east south to north,
  // north east to west, west north to south
  const southW = r2(Math.min(1.6, W - 2.4));
  const eastY = r2(kitchenY - 0.45);
  const westMid = bed ? r2(Math.min(by - 0.9, 2.6)) : r2(HO + 0.2 + Math.min(2.0, depth - 0.3) / 2);
  const walls: Wall[] = [
    { id: 'c-s', from: [0, 0], to: [W, 0], outer: true, comment: 'the outer walls, anticlockwise from the south-west corner',
      openings: [open('c-s-win1', { type: 'window', offset: r2((W - southW) / 2), width: southW })] },
    { id: 'c-e', from: [W, 0], to: [W, D], outer: true,
      openings: [open('c-e-win1', { type: 'window', offset: eastY, width: 0.9, sill: 1.15 })] },
    { id: 'c-n', from: [W, D], to: [0, D], outer: true,
      openings: [open('c-n-door1', { type: 'door', offset: 0.25, width: 0.9, door: { name: say('Front door'), hinge: 'start', opens: 'n', glass: [0.7, 0.86] } })] },
    { id: 'c-w', from: [0, D], to: [0, 0], outer: true, openings: [
      open('c-w-win1', { type: 'window', offset: 1.05, width: 0.5, sill: 1.45, head: 2.0 }),
      open('c-w-win2', { type: 'window', offset: r2(D - westMid - 0.5), width: 1.0 }),
    ] },
    { id: 'bath-s', from: [0, by], to: [BATH_W, by], openings: [], comment: 'the bathroom, its door opening out into the room' },
    { id: 'bath-e', from: [BATH_W, by], to: [BATH_W, D],
      openings: [open('bath-e-door1', { type: 'door', offset: 0.15, width: 0.8, door: { name: say('Bathroom door'), hinge: 'start', opens: 'e' } })] },
  ];
  const rooms: RoomOut[] = [
    { key: 'room', name: say('Cottage room'), rects: [[0, 0, W, by], [BATH_W, by, W, D]], floor: 'wood_floor' },
    { key: 'bath', name: say('Bathroom'), rects: [[0, by, BATH_W, D]], floor: 'floor_tiles' },
  ];

  const furniture: FloorOut['furniture'] = [];
  const thing = (item: Record<string, unknown>, comment?: string) => furniture.push({ item, ...(comment ? { comment } : {}) });
  thing({ type: 'kitchen', at: [r2(W - HO - 0.31), kitchenY], rot: 90, size: [kitchen, 0.62, 0.9], upper: false, material: 'cabinet', name: say('Kitchenette') }, 'the kitchenette along the east wall');
  // the table's place across: between the west wall's furniture and the kitchenette, with 60 cm to work at it
  const tx = r2(Math.min((1.0 + kitchenFront) / 2, kitchenFront - 1.42));
  let ty = r2(HO + 0.45);
  // a narrow cottage gets a narrower sofa, clear of the chair beside it
  const deep = r2(Math.max(0.8, Math.min(0.9, tx - 0.74 - HO - 0.03))), sofaX = r2(HO + 0.01 + deep / 2);
  if (bed) {
    thing({ type: 'bed', at: [r2(HO + 1.02), r2(HO + 0.75)], rot: -90, size: [1.4, 2.0], frame: 'oak', name: say('Cottage bed') }, 'a bed in the south-west corner, its head to the wall');
    ty = 2.45;
    if (depth >= 4.5) {
      thing({ type: 'rug', at: [1.65, 3.05], size: [1.6, 1.8], material: 'rug', name: say('Rug') }, 'a sofa and a coffee table beyond the bed');
      thing({ type: 'sofa', at: [sofaX, 3.05], rot: -90, size: [1.8, deep], material: 'fabric', name: say('Sofa') });
      thing({ type: 'table', model: 'tableCoffee', at: [1.65, 3.05], rot: 90, size: [0.9, 0.5, 0.4], name: say('Coffee table') });
      ty = r2(by - 0.75);
    }
  } else {
    const len = r2(Math.min(2.0, depth - 0.3));
    thing({ type: 'sofa', at: [sofaX, r2(HO + 0.1 + len / 2)], rot: -90, size: [len, deep], material: 'fabric', name: say('Sofa bed') }, 'a sofa bed along the west wall');
    if (W >= 6) {                                 // a wide one has room for a table by the sofa
      thing({ type: 'rug', at: [1.65, r2(HO + 0.1 + len / 2)], size: [1.5, 1.8], material: 'rug', name: say('Rug') });
      thing({ type: 'table', model: 'tableCoffee', at: [1.6, r2(HO + 0.1 + len / 2)], rot: 90, size: [0.9, 0.5, 0.4], name: say('Coffee table') });
    }
  }
  thing({ type: 'table', at: [tx, ty], size: [0.7, 0.7], material: 'oak', name: say('Cottage table') }, 'a small table for two');
  thing({ type: 'chair', at: [r2(tx - 0.52), ty], rot: -90, name: say('Cottage chair') });
  thing({ type: 'chair', at: [r2(tx + 0.52), ty], rot: 90, name: say('Cottage chair {n}', { n: 2 }) });
  // a cupboard north of the kitchenette, clear of the way in from the front door
  const from = r2(HO + 0.05 + kitchen + 0.1), cupboard = r2(Math.min(1.2, D - 1.0 - from));
  if (cupboard >= 0.6) thing({ type: 'wardrobe', at: [r2(W - HO - 0.31), r2(from + cupboard / 2)], rot: 90, size: [cupboard, 0.6, 2.0], name: say('Cupboard') }, 'a cupboard for coats and linen');

  thing({ type: 'shower', at: [r2(HO + 0.42), r2(D - HO - 0.42)], size: [0.8, 0.8], name: say('Shower') }, 'the bathroom: shower, toilet and basin');
  thing({ type: 'toilet', at: [r2(HO + 0.33), r2(by + HI + 0.3)], rot: -90, name: say('Toilet') });
  thing({ type: 'washbasin', at: [1.35, r2(D - HO - 0.24)], rot: 180, name: say('Basin') });
  return { walls, rooms, furniture, doorX: r2(W - 0.25 - 0.45) };
}
