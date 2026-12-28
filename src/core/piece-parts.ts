// Editing a piece of furniture part by part (#856): the pure half of the piece editor (src/app/piece-editor.ts). A
// piece is a ModelSpec (model-spec.ts); every function here gives a changed copy and leaves its input alone.
import { MODEL_LIMITS, type ModelPart, type ModelRole, type ModelSpec, type P2, type P3, type SpecMaterial } from './model-spec.ts';

/** Whole millimetres: what the house file keeps (document.ts). */
export const mm = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const mm3 = (p: readonly number[]): P3 => [mm(p[0]!), mm(p[1]!), mm(p[2]!)];
const clone = <T>(v: T): T => structuredClone(v);
/** The least a part's side may be, metres. */
export const THIN = 0.001;

export interface Box3 { lo: P3; hi: P3 }

/** A part's own box before it is turned, relative to its `at`. */
export function partBox(p: ModelPart): Box3 {
  if (p.shape === 'turned') {
    const r = Math.max(...p.profile.map((q) => q[0])), z = p.profile.map((q) => q[1]);
    return { lo: [-r, -r, Math.min(...z)], hi: [r, r, Math.max(...z)] };
  }
  if (p.shape === 'panel') {
    const a = p.points.map((q) => q[0]), b = p.points.map((q) => q[1]), t = p.thick / 2;
    const [a0, a1, b0, b1] = [Math.min(...a), Math.max(...a), Math.min(...b), Math.max(...b)];
    if (p.plane === 'xy') return { lo: [a0, b0, -t], hi: [a1, b1, t] };
    if (p.plane === 'xz') return { lo: [a0, -t, b0], hi: [a1, t, b1] };
    return { lo: [-t, a0, b0], hi: [t, a1, b1] };
  }
  const [w, d, h] = p.size;
  return { lo: [-w / 2, -d / 2, 0], hi: [w / 2, d / 2, h] };
}

/** Width, depth and height before it is turned. */
export function partSize(p: ModelPart): P3 {
  const { lo, hi } = partBox(p);
  return mm3([hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]);
}

/** The point it turns about: the middle of its box, on the piece's own axes. */
export function partCentre(p: ModelPart): P3 {
  const { lo, hi } = partBox(p);
  return [0, 1, 2].map((k) => p.at[k]! + (lo[k]! + hi[k]!) / 2) as P3;
}

/** The part with its middle at `c`. */
export function centredAt(p: ModelPart, c: P3): ModelPart {
  const now = partCentre(p);
  return { ...p, at: mm3([0, 1, 2].map((k) => p.at[k]! + c[k]! - now[k]!)) };
}

/** A vector turned as the part is: about x, then y, then z (degrees). */
export function turned(v: P3, rot: P3 = [0, 0, 0]): P3 {
  const out = [...v] as P3;
  for (let axis = 0; axis < 3; axis++) {
    const r = (rot[axis]! * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r), a = (axis + 1) % 3, b = (axis + 2) % 3, x = out[a]!, y = out[b]!;
    out[a] = x * c - y * s;
    out[b] = x * s + y * c;
  }
  return out;
}

/** The lowest and highest point of the part as it stands, turned (its own copy, not the mirrored or repeated ones). */
export function partHeights(p: ModelPart): [number, number] {
  const c = partCentre(p), s = partSize(p);
  let half = 0;
  const up = [0, 1, 2].map((k) => turned([k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0], p.rot)[2]);
  // a ball or an upright cylinder reaches less far than its box when turned
  if (p.shape === 'ellipsoid') half = Math.hypot(...up.map((u, k) => (u * s[k]!) / 2));
  else if ((p.shape === 'cylinder' && (p.top ?? 1) <= 1) || p.shape === 'turned') half = Math.hypot((up[0]! * s[0]) / 2, (up[1]! * s[1]) / 2) + Math.abs(up[2]! * s[2]) / 2;
  else half = up.reduce((n, u, k) => n + Math.abs(u * s[k]!) / 2, 0);
  return [c[2] - half, c[2] + half];
}

/** The part with another width, depth or height. Its middle stays, or the side `keep` says: -1 the low one (the
 *  height grows upwards), 1 the high one. A turned part is round, so its width and depth go together. */
