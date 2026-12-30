// From a built house to a scene Bloodshot can photograph (#823): the same model the editor and the card show, with real
// boards, tiles, ground, water and trees on it. Pure: numbers in, bytes out. House metres come in (z up), glTF goes out (y up).
import { UPRIGHT } from '../geom/ceiling-finish.ts';
import { hexToLinear, toGltf } from '../export/glb.ts';
import type { Material } from '../geom/materials.ts';
import type { Mesh, V3 } from '../geom/mesh.ts';
import { fullScale, type SceneNode } from '../geom/scene.ts';
import { GROUNDS, type GroundName, type TreeName } from './assets.ts';
import { carpet, heath, shrub, toned, tuft, wrapTrunk } from './plants.ts';
import { Gltf } from './gltf.ts';
import { type Cover, Ground, grow, outcrops, rough, scatter, spray, type Eye, type Growth } from './grass.ts';
import { hasPattern, ripples, surface, uneven } from './patterns.ts';
import type { TriMesh } from './foliage.ts';
import { random } from './image.ts';
import type { Tree } from './tree-file.ts';

export interface PhotoAssets { trees: Partial<Record<TreeName, Tree>>; grounds: Record<GroundName, { color: Uint8Array; normal: Uint8Array; mean: readonly number[] }> }
export interface TreeSpot { kind: TreeName; at: V3; height: number; radius: number; turn: number }
/** Triangles of one material: corners in house metres, and which way the building they belong to is turned. */
export interface Piece { material: Material; ground: boolean; turn: number; /** its planks go up a slope, not level across it: a ceiling's (#892) */ upSlope?: boolean; /** part of a lamp that is lit (#933) */ lamp?: boolean; pos: number[]; nrm: number[] }
export interface Box { min: V3; max: V3 }
/** A bush, as it is drawn in the house. */
export interface Shrub { /** the middle of its foot */ at: V3; radius: number; height: number; heather: boolean; /** tall grass */ tuft: boolean; leaves: Piece[] }
export interface Gathered { pieces: Piece[]; trees: TreeSpot[]; shrubs: Shrub[]; /** each floor's own box, by floor id, and the building it is part of */ floors: Map<string, Box & { building?: string }>; /** the buildings' box; the whole model's when there is no building */ min: V3; max: V3; /** the ground's box */ plot: [number, number, number, number] | null; /** what stands round the house in the picture, not of the model: neighbours, the building the home is in (context.ts, #941) */ context?: Piece[] }

type M = { c: number; s: number; at: V3; k: V3 };        // turn about z, place, scale
const apply = (m: M, x: number, y: number, z: number): V3 => { const a = x * m.k[0], b = y * m.k[1]; return [m.at[0] + a * m.c - b * m.s, m.at[1] + a * m.s + b * m.c, m.at[2] + z * m.k[2]]; };

const has = (mesh: Mesh, f: (m: Material) => boolean) => { for (const g of mesh.groups.values()) if (g.pos.length && f(g.material)) return true; return false; };
const keyed = (...keys: string[]) => (m: Material) => keys.includes(m.key.replace(/^shade:|:[\d.]+$/g, ''));
const LEAF = (m: Material) => m.extras.cover === 'leaf', TUFT = keyed('grass_tall');
/** Heather goes by its name, or its material's: the library has no plant of its own for it. */
const HEATHER = /\b(heather|ljung|calluna)/i;

const isGlow = (m: Material) => m.key.startsWith('glow:');

/** What kind of tree a garden thing is, from what it is drawn with; null: not a tree. */
export function treeKind(n: SceneNode): TreeName | null {
  if (n.extras?.role !== 'ground_item' || n.extras.feature || !n.mesh || !has(n.mesh, LEAF) || !has(n.mesh, keyed('trunk', 'pine_bark', 'pine_bark_grey', 'birch_bark'))) return null;
  return has(n.mesh, keyed('pine_needles', 'pine_bark')) ? 'pine' : has(n.mesh, keyed('conifer')) ? 'spruce' : 'leafy';
}

const BUILDING = new Set(['walls', 'wall_upper', 'roof', 'facade']);

