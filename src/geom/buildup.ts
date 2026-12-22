// A floor's build-up as geometry (#37): which part of the floor has which layers, and the layered
// parts the builder makes of them. The floor's own build-up covers its rooms and its base slab
// (src/geom/base-slab.ts); a room's build-up is used over its floor instead; a zone's over both, on
// whatever floor lies inside it. Stairwell openings are cut away as the room floors are. Layers
// stack down from the floor's level: the first layer's top is 0, each next one lies under the last.
// Without any build-up nothing here is built.

import type { BuildupLayer, Floor } from '../core/spec.ts';
import { layerSpans } from '../core/buildup.ts';
import { baseSlabRects } from './base-slab.ts';
import { clipConvex, clipHalf, minusRect } from './roof-faces.ts';
import { minusWells } from './stairwell.ts';
import { signedArea, type Mesh, type V2 } from './mesh.ts';
import type { Material } from './materials.ts';

/** A part of the floor with one build-up: its layers and its pieces in plan (counter-clockwise). */
export interface BuildupRegion {
  id: string;              // "floor", "room:<key>" or "zone:<n>"
  label: string;           // the floor's, room's or zone's name
  src?: string;            // the room's or zone's place in the house file
  layers: BuildupLayer[];
  polys: V2[][];
}

type R = [number, number, number, number];
const rectPoly = ([x0, y0, x1, y1]: R): V2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

function convex(p: V2[]): boolean {
  let sign = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-12) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** A polygon without a convex one: up to one piece per edge of `by` (outside that edge, inside the ones before). */
export function minusConvex(poly: V2[], by: V2[]): V2[][] {
  const ccw = signedArea(by) > 0 ? by : [...by].reverse();
  const out: V2[][] = [];
  let rest = poly;
  for (let i = 0; i < ccw.length && rest.length; i++) {
    const a = ccw[i], b = ccw[(i + 1) % ccw.length];
    const left = (p: V2) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const outside = clipHalf(rest, (p) => left(p));        // right of a -> b: outside the zone
    if (outside.length) out.push(outside);
    rest = clipHalf(rest, (p) => -left(p));
  }
  return out;
}

/** The floor's pieces under each room (stairwells cut away), as the room floors are laid. */
function roomPieces(f: Floor, r: Floor['rooms'][number]): V2[][] {
  const wells = f.wells ?? [];
  if (r.points?.length) {
    let pieces: V2[][] = [r.points as V2[]];
    if (wells.length && convex(r.points as V2[])) for (const w of wells) for (const h of w.rects) pieces = pieces.flatMap((p) => minusRect(p, h));
    return pieces;
  }
  return r.rects.flatMap((rect) => minusWells(rect as R, wells).map(rectPoly));
}

/** Which part of the floor has which build-up; [] when the floor, its rooms and zones have none. */
export function buildupRegions(f: Floor): BuildupRegion[] {
  const zones = f.buildup_zones ?? [];
  if (!f.buildup?.length && !zones.length && !f.rooms.some((r) => r.buildup?.length)) return [];
  // every piece of floor, with the region it belongs to (null: none)
  const regions: BuildupRegion[] = [];
  const own = f.buildup?.length ? { id: 'floor', label: f.name, layers: f.buildup, polys: [] as V2[][] } : null;
  if (own) regions.push(own);
  let pieces: { poly: V2[]; to: BuildupRegion | null }[] = [];
  for (const r of f.rooms) {
    const reg = r.buildup?.length ? { id: `room:${r.key}`, label: r.name, src: `${r.src}.buildup`, layers: r.buildup, polys: [] } : own;
    if (reg && reg !== own) regions.push(reg);
    for (const poly of roomPieces(f, r)) pieces.push({ poly, to: reg });
  }
  for (const rect of baseSlabRects(f)) pieces.push({ poly: rectPoly(rect), to: own });
  zones.forEach((z, i) => {
    const reg: BuildupRegion = { id: `zone:${i}`, label: z.name, src: z.src, layers: z.buildup, polys: [] };
    regions.push(reg);
    const by = z.points?.length ? (z.points as V2[]) : rectPoly(z.rect as R);
    pieces = pieces.flatMap((p) => {
      const inside = clipConvex(p.poly, by);
      if (!inside.length) return [p];
      return [{ poly: inside, to: reg }, ...minusConvex(p.poly, by).map((poly) => ({ poly, to: p.to }))];
    });
  });
  for (const p of pieces) if (p.to) p.to.polys.push(signedArea(p.poly) > 0 ? p.poly : [...p.poly].reverse());
  return regions.filter((r) => r.polys.length);
}

/** The extras of a build-up layer's part. */
export function layerExtras(reg: BuildupRegion, i: number): Record<string, unknown> {
  const l = reg.layers[i];
  return { role: 'floor_layer', layer: i, layers: reg.layers.length, buildup: reg.id, layer_name: l.name, thickness: l.thickness };
}

/** One layer's mesh: every piece of the region from the layer's bottom to its top. */
export function layerMesh(mesh: Mesh, reg: BuildupRegion, i: number, m: Material): void {
  const [z0, z1] = layerSpans(reg.layers)[i];
  for (const p of reg.polys) mesh.slab(p, z0, z1, m);
}
