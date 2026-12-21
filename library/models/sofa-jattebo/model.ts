// Corner sofa in the style of the IKEA JÄTTEBO: 1-seat modules with backrests, a chaise longue at one end
// and a backless seat module at the other, so it forms a U. Measured from the owner's living-room sofa
// (3.05 x 2.29 x 0.71 m). CC0.
// Generated, not drawn: `bun run library:build` writes model.glb and model.json from this file.
// The model faces -y (the glTF convention, facing "s"), chaise on the west side as read; the builder
// turns it to face north at rot 0 with the chaise on the east.
import { Mesh } from '../../../src/geom/mesh.ts';
import { material, roundBox, centred } from '../../../tools/library/shapes.ts';
import type { ModelMeta } from '../../../tools/library/types.ts';

export interface Params {
  seats: number;            // 1-seat modules with backrests along the back
  seatWidth: number;
  chaiseWidth: number;
  depth: number;            // module depth
  chaiseLength: number;
  backThickness: number;
  sideBack: number;         // the chaise's outer backrest runs this far from the back edge
  baseHeight: number;
  seatHeight: number;
  height: number;
  backlessEnd: boolean;     // the extra seat module in front of the outermost 1-seat module
  chaise: boolean;
  gap: number;              // a hairline between modules and cushions, so they read as pieces
  bevel: number;
}

export const defaults: Params = {
  seats: 3, seatWidth: 0.70, chaiseWidth: 0.95, depth: 0.95, chaiseLength: 2.29, backThickness: 0.25,
  sideBack: 1.20, baseHeight: 0.24, seatHeight: 0.46, height: 0.71, backlessEnd: true, chaise: true, gap: 0.008, bevel: 0.025,
};

export const meta: ModelMeta = {
  id: 'sofa-jattebo',
  name: 'Sofa, U-shaped (JÄTTEBO style)',
  category: 'Sofa',
  facing: 's',
  copy_of: 'IKEA JÄTTEBO, 3-seat modules with chaise longue and one backless seat module, Samsala blue',
  measured: true,
  source: 'make_sofa.py of the first house (Blender), rewritten with the home-studio mesh kernel; dimensions measured with a tape',
  author: 'home-studio',
  materials: {
    base: { color: '#273f71', rough: 0.95, role: 'fabric_dark', note: 'the module bases' },
    cushion: { color: '#2d467a', rough: 0.95, role: 'fabric', note: 'seat and back cushions, a shade lighter' },
  },
  default_materials: { fabric: '#2d467a' },
  variants: {
    seats: 'number of 1-seat modules with a backrest (default 3)',
    chaise: 'chaise longue at one end (default true)',
    backlessEnd: 'backless seat module at the other end (default true)',
  },
};

export function build(over: Partial<Params> = {}): Mesh {
  const p = { ...defaults, ...over };
  const base = material('base', meta.materials.base.color, 0.95), cushion = material('cushion', meta.materials.cushion.color, 0.95);
  const m = new Mesh();
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat = cushion) =>
    roundBox(m, x0 + p.gap, y0 + p.gap, z0, x1 - p.gap, y1 - p.gap, z1, p.bevel, mat);
  const module = (x: number, y: number, back = true) => {
    box(x, x + p.seatWidth, y, y + p.depth, 0, p.baseHeight, base);
    box(x, x + p.seatWidth, y + (back ? p.backThickness : 0), y + p.depth, p.baseHeight, p.seatHeight);
    if (back) box(x, x + p.seatWidth, y, y + p.backThickness, p.baseHeight, p.height);
  };
  for (let i = 0; i < p.seats; i++) module(i * p.seatWidth, 0);
  if (p.backlessEnd) module(0, p.depth, false);
  let total = p.seats * p.seatWidth, front = p.depth;
  if (p.chaise) {
    const c0 = total, c1 = total + p.chaiseWidth, L = p.chaiseLength, B = p.backThickness;
    box(c0, c1, 0, L, 0, p.baseHeight, base);
    box(c0, c1, 0, B, p.baseHeight, p.height);                           // backrest along the back
    box(c1 - B, c1, B, p.sideBack, p.baseHeight, p.height);              // backrest along the outer side
    box(c0, c1 - B, B, p.sideBack, p.baseHeight, p.seatHeight);          // seat beside the side backrest
    box(c0, c1, p.sideBack, L, p.baseHeight, p.seatHeight);              // the lounging part
    total = c1; front = Math.max(front, L);
  }
  return centred(m, total / 2, front / 2, 180);
}