/** `lamps`: they are lit, so theirs are pieces of their own. */
export function gather(nodes: readonly SceneNode[], opts: { lamps?: boolean } = {}): Gathered {
  const pieces = new Map<string, Piece>(), trees: TreeSpot[] = [], shrubs: Shrub[] = [];
  const box = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }), all = box(), house = box(), ground = box();
  const grow = (b: Box, p: V3) => { for (let c = 0; c < 3; c++) { if (p[c]! < b.min[c]!) b.min[c] = p[c]!; if (p[c]! > b.max[c]!) b.max[c] = p[c]!; } };
  let floor: Box | null = null;
  const floors: Gathered['floors'] = new Map();
  const walk = (n: SceneNode, up: M, turn: number) => {
    const rot = (n.rot ?? 0) * Math.PI / 180, c = Math.cos(rot), s = Math.sin(rot), k = fullScale(n);
    const m: M = { c: up.c * c - up.s * s, s: up.s * c + up.c * s, at: apply(up, ...(n.loc ?? [0, 0, 0] as V3)), k: [up.k[0] * k[0], up.k[1] * k[1], up.k[2] * k[2]] };
    const role = String(n.extras?.role ?? ''), kind = treeKind(n), own = box();
    const lid = role === 'ceiling' && !!n.extras?.finish, lay = lid ? turn + rot : turn;       // a room's own ceiling (#892): its node is turned to lay the boards
    const bush = !kind && role === 'ground_item' && !n.extras?.feature && !!n.mesh && (has(n.mesh, LEAF) || has(n.mesh, TUFT)), plant = box(), leaves: Piece[] = [];
    // a room's plate over its floor is only for picking it and lighting it in Live: nothing draws it
    if (n.mesh && n.extras?.room === undefined) for (const g of n.mesh.groups.values()) {
      const upSlope = lid && !UPRIGHT.has(String(g.material.extras.pattern)), lamp = !!opts.lamps && (role === 'lamp' || isGlow(g.material));
      const key = `${lay}|${role === 'ground' ? 1 : 0}|${g.material.key}${upSlope ? '|up' : ''}${lamp ? '|lamp' : ''}`;
      let p = pieces.get(key);
      if (bush && (LEAF(g.material) || TUFT(g.material))) leaves.push(p = { material: g.material, ground: false, turn, pos: [], nrm: [] });
      else if (!kind && !p) pieces.set(key, p = { material: g.material, ground: role === 'ground', turn: lay, ...(upSlope ? { upSlope } : {}), ...(lamp ? { lamp } : {}), pos: [], nrm: [] });
      for (let i = 0; i + 2 < g.pos.length; i += 3) {
        // a corner that is not a number would stop the renderer: that triangle is left out
        if (i % 9 === 0 && ![...g.pos.slice(i, i + 9), ...g.nrm.slice(i, i + 9)].every(Number.isFinite)) { i += 6; continue; }
        const v = apply(m, g.pos[i]!, g.pos[i + 1]!, g.pos[i + 2]!);
        if (bush && LEAF(g.material)) { const by = 1 + 0.45 * rough(v[0] * 2.2 + v[2] * 1.5, v[1] * 2.2 - v[2] * 1.5); v[0] = m.at[0] + (v[0] - m.at[0]) * by; v[1] = m.at[1] + (v[1] - m.at[1]) * by; v[2] = m.at[2] + (v[2] - m.at[2]) * by; }       // no bush is a ball
        if (kind) { grow(own, v); continue; }
        if (bush) grow(plant, v);
        grow(all, v); if (BUILDING.has(role)) { grow(house, v); if (floor) grow(floor, v); } if (role === 'ground') grow(ground, v);
        const x = (g.nrm[i] ?? 0) / m.k[0], y = (g.nrm[i + 1] ?? 0) / m.k[1], z = (g.nrm[i + 2] ?? 1) / m.k[2], l = Math.hypot(x, y, z) || 1;
        p!.pos.push(v[0], v[1], v[2]); p!.nrm.push((x * m.c - y * m.s) / l, (x * m.s + y * m.c) / l, z / l);
      }
    }
    if (leaves.length) shrubs.push({ at: [m.at[0], m.at[1], plant.min[2]], radius: Math.max(plant.max[0] - plant.min[0], plant.max[1] - plant.min[1]) / 2, height: plant.max[2] - plant.min[2], heather: HEATHER.test(n.name) || leaves.some((p) => HEATHER.test(p.material.key + ' ' + p.material.name)), tuft: TUFT(leaves[0]!.material), leaves });
    if (kind && own.max[2] > own.min[2]) trees.push({ kind, at: [m.at[0], m.at[1], own.min[2]], height: own.max[2] - own.min[2], radius: Math.max(own.max[0] - own.min[0], own.max[1] - own.min[1]) / 2, turn: (m.at[0] * 12.9898 + m.at[1] * 78.233) % (2 * Math.PI) });
    for (const child of n.children ?? []) walk(child, m, up === ROOT ? rot : turn);
  };
  for (const n of nodes) {
    floor = null;
    if (n.extras?.floor !== undefined) floors.set(String(n.extras.floor), floor = { ...box(), ...(n.extras.building ? { building: String(n.extras.building_name ?? n.extras.floor) } : {}) });
    walk(n, ROOT, 0);
  }
  const use = Number.isFinite(house.min[0]) ? house : all;
  return { pieces: [...pieces.values()].filter((p) => p.pos.length), trees, shrubs, floors, min: use.min, max: use.max, plot: Number.isFinite(ground.min[0]) ? [ground.min[0], ground.min[1], ground.max[0], ground.max[1]] : null };
}
const ROOT: M = { c: 1, s: 0, at: [0, 0, 0], k: [1, 1, 1] };

const GROUND_OF: Record<string, GroundName> = { ground: 'grass', grass: 'wild', lawn: 'grass', gravel: 'gravel', soil: 'earth', bark_mulch: 'earth', stone: 'rock' };
/** Which ground picture a material takes, or null. */
export function groundOf(m: Material): GroundName | null {
  const key = String(m.extras.pattern ?? m.key);
  return GROUND_OF[key] ?? GROUND_OF[m.key] ?? null;
}
/** How far each picture leans towards the material's own hue. */
const HUE: Record<GroundName, number> = { grass: 0.7, wild: 0.25, earth: 0.35, rock: 0.2, bedrock: 0, gravel: 0.35 };
/** How light each is drawn: the pictures are of dry, evenly lit ground. */
const LIGHT: Record<GroundName, number> = { grass: 0.36, wild: 0.5, earth: 0.8, rock: 0.75, bedrock: 0.95, gravel: 0.55 };
/** How bright a lit lamp's own glass is: white in the picture, without lighting the room twice. */
const GLOW = 1.6;
/** Where blades stand up from the ground. */
const GROWS: Partial<Record<GroundName, Growth>> = { grass: 'lawn', wild: 'wild' };
export const isWater = (m: Material) => ['water', 'pond'].includes(m.key) || /\bwater\b/i.test(m.name);
export const isGlass = (m: Material) => !isWater(m) && (m.alpha < 1 || !!m.extras.glass);

