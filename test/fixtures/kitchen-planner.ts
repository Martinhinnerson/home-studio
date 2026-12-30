// A made-up kitchen planner project (#1025, #1028) in the planner's own JSON shape, and a made-up house it fits.
// Nothing here comes from a real kitchen: a room 3 x 2.5 m inside, cabinets of the usual catalogue sizes.

/** A placement as the planner writes it: column-major 4x4, millimetres, turned `deg` counter-clockwise. */
const at = (x: number, y: number, z: number, deg: number) => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y, z, 1];
};
const cfg = (o: Record<string, unknown>) => Object.entries(o).map(([paramID, value]) => ({ paramID, paramType: 1, value }));
const base = (x: number, y: number, deg: number, w: number, more: Record<string, unknown> = {}, tags: string[] = []) =>
  ({ transfo: at(x, y, 0, deg), parametersConfig: cfg({ width: w, depth: 600, height: 802, legHeight: 80, worktopThick: 28, ...more }), productInfo: { freeTags: tags } });

// walls 100 mm thick round 0..3000 x 0..2500 (open to the south); the run along the north wall (y = 2500), its fronts
// looking south (the planner's 0°), a tall fridge cabinet on the east wall looking west (the planner's -90°), and a corner
// filler whose worktop fills the north-east corner (its box reaches 600 mm left of and above its place, 75 mm right and below)
export const PROJECT = {
  version: 6,
  core: { buildingDocument: { buildings: [{ levels: [{
    walls: [[[-50, 2550], [3050, 2550]], [[3050, 2550], [3050, -50]], [[-50, 2550], [-50, -50]]].map(([a, b]) => ({ edge: { vertices: [{ x: a![0], y: a![1] }, { x: b![0], y: b![1] }] }, thickness: 100 })),
    furnitures: [
      base(400, 2200, 0, 800, { sink: 'x', drawer_high: 'x', pushOpener_HighDrawer1: null, pushOpener_HighDrawer2: null }),
      base(1100, 2200, 0, 600, { dishWasher: 'x' }),
      base(1800, 2200, 0, 800, { hobAssembly: 'x', drawer_med: 'x' }, ['navBaseCabinetForHob']),
      { transfo: at(1800, 2312, 1480, 0), parametersConfig: cfg({ width: 800, depth: 376, height: 800 }) },
      { transfo: at(2700, 1100, 0, -90), parametersConfig: cfg({ width: 600, depth: 600, height: 2200, legHeight: 80, ghostFridge: 'x' }) },
      { transfo: at(2925, 1900, 0, 0), parametersConfig: cfg({ width: 100, depth: 600, height: 800, legHeight: 80, fillerPiece: 'x', leftDepth: 600, rightDepth: 600 }), boundingBox: { min: { x: -600, y: -75 }, max: { x: 75, y: 600 } } },
      { transfo: at(500, 1000, 0, 0), parametersConfig: cfg({ width: 504, depth: 1504, height: 1 }) },
      { transfo: at(0, 0, 0, 0), parametersConfig: cfg({ isKitchenLinear: true }) },
    ],
  }] }] } },
};

/** A made-up house with the same room (0.1..3.1 x 0.1..2.6 inside) and an old kitchen unit where the new one goes. */
export const KITCHEN_HOUSE = `house: Made up kitchen
defaults: {outer_wall: 0.2, wall: 0.1, height: 2.5}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [3.2, 0], outer: true, openings: [{id: front, type: door, offset: 1.2, width: 0.9}]}
      - {id: east, from: [3.2, 0], to: [3.2, 2.7], outer: true}
      - {id: north, from: [3.2, 2.7], to: [0, 2.7], outer: true}
      - {id: west, from: [0, 2.7], to: [0, 0], outer: true}
    rooms:
      - {key: kitchen, name: Kitchen, points: [[0.1, 0.1], [3.1, 0.1], [3.1, 2.6], [0.1, 2.6]]}
    furniture:
      - {type: kitchen_unit, id: old-unit, unit: base_door, at: [1.2, 2.29], rot: 180, size: [0.6, 0.62, 0.91]}
`;
