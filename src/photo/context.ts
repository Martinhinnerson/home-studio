// What a photo shows round the house besides the model (#941): the neighbours' houses from the map (site.context) and the
// building the home is in (site.within), as the editor draws them: plain blocks with plain roofs, one facade and one roof
// colour, no pictures on them. They are lit and cast shadows like the rest, and are seen through the windows. Pure but
// for reading the map's file; house metres, z up.
import { neighbours } from '../build.ts';
import type { ReadFile } from '../io/contracts.ts';
import type { ContextBuilding } from '../core/geo.ts';
import type { House } from '../core/spec.ts';
import type { Material } from '../geom/materials.ts';
import { withinData } from '../geom/within.ts';
import { KINDS, withinShape, type Kind } from '../geom/within-mesh.ts';
import { neighbourMassing, ringDistance } from '../viewer/neighbours.ts';
import type { Piece } from './scene.ts';
import type { PhotoShown } from './wish.ts';

/** What of the surroundings a photo draws. */
export interface PhotoContext { neighbours: ContextBuilding[] | null; within: boolean }
export const NO_CONTEXT: PhotoContext = { neighbours: null, within: false };

/** How far from the plot's edge neighbours are drawn (m): further off they are lost in the haze and the woods. */
const REACH = 250;
/** At most this many, the nearest: each is a handful of triangles. */
const MOST = 600;

/** The surroundings of a photo: the whole house shows them all; a view of the editor shows the building round the home
 *  only from outside, and no neighbours with a floor alone. */
export async function photoContext(house: House, readFile: ReadFile, shown?: PhotoShown): Promise<PhotoContext> {
  const list = shown?.alone ? null : await neighbours(house, readFile);
  return { neighbours: list?.length ? list : null, within: !!house.site.within && (!shown || shown.outside) };
}

const material = (key: string, name: string, color: string, rough: number): Material => ({ key, name, color, rough, metal: 0, alpha: 1, extras: {} });
const NEIGHBOUR_WALL = material('context_facade', 'Neighbouring facade', '#d9d7d2', 0.9), NEIGHBOUR_ROOF = material('context_roof', 'Neighbouring roof', '#6f6c68', 0.85);

/** Two sRGB colours mixed, `k` of the way to the second. */
function mix(a: string, b: string, k: number): string {
  const c = (s: string, i: number) => parseInt(s.slice(1 + 2 * i, 3 + 2 * i), 16) || 0;
  return '#' + [0, 1, 2].map((i) => Math.round(c(a, i) + (c(b, i) - c(a, i)) * k).toString(16).padStart(2, '0')).join('');
}

/** Flat triangles as a piece, each with its own normal (wound counter-clockwise seen from outside). */
function piece(m: Material, pos: number[]): Piece {
  const out: Piece = { material: m, ground: false, turn: 0, pos: [], nrm: [] };
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const ux = pos[i + 3]! - pos[i]!, uy = pos[i + 4]! - pos[i + 1]!, uz = pos[i + 5]! - pos[i + 2]!, vx = pos[i + 6]! - pos[i]!, vy = pos[i + 7]! - pos[i + 1]!, vz = pos[i + 8]! - pos[i + 2]!;
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (!(l > 1e-9) || !pos.slice(i, i + 9).every(Number.isFinite)) continue;
    for (let k = 0; k < 9; k++) out.pos.push(pos[i + k]!);
    for (let k = 0; k < 3; k++) out.nrm.push(n[0]! / l, n[1]! / l, n[2]! / l);
  }
  return out;
}

/** The surroundings as pieces: `ground` is the height of the land under a point (outside the plot too), null where there
 *  is none. `plot`: the plot's outline, to keep the nearest neighbours. */
export function contextPieces(house: House, ctx: PhotoContext, ground: (x: number, y: number) => number | null, plot: readonly (readonly [number, number])[] | null = null): Piece[] {
  const out: Piece[] = [];
  if (ctx.neighbours?.length) {
    const walls: number[] = [], roofs: number[] = [];
    const near = ctx.neighbours.map((b) => ({ b, d: plot ? ringDistance(b.p, plot) : 0 })).filter((x) => x.d < REACH).sort((a, b) => a.d - b.d).slice(0, MOST);
    for (const { b } of near) {
      if (b.p.length < 3) continue;
      const m = neighbourMassing(b.p, b.h), base = Math.min(...b.p.map((q) => ground(q[0], q[1]) ?? 0)) - 0.1;
      const put = (xs: number[], to: number[]) => { for (let i = 0; i < xs.length; i += 3) to.push(xs[i]!, xs[i + 1]!, base + xs[i + 2]!); };
      put(m.walls, walls); put(m.roof, roofs);
    }
    for (const p of [piece(NEIGHBOUR_WALL, walls), piece(NEIGHBOUR_ROOF, roofs)]) if (p.pos.length) out.push(p);
  }
  const data = ctx.within ? withinData(house) : null;
  if (data) {
    // the colours the editor gives it (viewer/within.ts), the roof a little darker so it reads as a roof in daylight
    const c = data.color, colour: Record<Kind, Material> = {
      wall: material('within_facade', 'Building facade', c, 0.9), plinth: material('within_plinth', 'Building plinth', mix(c, '#8f8b83', 0.45), 0.9),
      roof: material('within_roof', 'Building roof', mix(c, '#5f5b55', 0.6), 0.85), top: material('within_top', 'Building top', mix(c, '#d8d4ca', 0.5), 0.9),
      glass: material('within_window', 'Building window', '#26303a', 0.15), frame: material('within_frame', 'Building window frame', mix(c, '#ffffff', 0.75), 0.6),
    };
    const by = new Map<Kind, number[]>();
    for (const l of withinShape(data).levels) for (const t of [l.solid, l.panes]) for (let i = 0; i + 8 < t.pos.length; i += 9) {
      const k = KINDS[t.kind[i / 3]!]!;
      let to = by.get(k); if (!to) by.set(k, to = []);
      for (let j = 0; j < 9; j++) to.push(t.pos[i + j]!);
    }
    for (const k of KINDS) { const pos = by.get(k); if (pos) { const p = piece(colour[k], pos); if (p.pos.length) out.push(p); } }
  }
  return out;
}
