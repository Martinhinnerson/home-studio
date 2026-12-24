// Terrain penetrations (H10, #269), on the solved ground the builder drapes (geom/terrain.ts):
//  - the ground stands above a room's floor where the terrain is not cut away (the builder cuts it under each
//    building's lowest floors: geom/terrain-mesh.ts terrainHoles), so grass shows through the floor;
//  - a building's lowest floor stands far above the ground under it (a tall unexplained gap; piers and raised
//    foundations are meant to).
import type { Floor, House, P2 } from '../spec.ts';
import { roomGeometry } from '../../geom/room-geometry.ts';
import { groundAt, solveTerrain } from '../../geom/terrain.ts';
import { terrainHoles } from '../../geom/terrain-mesh.ts';
import { stackOf } from '../outbuild.ts';
import { finding } from './items.ts';
import type { Finding, InspectSeverity } from './types.ts';

const STEP = 0.5;
/** Ground this far above a floor shows through it. */
const THROUGH = 0.05;
/** A lowest floor this far above the ground under it floats. */
const FLOAT = 0.6;

function inPoly(p: P2, poly: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Sample points inside a room, every STEP from its bounds' corner (at least its label point). */
function samples(room: Floor['rooms'][number]): P2[] {
  let g;
  try { g = roomGeometry(room); } catch { return []; }
  const [x0, y0, x1, y1] = g.bounds, out: P2[] = [];
  for (let x = x0 + STEP / 2; x < x1; x += STEP) for (let y = y0 + STEP / 2; y < y1; y += STEP) if (g.contains([x, y])) out.push([x, y]);
  return out.length ? out : [g.label];
}

export function terrainFindings(house: House): Finding[] {
  const grid = house.site.terrain ? solveTerrain(house.site) : null;
  const ground = (x: number, y: number) => (grid ? groundAt(grid, x, y) : house.site.grade);
  const holes = grid ? terrainHoles(house) as P2[][] : [];
  const out: Finding[] = [];
  const piered = house.foundation && ['piers', 'raised', 'walkout'].includes(house.foundation.type);
  for (const f of house.floors) {
    const lowest = stackOf(house.floors, f).reduce((a, b) => (b.z < a.z ? b : a), f) === f;
    for (const room of f.rooms) {
      const pts = samples(room);
      // through the floor: only where the terrain is not cut away
      if (grid) {
        let worst = 0, at: P2 | null = null, n = 0;
        for (const p of pts) {
          if (holes.some(h => inPoly(p, h))) continue;
          const d = ground(p[0], p[1]) - f.z;
          if (d > THROUGH) { n++; if (d > worst) { worst = d; at = p; } }
        }
        if (at) {
          const severity: InspectSeverity = worst >= 0.3 ? 'high' : 'medium';
          const [x0, y0, x1, y1] = roomGeometry(room).bounds;
          out.push(finding('terrain', severity, worst, { ref: `${f.id}/${room.key}`, place: room.src, floor: f.id, ids: [`${f.id}/${room.key}`, room.key], what: 'through',
            reason: `ground rises ${Math.round(worst * 100)} cm through the floor of ${room.name || room.key} (${(n * STEP * STEP).toFixed(1)} m²)`,
            box: [x0, y0, f.z, x1, y1, f.z + worst + 0.5], interior: true }));
        }
      }
      // a lowest floor standing high above the ground
      if (lowest && !piered && pts.length) {
        const gap = Math.min(...pts.map(p => f.z - ground(p[0], p[1])));
        // the least gap under the room: the whole room is at least this high above the ground
        if (gap > FLOAT) {
          const severity: InspectSeverity = gap >= 1.5 ? 'high' : 'medium';
          const [x0, y0, x1, y1] = roomGeometry(room).bounds;
          out.push(finding('terrain', severity, gap, { ref: `${f.id}/${room.key}`, place: room.src, floor: f.id, ids: [`${f.id}/${room.key}`, room.key], what: 'floating',
            reason: `the floor of ${room.name || room.key} stands ${gap.toFixed(2)} m above the ground everywhere under it (lowest floor; no piers or raised foundation)`,
            box: [x0, y0, f.z - gap, x1, y1, f.z + 0.5], interior: false }));
        }
      }
    }
  }
  return out;
}
