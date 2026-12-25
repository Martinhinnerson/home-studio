// Outbuildings (#122) as meshes: the posts under a canopy roof and the ramps (site.ramps) with their
// retaining walls. A detached building itself needs nothing here: its floors, walls and roofs are
// built as every floor is (src/core/outbuild.ts says how it stacks).
import { lenRaw } from '../core/display-units.ts';
import { Mesh, faceNormal, type V2, type V3 } from './mesh.ts';
import type { Material, Materials } from './materials.ts';
import type { FloorBuild, SceneNode } from './scene.ts';
import { onSite } from '../core/frame.ts';
import type { House, Ramp } from '../core/spec.ts';
import { mitres } from './site-shape.ts';
import { topFloor } from './site.ts';
import { riseAt } from './terrain-drape.ts';
import { gridAt, terrainOf } from './terrain-mesh.ts';

/** A face, turned to look away from `centre`. */
function faceOut(mesh: Mesh, pts: V3[], centre: V3, m: Material): void {
  const n = faceNormal(pts);
  const c = pts.reduce((a, p) => [a[0] + p[0] / pts.length, a[1] + p[1] / pts.length, a[2] + p[2] / pts.length] as V3, [0, 0, 0] as V3);
  const d = (c[0] - centre[0]) * n[0] + (c[1] - centre[1]) * n[1] + (c[2] - centre[2]) * n[2];
  mesh.face(d < 0 ? [...pts].reverse() : pts, m);
}

/** A run of four-sided prisms along a line: at each point a cross-section from `a` to `b` (plan points)
 *  between heights lo..hi; the sides, top, bottom and the two end caps. */
function run(mesh: Mesh, a: V2[], b: V2[], lo: number[], hi: number[], m: Material, top?: Material): void {
  const n = a.length;
  for (let i = 0; i + 1 < n; i++) {
    const j = i + 1;
    const c: V3 = [(a[i][0] + b[i][0] + a[j][0] + b[j][0]) / 4, (a[i][1] + b[i][1] + a[j][1] + b[j][1]) / 4, (lo[i] + hi[i] + lo[j] + hi[j]) / 4];
    const A0: V3 = [...a[i], lo[i]], B0: V3 = [...b[i], lo[i]], A1: V3 = [...a[i], hi[i]], B1: V3 = [...b[i], hi[i]];
    const A2: V3 = [...a[j], lo[j]], B2: V3 = [...b[j], lo[j]], A3: V3 = [...a[j], hi[j]], B3: V3 = [...b[j], hi[j]];
    faceOut(mesh, [A1, B1, B3, A3], c, top ?? m);
    faceOut(mesh, [A0, B0, B2, A2], c, m);
    faceOut(mesh, [A0, A2, A3, A1], c, m);
    faceOut(mesh, [B0, B2, B3, B1], c, m);
    if (i === 0) faceOut(mesh, [A0, B0, B1, A1], c, m);
    if (j === n - 1) faceOut(mesh, [A2, B2, B3, A3], c, m);
  }
}

const off = (p: V2[], m: V2[], u: number): V2[] => p.map((q, i) => [q[0] + m[i][0] * u, q[1] + m[i][1] * u]);

/** The ramp's footprint, walls included (cut out of the ground plate). */
export function rampOutline(r: Ramp): V2[] {
  const m = mitres(r.points, false), t = r.walls?.thickness ?? 0;
  const l = r.width / 2 + (r.walls && r.walls.sides !== 'right' ? t : 0), rr = r.width / 2 + (r.walls && r.walls.sides !== 'left' ? t : 0);
  return [...off(r.points, m, -rr), ...off(r.points, m, l).reverse()];
}

/** What ramps cut out of the ground plate (with the ponds). */
export function rampCuts(house: House): V2[][] {
  return (house.site.ramps ?? []).map(rampOutline);
}

/** The ramp's centre line with points added so no span is longer than `max` (levels interpolated). */
function densify(pts: V2[], levels: number[], max: number): { pts: V2[]; levels: number[] } {
  const P: V2[] = [pts[0]], L = [levels[0]];
  for (let i = 1; i < pts.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) / max));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      P.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      L.push(levels[i - 1] + (levels[i] - levels[i - 1]) * t);
    }
  }
  return { pts: P, levels: L };
}

