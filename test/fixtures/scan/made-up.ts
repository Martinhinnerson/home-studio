// Made-up room scans in Apple RoomPlan's JSON (#389): walls as the faces a phone sees (no thickness), with their own origin
// and direction. No real home is in here.
export interface MadeUp {
  walls: [x0: number, y0: number, x1: number, y1: number, confidence?: 'high' | 'medium' | 'low'][];
  /** on a wall (by its number): its middle along it from the start, width, height, and the sill of a window */
  doors?: [wall: number, along: number, width: number, height?: number][];
  windows?: [wall: number, along: number, width: number, height: number, sill: number][];
  objects?: [category: string, x: number, y: number, w: number, d: number, h: number, rot?: number, confidence?: 'high' | 'medium' | 'low'][];
  sections?: [label: string, x: number, y: number][];
  height?: number; story?: number;
}
const id = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;

/** A CapturedRoom of the room, seen from an origin at (ox, oy) by a phone turned `deg` degrees. */
export function roomPlan(m: MadeUp, from: { deg?: number; ox?: number; oy?: number } = {}): Record<string, unknown> {
  const a = ((from.deg ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), H = m.height ?? 2.5, story = m.story ?? 0, base = (m.story ?? 0) * 2.8 - 1.4;
  const at = (x: number, y: number) => { const X = x - (from.ox ?? 0), Y = y - (from.oy ?? 0); return [c * X - s * Y, s * X + c * Y] as const; };
  // local x along the wall, y up, in RoomPlan's (x, up, -y)
  const pose = (x: number, y: number, up: number, dir: number) => { const [X, Y] = at(x, y), d = dir + a; return [Math.cos(d), 0, -Math.sin(d), 0, 0, 1, 0, 0, Math.sin(d), 0, Math.cos(d), 0, X, up, -Y, 1]; };
  const wall = (i: number) => { const [x0, y0, x1, y1] = m.walls[i]!, L = Math.hypot(x1 - x0, y1 - y0); return { x0, y0, ux: (x1 - x0) / L, uy: (y1 - y0) / L, L, dir: Math.atan2(y1 - y0, x1 - x0) }; };
  const surface = (n: number, category: string, dimensions: number[], transform: number[], parent: string | null, conf = 'high') => ({ identifier: id(n), parentIdentifier: parent, category: { [category]: {} }, confidence: { [conf]: {} }, dimensions, transform, curve: null, story });
  const hole = (n: number, category: string, i: number, along: number, w: number, h: number, sill: number) => { const l = wall(i); return surface(n, category, [w, h, 0], pose(l.x0 + l.ux * along, l.y0 + l.uy * along, base + sill + h / 2, l.dir), id(i)); };
  return {
    version: 2, story,
    walls: m.walls.map((w, i) => { const l = wall(i); return surface(i, 'wall', [l.L, H, 0], pose((w[0] + w[2]) / 2, (w[1] + w[3]) / 2, base + H / 2, l.dir), null, w[4]); }),
    doors: (m.doors ?? []).map(([i, along, w, h = 2.05], k) => hole(100 + k, 'door', i, along, w, h, 0)),
    windows: (m.windows ?? []).map(([i, along, w, h, sill], k) => hole(200 + k, 'window', i, along, w, h, sill)),
    openings: [],
    objects: (m.objects ?? []).map(([category, x, y, w, d, h, rot = 0, conf], k) => ({ identifier: id(300 + k), category: { [category]: {} }, confidence: { [conf ?? 'high']: {} }, dimensions: [w, h, d], transform: pose(x, y, base + h / 2, (rot * Math.PI) / 180), story })),
    sections: (m.sections ?? []).map(([label, x, y]) => { const [X, Y] = at(x, y); return { label, center: [X, 0, -Y], story }; }),
  };
}

/** A house 8 x 5 m to the middles of its walls: a big room to the west (5 m), a small one to the east. */
export const HOUSE = `# a comment that must survive
house: Made up
defaults: {outer_wall: 0.3, wall: 0.12, height: 2.5}
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{id: front, type: door, offset: 1, width: 0.9}]}
      - {id: east, from: [8, 0], to: [8, 5], outer: true}
      - {id: north, from: [8, 5], to: [0, 5], outer: true}
      - {id: west, from: [0, 5], to: [0, 0], outer: true}
      - {id: between, from: [5, 0], to: [5, 5]}
    rooms:
      - {key: big, name: Den, points: [[0, 0], [5, 0], [5, 5], [0, 5]]}
      - {key: small, name: Nook, points: [[5, 0], [8, 0], [8, 5], [5, 5]]}
    furniture: []
`;
/** The big room as a phone sees it, face to face, with its front door, a window and a sofa the house does not have. */
export const BIG_ROOM: MadeUp = {
  walls: [[0.15, 0.15, 4.94, 0.15], [4.94, 0.15, 4.94, 4.85], [4.94, 4.85, 0.15, 4.85], [0.15, 4.85, 0.15, 0.15]],
  doors: [[0, 1.3, 0.9]], windows: [[2, 2, 1.4, 1.2, 0.9]],
  objects: [['sofa', 2.5, 4.2, 2.1, 0.9, 0.8, 180], ['chair', 1, 2.5, 0.5, 0.5, 0.9, 0, 'low']], sections: [['livingRoom', 2.5, 2.5]],
};
/** The same room with the wall to the small one 30 cm further east. */
export const WIDER: MadeUp = { ...BIG_ROOM, walls: [[0.15, 0.15, 5.24, 0.15], [5.24, 0.15, 5.24, 4.85], [5.24, 4.85, 0.15, 4.85], [0.15, 4.85, 0.15, 0.15]], windows: [], objects: [] };