export function withSize(p: ModelPart, axis: 0 | 1 | 2, value: number, keep: -1 | 0 | 1 = axis === 2 ? -1 : 0): ModelPart {
  const was = partSize(p), v = Math.min(MODEL_LIMITS.max, Math.max(THIN, value)), k = v / was[axis]!;
  let next: ModelPart;
  if (p.shape === 'turned') next = { ...p, profile: p.profile.map(([r, z]) => (axis === 2 ? [r, mm(z * k)] : [mm(r * k), z])) as P2[] };
  else if (p.shape === 'panel') {
    const across = p.plane === 'xy' ? 2 : p.plane === 'xz' ? 1 : 0;
    if (axis === across) next = { ...p, thick: mm(v) };
    else {
      const first = p.plane === 'yz' ? axis === 1 : axis === 0;
      next = { ...p, points: p.points.map(([a, b]) => (first ? [mm(a * k), b] : [a, mm(b * k)])) as P2[] };
    }
  } else {
    next = { ...p, size: mm3(p.size.map((s, i) => (i === axis ? v : s))) };
    if (next.shape === 'box' && next.round) next.round = Math.min(next.round, roundMost(next));
  }
  const grown = partSize(next)[axis]! - was[axis]!, c = partCentre(p), move = turned([0, 1, 2].map((i) => (i === axis ? (-keep * grown) / 2 : 0)) as P3, p.rot);
  return centredAt(next, [c[0] + move[0], c[1] + move[1], c[2] + move[2]]);
}

/** The largest rounding of a box's edges that still shows. */
export const roundMost = (p: ModelPart): number => (p.shape === 'box' ? Math.floor(Math.min(...p.size) * 450) / 1000 : 0);

/** Where the part is: the middle of it from the piece's middle, and its lowest point above the floor. */
export function partPlace(p: ModelPart): P3 {
  const c = partCentre(p);
  return mm3([c[0], c[1], partHeights(p)[0]]);
}
export function withPlace(p: ModelPart, axis: 0 | 1 | 2, value: number): ModelPart {
  return movedBy(p, [0, 1, 2].map((k) => (k === axis ? value - partPlace(p)[k]! : 0)) as P3);
}
const clamp = (v: number) => Math.min(MODEL_LIMITS.max, Math.max(-MODEL_LIMITS.max, v));
export const movedBy = (p: ModelPart, d: P3): ModelPart => ({ ...p, at: mm3(p.at.map((v, k) => clamp(v + d[k]!))) });

export function withTurn(p: ModelPart, axis: 0 | 1 | 2, degrees: number): ModelPart {
  const rot = [...(p.rot ?? [0, 0, 0])] as P3;
  rot[axis] = Math.round((degrees % 360) * 10) / 10 + 0;
  const { rot: _, ...rest } = p;
  return rot.some(Boolean) ? { ...p, rot } : (rest as ModelPart);
}

export function withMirror(p: ModelPart, mirror: '' | 'x' | 'y' | 'xy'): ModelPart {
  const { mirror: _, ...rest } = p;
  return (mirror ? { ...rest, mirror } : rest) as ModelPart;
}
export function withCopies(p: ModelPart, count: number, step: P3 = p.repeat?.step ?? [mm(partSize(p)[0] + 0.1), 0, 0]): ModelPart {
  const { repeat: _, ...rest } = p;
  return (count > 1 ? { ...rest, repeat: { count, step: mm3(step) } } : rest) as ModelPart;
}

/** How many solids a part draws. */
export const copiesOf = (p: ModelPart): number => (p.repeat?.count ?? 1) * (p.mirror === 'xy' ? 4 : p.mirror ? 2 : 1);
export const solidsOf = (parts: readonly ModelPart[]): number => parts.reduce((n, p) => n + copiesOf(p), 0);

/** The part on the other side of x = 0 or y = 0, as a part of its own that looks the same. */
function reflected(p: ModelPart, side: 'x' | 'y'): ModelPart {
  const k = side === 'x' ? 0 : 1, out = clone(p);
  out.at[k] = mm(-out.at[k]!);
  // turning about the axis across the mirror stays; the two others go the other way
  if (out.rot) out.rot = out.rot.map((r, i) => (i === k ? r : -r + 0)) as P3;
  if (out.shape === 'panel') {
    const a = out.plane === 'yz' ? 1 : 0, b = out.plane === 'xy' ? 1 : 2;
    if (a === k) out.points = out.points.map(([u, v]) => [-u + 0, v]);
    else if (b === k) out.points = out.points.map(([u, v]) => [u, -v + 0]);
  }
  return out;
}