/** The colour a ground picture is multiplied by to lean towards the material's: never above 1. */
export function lean(want: readonly number[], mean: readonly number[], how: number): number[] {
  const r = want.map((v, i) => v / Math.max(1e-4, mean[i]!)), top = Math.max(...r);
  return r.map((v) => 1 + (v / top - 1) * how);
}

/** Large, soft differences in the ground, 0.62 to 1, so a repeating picture does not look like one. */
export function patches(x: number, y: number): number {
  const v = Math.sin(x * 0.31 + 1.7 * Math.sin(y * 0.17)) * Math.sin(y * 0.27 + 1.3 * Math.sin(x * 0.21 + 2)) + 0.6 * Math.sin(x * 0.83 + y * 0.61 + 2 * Math.sin(y * 0.4)) + 0.4 * Math.sin(x * 1.9 - y * 1.6);
  return 0.81 + 0.095 * v;
}

const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const corner = (a: number[], i: number): V3 => [a[i]!, a[i + 1]!, a[i + 2]!];

/** Triangles with edges longer than `longest` cut at the middle of those edges, which leaves no gaps between neighbours. */
export function cut(pos: number[], nrm: number[], longest: number, most = 400_000): { pos: number[]; nrm: number[] } {
  const out = { pos: [] as number[], nrm: [] as number[] }, todo: V3[][] = [];
  for (let i = 0; i + 8 < pos.length; i += 9) todo.push([corner(pos, i), corner(pos, i + 3), corner(pos, i + 6), corner(nrm, i), corner(nrm, i + 3), corner(nrm, i + 6)]);
  const half = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  while (todo.length) {
    const [a, b, c, n, o, p] = todo.pop() as [V3, V3, V3, V3, V3, V3], e = [Math.hypot(...minus(b, a)), Math.hypot(...minus(c, b)), Math.hypot(...minus(a, c))], k = e.indexOf(Math.max(...e));
    if (e[k]! <= longest || todo.length + out.pos.length / 9 > most) { out.pos.push(...a, ...b, ...c); out.nrm.push(...n, ...o, ...p); continue; }
    const [A, B, C, N, O, P] = k === 0 ? [a, b, c, n, o, p] : k === 1 ? [b, c, a, o, p, n] : [c, a, b, p, n, o], m = half(A, B), q = half(N, O);
    todo.push([A, m, C, N, q, P], [m, B, C, q, O, P]);
  }
  return out;
}

/** Corners as an indexed mesh, y up, each distinct corner once. `uv` gives metres on the surface over the picture's size. */
function indexed(pos: number[], nrm: number[], uv: (p: V3, i: number) => [number, number], paint?: (p: V3) => number): TriMesh & { paint?: Float32Array } {
  const seen = new Map<string, number>(), P: number[] = [], N: number[] = [], U: number[] = [], C: number[] = [], idx: number[] = [], f = Math.fround;
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const t: number[] = [];
    for (let k = i; k < i + 9; k += 3) {
      const p = corner(pos, k), [u, v] = uv(p, i), g = toGltf(p), n = toGltf(corner(nrm, k)), key = `${f(g[0])},${f(g[1])},${f(g[2])},${n.map((x) => x.toFixed(4))},${u.toFixed(4)},${v.toFixed(4)}`;
      let at = seen.get(key);
      if (at === undefined) { at = P.length / 3; seen.set(key, at); P.push(...g); N.push(...n); U.push(u, v); if (paint) { const c = paint(p); C.push(c, c, c); } }
      t.push(at);
    }
    const flat = cross(minus(corner(P, t[1]! * 3), corner(P, t[0]! * 3)), minus(corner(P, t[2]! * 3), corner(P, t[0]! * 3)));
    if (Math.hypot(...flat) > 1e-10) idx.push(...t);        // the renderer refuses triangles without an area
  }
  return { pos: Float32Array.from(P), nrm: Float32Array.from(N), uv: Float32Array.from(U), idx: Uint32Array.from(idx), ...(paint ? { paint: Float32Array.from(C) } : {}) };
}

/** Metres along and up each triangle's own face: level across, whatever way the wall or roof is turned; lying faces follow the building. */
function onFace(pos: number[], turn: number, w: number, h: number, upSlope = false): (p: V3, i: number) => [number, number] {
  let last = -1, a: V3 = [1, 0, 0], b: V3 = [0, 1, 0];
  return (p, i) => {
    if (i !== last) {
      last = i;
      const n = cross(minus(corner(pos, i + 3), corner(pos, i)), minus(corner(pos, i + 6), corner(pos, i))), l = Math.hypot(...n) || 1, flat = Math.hypot(n[0], n[1]);
      if (flat / l < 0.02) { a = [Math.cos(turn), Math.sin(turn), 0]; b = [-Math.sin(turn), Math.cos(turn), 0]; }
      else { a = [-n[1] / flat, n[0] / flat, 0]; b = cross([n[0] / l, n[1] / l, n[2] / l], a); if (upSlope) [a, b] = [b, a]; }
    }
    return [dot(p, a) / w, -dot(p, b) / h];
  };
}

