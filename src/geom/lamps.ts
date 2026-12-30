// Lamps (a port of ha-home-studio the old Blender builder's blender/lamps.py): a fixture whose glowing
// material ("Glow <entity>") the viewer lights from the light entity's state, and the light
// source(s) the viewer places (twin.json lamps). Positions in metres on the floor; heights above the
// floor.
//
// Kinds: ceiling (flush disc), spots (recessed spots at `points`), pendant, chandelier, crystal,
// floor (floor lamp), table (a dome on furniture, `z` = the furniture's top), mushroom, ball, window
// (hangs in a window), candles (a candle bridge on a sill: `out` the side the window faces, `n`
// candles, `w` its width, `z` the sill's height), wall (wall light; `out` the side it faces), lantern
// (outdoor wall lantern), bollard (garden post lights at `points`, on the garden level; `h` their
// height), string (festoon lights hung between `points` at height `z`, sagging a little).
// spot (a garden spike spotlight at `at`: `h` its height, 0.22; `aim` the way it shines, default up).
// `entity_down` (wall, lantern): a second light in the same fitting, the lower half's: `entity` is then the
// upper half's (up and down lights). `sag` (string) is how far it hangs between points (0.18 m).
// `segments` (strip): parts of it that are lights of their own (#966, strip-parts.ts).
// `mesh: false`: only the light (the fixture is part of an imported model), at `points` [x, y(, z)].

import { Mesh, type V3 } from './mesh.ts';
import type { SceneNode } from './scene.ts';
import type { Item } from '../core/spec.ts';
import type { ThingContext } from './furniture.ts';
import { kelvinToRgb } from './photometry.ts';
import { cutLine, stripLamps, stripParts, type StripPart } from './strip-parts.ts';

export const WARM: V3 = [1.0, 0.78, 0.52];
const OUT: Record<string, [number, number]> = { n: [0, 1], s: [0, -1], e: [1, 0], w: [-1, 0] };

const r3 = (v: number): number => { const x = Number(v.toFixed(3)); return x === 0 ? 0 : x; };
const num = (v: unknown, d: number): number => (v === undefined || v === null ? d : Number(v));
/** Python's `x or d`: a missing or zero value takes the default */
const or = (v: unknown, d: number): number => (v ? Number(v) : d);

/** The height a lamp of this kind has when it writes no `z`: under the ceiling `ceil`, or on the garden
 *  level `ground` (both above the floor). null: the kind has no height of its own (ceiling, spots). */
export function lampZ(kind: string, ceil: number, ground: number): number | null {
  switch (kind) {
    case 'strip': return ceil - 0.1;
    case 'bollard': case 'spot': return ground;
    case 'string': return 2.3;
    case 'pendant': case 'crystal': return ceil - 0.85;
    case 'chandelier': return ceil - 0.8;
    case 'table': return 0.75;
    case 'mushroom': return 0.5;
    case 'ball': return 0.6;
    case 'window': return 1.35;
    case 'candles': return 0.9;
    case 'wall': return 1.8;
    case 'lantern': return 1.85;
    default: return null;
  }
}

