// A made-up kitchen planner project (#1025, #1028, #1029, #1031) in the planner's own JSON shape, and a made-up house it fits.
// Nothing here comes from a real kitchen: a room 3 x 2.5 m inside, cabinets of the usual catalogue sizes.

/** A placement as the planner writes it: column-major 4x4, millimetres, turned `deg` counter-clockwise. */
const at = (x: number, y: number, z: number, deg: number) => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, x, y, z, 1];
};
/** A design tree's sketch: a plane `z` mm up and its edges (lines between two points, mm). */
const sketch = (z: number, edges: number[][][]) => ({ sketch: { plane: { O_x: 0, O_y: 0, O_z: z, N_x: 0, N_y: 0, N_z: 1, X_x: 1, X_y: 0, X_z: 0 },
  edges: edges.map(([a, b]) => ({ type: 'EdgeLine', vertices: [{ x: a![0], y: a![1] }, { x: b![0], y: b![1] }] })) } });
const ids = <T,>(a: T[]) => a.map((s, id) => ({ id, ...s }));
const rect = (x0: number, y0: number, x1: number, y1: number) => [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]];
/** An operation of a design tree: 1 a sketch's face, 3 a face pulled up `numbers[0]` mm, 4 a profile swept along a path, 7 the first result less the others. */
const op = (id: number, type: number, sketches: number[], from: number[] = [], numbers: number[] = []) =>
  ({ id, gmOperator: { id, type, sketches, numbers, resultsOpe: from.map((idOpe) => ({ idOpe, dimension: 3 })) } });
const cfg = (o: Record<string, unknown>) => Object.entries(o).map(([paramID, value]) => ({ paramID, paramType: 1, value }));
const base = (x: number, y: number, deg: number, w: number, more: Record<string, unknown> = {}, tags: string[] = []) =>
  ({ transfo: at(x, y, 0, deg), parametersConfig: cfg({ width: w, depth: 600, height: 802, legHeight: 80, worktopThick: 28, ...more }), productInfo: { freeTags: tags } });

