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
import { onSite, toSite } from '../frame.ts';
import { pathProfile } from '../../geom/path-profile.ts';
import { areaText, lenText, showLength } from '../display-units.ts';
import { finding } from './items.ts';
import type { Finding, InspectSeverity } from './types.ts';

const STEP = 0.5;
/** Ground this far above a floor shows through it. */
const THROUGH = 0.05;
/** A lowest floor this far above the ground under it floats. */
const FLOAT = 0.6;
/** A path this far from a pad's height where it crosses the pad dips or bumps. */
const PAD_TOL = 0.05;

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

/** A path or driveway crossing a flat pad whose height differs from the path's profile there (#528): the pad holds the ground
 *  at its own height, so the path dips or bumps where it crosses. One finding per path and pad, at the worst place. */
export function padPathFindings(house: House): Finding[] {
  const pads = (house.site.terrain?.lines ?? []).filter((l) => l.flat && l.closed && !l.derived);
  const out: Finding[] = [];
  if (!pads.length) return out;
  for (const f of house.site.features ?? []) {
    if ((f.type !== 'path' && f.type !== 'driveway') || !f.profile) continue;
    let rows;
    try { rows = pathProfile(f, undefined, 0.25).rows.filter((r) => r.source !== 'terrain' && r.source !== 'flat'); } catch { continue; }
    for (const pad of pads) {
      let worst = 0, at: (typeof rows)[number] | null = null;
      for (const r of rows) {
        if (!inPoly([r.x, r.y], pad.points)) continue;
        const d = Math.abs(r.z - pad.h);
        if (d > worst) { worst = d; at = r; }
      }
      if (!at || worst <= PAD_TOL) continue;
      const severity: InspectSeverity = worst >= 0.2 ? 'high' : 'medium';
      const g = house.site.grade, dir = at.z > pad.h ? 'bump' : 'dip';
      out.push(finding('terrain', severity, worst, { ref: f.uid, place: f.src, floor: house.floors[0]?.id ?? '', ids: [f.uid, pad.uid], what: `pad:${pad.uid}`,
        reason: `${f.type} ${f.name || f.uid} is ${showLength(worst)} ${at.z > pad.h ? 'above' : 'below'} the flat pad ${pad.name || pad.uid} where it crosses it, ${showLength(at.s)} along the path (a ${dir}: the pad holds the ground at ${showLength(pad.h)}, the path's profile is ${showLength(at.z)})`,
        box: [at.x - 1, at.y - 1, g + Math.min(at.z, pad.h) - 0.3, at.x + 1, at.y + 1, g + Math.max(at.z, pad.h) + 0.5], interior: false }));
    }
  }
  return out;
}

export function terrainFindings(house: House): Finding[] {
  const grid = house.site.terrain ? solveTerrain(house.site) : null;
  const height = (x: number, y: number) => (grid ? groundAt(grid, x, y) : house.site.grade);
  const holes = grid ? terrainHoles(house) as P2[][] : [];
  const out: Finding[] = padPathFindings(house);
  for (const f of house.floors) {
    // the building's own foundation (#640), else the house's
    const type = ((f.building && house.buildingFoundations?.[f.building]) || house.foundation)?.type;
    // up in an apartment house (site.within) it stands on the storeys below, not on the ground
    const piered = (!!type && ['piers', 'raised', 'walkout'].includes(type)) || (!f.building && (house.site.within?.on_floor ?? 0) > 0);
    const lowest = stackOf(house.floors, f).reduce((a, b) => (b.z < a.z ? b : a), f) === f;
    const ground = onSite(f, height);                // under a turned building too (#603)
    for (const room of f.rooms) {
      const pts = samples(room);
      // through the floor: only where the terrain is not cut away
      if (grid) {
        let worst = 0, at: P2 | null = null, n = 0;
        for (const p of pts) {
          if (holes.some(h => inPoly(toSite(f.frame, p), h))) continue;
          const d = ground(p[0], p[1]) - f.z;
          if (d > THROUGH) { n++; if (d > worst) { worst = d; at = p; } }
        }
        if (at) {
          const severity: InspectSeverity = worst >= 0.3 ? 'high' : 'medium';
          const [x0, y0, x1, y1] = roomGeometry(room).bounds;
          out.push(finding('terrain', severity, worst, { ref: `${f.id}/${room.key}`, place: room.src, floor: f.id, ids: [`${f.id}/${room.key}`, room.key], what: 'through',
            reason: `ground rises ${showLength(worst, (v) => `${Math.round(v * 100)} cm`)} through the floor of ${room.name || room.key} (${areaText((n * STEP * STEP), 1)})`,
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
            reason: `the floor of ${room.name || room.key} stands ${lenText(gap, 2)} above the ground everywhere under it (lowest floor; no piers or raised foundation)`,
            box: [x0, y0, f.z - gap, x1, y1, f.z + 0.5], interior: false }));
        }
      }
    }
  }
  return out;
}