function buildRamp(house: House, r: Ramp, mats: Materials): SceneNode {
  const g = house.site.grade, mesh = new Mesh();
  const grid = terrainOf(house.site);
  // on a sloped ground the centre line is cut into short spans so the walls can follow the ground beside them (#156)
  const line = grid ? densify(r.points, r.levels, Math.max(0.5, grid.step)) : { pts: r.points, levels: r.levels };
  const m = mitres(line.pts, false), h = r.width / 2;
  const top = line.levels.map((v) => g + v);
  const at = (q: V2) => gridAt(grid!, q[0], q[1]);
  const A = off(line.pts, m, -h), B = off(line.pts, m, h);
  // the drive: a 20 cm slab, its top the surface; where the ground beside it is lower, its edge face runs down to the ground
  const slabLo = top.map((z, i) => (grid ? Math.min(z - 0.2, at(A[i]), at(B[i])) : z - 0.2));
  run(mesh, A, B, slabLo, top, mats.get('concrete'), mats.get(r.material));
  if (r.walls) {
    const w = r.walls, wm = mats.get(w.material);
    if (!grid) {
      const lo = top.map((z) => z - 0.2);
      // the wall holds the ground back: up to the garden (or the drive, where that is higher) and `height` above it
      const hi = r.levels.map((v) => g + Math.max(0, v) + w.height);
      if (w.sides !== 'right') run(mesh, off(r.points, m, h), off(r.points, m, h + w.thickness), lo, hi, wm);
      if (w.sides !== 'left') run(mesh, off(r.points, m, -h - w.thickness), off(r.points, m, -h), lo, hi, wm);
    } else {
      // each side wall runs from the drive up to the ground beside it plus the upstand (`height`); where that
      // is not above the drive there is no wall and the slab's edge face meets the ground
      const side = (inner: V2[], outer: V2[]): void => {
        const hi = top.map((z, i) => Math.max(z, Math.max(at(inner[i]), at(outer[i])) + w.height));
        const lo = top.map((z, i) => Math.min(z - 0.2, at(inner[i]), at(outer[i])));
        const wall = (i: number) => hi[i] > top[i] + 0.005 || hi[i + 1] > top[i + 1] + 0.005;
        for (let i = 0; i + 1 < top.length; i++) {
          if (!wall(i)) continue;
          let j = i + 1;
          while (j + 1 < top.length && wall(j)) j++;
          run(mesh, inner.slice(i, j + 1), outer.slice(i, j + 1), lo.slice(i, j + 1), hi.slice(i, j + 1), wm);
          i = j - 1;
        }
      };
      if (w.sides !== 'right') side(off(line.pts, m, h), off(line.pts, m, h + w.thickness));
      if (w.sides !== 'left') side(off(line.pts, m, -h), off(line.pts, m, -h - w.thickness));
    }
  }
  const extras: Record<string, unknown> = { role: 'ground_item', src: r.src, uid: r.uid, feature: 'ramp' };
  for (const k of ['entity', 'kind']) if (r[k] !== undefined) extras[k] = r[k];
  return { name: r.name, mesh, loc: [0, 0, 0], extras };
}

/** The canopies' posts (with the roofs, outside only) and the ramps (the garden's). The posts of a building with a
 *  frame go to its floor's exterior in `floors`, in its own coordinates (#603). */
export function buildOutbuild(house: House, mats: Materials, floors: readonly FloorBuild[] = []): { exterior: SceneNode[]; objects: SceneNode[] } {
  const exterior: SceneNode[] = [], objects: SceneNode[] = [];
  const top = topFloor(house);
  for (const roof of house.site.roofs ?? []) {
    if (!roof.posts?.at.length) continue;
    const floor = house.floors.find((f) => f.id === (roof.floor ?? top.id));
    if (!floor) continue;
    const p = roof.posts, s = p.size / 2, mesh = new Mesh(), mat = mats.get(p.material);
    const z0 = floor.z + p.base, z1 = floor.z + (roof.eave ?? floor.height) + 0.02;
    if (z1 - z0 < 0.1) throw new Error(`${roof.src}.posts: their foot (${lenRaw(p.base)} above floor ${floor.id}) is not under the eaves`);
    const riseUnder = onSite(floor, (x, y) => riseAt(house.site, x, y));
    for (const [x, y] of p.at) {
      // on a sloped ground each post stands on the lowest ground under its corners (#155)
      const rise = riseUnder(x, y);
      const foot = rise === null ? z0 : z0 + Math.min(...[[-s, -s], [s, -s], [s, s], [-s, s]].map(([u, v]) => riseUnder(x + u, y + v)!));
      mesh.box(x - s, y - s, x + s, y + s, Math.min(foot, z1 - 0.1), z1, mat);
    }
    (floor.frame && floors.find((f) => f.key === floor.id)?.exterior || exterior).push({ name: `${roof.name} posts`, mesh, loc: [0, 0, 0], extras: { role: 'roof', upper: 1, src: `${roof.src}.posts` } });
  }
  for (const r of house.site.ramps ?? []) objects.push(buildRamp(house, r, mats));
  return { exterior, objects };
}
