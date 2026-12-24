// A model's floor footprint (#529): where a mesh stands on the floor, as a few boxes, so the synchronous clipping, door
// and walkway checks (clearance.ts) see a U-shaped sofa or an L-shaped kitchen run as it is, not as its bounding box.
//
// The mesh below FOOT_HEIGHT is projected to the floor on a FOOT_CELL grid over its plan box; small gaps (between
// legs, slats) are closed, and the occupied cells are merged into rectangles. Boxes are fractions (0..1) of the
// model's own plan box, in the file's own axes (before its `facing` turn), so they stretch with the item's size.
// `null`: the footprint fills (nearly) all of its box, which is then the footprint.
//
// Library models (`lib:<id>`) carry theirs in library/models/<id>/model.json and index.json (`footprint`), written by
// `bun run library:build`. Deterministic: the same mesh always gives the same boxes.
import type { Mesh } from './mesh.ts';
import modelIndex from '../../library/models/index.json';
import kenneyIndex from '../../library/kenney/footprints.json';

/** Grid cell, metres. */
export const FOOT_CELL = 0.1;
/** Only what is below this height above the model's base stands in the way. */
export const FOOT_HEIGHT = 1.2;
/** A footprint covering at least this share of its box is the box. */
const FULL = 0.9;
/** More boxes than this: too ragged to be worth it, the box stands. */
const MAX_BOXES = 24;

/** [x0, y0, x1, y1]: fractions of the model's plan box. */
export type FootBox = [number, number, number, number];

const r3 = (v: number) => Math.round(v * 1000) / 1000;

type P3 = [number, number, number];
/** The part of a convex polygon at or below z (Sutherland-Hodgman on one plane). */
function clipBelow(pts: P3[], z: number): P3[] {
  const out: P3[] = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], ia = a[2] <= z, ib = b[2] <= z;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (z - a[2]) / (b[2] - a[2]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z]); }
  });
  return out;
}

/** The mesh's footprint, or null when its plan box is footprint enough. */
export function meshFootprint(mesh: Mesh, cell = FOOT_CELL, height = FOOT_HEIGHT): FootBox[] | null {
  const bb = mesh.bounds();
  if (!bb) return null;
  const ex = bb.max[0] - bb.min[0], ey = bb.max[1] - bb.min[1];
  if (!(ex > 0 && ey > 0)) return null;
  const nx = Math.max(1, Math.ceil(ex / cell - 1e-9)), ny = Math.max(1, Math.ceil(ey / cell - 1e-9));
  if (nx < 2 && ny < 2) return null;
  const cx = ex / nx, cy = ey / ny, zcut = bb.min[2] + height, step = Math.min(cx, cy) / 3;
  const grid = new Uint8Array(nx * ny);
  const mark = (x: number, y: number) => {
    const i = Math.min(nx - 1, Math.max(0, Math.floor((x - bb.min[0]) / cx))), j = Math.min(ny - 1, Math.max(0, Math.floor((y - bb.min[1]) / cy)));
    grid[j * nx + i] = 1;
  };
  for (const g of mesh.groups.values()) {
    const p = g.pos;
    for (let k = 0; k + 8 < p.length; k += 9) {
      const poly = clipBelow([[p[k], p[k + 1], p[k + 2]], [p[k + 3], p[k + 4], p[k + 5]], [p[k + 6], p[k + 7], p[k + 8]]], zcut);
      for (let f = 1; f + 1 < poly.length; f++) {              // fan: sample each piece on a grid finer than a cell
        const a = poly[0], b = poly[f], c = poly[f + 1];
        const len = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]));
        const n = Math.max(1, Math.ceil(len / step));
        for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++)
          mark(a[0] + ((b[0] - a[0]) * i + (c[0] - a[0]) * j) / n, a[1] + ((b[1] - a[1]) * i + (c[1] - a[1]) * j) / n);
      }
    }
  }
  // close one-cell gaps: dilate, then erode (outside the grid counts as occupied, so the edge does not shrink)
  const at = (g: Uint8Array, i: number, j: number, out: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? out : g[j * nx + i]);
  const morph = (g: Uint8Array, dilate: boolean) => {
    const o = new Uint8Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let v = dilate ? 0 : 1;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const w = at(g, i + di, j + dj, dilate ? 0 : 1);
        if (dilate) v |= w; else v &= w;
      }
      o[j * nx + i] = v;
    }
    return o;
  };
  const closed = morph(morph(grid, true), false);
  let set = 0;
  for (let k = 0; k < closed.length; k++) if (closed[k]) set++;
  if (!set || set >= FULL * nx * ny) return null;
  // greedy rectangles: the first free cell, as far east as it goes, then as far north as the whole run goes
  const used = new Uint8Array(nx * ny), boxes: FootBox[] = [];
  const free = (i: number, j: number) => closed[j * nx + i] && !used[j * nx + i];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!free(i, j)) continue;
    let i1 = i;
    while (i1 + 1 < nx && free(i1 + 1, j)) i1++;
    let j1 = j;
    while (j1 + 1 < ny) {
      let ok = true;
      for (let k = i; k <= i1 && ok; k++) ok = !!free(k, j1 + 1);
      if (!ok) break;
      j1++;
    }
    for (let jj = j; jj <= j1; jj++) for (let ii = i; ii <= i1; ii++) used[jj * nx + ii] = 1;
    boxes.push([r3(i / nx), r3(j / ny), r3((i1 + 1) / nx), r3((j1 + 1) / ny)]);
  }
  return boxes.length > MAX_BOXES ? null : boxes;
}

/** A model's footprint as the checks read it: its boxes (none: its box is its footprint), the way the file faces and its
 *  own size (w, d, h, metres: what an item of it with no size is drawn at). */
export interface ModelFootprint { boxes: FootBox[]; facing?: string; size?: [number, number, number] }

const LIB_FOOTPRINTS = new Map<string, ModelFootprint>();
for (const m of (modelIndex as { models: { model: string; facing?: string; size?: number[]; footprint?: FootBox[] }[] }).models)
  LIB_FOOTPRINTS.set(m.model, { boxes: Array.isArray(m.footprint) ? m.footprint : [], facing: m.facing,
    ...(Array.isArray(m.size) && m.size.length === 3 ? { size: m.size as [number, number, number] } : {}) });

/** A library model (`lib:<id>`) as the library's index has it; undefined when the library has no such model. */
export const libraryFootprint = (model: string): ModelFootprint | undefined => LIB_FOOTPRINTS.get(model);

/** How far a model file is turned to face north at rot 0, degrees (as the builder's `place`): facing s (the glTF way) by
 *  default. */
export const FACING_TURN: Record<string, number> = { s: 180, n: 0, e: 90, w: -90 };

// Kenney kit models (#530): library/kenney/footprints.json (`bun run library:build`) has the footprint of each kit model that
// is not its plan box. The builder always turns a kit model half round (facing s), whatever the item says.
const KENNEY_FOOTPRINTS = new Map<string, ModelFootprint>();
for (const [name, m] of Object.entries((kenneyIndex as unknown as { models: Record<string, { size: number[]; footprint: FootBox[] }> }).models))
  KENNEY_FOOTPRINTS.set(name, { boxes: m.footprint, facing: 's', size: m.size as [number, number, number] });

/** A kit model's footprint by its name (`loungeSofaCorner`); undefined when it is its plan box. */
export const kitFootprint = (name: string): ModelFootprint | undefined => KENNEY_FOOTPRINTS.get(name);