/** Whether a corner is of the ground's top: its underside and side walls reach the plot's edge too, metres further down. */
const isTop = (g: Piece, i: number) => { const t = i - (i % 9), up = cross(minus(corner(g.pos, t + 3), corner(g.pos, t)), minus(corner(g.pos, t + 6), corner(g.pos, t))); return up[2] > 0.05 * Math.hypot(...up); };
/** How far under open water the land that ends there goes, and how far from the shore it has its whole height, metres. */
const UNDER = 3, FROM_SHORE = 20;
/** The land outside the plot: from its edge, the ground goes on and evens out, to the horizon. By open water (`sea`, its level)
 *  it goes down under the water, except where a whole side of the plot is land: there the mainland goes on (#926).
 *  `mainland` tells how high it is in the direction of a point; null: water there. */
export function beyond(ground: readonly Piece[], [x0, y0, x1, y1]: [number, number, number, number], sea: number | null, water: readonly Piece[] = []): { pos: number[]; nrm: number[]; mainland: (x: number, y: number) => number | null } {
  const edge = new Map<string, V3>(), near = 0.02;
  for (const g of ground) for (let i = 0; i < g.pos.length; i += 3) {
    const p = corner(g.pos, i);
    if (!isTop(g, i)) continue;
    if (Math.abs(p[0] - x0) > near && Math.abs(p[0] - x1) > near && Math.abs(p[1] - y0) > near && Math.abs(p[1] - y1) > near) continue;
    const key = `${p[0].toFixed(2)},${p[1].toFixed(2)}`, was = edge.get(key);
    if (!was || was[2] < p[2]) edge.set(key, p);
  }
  const pos: number[] = [], nrm: number[] = [], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const turn = (p: V3) => Math.atan2((p[1] - cy) / (y1 - y0), (p[0] - cx) / (x1 - x0)), round = [...edge.values()].sort((a, b) => turn(a) - turn(b));
  if (round.length < 4) return { pos, nrm, mainland: () => null };
  const mean = (l: readonly V3[]) => l.reduce((s, p) => s + p[2], 0) / l.length, n = round.length, out = [0, 4, 15, 30, 50, 90, 160, 280, 500, 900, 2400], share = [0, 0.1, 0.4, 0.57, 0.8, 0.88, 1, 1, 1, 1, 1];
  const at = (p: V3, k: number, even: number): V3 => { const d = Math.hypot(p[0] - cx, p[1] - cy) || 1, s = 1 + out[k]! / d; return [cx + (p[0] - cx) * s, cy + (p[1] - cy) * s, p[2] + (even - p[2]) * share[k]!]; };
  // two neighbours on different sides of the plot have a lake between them, unless one is the corner: no land there. Nor where the lake itself lies on the edge
  const sides = (p: V3) => [p[0] - x0, x1 - p[0], p[1] - y0, y1 - p[1]].map((d) => Math.abs(d) <= near), wet: [number, number, number][] = [];
  if (sea !== null) for (const w of water) for (let i = 0; i < w.pos.length; i += 9) for (const [a, b] of [[0, 3], [3, 6], [6, 0]] as const) {
    const p = corner(w.pos, i + a), q = corner(w.pos, i + b), s = sides(q);
    sides(p).forEach((v, k) => { if (v && s[k]) wet.push([k, Math.min(p[k < 2 ? 1 : 0], q[k < 2 ? 1 : 0]), Math.max(p[k < 2 ? 1 : 0], q[k < 2 ? 1 : 0])]); });
  }
  const joined = (a: V3, b: V3) => {
    const s = sides(b), k = sides(a).findIndex((v, i) => v && s[i]); if (sea === null) return true; if (k < 0) return false;
    const m = (a[k < 2 ? 1 : 0] + b[k < 2 ? 1 : 0]) / 2; return !wet.some(([on, from, to]) => on === k && m > from && m < to);
  };
  const next = round.map((p, i) => joined(p, round[(i + 1) % n]!)), low = sea === null ? mean(round) : sea - UNDER, lies = round.map(() => out.map(() => low)), high: (number | null)[] = round.map(() => null);
  if (sea !== null) {
    // the stretches of land between the water, each from its first point round
    const gap = next.indexOf(false), runs: number[][] = [];
    for (let j = 0, run: number[] = []; j < n; j++) { const i = (gap + 1 + j) % n; run.push(i); if (!next[i] || j === n - 1) { runs.push(run); run = []; } }
    for (const run of runs) {
      const corners = run.filter((i) => sides(round[i]!).filter(Boolean).length > 1);
      if (gap >= 0 && corners.length < 2) continue;         // no whole side: a point or a strip of land
      const even = Math.max(mean(run.map((i) => round[i]!)), sea + 0.5), along = [0];
      for (let j = 1; j < run.length; j++) { const p = round[run[j - 1]!]!, q = round[run[j]!]!; along.push(along[j - 1]! + Math.hypot(q[0] - p[0], q[1] - p[1])); }
      // out there the shore winds a little, so the coast is no straight line
      const winds = (k: number, end: number) => (k < 3 ? 0 : (1 + Math.sin(k * 2.3 + end * 1.7 + run[0]!)) * 6);
      run.forEach((i, j) => {
        const from = along[j]!, to = along.at(-1)! - from, w = (k: number) => (gap < 0 ? 1 : Math.max(0, Math.min(1, (from - winds(k, 0)) / FROM_SHORE, (to - winds(k, 1)) / FROM_SHORE)));
        lies[i] = out.map((_, k) => low + (even - low) * w(k)); if (from > FROM_SHORE + 12 && to > FROM_SHORE + 12 || gap < 0) high[i] = even;
      });
    }
  }
  for (let i = 0; i < n; i++) for (let k = 0; k + 1 < out.length; k++) {
    const j = (i + 1) % n, a = round[i]!, b = round[j]!; if (!next[i]) break;
    const q = [at(a, k, lies[i]![k]!), at(a, k + 1, lies[i]![k + 1]!), at(b, k + 1, lies[j]![k + 1]!), at(b, k, lies[j]![k]!)] as const;
    pos.push(...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]);
    for (let c = 0; c < 6; c++) nrm.push(0, 0, 1);
  }
  const turns = round.map(turn);
  return { pos, nrm, mainland: (x, y) => { const t = turn([x, y, 0]), i = turns.findIndex((v) => v > t), b = i < 0 ? 0 : i, a = (b + n - 1) % n; return next[a] && high[b] !== null ? high[a]! : null; } };
}

