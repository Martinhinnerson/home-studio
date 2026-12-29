// The "1½-storey house" template (#891), the Swedish 1½-planshus: a ground floor with a hall and its stair, the living
// room, kitchen, a bedroom, a shower room and a utility room; upstairs under a gable roof with knee walls, three
// bedrooms, a bathroom and a landing. The ridge runs east to west, the front door is north, the garden south; two
// gable dormers face the garden, roof windows the street, and the upstairs rooms have windows in the gables.
// Pure; templates.ts writes the file and the plot. Furniture keeps to what the slope leaves room for: beds, desks and
// low shelves towards the knee walls, wardrobes on the inner walls where the ceiling is flat.

import type { FloorOut, Opening, RoomOut, Say, Wall } from './templates.ts';

/** The sizes it can be made with (outer wall centre lines, metres): the rooms and the stair need the smallest, and
 *  a longer or deeper house than the largest would have rooms without enough daylight. */
export const HALF_STOREY = { width: { min: 10.5, max: 13 }, depth: { min: 7.6, max: 9.5 } } as const;

/** Half the outer wall and half an inner wall, and the floor between the storeys: as templates.ts writes them. */
const HO = 0.15, HI = 0.06, SLAB = 0.2;
/** The hall's width between wall centre lines: the U stair, the way past it and a wardrobe. */
const HALL = 3.8;

const r2 = (v: number) => Math.round(v * 100) / 100 + 0;
const snap = (v: number) => Math.round(v * 20) / 20 + 0;

export interface HalfStorey {
  floors: FloorOut[];
  /** the living room along the south wall, for the terrace */
  living: [number, number];
  /** the middle of the front door, for the path */
  doorX: number;
  /** what the roof takes besides its type and pitch */
  roof: Record<string, unknown>;
}

export interface HalfStoreyAsk { W: number; D: number; h: number; knee: number; pitch: number; facade: string; say: Say }