/** Every copy the part draws (mirrored and repeated), as parts of their own: the same picture. */
export function separated(p: ModelPart): ModelPart[] {
  const { repeat, mirror, ...rest } = p, one = rest as ModelPart, out: ModelPart[] = [];
  for (let n = 0; n < (repeat?.count ?? 1); n++) {
    const c = { ...clone(one), at: mm3(one.at.map((v, k) => v + n * (repeat?.step[k] ?? 0))) };
    out.push(c);
    if (mirror === 'x' || mirror === 'xy') out.push(reflected(c, 'x'));
    if (mirror === 'y' || mirror === 'xy') out.push(reflected(c, 'y'));
    if (mirror === 'xy') out.push(reflected(reflected(c, 'x'), 'y'));
  }
  return out;
}

export type NewShape = 'box' | 'cylinder' | 'ellipsoid';
/** A new part to go into the piece: a share of its size, standing on its top. */
export function newPart(spec: ModelSpec, shape: NewShape, material = spec.parts[0]!.material): ModelPart {
  const side = (v: number) => mm(Math.min(0.4, Math.max(0.05, v / 4))), top = Math.max(0, ...spec.parts.map((p) => partHeights(p)[1]));
  const w = side(spec.size[0]), size: P3 = [w, shape === 'box' ? side(spec.size[1]) : w, shape === 'ellipsoid' ? w : side(spec.size[2])];
  return { shape, material, at: [0, 0, mm(Math.min(top, MODEL_LIMITS.max - size[2]))], size };
}
/** Another shape in the same place, of the same size. */
export function asShape(p: ModelPart, shape: NewShape): ModelPart {
  if (p.shape === shape) return p;
  const { material, rot, repeat, mirror } = p;
  const next = { shape, material, at: [0, 0, 0] as P3, size: partSize(p), ...(rot ? { rot } : {}), ...(repeat ? { repeat } : {}), ...(mirror ? { mirror } : {}) } as ModelPart;
  return centredAt(next, partCentre(p));
}

/** Why another part (or more copies) cannot be added, or null. */
export type Full = 'parts' | 'solids' | 'materials';
export function full(parts: readonly ModelPart[]): Full | null {
  return parts.length > MODEL_LIMITS.parts ? 'parts' : solidsOf(parts) > MODEL_LIMITS.solids ? 'solids' : null;
}

// --- materials ---------------------------------------------------------------------------------------------------
/** How a material of this kind takes the light, when it is chosen. */
export const ROLE_LOOK: Record<ModelRole, { rough: number; metal: number }> = {
  frame: { rough: 0.6, metal: 0 }, frame_dark: { rough: 0.6, metal: 0 }, fabric: { rough: 0.95, metal: 0 }, fabric_dark: { rough: 0.95, metal: 0 },
  soft: { rough: 0.9, metal: 0 }, metal: { rough: 0.3, metal: 0.6 }, soft_metal: { rough: 0.4, metal: 0.1 }, dark: { rough: 0.4, metal: 0 },
  glass: { rough: 0.1, metal: 0 }, plant: { rough: 0.9, metal: 0 }, lamp: { rough: 0.6, metal: 0 },
};
const sameLook = (a: SpecMaterial, b: SpecMaterial) => a.color === b.color && a.role === b.role && (a.rough ?? 0.7) === (b.rough ?? 0.7) && (a.metal ?? 0) === (b.metal ?? 0);

/** Give parts `which` the look `look`: a material of the piece that looks so already, their own changed when no other
 *  part uses it, or a new one. Materials nobody uses go. Null: the piece has as many as it can. */
export function painted(spec: ModelSpec, which: readonly number[], look: SpecMaterial): ModelSpec | null {
  const out = clone(spec), mine = new Set(which);
  const have = Object.keys(out.materials).find((k) => sameLook(out.materials[k]!, look));
  let key = have;
  if (!key) {
    const own = spec.parts[which[0]!]!.material, alone = spec.parts.every((p, i) => p.material !== own || mine.has(i));
    if (alone) out.materials[key = own] = { ...look };
    else {
      const base = own.replace(/-\d+$/, '').slice(0, 34);
      let n = 2;
      while (Object.hasOwn(out.materials, `${base}-${n}`)) n++;
      out.materials[key = `${base}-${n}`] = { ...look };
    }
  }
  for (const i of which) out.parts[i]!.material = key;
  const used = new Set(out.parts.map((p) => p.material));
  // a key that is gone from the parts is kept while the piece is as it was made (nothing else is tidied unasked)
  for (const k of Object.keys(out.materials)) if (!used.has(k) && spec.parts.some((p) => p.material === k)) delete out.materials[k];
  return Object.keys(out.materials).length > MODEL_LIMITS.materials ? null : out;
}