/** The height the land evens out to outside the plot: the mean along its edge. */
function beyondLevel(ground: readonly Piece[], [x0, y0, x1, y1]: [number, number, number, number]): number {
  let sum = 0, n = 0;
  for (const g of ground) for (let i = 0; i < g.pos.length; i += 3) if (isTop(g, i) && Math.min(Math.abs(g.pos[i]! - x0), Math.abs(g.pos[i]! - x1), Math.abs(g.pos[i + 1]! - y0), Math.abs(g.pos[i + 1]! - y1)) < 0.02) { sum += g.pos[i + 2]!; n++; }
  return n ? sum / n : 0;
}
/** Woods, 170 to 420 m from the plot unless said otherwise, in stands with gaps; always the same. */
export function farTrees([x0, y0, x1, y1]: [number, number, number, number], z: number, from = 170, over = 250, count = 1500, seed = 823): TreeSpot[] {
  const rnd = random(seed), out: TreeSpot[] = [], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, plot = Math.hypot(x1 - x0, y1 - y0) / 2;
  for (let i = 0; i < count; i++) {
    const a = rnd() * 2 * Math.PI, d = plot + from + over * rnd(), stand = Math.sin(a * 5 + 1) + Math.sin(a * 11 + d * 0.01) * 0.8, kind: TreeName = rnd() < 0.45 ? 'spruce' : 'leafy', height = 9 + 9 * rnd(), turn = rnd() * 2 * Math.PI;
    if (stand > -0.6) out.push({ kind, at: [cx + Math.cos(a) * d, cy + Math.sin(a) * d, z], height, radius: height * (kind === 'leafy' ? 0.42 : 0.24), turn });
  }
  return out;
}

const area = (p: Piece) => { let a = 0; for (let i = 0; i + 8 < p.pos.length; i += 9) a += Math.abs(cross(minus(corner(p.pos, i + 3), corner(p.pos, i)), minus(corner(p.pos, i + 6), corner(p.pos, i)))[2]) / 2; return a; };
/** The level of open water (a lake or the sea: over 500 m²), which then reaches the horizon; null: there is none. */
export function openWater(g: Gathered): number | null {
  const all = g.pieces.filter((p) => isWater(p.material));
  if (all.reduce((s, p) => s + area(p), 0) < 500) return null;
  const big = all.sort((a, b) => area(b) - area(a))[0]!;
  return Math.max(...big.pos.filter((_, i) => i % 3 === 2));
}


export interface SceneOptions { /** trees left out of the picture (in the camera's way) */ without?: ReadonlySet<TreeSpot>; /** where the picture is taken from: grass and leaves stand up there */ eye?: Eye }