export function halfStoreyLayout({ W, D, h, knee, pitch, facade, say }: HalfStoreyAsk): HalfStorey {
  const names = new Set<string>();
  const unique = (base: string): string => {
    let n = base;
    for (let i = 2; names.has(n); i++) n = `${base} ${i}`;
    names.add(n);
    return n;
  };
  const nm = (base: string, room?: string) => unique(say(base, room === undefined ? undefined : { room }));

  // the stair: a U stair with 25 cm treads and risers of at most 18 cm (BBR allows 20 and asks for 25)
  const rise = r2(h + SLAB), flight = Math.ceil((Math.ceil(rise / 0.18 - 1e-9) - 1) / 2), length = r2(0.9 + flight * 0.25);
  // the line between the south rooms and the north ones: in the middle, unless the stair and 1.1 m before it need more
  const c = snap(D - Math.max(snap(D * 0.5), length + 0.03 + HO + HI + 1.1));
  const xh0 = snap(W * 0.29), xh1 = r2(xh0 + HALL);
  const xb = r2(xh1 + snap((W - xh1) * 0.55));      // the shower room, then the utility room
  const kx = snap(W * 0.56);                        // living room | kitchen
  const mid = snap((xh0 + xh1) / 2);                // the two bedrooms upstairs that face the garden
  const stair = { x0: r2(xh0 + HI + 0.03), y0: r2(D - HO - 0.03 - length), y1: r2(D - HO - 0.03) };

  const ids = new Map<string, number>();
  const oid = (wall: string, type: string) => {
    const k = `${wall}-${type === 'window' ? 'win' : type}`, n = (ids.get(k) ?? 0) + 1;
    ids.set(k, n);
    return `${k}${n}`;
  };
  const wall = (id: string, from: [number, number], to: [number, number], comment?: string, outer?: boolean): Wall => ({ id, from, to, openings: [], ...(outer ? { outer } : {}), ...(comment ? { comment } : {}) });
  const outer = (pre: string) => ({
    S: wall(`${pre}-s`, [0, 0], [W, 0], 'the outer walls, anticlockwise from the south-west corner', true), E: wall(`${pre}-e`, [W, 0], [W, D], undefined, true),
    N: wall(`${pre}-n`, [W, D], [0, D], undefined, true), Wd: wall(`${pre}-w`, [0, D], [0, 0], undefined, true),
  });
  /** An opening from `a` to `b` in world x or y, on a wall along that axis (offsets run from the wall's `from`). */
  const cut = (w: Wall, a: number, b: number, o: Omit<Opening, 'offset' | 'width' | 'id'>) => {
    const axis = w.from[1] === w.to[1] ? 0 : 1, up = w.to[axis] > w.from[axis];
    w.openings.push({ ...o, offset: r2(up ? a - w.from[axis] : w.from[axis] - b), width: r2(b - a), id: oid(w.id, o.type) });
  };
  /** A window of this width centred on `at`. */
  const win = (w: Wall, at: number, width: number, o: { sill?: number; head?: number } = {}) => {
    const a = snap(at - width / 2);
    cut(w, a, r2(a + width), { type: 'window', ...o });
  };
  const door = (w: Wall, a: number, width: number, room: string, opens: string, hinge = 'start') =>
    cut(w, r2(a), r2(a + width), { type: 'door', door: { name: nm('{room} door', room), hinge, opens } });

  const room = (key: string, name: string, rect: [number, number, number, number], floor: string): RoomOut => ({ key, name, rects: [rect], floor });
  const list = () => {
    const furniture: FloorOut['furniture'] = [];
    return { furniture, thing: (item: Record<string, unknown>, comment?: string) => furniture.push({ item, ...(comment ? { comment } : {}) }) };
  };
  const bedName = (n: number) => say('Bedroom {n}', { n });

  // ---- ground floor
  const ground: FloorOut = (() => {
    const { S, E, N, Wd } = outer('g');
    const across = wall('g-mid', [0, c], [W, c], 'the wall between the garden side and the street side');
    const bedE = wall('g-bed-e', [xh0, c], [xh0, D], 'walls of the hall, the shower room and the utility room');
    const bathW = wall('g-bath-w', [xh1, c], [xh1, D]);
    const utilW = wall('g-util-w', [xb, c], [xb, D]);
    const liv = wall('g-liv-e', [kx, 0], [kx, c], 'the living room opens into the kitchen');
    const names_ = { living: say('Living room'), kitchen: say('Kitchen'), bedroom: say('Bedroom'), hall: say('Hall'), bath: say('Shower room'), utility: say('Utility room') };

    // the garden side
    win(S, 2.2, 2.0, { sill: 0.5 });
    cut(S, r2(kx - 1.7), r2(kx - 0.8), { type: 'door', door: { name: nm('Terrace door'), hinge: 'start', opens: 's', glass: [0.12, 0.78] } });
    win(S, (kx + W) / 2, 1.6);
    // the street side: the front door beside the stair, opening out as Swedish front doors do
    const doorX0 = r2(stair.x0 + 1.9 + 0.1);
    cut(N, doorX0, r2(doorX0 + 1.0), { type: 'door', door: { name: nm('Front door'), hinge: 'end', opens: 'n', glass: [0.7, 0.86] } });
    win(N, xh0 / 2, 1.2);
    win(N, xh1 + 0.65, 0.6, { sill: 1.3, head: 2.0 });
    win(N, (xb + W) / 2, 0.7, { sill: 1.2 });
    // the gables
    win(Wd, c / 2, 1.6);
    win(Wd, (c + D) / 2, 1.2);

    cut(liv, snap((c - Math.min(2.2, c - 1)) / 2), r2(snap((c - Math.min(2.2, c - 1)) / 2) + Math.min(2.2, snap(c - 1))), { type: 'open' });
    door(across, kx - 1.15, 0.9, names_.living, 's', 'end');
    door(across, xb + 0.15, 0.8, names_.utility, 'n');
    door(bedE, c + 0.15, 0.9, names_.bedroom, 'w');
    door(bathW, c + 0.2, 0.8, names_.bath, 'e');

    const { furniture, thing } = list();
    const sofaX = r2(Math.min(2.4, kx - 3.0));
    thing({ type: 'rug', at: [sofaX, r2(c - 1.45)], size: [2.8, 1.8], material: 'rug', name: nm('Living room rug') }, 'the living room: a sofa facing the garden, a coffee table, an armchair');
    thing({ type: 'sofa', at: [sofaX, r2(c - HI - 0.47)], rot: 180, size: [2.2, 0.92], material: 'fabric', name: nm('Sofa') });
    thing({ type: 'table', model: 'tableCoffee', at: [sofaX, r2(c - 1.55)], size: [1.1, 0.6, 0.4], name: nm('Coffee table') });
    thing({ type: 'armchair', at: [0.7, r2(c - 2.3)], rot: -90, material: 'fabric_light', name: nm('Armchair') });
    thing({ type: 'bookcase', at: [r2(kx - 1.85), r2(c - HI - 0.19)], rot: 180, size: [0.9, 0.35, 2], name: nm('Bookcase') });

    const len = r2(Math.min(3.0, c - 1.2));
    thing({ type: 'kitchen', at: [r2(W - HO - 0.31), r2(HO + 0.1 + len / 2)], rot: 90, size: [len, 0.62], material: 'cabinet', name: nm('Kitchen') }, 'the kitchen: units along the gable wall, a table for four');
    const tx = snap((kx + W - HO - 0.62) / 2), ty = snap(c / 2);
    thing({ type: 'table', at: [tx, ty], size: [0.9, 1.4], material: 'oak', name: nm('Dining table') });
    for (const [dx, dy, rot] of [[-0.6, -0.35, -90], [-0.6, 0.35, -90], [0.6, -0.35, 90], [0.6, 0.35, 90]] as const) {
      thing({ type: 'chair', at: [r2(tx + dx), r2(ty + dy)], rot, name: nm('Dining chair') });
    }

    thing({ type: 'bed', at: [r2(HO + 1.02), r2(c + (D - c) / 2 + 0.25)], rot: -90, size: [1.6, 2.0], frame: 'oak', name: nm('{room} bed', names_.bedroom) }, 'the bedroom: a double bed and a wardrobe');
    thing({ type: 'wardrobe', at: [1.0, r2(c + HI + 0.31)], size: [1.5, 0.6, 2.1], name: nm('{room} wardrobe', names_.bedroom) });

    thing({ type: 'wardrobe', at: [r2(xh1 - HI - 0.31), r2(D - HO - 0.85)], rot: 90, size: [1.6, 0.6, 2.1], name: nm('{room} wardrobe', names_.hall) }, 'coats in the hall');

    thing({ type: 'toilet', at: [r2(xh1 + 0.45), r2(D - HO - 0.33)], rot: 180, name: nm('{room} toilet', names_.bath) }, 'the shower room');
    thing({ type: 'shower', at: [r2(xb - HI - 0.47), r2(D - HO - 0.47)], size: [0.9, 0.9], name: nm('{room} shower', names_.bath) });
    thing({ type: 'washbasin', at: [r2(xb - HI - 0.25), r2(c + 0.75)], rot: 90, name: nm('{room} basin', names_.bath) });

    thing({ type: 'washer', at: [r2(W - HO - 0.33), r2(D - HO - 0.33)], rot: 180, name: nm('Washing machine') }, 'the utility room: washing and shelves');
    thing({ type: 'bookcase', at: [r2(xb + HI + 0.19), r2(D - HO - 0.9)], rot: -90, size: [1.2, 0.35, 2], name: nm('{room} shelves', names_.utility) });

    const rooms = [
      room('living', names_.living, [0, 0, kx, c], 'wood_floor'), room('kitchen', names_.kitchen, [kx, 0, W, c], 'wood_floor'),
      room('bedroom', names_.bedroom, [0, c, xh0, D], 'wood_floor'), room('hall', names_.hall, [xh0, c, xh1, D], 'stone_tiles'),
      room('shower', names_.bath, [xh1, c, xb, D], 'floor_tiles'), room('utility', names_.utility, [xb, c, W, D], 'floor_tiles'),
    ];
    const stairs = [{ rect: [stair.x0, stair.y0, r2(stair.x0 + 1.9), stair.y1], up: 'n', shape: 'u', turn: 'right', width: 0.9, landing: 0.9, rise, material: 'oak', railing: 'both' }];
    return { id: 'ground', name: say('Ground floor'), z: 0, height: h, facade, walls: [S, E, N, Wd, across, bedE, bathW, utilW, liv], rooms, stairs, balconies: [], furniture };
  })();

  // ---- upper floor, under the roof
  const upper: FloorOut = (() => {
    const { S, E, N, Wd } = outer('u');
    const across = wall('u-mid', [0, c], [W, c], 'the wall between the bedrooms facing the garden and the rest');
    const party = wall('u-bed', [mid, 0], [mid, c], 'between the two of them');
    const bedE = wall('u-bed-e', [xh0, c], [xh0, D], 'walls of the landing');
    const bathW = wall('u-bath-w', [xh1, c], [xh1, D]);
    const n2 = bedName(2), n3 = bedName(3), n4 = bedName(4), landing = say('Landing|room'), bath = say('Bathroom');

    // windows in the gables, where the slope leaves them room
    const wy = r2(Math.min(Math.max(c / 2, 2.1), c - 0.95));
    for (const w of [Wd, E]) { win(w, wy, 1.2, { sill: 0.9, head: 2.1 }); win(w, r2(D - wy), 1.2, { sill: 0.9, head: 2.1 }); }

    door(across, mid - 1.05, 0.9, n2, 's', 'end');
    door(across, mid + 0.15, 0.9, n3, 's');
    door(bedE, c + 0.15, 0.9, n4, 'w');
    door(bathW, c + 0.2, 0.8, bath, 'e');

    const { furniture, thing } = list();
    // the two facing the garden: a desk under the dormer, the bed against the wall behind, by the gable
    for (const [n, name, x0, x1, bx, wx] of [[2, n2, 0, mid, r2(HO + 0.8), r2(HO + 1.7 + 0.7)], [3, n3, mid, W, r2(W - HO - 0.8), r2(mid + 1.2 + 0.7)]] as const) {
      thing({ type: 'bed', at: [bx, r2(c - HI - 1.02)], rot: 180, size: [1.4, 2.0], frame: 'oak', name: nm('{room} bed', name) }, `bedroom ${n}: a desk under the dormer, the bed and the wardrobe where the ceiling is high`);
      thing({ type: 'wardrobe', at: [wx, r2(c - HI - 0.31)], rot: 180, size: [1.4, 0.6, 2.1], name: nm('{room} wardrobe', name) });
      const dx = r2((x0 + x1) / 2);
      thing({ type: 'desk', at: [dx, r2(HO + 0.36)], size: [1.2, 0.6], material: 'oak', name: nm('Desk') });
      thing({ type: 'chair', model: 'chairDesk', at: [dx, r2(HO + 0.95)], rot: 180, size: [0.6, 0.6, 1.0], name: nm('Desk chair') });
      // low shelves against the knee wall, at the end by the other bedroom
      thing({ type: 'bookcase', at: [r2(n === 2 ? mid - HI - 0.7 : mid + HI + 0.7), r2(HO + 0.19)], size: [1.2, 0.35, 0.8], name: nm('{room} shelves', name) });
    }
    thing({ type: 'bed', at: [r2(HO + 1.02), r2(D - HO - 0.5)], rot: -90, size: [0.9, 2.0], frame: 'oak', name: nm('{room} bed', n4) }, 'bedroom 4: the bed along the knee wall, a desk by the gable window');
    thing({ type: 'wardrobe', at: [r2(HO + 0.65), r2(c + HI + 0.31)], size: [1.2, 0.6, 2.1], name: nm('{room} wardrobe', n4) });
    thing({ type: 'desk', at: [r2(HO + 0.31), r2(D - wy)], rot: -90, size: [1.1, 0.6], material: 'oak', name: nm('Desk') });
    thing({ type: 'chair', model: 'chairDesk', at: [r2(HO + 0.9), r2(D - wy)], rot: 90, size: [0.6, 0.6, 1.0], name: nm('Desk chair') });

    thing({ type: 'bookcase', at: [r2(xh1 - HI - 0.65), r2(D - HO - 0.19)], rot: 180, size: [1.2, 0.35, 0.9], name: nm('{room} shelves', landing) }, 'low shelves under the slope on the landing');

    thing({ type: 'bathtub', at: [r2(W - HO - 0.9), r2(D - HO - 0.45)], rot: 180, name: nm('{room} bathtub', bath) }, 'the bathroom: the bath under the slope');
    thing({ type: 'toilet', at: [r2(xh1 + 2.35), r2(c + HI + 0.33)], name: nm('{room} toilet', bath) });
    thing({ type: 'shower', at: [r2(W - HO - 0.47), r2(c + HI + 0.47)], size: [0.9, 0.9], name: nm('{room} shower', bath) });
    thing({ type: 'washbasin', at: [r2(xh1 + 1.45), r2(c + HI + 0.25)], name: nm('{room} basin', bath) });

    const rooms = [
      room('bedroom2', n2, [0, 0, mid, c], 'wood_floor'), room('bedroom3', n3, [mid, 0, W, c], 'wood_floor'),
      room('bedroom4', n4, [0, c, xh0, D], 'wood_floor'), room('landing', landing, [xh0, c, xh1, D], 'wood_floor'),
      room('bathroom', bath, [xh1, c, W, D], 'floor_tiles'),
    ];
    return { id: 'upper', name: say('Upper floor'), z: r2(h + SLAB), height: h, facade, walls: [S, E, N, Wd, across, party, bedE, bathW], rooms, stairs: [], balconies: [], furniture, extra: { ceiling: { knee } } };
  })();

  // two gable dormers over the desks, their windows from just above the roof at their fronts
  // the roof's own thickness stands some 17 cm over the line the knee wall and the pitch give
  const setback = 0.25, sill = r2(Math.ceil((knee + setback * Math.tan((pitch * Math.PI) / 180) + 0.2) * 20 - 1e-9) / 20);
  const dormer = (at: number) => ({ type: 'gable', side: 's', at: r2(at), width: 1.8, setback, window: { width: 1.3, sill, head: r2(h - 0.15) } });
  // roof windows in the slope to the street: bedroom 4, the landing and the bathroom
  const light = (at: number) => ({ side: 'n', at: r2(at), up: 0.45 });
  const roof = {
    ridge: 'x', overhang: { eaves: 0.5, gables: 0.3 }, fascia: 'white', barge: 'white',
    dormers: [dormer(mid / 2), dormer((mid + W) / 2)],
    windows: [light(xh0 / 2), light(xh1 - 0.9), light((xh1 + W) / 2 - 0.2)],
  };
  return { floors: [ground, upper], living: [0, kx], doorX: r2(stair.x0 + 1.9 + 0.6), roof };
}
