// What rain cannot run through in a house (#382), and the whole runoff study of a built house.
// Buildings: the outer walls and rooms of the floors that stand on the ground (none when the house is on piers or
// raised). Lines: garden walls with a height and closed-bottom fences (board, panel, glass), open at their gates.
import type { Floor, House, P2 } from '../core/spec.ts';
import { buildings, mainFloors } from '../core/outbuild.ts';
import { ringToSite } from '../core/frame.ts';
import { siteSurface } from './cut-fill.ts';
import { exteriorDoors, runoff, type Barriers, type Runoff } from './runoff.ts';
import { runsOf } from './site-features.ts';

const CLOSED_FENCES = new Set(['board', 'panel', 'glass']);

export function runoffBarriers(house: House): Barriers {
  const solid: P2[][] = [], lines: [P2, P2][] = [];
  const rect = ([a, b, c, d]: number[]): P2[] => [[a, b], [c, b], [c, d], [a, d]];
  const floors = house.floors as Floor[];
  const zs = mainFloors(floors).map(f => f.z), above = zs.filter(z => z >= -1e-6);
  const base = Math.min(...(above.length ? above : zs));
  for (const f of floors) {
    // water runs under a floor on piers or raised: the building's own foundation (#640), else the house's
    const type = ((f.building && house.buildingFoundations?.[f.building]) || house.foundation)?.type;
    if (type === 'piers' || type === 'raised') continue;
    // as the lawns are cut: the base floor and those below it, and a detached building's lowest floor
    if (f.building ? f !== buildings(floors).get(f.building)![0] : f.z > base + 1e-6) continue;
    const add = (ring: P2[]) => { solid.push(ringToSite(f.frame, ring) as P2[]); };
    for (const w of f.walls) {
      if (!w.outer) continue;
      if (w.angle != null && w.origin && w.length != null) {
        const a = w.angle * Math.PI / 180, u: P2 = [Math.cos(a), Math.sin(a)], h = (w.thickness ?? 0.2) / 2;
        const at = (s: number, t: number): P2 => [w.origin![0] + u[0] * s - u[1] * t, w.origin![1] + u[1] * s + u[0] * t];
        add([at(0, -h), at(w.length, -h), at(w.length, h), at(0, h)]);
      } else add(rect(w.rect));
    }
    for (const r of f.rooms) {
      if (r.points?.length) add(r.points as P2[]);
      else for (const q of r.rects) add(rect(q));
    }
  }
  for (const f of house.site.features ?? []) {
    const closed = f.type === 'wall' ? (f.height ?? 0.9) > 0.05 : f.type === 'fence' && CLOSED_FENCES.has(f.style ?? 'picket');
    if (!closed) continue;
    const whole = f.closed && !f.gates?.length;
    for (const run of runsOf(f)) {
      for (let i = 1; i < run.length; i++) lines.push([run[i - 1] as P2, run[i] as P2]);
      if (whole && run.length > 2) lines.push([run[run.length - 1] as P2, run[0] as P2]);
    }
  }
  return { solid, lines };
}

/** The study of a built house: its solved ground over the plot, its barriers and its ground-level outer doors. */
export function houseRunoff(house: House, step = 0.5): Runoff {
  const surface = siteSurface(house.site);
  return runoff(surface, house.site.plot, { step, doors: exteriorDoors(house, surface), barriers: runoffBarriers(house) });
}