export function writeScene(g: Gathered, assets: PhotoAssets, opts: SceneOptions = {}): { glb: Uint8Array; triangles: number } {
  const out = new Gltf(), pictures = new Map<string, number>(), once = (key: string, make: () => Uint8Array) => { let i = pictures.get(key); if (i === undefined) pictures.set(key, i = out.picture(make())); return i; };
  const ground = (name: GroundName, tint: readonly number[], pos: number[], nrm: number[], paint = true) => {
    if (!pos.length) return;
    const a = assets.grounds[name], size = GROUNDS[name].metres, look = out.look({ color: tint.map((v) => v * LIGHT[name]), rough: 0.95, picture: once(name, () => a.color), bumps: once(name + ' bumps', () => a.normal) });
    const lying = name !== 'rock';
    // turned a little, so the picture's rows never run along the plot
    out.place('ground', out.mesh(indexed(pos, nrm, lying ? (p) => [(p[0] * 0.921 + p[1] * 0.389) / size, (p[0] * 0.389 - p[1] * 0.921) / size] : onFace(pos, 0, size, size), paint ? (p) => patches(p[0], p[1]) : undefined), look));
  };
  const eye = opts.eye, turf = eye ? new Ground(eye.position) : null, kinds: ({ growth: Growth; color: V3 } | Cover)[] = [], rocks: number[][] = [];
  const solid = (p: Piece) => {
    const m = p.material, want = hexToLinear(m.color);
    if (p.lamp && isGlow(m)) { out.place('lamp', out.mesh(indexed(p.pos, p.nrm, () => [0, 0]), out.look({ color: want, glow: want.map((v) => v * GLOW) }))); return; }
    if (m.extras.plain) { out.place('solid', out.mesh(indexed(p.pos, p.nrm, () => [0, 0]), out.look({ color: want, rough: 0.95 }))); return; }
    const id = m.extras.pattern, big = Number(m.extras.scale ?? 1) || 1, s = hasPattern(id) ? { id, ...surface(id) } : { id: 'uneven', ...uneven() }, [w, h] = Array.isArray(s.size) ? s.size : [s.size, s.size];
    const even = m.rough < 0.5 && !hasPattern(id);         // glossy things are smooth
    const look = out.look({ color: want.map((v) => Math.min(0.86, v / (even ? 1 : s.mean))), rough: Math.max(0.12, m.rough * (id === 'roof_tiles' ? 1.1 : 0.95)), metal: m.metal, ...(even ? {} : { picture: once(s.id, () => s.color), bumps: once(s.id + ' bumps', () => s.normal), bumpiness: hasPattern(id) ? 1 : 0.25 }) });
    out.place(p.lamp ? 'lamp' : 'solid', out.mesh(indexed(p.pos, p.nrm, onFace(p.pos, p.turn, w * big, h * big, p.upSlope)), look));
  };
  const leafy = (p: Piece) => {
    const m = p.material, want = hexToLinear(m.color);
    const a = assets.grounds.grass, fine = /conifer|needle|yew|thuja/i.test(m.key);      // hedges and bushes: leaves, darker inside
    if (eye) {
      const leaf = [0.72, 0.6, 0.46].map((v, q) => Math.min(1, v * want[q]!)) as V3, look = out.look({ rough: 0.7 }), at = scatter(p.pos, p.nrm, fine ? 0.075 : 0.085, eye, 40, 7);
      const made = [1, 2, 3].map((seed) => out.mesh(fine ? spray(0.17, 70, 0.05, 0.005, leaf, seed) : spray(0.2, 34, 0.045, 0.026, leaf, seed), look));
      at.forEach((t, i) => out.place('leaf', made[i % 3]!, t));
    }
    out.place('leaf', out.mesh(indexed(p.pos, p.nrm, onFace(p.pos, p.turn, 0.9, 0.9)), out.look({ color: lean(want, a.mean, 0.5).map((v) => v * (eye ? 0.45 : 1)), rough: 0.8, picture: once('grass', () => a.color), bumps: once('grass bumps', () => a.normal), bumpiness: 1.5 })));
  };
  const granite = () => lean([0.3, 0.275, 0.255], assets.grounds.bedrock.mean, 0.85).map((v) => v * 0.85);
  const sea = openWater(g), land = g.pieces.filter((p) => p.ground);
  const most = [...land].sort((a, b) => area(b) - area(a))[0], untamed = !!most && GROWS[groundOf(most.material) ?? 'rock'] === 'wild';
  for (const p of g.pieces) {
    const m = p.material, want = hexToLinear(m.color), on = groundOf(m);
    if (isWater(m)) {
      if (turf) for (let i = 0; i < p.pos.length; i += 9) turf.lay(p.pos, i, 0);
      const w = ripples(), look = out.look({ color: want.map((v) => Math.min(0.03, v * 0.14)), rough: 0.08, bumps: once('water', () => w.normal) });
      const pos = [...p.pos], nrm = [...p.nrm];
      if (sea !== null && Math.abs(Math.max(...pos.filter((_, i) => i % 3 === 2)) - sea) < 0.01 && g.plot) {
        const [x0, y0, x1, y1] = [g.plot[0] - 2500, g.plot[1] - 2500, g.plot[2] + 2500, g.plot[3] + 2500], z = sea - 0.01;
        pos.push(x0, y0, z, x1, y0, z, x1, y1, z, x0, y0, z, x1, y1, z, x0, y1, z); for (let i = 0; i < 6; i++) nrm.push(0, 0, 1);
      }
      out.place('water', out.mesh(indexed(pos, nrm, (q) => [q[0] / w.size, -q[1] / w.size]), look));
    } else if (isGlass(m)) out.place('glass', out.mesh(indexed(p.pos, p.nrm, () => [0, 0]), out.look({})));
    else if (on && (p.ground || on !== 'rock')) {
      const wild = on === 'wild', c = cut(p.pos, p.nrm, 1.5), part = () => ({ pos: [] as number[], nrm: [] as number[] }), flat = part(), steep = part();
      const tint = lean(want, assets.grounds[on].mean, HUE[on]), growth = GROWS[on], fresh = [0.115, 0.165, 0.04];
      const grown = growth ? kinds.push({ growth, color: tint.map((v, q) => v * assets.grounds[on].mean[q]! * (growth === 'lawn' ? 0.75 : 0.25) + (growth === 'lawn' ? 0 : fresh[q]! * 0.75)) as V3 }) : 0;
      for (let i = 0; i < c.pos.length; i += 9) {
        const n = cross(minus(corner(c.pos, i + 3), corner(c.pos, i)), minus(corner(c.pos, i + 6), corner(c.pos, i))), to = Math.abs(n[2]) < 0.45 * Math.hypot(...n) && p.ground ? steep : flat;
        for (let k = i; k < i + 9; k++) { to.pos.push(c.pos[k]!); to.nrm.push(c.nrm[k]!); }
        turf?.lay(c.pos, i, to === flat ? grown : 0);
      }
      ground(on, tint, flat.pos, flat.nrm);
      if (!p.ground && untamed && turf && sea !== null) {        // the bank of a lake or the sea: the rock above goes on down it
        const bank = { pos: [] as number[], nrm: [] as number[] };
        for (let i = 0; i < p.pos.length; i += 9) { const z = [p.pos[i + 2]!, p.pos[i + 5]!, p.pos[i + 8]!]; if (Math.max(...z) > sea - 0.05 && Math.min(...z) < sea + 0.3) for (let k = i; k < i + 9; k++) { bank.pos.push(p.pos[k]!); bank.nrm.push(p.nrm[k]!); } }
        const c = cut(bank.pos, bank.nrm, 0.3, 300_000), rock = outcrops(c, sea); ground('bedrock', granite(), rock.pos, rock.nrm); rocks.push(rock.pos);
      }
      if (wild && turf) {
        const rock = outcrops(cut(flat.pos, flat.nrm, 0.3, 700_000), sea ?? undefined);
        ground('bedrock', granite(), rock.pos, rock.nrm);
        rocks.push(rock.pos);
      }
      ground('rock', [1, 1, 1], steep.pos, steep.nrm);
    } else if (LEAF(m)) {
      leafy(p);
    } else {
      solid(p);
    }
  }
  // a shrub on wild ground grows as it likes, heather spreads into carpets there; others stay as they are drawn. A lawn on a wild plot is
  // a clearing: what stands in it grows the same way, the heather in smaller patches
  const wildAt = (t: V3) => { const k = turf?.at(t[0], t[1]), on = k ? kinds[k - 1] : undefined; return !!on && 'growth' in on && (on.growth === 'wild' || untamed); };
  const heaths = turf ? g.shrubs.filter((b) => b.heather && turf.at(b.at[0], b.at[1]) !== undefined) : [], free = g.shrubs.filter((b) => !b.heather && wildAt(b.at)), drawn = new Map<string, Piece>();
  for (const b of g.shrubs) if (!heaths.includes(b) && !free.includes(b)) for (const p of b.leaves) {
    const key = `${p.turn}|${p.material.key}`, all = drawn.get(key);
    if (!all) drawn.set(key, { ...p, pos: [...p.pos], nrm: [...p.nrm] }); else { for (const v of p.pos) all.pos.push(v); for (const v of p.nrm) all.nrm.push(v); }
  }
  for (const p of drawn.values()) if (LEAF(p.material)) leafy(p); else solid(p);
  for (const p of g.context ?? []) solid(p);
  if (free.length) {
    const look = out.look({ rough: 0.6 }), made = new Map<string, number[]>();
    for (const b of free) {
      const m = b.leaves[0]!.material, n = Math.abs(Math.round(b.at[0] * 71 + b.at[1] * 37)), want = hexToLinear(m.color), color = [want[0]! * 0.5 + 0.035, want[1]! * 0.45 + 0.05, want[2]! * 0.3 + 0.01] as V3;
      let meshes = made.get(m.key); if (!meshes) made.set(m.key, meshes = [1, 2, 3, 4].map((seed) => out.mesh(b.tuft ? tuft(seed) : shrub(color, seed), look)));
      const w = b.radius * (b.tuft ? 0.8 : 1.35), c = Math.cos(n) * w, s = Math.sin(n) * w, [x, y, z] = toGltf(b.at);
      out.place('leaf', meshes[n % 4]!, [c, 0, -s, 0, 0, b.height * (b.tuft ? 0.6 : 0.85), 0, 0, s, 0, c, 0, x, y - 0.02, z, 1]);
    }
  }
  if (turf && eye) {
    for (const p of g.pieces) if (!isWater(p.material) && !(groundOf(p.material) && (p.ground || groundOf(p.material) !== 'rock'))) for (let i = 0; i < p.pos.length; i += 9) turf.cover(p.pos, i);
    for (const p of [...drawn.values(), ...g.context ?? []]) for (let i = 0; i < p.pos.length; i += 9) turf.cover(p.pos, i);
    for (const r of rocks) for (let i = 0; i < r.length; i += 9) turf.cover(r, i, 0.015);
    if (heaths.length) {
      const inside = carpet(heaths), color = hexToLinear(heaths[0]!.leaves[0]!.material.color) as V3, wild = kinds.map((k) => 'growth' in k && k.growth === 'wild');
      const own = kinds.push({ mesh: (size, wider, seed) => heath(size, wider, color, seed), tall: (x, y) => (0.5 + 0.7 * Math.max(0, Math.min(1, inside(x, y) * 1.8))) * (1 + 0.35 * rough(x * 3 + 2, y * 3)) });
      // in a garden's lawn or a bed it keeps to its place
      turf.sow(own, (x, y, was) => (was && wild[was - 1] ? inside(x, y) > 0 : was && untamed ? inside(x, y) > 0.45 : heaths.some((h) => Math.hypot(x - h.at[0], y - h.at[1]) < h.radius)));
    }
    const blades = out.look({ rough: 0.6 }), dull = out.look({ rough: 1 });
    for (const s of grow(turf, eye, kinds)) { const mesh = out.mesh(s.mesh, s.dull ? dull : blades); for (const t of s.at) out.place('leaf', mesh, t); }
  }
  const rest = g.plot ? beyond(land, g.plot, sea, g.pieces.filter((p) => isWater(p.material))) : null;
  if (rest) {
    const main = [...land].sort((a, b) => area(b) - area(a))[0], on = main ? groundOf(main.material) ?? 'grass' : 'grass', mean = assets.grounds[on].mean;
    // cut small near the plot, where its colour changes from spot to spot; the rest is large and far away
    const close: [number[], number[]] = [[], []], far: [number[], number[]] = [[], []], [x0, y0, x1, y1] = g.plot!;
    for (let i = 0; i < rest.pos.length; i += 9) {
      let off = 0; for (let k = i; k < i + 9; k += 3) off = Math.max(off, x0 - rest.pos[k]!, rest.pos[k]! - x1, y0 - rest.pos[k + 1]!, rest.pos[k + 1]! - y1);
      const to = off > 200 ? far : close; for (let k = i; k < i + 9; k++) { to[0].push(rest.pos[k]!); to[1].push(rest.nrm[k]!); }
    }
    const c = cut(close[0], close[1], 12, 60_000), bare = lean(main ? hexToLinear(main.material.color) : mean, mean, HUE[on]);
    // wild ground is seen through what grows on it; that is not drawn so far away, so the ground has its green
    const green = GROWS[on] === 'wild' ? bare.map((v, q) => v * 0.45 + ([0.115, 0.165, 0.04][q]! / Math.max(0.02, mean[q]!)) * 0.4) : bare;
    ground(on, green, [...c.pos, ...far[0]], [...c.nrm, ...far[1]]);
  }
  // on land, woods in the distance instead of an empty horizon; by open water only on the mainland
  const wood = !g.plot ? [] : sea === null ? farTrees(g.plot, beyondLevel(land, g.plot)) : [...farTrees(g.plot, 0), ...farTrees(g.plot, 0, 30, 140, 900, 411)].flatMap((t) => { const z = rest!.mainland(t.at[0], t.at[1]); return z === null ? [] : [{ ...t, at: [t.at[0], t.at[1], z] as V3 }]; });
  const grown = new Map<TreeName, { parts: [string, number][]; height: number; radius: number }>();
  for (const t of [...g.trees, ...wood]) {
    if (opts.without?.has(t)) continue;
    const tree = assets.trees[t.kind]; if (!tree) continue;
    let made = grown.get(t.kind);
    if (!made) {
      let height = 0, radius = 0;
      for (const p of tree.parts) if (p.leaf || tree.parts.length === 1) for (let i = 0; i < p.pos.length; i += 3) { height = Math.max(height, p.pos[i + 1]!); radius = Math.max(radius, Math.abs(p.pos[i]!), Math.abs(p.pos[i + 2]!)); }
      made = { height, radius, parts: [] };
      const bark = tree.parts.find((p) => !p.leaf);
      tree.parts.forEach((p, i) => {
        const put = (m: TriMesh, picture: number, bumps: number, bumpiness = 1) => { if (m.idx.length) made!.parts.push([p.leaf ? 'leaf' : 'bark', out.mesh(m, out.look({ rough: p.leaf ? 0.65 : 0.9, picture, bumps, bumpiness }))]); };
        // a pine's needles greener than photographed, and its trunk in bark all the way up
        const pine = t.kind === 'pine', own = once(`${t.kind} ${i}`, () => (pine && p.leaf ? toned(p.color, [1.05, 1.4, 0.8]) : p.color)), bumps = once(`${t.kind} ${i} bumps`, () => p.normal), split = pine && !p.leaf && bark && bark !== p ? wrapTrunk(p) : null;
        if (!split) { put(p, own, bumps); return; }
        put(split.foot, own, bumps);
        put(split.trunk, once('pine trunk', () => toned(bark!.color, [2.6, 2.4, 2.2])), once('pine trunk bumps', () => bark!.normal), 2.2);
      });
      grown.set(t.kind, made);
    }
    // as tall as in the house file; as wide too, within what still looks like that tree
    const up = t.height / made.height, wide = Math.max(up * 0.75, Math.min(up * 1.5, t.radius / made.radius)), c = Math.cos(t.turn) * wide, s = Math.sin(t.turn) * wide, [x, y, z] = toGltf(t.at);
    for (const [name, mesh] of made.parts) out.place(name, mesh, [c, 0, -s, 0, 0, up, 0, 0, s, 0, c, 0, x, y - 0.03 - 0.012 * t.height, z, 1]);
  }
  return { glb: out.bytes(), triangles: out.triangles };
}