export function buildLamp(spec: Item, ctx: ThingContext): { nodes: SceneNode[]; twinLamps: Record<string, unknown>[]; exterior?: SceneNode[] } {
  const floor = ctx.floor;
  if (!floor) throw new Error(`${spec.src}: a lamp belongs to a floor`);
  // a lamp not yet bound to a light (#38): its fitting is drawn, unlit, and the viewer gets no light
  const e = String(spec.entity ?? '');
  const Z = ctx.z;
  const color = ((spec.color as number[] | undefined) ?? (spec.kelvin ? kelvinToRgb(Number(spec.kelvin)) : WARM)).map(Number);
  const colorOut = color.map(r3);
  const watts0 = spec.watts;
  if (spec.mesh === false) {
    const pts = ((spec.points ?? []) as number[][]).map((p) => [r3(Number(p[0])), r3(Number(p[1])), r3(Z + (p.length > 2 ? Number(p[2]) : 2.2))]);
    const aimed = (spec.light === 'SPOT' && Array.isArray(spec.aim)) ? { aim: (spec.aim as unknown[]).map((v) => r3(Number(v))) } : {};
    return { nodes: [], twinLamps: !e ? [] : [{ entity: e, floor: floor.id, uid: spec.uid ?? null, kind: (spec.light as string | undefined) ?? 'POINT',
      watts: num(watts0, 60), color: colorOut, points: pts, ...aimed, ...(spec.outdoor === true ? { outdoor: true } : {}) }] };
  }
  const M = ctx.mats;
  const kind = (spec.kind as string | undefined) ?? 'ceiling';
  const g = e ? M.glow(e) : M.get('white');
  const shade = M.get((spec.material as string | undefined) ?? 'shade');
  const name = (spec.name as string | undefined) || capitalize(e ? e.split('.').slice(1).join('.').replace(/_/g, ' ') : kind + ' lamp');
  const b = new Mesh();
  const ceil = floor.height;
  const lz = lampZ(kind, ceil, ctx.house.site.grade - Z);
  const points: V3[] = [], halo: V3[] = [];
  let haloSize = 0.5;
  let light = 'POINT', watts: number;
  let exterior = false;
  let aim: number[] | undefined;
  const e2 = String(spec.entity_down ?? '');       // the lower light of a two-light fitting
  let split = 0;                                   // its distance from the upper one's
  const g2 = e2 ? M.glow(e2) : g;
  let parts: StripPart[] = [], middle: (share: number) => number[] = () => [];   // a strip's segments
  if (kind === 'spots') {
    for (const [x, y] of (spec.points ?? []) as number[][]) {
      b.cyl(x, y, 0.065, ceil - 0.07, ceil, g, 32);
      points.push([x, y, ceil - 0.11]);
    }
    light = 'SPOT';
    watts = num(watts0, spec.lumens ? Number(spec.lumens) / 90 : 35);   // lumens (#257): about 90 lm/W, when no watts
  } else if (kind === 'strip') {                      // an LED strip along `points` (#257): a thin glowing bar, a few lights along it
    const z0 = num(spec.z, lz!), w = 0.012;
    const pts = ((spec.points ?? []) as number[][]).map((p) => [Number(p[0]), Number(p[1])]);
    if (pts.length < 2) throw new Error(`lamp ${e}: a strip needs at least 2 points`);
    let total = 0;
    parts = stripParts(spec.segments);
    middle = (share) => [...cutLine(pts, share, 1)[0]!, z0 + (spec.dir === 'up' ? 0.08 : -0.08)];
    const bar = (line: number[][], glow: typeof g) => { for (let k = 0; k + 1 < line.length; k++) {
      const [xa, ya] = line[k], [xb, yb] = line[k + 1];
      const L = Math.hypot(xb - xa, yb - ya);
      if (L < 1e-6) continue;
      total += L;
      const ux = -(yb - ya) / L * w / 2, uy = (xb - xa) / L * w / 2;
      const vs: V3[] = [];
      for (const dz of [0, 0.01]) for (const [qx, qy, sx] of [[xa, ya, -1], [xb, yb, -1], [xb, yb, 1], [xa, ya, 1]]) vs.push([qx + sx * ux, qy + sx * uy, z0 + dz]);
      b.poly(vs, [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], glow);
    } };
    if (parts.length) for (const p of parts) bar(cutLine(pts, p.from, p.to), p.entity ? M.glow(p.entity) : g);
    else bar(pts, g);
    const n = Math.min(8, Math.max(1, Math.round(total / 0.8)));   // preview: n point lights evenly along the run
    for (let i = 0; i < n; i++) {
      let d = ((i + 0.5) / n) * total;
      for (let k = 0; k + 1 < pts.length; k++) {
        const [xa, ya] = pts[k], [xb, yb] = pts[k + 1], L = Math.hypot(xb - xa, yb - ya);
        if (d <= L || k + 2 === pts.length) { const t = L ? Math.min(1, d / L) : 0; points.push([xa + (xb - xa) * t, ya + (yb - ya) * t, z0 + (spec.dir === 'up' ? 0.08 : -0.08)]); break; }
        d -= L;
      }
    }
    watts = num(watts0, spec.lm_m ? (Number(spec.lm_m) * total) / 90 : 8 * total);
  } else if (kind === 'bollard') {
    const z0 = num(spec.z, lz!);
    const h = num(spec.h, 0.75);
    const post = M.get((spec.material as string | undefined) ?? 'black');
    for (const [x, y] of (spec.points ?? []) as number[][]) {
      b.cyl(x, y, 0.05, z0, z0 + h, post, 12);
      b.cyl(x, y, 0.065, z0 + h, z0 + h + 0.16, g, 12);
      halo.push([x, y, z0 + h + 0.08]);
      haloSize = 0.7;
      b.cyl(x, y, 0.085, z0 + h + 0.16, z0 + h + 0.21, post, 12);
      points.push([x, y, z0 + h + 0.08]);
    }
    watts = num(watts0, 12);
  } else if (kind === 'string') {                     // hangs from a pergola: only the outside view shows it
    exterior = true;
    const z0 = num(spec.z, lz!), sag = num(spec.sag, 0.18);
    const wire = M.get('black');
    const pts = ((spec.points ?? []) as number[][]).map((p) => [Number(p[0]), Number(p[1])]);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [xa, ya] = pts[k], [xb, yb] = pts[k + 1];
      const L = Math.hypot(xb - xa, yb - ya);
      const n = Math.max(2, Math.trunc(L / 0.4));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = xa + (xb - xa) * t, y = ya + (yb - ya) * t;
        const z = z0 - sag * 4 * t * (1 - t);
        if (i > 0) {                                  // the wire: a thin bar from the last bulb to this one
          const tp = (i - 1) / n;
          const px = xa + (xb - xa) * tp, py = ya + (yb - ya) * tp, pz = z0 - sag * 4 * tp * (1 - tp);
          const ux = -(yb - ya) / L * 0.006, uy = (xb - xa) / L * 0.006;
          const vs: V3[] = [];
          for (const [qx, qy, qz] of [[px, py, pz], [x, y, z]]) {
            for (const [sx, s2] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) vs.push([qx + sx * ux, qy + sx * uy, qz + s2 * 0.006]);
          }
          b.poly(vs, [[0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]], wire);
        }
        if (i === 0 && k) continue;                   // the last stretch's end bulb hangs here already
        b.cyl(x, y, 0.018, z - 0.03, z + 0.006, wire, 8);
        b.ball(x, y, z - 0.07, 0.045, g, 1.2, 6, 12);
        halo.push([x, y, z - 0.07]);
      }
      points.push([(xa + xb) / 2, (ya + yb) / 2, z0 - sag - 0.1]);
    }
    watts = num(watts0, 18);
  } else {
    let [x, y] = ((spec.at ?? [0, 0]) as number[]).map(Number);
    let z0 = spec.z as number | undefined | null;
    let z: number, w: number;
    if (kind === 'ceiling') {
      b.cyl(x, y, 0.20, ceil - 0.08, ceil, g, 32);
      z = ceil - 0.21; w = 140;
    } else if (kind === 'pendant') {
      const zz = or(z0, lz!);
      b.cyl(x, y, 0.006, zz + 0.15, ceil, shade, 32);
      b.cyl(x, y, 0.17, zz + 0.03, zz + 0.15, shade, 32);
      b.ball(x, y, zz + 0.03, 0.08, g);
      z = zz - 0.12; w = 90;
    } else if (kind === 'chandelier') {
      const zz = or(z0, lz!);
      b.cyl(x, y, 0.008, zz, ceil, shade, 32);
      b.cyl(x, y, 0.05, zz - 0.04, zz + 0.06, shade, 32);
      for (let k = 0; k < 6; k++) {
        const a = (60 * k * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
        const ax = x + 0.30 * c, ay = y + 0.30 * s;
        // an arm: a bar 0.30 × 0.016 × 0.02 from the centre outwards
        const corner = (u: number, v: number, q: number): V3 => [x + u * c - v * s, y + u * s + v * c, zz + q];
        const vs: V3[] = [];
        for (const q of [-0.01, 0.01]) for (const [u, v] of [[0, -0.008], [0.3, -0.008], [0.3, 0.008], [0, 0.008]]) vs.push(corner(u, v, q));
        b.poly(vs, [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]], shade);
        b.cyl(ax, ay, 0.02, zz, zz + 0.05, shade, 32);
        b.ball(ax, ay, zz + 0.09, 0.045, g, 1.3);
      }
      z = zz - 0.15; w = 110;
    } else if (kind === 'crystal') {
      const zz = or(z0, lz!);
      const brass = M.get('brass');
      b.cyl(x, y, 0.008, zz + 0.42, ceil, brass, 10);
      b.cyl(x, y, 0.06, zz + 0.38, zz + 0.44, brass, 16);
      b.cyl(x, y, 0.27, zz + 0.36, zz + 0.38, brass, 28);
      for (const [r, za, zb] of [[0.26, zz + 0.22, zz + 0.36], [0.21, zz + 0.09, zz + 0.22], [0.13, zz - 0.01, zz + 0.09]]) b.cyl(x, y, r, za, zb, g, 28);
      z = zz - 0.1; w = 110;
    } else if (kind === 'floor') {
      b.cyl(x, y, 0.13, 0, 0.03, shade, 32);
      b.cyl(x, y, 0.012, 0.03, 1.40, shade, 32);
      b.cyl(x, y, 0.15, 1.38, 1.62, g, 32);
      z = 1.5; w = 60;
    } else if (kind === 'table') {
      const zz = num(z0, lz!), r = num(spec.r, 0.13);
      b.cyl(x, y, r * 0.55, zz, zz + 0.03, shade, 32);
      b.ball(x, y, zz + r * 0.8, r, g, 0.8);
      z = zz + r * 2.6; w = 35;
    } else if (kind === 'mushroom') {
      const zz = num(z0, lz!);
      b.cyl(x, y, 0.035, zz, zz + 0.16, M.get('white'), 32);
      b.ball(x, y, zz + 0.17, 0.12, g, 0.6);
      z = zz + 0.38; w = 20;
    } else if (kind === 'ball') {
      const zz = num(z0, lz!);
      b.ball(x, y, zz + 0.12, 0.12, g);
      z = zz + 0.34; w = 30;
    } else if (kind === 'window') {
      const zz = or(z0, lz!);
      b.cyl(x, y, 0.005, zz + 0.1, floor.head, shade, 32);
      b.ball(x, y, zz, 0.11, g);
      z = zz - 0.22; w = 30;
    } else if (kind === 'candles') {                  // a candle bridge on a sill, along the window that faces `out`
      const [ox, oy] = OUT[(spec.out as string | undefined) ?? 's'] ?? OUT.s;
      const zz = num(z0, lz!);
      const n = Math.trunc(num(spec.n, 7)), half = num(spec.w, 0.44) / 2;
      const [ux, uy] = ox ? [0, 1] : [1, 0];
      const wood = M.get((spec.material as string | undefined) ?? 'white');
      const d = 0.035;
      for (let k = 0; k < n; k++) {
        const t = ((k + 0.5) / n) * 2 - 1, c = (2 * half) / n;
        const cx = x + ux * t * half, cy = y + uy * t * half;
        const top = zz + 0.05 + 0.13 * (1 - t * t);
        const [hx, hy] = ox ? [d, c / 2] : [c / 2, d];
        b.box(cx - hx, cy - hy, cx + hx, cy + hy, zz, top, wood);
        b.cyl(cx, cy, 0.011, top, top + 0.05, M.get('white'), 10);
        b.ball(cx, cy, top + 0.068, 0.014, g, 1.5, 6, 12);
      }
      z = zz + 0.3; w = 15;
      x -= ox * 0.15; y -= oy * 0.15;                // the light a little into the room
    } else if (kind === 'wall' || kind === 'lantern') {
      const [ox, oy] = OUT[(spec.out as string | undefined) ?? 's'] ?? OUT.s;
      const zz = or(z0, lz!);
      let lx: number, ly: number;
      if (kind === 'wall') {
        const hw = 0.09;
        const [bx0, by0] = ox ? [x, y - hw] : [x - hw, y];
        const [bx1, by1] = ox ? [x + ox * 0.08, y + hw] : [x + hw, y + oy * 0.08];
        if (e2) { b.box(bx0, by0, bx1, by1, zz, zz + 0.1, g); b.box(bx0, by0, bx1, by1, zz - 0.1, zz, g2); split = 0.12; }
        else b.box(bx0, by0, bx1, by1, zz - 0.1, zz + 0.1, g);
        lx = x + ox * 0.25; ly = y + oy * 0.25;
        z = zz; w = 35;
      } else {
        const metal = M.get('roof_metal');
        const cx = x + ox * 0.09, cy = y + oy * 0.09;
        b.box(x - 0.06, y - 0.06, x + 0.06, y + 0.06, zz - 0.02, zz, metal);
        if (e2) { b.box(cx - 0.05, cy - 0.05, cx + 0.05, cy + 0.05, zz + 0.1, zz + 0.2, g); b.box(cx - 0.05, cy - 0.05, cx + 0.05, cy + 0.05, zz, zz + 0.1, g2); split = 0.1; }
        else b.box(cx - 0.05, cy - 0.05, cx + 0.05, cy + 0.05, zz, zz + 0.2, g);
        halo.push([cx, cy, zz + 0.1]);
        haloSize = 0.8;
        b.box(cx - 0.065, cy - 0.065, cx + 0.065, cy + 0.065, zz + 0.2, zz + 0.24, metal);
        lx = x + ox * 0.4; ly = y + oy * 0.4;
        z = zz + 0.1; w = 40;
      }
      x = lx; y = ly;
    } else if (kind === 'spot') {                     // a spike in the ground with a small lamp head
      const zg = num(z0, lz!), h = num(spec.h, 0.22);
      const post = M.get((spec.material as string | undefined) ?? 'black');
      b.cyl(x, y, 0.012, zg, zg + h, post, 8);
      b.cyl(x, y, 0.04, zg + h, zg + h + 0.07, post, 12);
      b.cyl(x, y, 0.032, zg + h + 0.07, zg + h + 0.085, g, 12);
      z = zg + h + 0.1; w = 20;
      light = 'SPOT';
      aim = Array.isArray(spec.aim) ? (spec.aim as unknown[]).map((v) => r3(Number(v))) : [0, 0, 1];
    } else {
      throw new Error(`lamp ${e}: unknown kind '${kind}'`);
    }
    points.push([x, y, z]);
    watts = num(watts0, w);
  }
  const extras: Record<string, unknown> = {};
  if (spec.src) extras.src = spec.src;
  if (e) extras.entity_id = e;
  extras.role = 'lamp';
  if (spec.uid) extras.uid = spec.uid;
  const node: SceneNode = { name: 'Lamp ' + name, mesh: b, loc: [0, 0, Z], extras };
  const twin: Record<string, unknown> = {
    entity: e, floor: floor.id, uid: spec.uid ?? null, kind: light, watts: Number(watts), color: colorOut,
    points: points.map(([px, py, pz]) => [r3(px), r3(py), r3(pz + Z)]),
  };
  if (halo.length) {
    twin.halo = halo.map(([px, py, pz]) => [r3(px), r3(py), r3(pz + Z)]);
    twin.halo_size = haloSize;
  }
  if (aim) twin.aim = aim;
  // an exterior light (#326: a simulated season turns these on after sunset); `outdoor` on the lamp overrides
  if (spec.outdoor !== undefined ? spec.outdoor === true : exterior || ['lantern', 'bollard', 'string', 'spot'].includes(kind)) twin.outdoor = true;
  if (spec.beam) twin.beam = Number(spec.beam);   // a spot's full beam angle, degrees (#257); the viewer sets the cone from it
  let twinLamps = e ? [twin] : [];
  if (e2) {                                         // a two-light fitting: the upper light keeps `entity`, the lower is its own lamp
    const shift = (dz: number) => (twin.points as number[][]).map(([px, py, pz]) => [px, py, r3(pz + dz)]);
    twinLamps = [...(e ? [{ ...twin, points: shift(split) }] : []), { ...twin, entity: e2, points: shift(-split) }];
  }
  if (parts.length) twinLamps = stripLamps(twin, parts, (s) => { const [px, py, pz] = middle(s); return [r3(px), r3(py), r3(pz + Z)]; });
  return exterior ? { nodes: [], exterior: [node], twinLamps } : { nodes: [node], twinLamps };
}

function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s;
}