// --- the whole piece ---------------------------------------------------------------------------------------------
/** The piece stretched: exactly, or null when a part cannot take it (turned at an angle, or round and no longer so). */
export function scaled(spec: ModelSpec, k: P3): ModelSpec | null {
  if (k.every((v) => Math.abs(v - 1) < 1e-9)) return clone(spec);
  const even = Math.max(...k) - Math.min(...k) < 1e-9, out = clone(spec);
  for (const p of out.parts) {
    let own = k;
    if (p.rot && !even) {
      if (p.rot.some((r) => Math.abs(r / 90 - Math.round(r / 90)) > 1e-9)) return null;
      // the part's own axes lie along the piece's: the stretch along each is that of the axis it lies on
      own = [0, 1, 2].map((a) => { const v = turned([a === 0 ? 1 : 0, a === 1 ? 1 : 0, a === 2 ? 1 : 0], p.rot); return k[v.findIndex((x) => Math.abs(x) > 0.5)]!; }) as P3;
    }
    const c = partCentre(p).map((v, i) => v * k[i]!) as P3;
    if (p.shape === 'turned') {
      if (Math.abs(own[0] - own[1]) > 1e-9) return null;
      p.profile = p.profile.map(([r, z]) => [mm(r * own[0]), mm(z * own[2])]);
    } else if (p.shape === 'panel') {
      const [a, b, t] = p.plane === 'xy' ? [own[0], own[1], own[2]] : p.plane === 'xz' ? [own[0], own[2], own[1]] : [own[1], own[2], own[0]];
      p.points = p.points.map(([u, v]) => [mm(u * a), mm(v * b)]);
      p.thick = Math.max(THIN, mm(p.thick * t));
    } else {
      if (p.shape === 'box' && p.round) { if (!even) return null; p.round = mm(p.round * k[0]); }
      p.size = p.size.map((v, i) => Math.max(THIN, mm(v * own[i]!))) as P3;
    }
    p.at = centredAt(p, c).at;
    if (p.repeat) p.repeat.step = mm3(p.repeat.step.map((v, i) => v * k[i]!));
  }
  out.size = mm3(spec.size.map((v, i) => v * k[i]!));
  return out;
}

export interface Bounds { min: readonly number[]; max: readonly number[] }
/** A mirrored part as two that look the same: one on each side of x = 0 or y = 0, so they can be moved the same way. */
function unmirrored(p: ModelPart, side: 'x' | 'y'): ModelPart[] {
  if (!p.mirror?.includes(side)) return [p];
  const one = withMirror(p, p.mirror === 'xy' ? (side === 'x' ? 'y' : 'x') : ''), other = reflected(one, side), k = side === 'x' ? 0 : 1;
  if (other.repeat) other.repeat.step[k] = -other.repeat.step[k]! + 0;
  return [one, other];
}

/** The piece as it is kept after a change: its size grows and shrinks with its parts, and when they no longer stand
 *  round the piece's middle (by more than the format allows) all of them are moved there, so the thing keeps its place
 *  in the house. `was` and `now` are the drawn bounds before and after. */
export function finished(first: ModelSpec, was: Bounds, spec: ModelSpec, now: Bounds): ModelSpec {
  const out = clone(spec);
  out.size = first.size.map((v, k) => {
    const grown = now.max[k]! - now.min[k]! - (was.max[k]! - was.min[k]!);
    return Math.min(MODEL_LIMITS.max, Math.max(MODEL_LIMITS.min, mm(Math.abs(grown) < 0.0015 ? v : v + grown)));
  }) as P3;
  for (const k of [0, 1] as const) {
    const off = (now.min[k]! + now.max[k]!) / 2, before = (was.min[k]! + was.max[k]!) / 2;
    if (Math.abs(off - before) < 0.0015 || Math.abs(off) <= Math.max(0.02, out.size[k] * MODEL_LIMITS.fit)) continue;
    const side = k ? 'y' : 'x', split = out.parts.map((p) => unmirrored(p, side));
    // the far halves go last: the parts keep their numbers
    out.parts = [...split.map((s) => s[0]!), ...split.flatMap((s) => s.slice(1))].map((p) => ({ ...p, at: mm3(p.at.map((v, i) => (i === k ? v - off : v))) }));
  }
  return out;
}
