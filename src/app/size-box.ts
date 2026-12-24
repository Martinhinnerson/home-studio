// The extents of a selected thing (#344): the box that stands on its footprint, how wide, deep and high it is, and
// which of the three are an estimate (not in the house file: from a model or the catalogue's nominal size). Pure:
// no DOM, no three.js (size-labels.ts measures the model and draws). Tested in test/size-box.test.ts.
import type { Block, Item, Stair } from '../core/spec.ts';
import { pairText, showLength } from '../core/display-units.ts';
import { stairRise } from '../geom/stair-layout.ts';
import { LAMP_BODY } from '../geom/clearance.ts';
import { CATALOGUE } from './catalogue.ts';
import { itemFootprint } from './plan-items.ts';

export type P = [number, number];

/** A box turned `rot` degrees about its middle `at`: `w` along its front edge (local +y), `d` along its sides. */
export interface Box {
  at: P; w: number; d: number; rot: number; z0: number;
  /** null: not known */
  h: number | null;
  approx: { w: boolean; d: boolean; h: boolean };
}
/** What the built model says, in the thing's own frame; `at` is the middle of it in the house. */
export interface Measured { w: number; d: number; h: number; z0: number; at: P }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const pos = (v: unknown): v is number => num(v) && v > 0;

/** Furniture, a device, a lamp or a garden thing. `base` is the floor (or ground) it stands on. Null: nothing
 *  tells how big it is. */
export function itemBox(item: Item, base: number, measured: Measured | null): Box | null {
  const size: unknown[] = Array.isArray(item.size) ? item.size : [], raw = item as Record<string, unknown>;
  const lamp = item.type === 'lamp' ? LAMP_BODY[String(raw.kind ?? 'ceiling')] : undefined;
  const nominal = CATALOGUE.find((c) => c.type === item.type)?.size;
  const f = itemFootprint(item), rect = !item.at && item.rect;
  const round = num(raw.r) && (item.type === 'cylinder' || !size.length);
  const fileW = !!rect || round || pos(size[0]);
  const fileD = !!rect || round || pos(size[1]) || (item.type === 'round_table' && pos(size[0]));
  const w = fileW ? (f?.w ?? (pos(size[0]) ? size[0] : Number(raw.r) * 2)) : measured?.w ?? f?.w ?? lamp?.[0];
  const d = fileD ? (f?.d ?? (pos(size[1]) ? size[1] : Number(raw.r) * 2)) : measured?.d ?? f?.d ?? lamp?.[0];
  const at: P | undefined = f ? [f.x, f.y] : item.at ? [Number(item.at[0]), Number(item.at[1])] : measured?.at;
  if (!pos(w) || !pos(d) || !at || !at.every(Number.isFinite)) return null;
  const fileH = pos(size[2]) ? size[2] : item.type === 'cylinder' && pos(raw.h) ? raw.h : null;
  const h = fileH ?? measured?.h ?? nominal?.[2] ?? lamp?.[1] ?? null;
  return { at, w, d, rot: f?.rot ?? Number(item.rot ?? 0), z0: measured?.z0 ?? base + Number(item.z ?? 0), h: pos(h) ? h : null,
    approx: { w: !fileW, d: !fileD, h: fileH === null } };
}

/** A stair: the width is across the way up, the front is its foot. Without `rise` its height is the usual one. */
export function stairBox(st: Stair, base: number, floorHeight: number): Box {
  const [x0, y0, x1, y1] = st.rect.map(Number) as [number, number, number, number];
  const up = st.up ?? 'n', across = up === 'n' || up === 's';
  return { at: [(x0 + x1) / 2, (y0 + y1) / 2], w: across ? x1 - x0 : y1 - y0, d: across ? y1 - y0 : x1 - x0,
    rot: { n: 180, s: 0, e: 90, w: -90 }[up], z0: base + Number(st.z ?? 0), h: stairRise(st, floorHeight),
    approx: { w: false, d: false, h: st.rise === undefined } };
}

/** A solid block: the box along its first edge, with the front the side that faces down the plan. */
export function blockBox(b: Block, base: number, floorHeight: number): Box {
  const [a, c] = b.points as [P, P];
  const edge = Math.atan2(c[1] - a[1], c[0] - a[0]) * 180 / Math.PI;
  // of the four ways round, the one whose front (+y) points most nearly south
  const rot = ((((edge - 135) % 90) + 90) % 90) + 135;
  const local = (b.points as P[]).map((p) => turn(p, -rot));
  const xs = local.map((p) => p[0]), ys = local.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
  return { at: turn([Math.min(...xs) + w / 2, Math.min(...ys) + d / 2], rot), w, d, rot, z0: base,
    h: b.height ?? floorHeight, approx: { w: false, d: false, h: false } };
}

function turn([x, y]: P, deg: number): P {
  const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c - y * s, x * s + y * c];
}

/** A point of the box's footprint: u along the width, v along the depth, -1 to 1; +v is the front. */
export function point(b: Box, u: number, v: number): P {
  const [x, y] = turn([u * b.w / 2, v * b.d / 2], b.rot);
  return [b.at[0] + x, b.at[1] + y];
}
export const corners = (b: Box): P[] => [point(b, -1, -1), point(b, 1, -1), point(b, 1, 1), point(b, -1, 1)];

/** Turned away from the house's axes. */
export const turned = (b: Box): boolean => Math.abs(Math.sin(2 * b.rot * Math.PI / 180)) > 0.002;

/** The box round several, along the house's axes; an estimate when any of them is one or is turned. */
export function commonBox(boxes: Box[]): Box {
  const pts = boxes.flatMap(corners), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const z0 = Math.min(...boxes.map((b) => b.z0));
  const high = boxes.every((b) => b.h !== null);
  const skew = boxes.some(turned);
  return { at: [(x0 + x1) / 2, (y0 + y1) / 2], w: x1 - x0, d: y1 - y0, rot: 180, z0,
    h: high ? Math.max(...boxes.map((b) => b.z0 + b.h!)) - z0 : null,
    approx: { w: skew || boxes.some((b) => b.approx.w || b.approx.d), d: skew || boxes.some((b) => b.approx.w || b.approx.d), h: boxes.some((b) => b.approx.h) } };
}

export const anyApprox = (b: Box): boolean => b.approx.w || b.approx.d || (b.h !== null && b.approx.h);

/** One length, marked when it is an estimate. */
export const sizeText = (metres: number, approx: boolean): string => (approx ? '≈ ' : '') + showLength(metres);

/** "2.20 × 0.90 × 0.80 m" */
export function compactText(b: Box): string {
  const flat = pairText(b.w, b.d);
  const all = b.h === null ? flat : /^-?[\d.]+ × -?[\d.]+ m$/.test(flat) ? `${flat.slice(0, -2)} × ${showLength(b.h)}` : `${flat} × ${showLength(b.h)}`;
  return (anyApprox(b) ? '≈ ' : '') + all;
}