// walls 100 mm thick round 0..3000 x 0..2500 (the south side half a wall with a door, half open); the run along the north wall (y = 2500), its fronts
// looking south (the planner's 0°), with a sink and its tap, a dishwasher and a hob with its own extractor; on the east
// wall looking west (the planner's -90°) a tall fridge cabinet and a tall oven cabinet with a microwave (#1030), each
// with a cover panel on its open end (the oven's also put in as a piece of its own, as the planner may do); and a corner
// filler whose worktop fills the north-east corner (its box reaches 600 mm left of and above its place, 75 mm right and below)
export const PROJECT = {
  version: 6,
  core: { buildingDocument: { buildings: [{ levels: [{
    wallHeight: 2500,
    walls: ([['w-n', [-50, 2550], [3050, 2550]], ['w-e', [3050, 2550], [3050, -50]], ['w-w', [-50, 2550], [-50, -50]], ['w-s', [-50, -50], [1500, -50]]] as const)
      .map(([uuid, a, b]) => ({ uuid, edge: { vertices: [{ x: a[0], y: a[1] }, { x: b[0], y: b[1] }] }, height: 2500, thickness: 100 })),
    // the room (#1031): a window in the west wall, a door in the south wall's half, the rest of the south side open (a
    // room separator, a line without a wall), and the room by the ids of the lines round it
    bays: [
      { transfo: at(-50, 1250, 900, 90), parametersConfig: cfg({ width: 1200, height: 1200 }) },
      { transfo: at(700, -50, 0, 0), parametersConfig: cfg({ width: 900, height: 2100, opening_side: 1 }) },
      { transfo: at(5000, 5000, 900, 0), parametersConfig: cfg({ width: 600, height: 600 }) },
    ],
    roomSeparators: [{ uuid: 's-1', edge: { vertices: [{ x: 1500, y: -50 }, { x: 3050, y: -50 }] } }],
    rooms: [{ label: 'Kitchen', idOrigin: [{ uuid: 'w-n', type: 'WallLeft' }, { uuid: 'w-e', type: 'WallLeft' }, { uuid: 'w-w', type: 'WallRight' }, { uuid: 'w-s', type: 'WallLeft' }, { uuid: 's-1', type: 'WallLeft' }] }],
    furnitures: [
      base(400, 2200, 0, 800, { sink: 'x', tap: 'x', drawer_high: 'x', pushOpener_HighDrawer1: null, pushOpener_HighDrawer2: null }),
      base(1100, 2200, 0, 600, { dishWasher: 'x' }),
      base(1800, 2200, 0, 800, { hobAssembly: 'x', extractorHob: 'x', drawer_med: 'x', handle: { dbId: 'h-1' } }, ['navBaseCabinetForHob']),
      { transfo: at(1800, 2312, 1480, 0), parametersConfig: cfg({ width: 800, depth: 376, height: 800, handle: null, pushOpener: null }) },
      { transfo: at(2700, 1500, 0, -90), parametersConfig: cfg({ width: 600, depth: 600, height: 2200, legHeight: 80, ghostFridge: 'x', leftCoverOption: true, rightCoverOption: false }) },
      { transfo: at(2700, 900, 0, -90), parametersConfig: cfg({ width: 600, depth: 600, height: 2200, legHeight: 80, oven: 'x', micro: 'x', drawer_high: 'x', rightCoverOption: true, rightCoverPanelThickness: 12 }) },
      { transfo: at(2690, 594, 0, -90), parametersConfig: cfg({ width: 12, depth: 620, height: 2280, coverPanel: 'x' }) },
      { transfo: at(2212, 2312, 1480, 0), parametersConfig: cfg({ width: 25, depth: 376, height: 800, fillerPiece: 'x' }) },
      { transfo: at(2925, 1900, 0, 0), parametersConfig: cfg({ width: 100, depth: 600, height: 800, legHeight: 80, fillerPiece: 'x', leftDepth: 600, rightDepth: 600 }), boundingBox: { min: { x: -600, y: -75 }, max: { x: 75, y: 600 } } },
      { transfo: at(500, 1000, 0, 0), parametersConfig: cfg({ width: 504, depth: 1504, height: 1 }) },
      { transfo: at(0, 0, 0, 0), parametersConfig: cfg({ isKitchenLinear: true }) },
      // the worktop run as drawn: one board from the west wall to the fridge, 35 mm out past the cabinets' frames, with the sink's cut-out
      { uuid: 'run-top', transfo: at(1200, 2182.5, 882, 0), parametersConfig: cfg({ isKitchenLinear: true }), embedResourceInfo: { designTree: {
        sketches: ids([sketch(0, rect(-1200, -317.5, 1200, 317.5)), sketch(0, rect(-1300, -250, -700, 200))]),
        gmOperators: [op(0, 1, [0]), op(1, 1, [1]), op(2, 7, [], [0, 1]), op(3, 3, [], [2], [28])] } } },
      // the plinth run along the fronts, 10 mm thick and 80 high, round to the fridge's front
      { uuid: 'run-plinth', transfo: at(0, 0, 0, 0), parametersConfig: cfg({ isKitchenLinear: true }), embedResourceInfo: { designTree: {
        sketches: ids([sketch(80, [[[0, 1950], [2450, 1950]], [[2450, 1950], [2450, 1400]]]), sketch(0, rect(0, -80, 10, 0))]),
        gmOperators: [op(0, 4, [0, 1])] } } },
    ],
  }] }] } },
  linkedStacks: [{
    linkedApps: [{
      data: { furnitureToLinearTypeMap: { furnitureLinearTypeMap: { 'run-top': 'Worktop', 'run-plinth': 'Plinth' } } },
      // the chosen style: green fronts below, white ones on the wall, an oak worktop and a plinth the file says nothing of
      linkedDistribs: [{ data: { style: { baseCabinetFrontID: 'f-1', wallCabinetFrontID: 'f-2', drawerFrontID: 'f-1', worktopID: 'w-1', plinthID: 'p-1', handleID: '' } } }],
    }],
    productResourceInfos: [
      { id: 'f-1', resourceInfo: { parameters: [{ id: 'range_param-common-filters_color', type: 4, value: 'range_param-common-filters_color_green' }] } },
      { id: 'f-2', resourceInfo: { parameters: [{ id: 'range_param-common-filters_color', type: 4, value: 'range_param-common-filters_color_white' }] } },
      { id: 'w-1', resourceInfo: { parameters: [{ id: 'worktopMaterial', type: 4, value: 'oak' }] } },
      { id: 'p-1', resourceInfo: { parameters: [{ id: 'height', type: 1, value: 80 }] } },
    ],
  }],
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
