// What the outdoor recipes (terrace, garage) share: what stands on the ground, so nothing is built on top of
// the house, a building, a garden feature or a thing outside.
import type { House, P2 } from '../spec.ts';
import { bodyOf, penetration, TOL, wallPieces, type Poly } from '../../geom/clearance.ts';
import { footprint } from '../../geom/site-features.ts';
import { roomGeometry, type RoomGeometry } from '../../geom/room-geometry.ts';
import { catalogueSize } from './common.ts';
import { CATALOGUE } from '../../app/catalogue.ts';

export type Box = [number, number, number, number];
export const boxPoly = ([x0, y0, x1, y1]: Box): Poly => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

const inPoly = (p: P2, poly: readonly P2[]) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
  }
  return inside;
};
/** Points just inside the box, 0.2 m apart. */
function grid([x0, y0, x1, y1]: Box): P2[] {
  const axis = (a: number, b: number) => { const n = Math.max(2, Math.ceil((b - a) / 0.2)); return Array.from({ length: n + 1 }, (_, i) => a + 0.02 + (i * (b - a - 0.04)) / n); };
  return axis(x0, x1).flatMap(x => axis(y0, y1).map(y => [x, y] as P2));
}

export interface Obstacles {
  /** what `box` would stand on (empty: clear). `walkable`: paths, drives, roads and paving are in the way too */
  in(box: Box, walkable?: boolean): string[];
}

export function obstacles(house: House, plotGiven: boolean): Obstacles {
  const rooms: { id: string; geom: RoomGeometry }[] = [];
  const walls: { id: string; body: Poly }[] = [];
  for (const f of house.floors) {
    for (const r of f.rooms) { try { rooms.push({ id: `${f.id}/${r.key}`, geom: roomGeometry(r) }); } catch { /* invalid outline */ } }
    for (const p of wallPieces(f.walls)) walls.push({ id: `wall ${p.wall.id} on ${f.id}`, body: p.body });
  }
  const nominal = (type: string) => (CATALOGUE.some(c => c.type === type) ? catalogueSize(type) : undefined);
  const bodies = house.site.outdoor.map(it => bodyOf(it, 'outdoor', 'site', { nominal })).filter(b => !!b && !b.covering);
  const features = (house.site.features ?? []).filter(f => f.type !== 'lawn');
  return {
    in(box, walkable = true) {
      const poly = boxPoly(box), hit = (q: Poly) => (penetration(poly, q) ?? 0) > TOL;
      const pts = grid(box), out: string[] = [];
      for (const r of rooms) if (pts.some(p => r.geom.contains(p))) out.push(`room ${r.id}`);
      for (const w of walls) if (hit(w.body)) out.push(w.id);
      for (const b of bodies) if (hit(b!.shape)) out.push(b!.id);
      for (const f of features) {
        if (!walkable && ['path', 'road', 'driveway', 'paving'].includes(f.type)) continue;
        const rings = footprint(f);
        if (f.shape === 'area' ? pts.some(p => inPoly(p, rings[0])) : rings.some(q => hit(q as Poly))) out.push(`${f.type} ${f.name}`);
      }
      if (plotGiven) {
        const [a, b, c, d] = house.site.plot;
        if (box[0] < a - 1e-6 || box[1] < b - 1e-6 || box[2] > c + 1e-6 || box[3] > d + 1e-6) out.push('outside the plot');
      }
      return [...new Set(out)];
    },
  };
}
