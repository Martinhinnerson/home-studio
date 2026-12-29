// What the proposal card's small before-and-after plans show (#650). Pure: two staged house texts go in, and per floor
// (or the plot) the crop, the marked outlines and the SVG of each side come out. The plan itself is drawn by the
// editor's plan renderers (plan.ts planDrawing, plan-site.ts sitePlanSvg).
//
// What changed is decided by what the plan draws, not by what the file says: each drawn thing gets a signature of its
// geometry, and the things whose signature is only on one side are marked there. A name, a material or a Home Assistant
// link is in no signature, so a group that changes only those draws nothing.
import { HouseDocument } from './document.ts';
import { planDrawing } from './plan.ts';
import { sitePlanSvg, featureBounds } from './plan-site.ts';
import { itemFootprint } from './plan-items.ts';
import { PAPER } from './plan-style.ts';
import { deviceSymbols, DEVICE_SYMBOL_RADIUS } from '../geom/plan-devices.ts';
import { stageProposal, type ObjectChange, type Proposal } from './proposals.ts';
import { boxOnSite } from '../core/frame.ts';
import type { Floor, House, P2, Rect } from '../core/spec.ts';

/** One thing a plan draws: what it looks like (sig), and the outline that marks it, in that plan's metres. */
export interface Shape { sig: string; outline: P2[] }
/** By scope: a floor's id, or SITE for the plot. */
export type Scenes = Map<string, Shape[]>;
export const SITE = '';
export const ASPECT = 4 / 3;

const round = (v: unknown): unknown => typeof v === 'number' ? Math.round(v * 1000) / 1000
  : Array.isArray(v) ? v.map(round)
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v;
const sig = (...parts: unknown[]) => JSON.stringify(round(parts));
const box = ([x0, y0, x1, y1]: readonly number[]): P2[] => [[x0!, y0!], [x1!, y0!], [x1!, y1!], [x0!, y1!]];
function turned(x: number, y: number, w: number, d: number, rot: number): P2[] {
  const c = Math.cos(rot * Math.PI / 180), s = Math.sin(rot * Math.PI / 180);
  return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([u, v]) => [x + u! * c - v! * s, y + u! * s + v! * c]);
}
/** Every point written anywhere inside a value: pairs of numbers, and rects of four under a `rect` key. */
function pointsIn(v: unknown, out: P2[] = [], key = ''): P2[] {
  if (Array.isArray(v)) {
    if (v.length === 2 && v.every(Number.isFinite) && /^(at|points|area|centre|from|to)?$/.test(key)) out.push(v as unknown as P2);
    else if (v.length === 4 && v.every(Number.isFinite) && /rect/.test(key)) out.push(...box(v as number[]));
    else v.forEach((x) => pointsIn(x, out, /^(points|area)$/.test(key) ? '' : key));
  } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) pointsIn(x, out, k);
  return out;
}
const hull = (pts: P2[], margin = 0): P2[] | null => pts.length ? box([Math.min(...pts.map((p) => p[0])) - margin, Math.min(...pts.map((p) => p[1])) - margin, Math.max(...pts.map((p) => p[0])) + margin, Math.max(...pts.map((p) => p[1])) + margin]) : null;

/** The wall's own line: what an opening is measured along. */
function openingBox(w: Floor['walls'][number], a: number, b: number): P2[] {
  if (w.arc) return box(w.rect);
  if (w.angle !== undefined && w.origin) {
    const half = (w.thickness ?? .1) / 2, c = Math.cos(w.angle * Math.PI / 180), s = Math.sin(w.angle * Math.PI / 180);
    return [[a, -half], [b, -half], [b, half], [a, half]].map(([u, v]) => [w.origin![0] + u! * c - v! * s, w.origin![1] + u! * s + v! * c]);
  }
  return box(w.horiz ? [a, w.rect[1], b, w.rect[3]] : [w.rect[0], a, w.rect[2], b]);
}

function itemShape(it: Floor['furniture'][number]): Shape | null {
  const f = itemFootprint(it);
  if (!f) return null;
  return { sig: sig('item', it.type, f.x, f.y, f.w, f.d, ((f.rot % 360) + 360) % 360, it.units, it.sink, it.hob), outline: turned(f.x, f.y, f.w, f.d, f.rot) };
}

function floorShapes(f: Floor): Shape[] {
  const out: Shape[] = [];
  const add = (s: string, outline: P2[] | null) => { if (outline) out.push({ sig: s, outline }); };
  for (const w of f.walls) {
    const line = sig(w.rect, w.angle, w.origin, w.length, w.thickness, w.arc?.bulge);
    add('wall' + line, w.angle !== undefined && w.origin && !w.arc ? openingBox(w, 0, w.length ?? 0) : box(w.rect));
    for (const o of w.ops) add('opening' + line + sig(o.a, o.b, o.kind, o.pocket, o.sill_board), openingBox(w, o.a, o.b));
  }
  for (const d of f.doors) add('door' + sig(d.hinge, d.free, d.opens, d.opens_vec, d.swing, d.form, d.overhead, d.thick), hull([d.hinge, d.free]));
  // an outline: by its corners; the name and the floor material are not shapes (only indoors or out is)
  for (const r of f.rooms) add('room' + sig(r.points ?? r.rects, r.floor === null), r.points ?? hull(r.rects.flatMap((x) => box(x))));
  for (const s of f.stairs) add('stair' + sig(s.rect, s.up, s.shape, s.turn, s.width, s.landing, s.steps, s.rise, s.flights, f.height, ...(s.winders || s.shape === 'spiral' ? [s.winders, s.degrees, s.pole, s.z] : [])), box(s.rect));
  for (const b of f.blocks ?? []) add('block' + sig(b.points, b.cuts, b.height), hull(b.points));
  for (const b of f.balconies ?? []) add('balcony' + sig(b.rect, b.against, !!b.railing), box(b.rect));
  for (const w of f.wells ?? []) add('well' + sig(w.rects, w.rail, ...(w.polys ? [w.polys] : [])), hull(w.rects.flatMap((x) => box(x))));
  for (const it of [...f.furniture, ...f.devices]) { const s = itemShape(it); if (s) out.push(s); }
  for (const s of deviceSymbols(f)) for (const p of s.points) add('symbol' + sig(s.kind, s.glyph, s.facing, p), box([p[0] - DEVICE_SYMBOL_RADIUS, p[1] - DEVICE_SYMBOL_RADIUS, p[0] + DEVICE_SYMBOL_RADIUS, p[1] + DEVICE_SYMBOL_RADIUS]));
  return out;
}

function siteShapes(house: House): Shape[] {
  const s = house.site, out: Shape[] = [];
  const add = (sg: string, outline: P2[] | null) => { if (outline) out.push({ sig: sg, outline }); };
  add('plot' + sig(s.plot, s.ground === false), box(s.plot));
  for (const f of s.features ?? []) add('feature' + sig(f.type, f.points, f.closed, f.radius, f.width, f.gates, f.steps, f.rim != null, f.style, f.pattern), box(featureBounds(f)));
  for (const it of s.outdoor) { const x = itemShape(it); if (x) out.push(x); }
  for (const p of s.plantings ?? []) add('planting' + sig(p.mix, p.area, p.stroke, p.spacing, p.density, p.seed, p.jitter, p.scale_range, p.overrides), hull(pointsIn([p.area, p.stroke]), (p.stroke?.width ?? 0) / 2));
  for (const r of s.ramps ?? []) add('ramp' + sig(r.points, r.width, r.walls?.sides, r.walls?.thickness), hull(r.points, r.width / 2));
  for (const x of s.terrain?.points ?? []) add('spot' + sig(x.at, x.h), hull([x.at], .5));
  for (const x of s.terrain?.lines ?? []) add('contour' + sig(x), hull(pointsIn(x)));
  // a detached building moved on the plot
  for (const f of house.floors) if (f.frame) add('building' + sig(f.building, f.id, f.frame, f.walls.map((w) => w.rect)), buildingBox(f));
  return out;
}
const buildingBox = (f: Floor): P2[] | null => hull(f.walls.flatMap((w) => box(boxOnSite(f.frame, w.rect))));

export function scenesOf(house: House): Scenes {
  return new Map([...house.floors.map((f): [string, Shape[]] => [f.id, floorShapes(f)]), [SITE, siteShapes(house)]]);
}

/** The things only one side has, as often as it has more of them. */
function only(a: Shape[], b: Shape[]): Shape[] {
  const left = new Map<string, number>();
  for (const s of b) left.set(s.sig, (left.get(s.sig) ?? 0) + 1);
  return a.filter((s) => { const n = left.get(s.sig) ?? 0; if (n) left.set(s.sig, n - 1); return !n; });
}

/** The part of a plan both pictures show: what is marked on either side with room around it, at the pictures' shape. */
export function cropFor(outlines: P2[][], min = 4): Rect {
  const pts = outlines.flat();
  const x0 = Math.min(...pts.map((p) => p[0])), y0 = Math.min(...pts.map((p) => p[1])), x1 = Math.max(...pts.map((p) => p[0])), y1 = Math.max(...pts.map((p) => p[1]));
  const pad = Math.max(min / 5, .2 * Math.max(x1 - x0, y1 - y0));
  let w = Math.max(min, x1 - x0 + 2 * pad), h = Math.max(min / ASPECT, y1 - y0 + 2 * pad);
  if (w / h > ASPECT) h = w / ASPECT; else w = h * ASPECT;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
}

export interface ScopeChange { scope: string; view: Rect; before: Shape[]; after: Shape[] }
/** Where the two differ on a plan: floors first, the plot last. Empty: nothing to see. */
export function changedScopes(before: Scenes, after: Scenes): ScopeChange[] {
  const out: ScopeChange[] = [];
  for (const scope of new Set([...after.keys(), ...before.keys()])) {
    const a = before.get(scope) ?? [], b = after.get(scope) ?? [];
    const gone = only(a, b), came = only(b, a);
    if (gone.length || came.length) out.push({ scope, before: gone, after: came, view: cropFor([...gone, ...came].map((s) => s.outline), scope === SITE ? 10 : 4) });
  }
  return out.sort((a, b) => Number(a.scope === SITE) - Number(b.scope === SITE));
}

const f3 = (n: number) => Number(n.toFixed(3));
const MARKS = { before: 'stroke="#c62828" fill="#c62828" stroke-dasharray="5 3"', after: 'stroke="#12804a" fill="#12804a"' };
/** One side's picture of a scope, as an SVG document. It is only ever shown as an image, so nothing in it can run. */
export function sideSvg(house: House, c: ScopeChange, side: 'before' | 'after'): string {
  const [x0, y0, x1, y1] = c.view, w = x1 - x0, h = y1 - y0, floor = house.floors.find((f) => f.id === c.scope);
  const plan = c.scope === SITE ? sitePlanSvg(house, { labels: false }) : floor ? planDrawing(floor, true) : '';
  // a small thing is still marked large enough to see
  const least = w * .05;
  const marks = c[side].map(({ outline }) => {
    const b = hull(outline)!, small = b[1]![0] - b[0]![0] < least && b[2]![1] - b[1]![1] < least;
    const pts = small ? box([(b[0]![0] + b[2]![0] - least) / 2, (b[0]![1] + b[2]![1] - least) / 2, (b[0]![0] + b[2]![0] + least) / 2, (b[0]![1] + b[2]![1] + least) / 2]) : outline;
    return `<path d="M${pts.map((p) => `${f3(p[0])} ${f3(p[1])}`).join('L')}Z"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f3(x0)} ${f3(-y1)} ${f3(w)} ${f3(h)}" width="400" height="300">`
    + `<rect x="${f3(x0)}" y="${f3(-y1)}" width="${f3(w)}" height="${f3(h)}" fill="${PAPER}"/>${plan}`
    + `<g transform="scale(1 -1)" ${MARKS[side]} fill-opacity=".18" stroke-width="2.5">${marks.replaceAll('<path ', '<path vector-effect="non-scaling-stroke" ')}</g></svg>`;
}

/** The draft with what a group requires (before), and with the group too (after). */
export function groupTexts(text: string, p: Proposal, group: string): { before: string; after: string; objects: ObjectChange[] } {
  const need = new Set<string>();
  const add = (id: string) => { if (!need.has(id)) { need.add(id); p.groups.find((g) => g.id === id)?.requires.forEach(add); } };
  add(group);
  const chosen = p.groups.map((g) => g.id).filter((g) => need.has(g)), others = chosen.filter((g) => g !== group);
  const staged = stageProposal(text, p.revision, p, chosen);
  return {
    before: others.length ? stageProposal(text, p.revision, p, others).text : text,
    after: staged.text,
    objects: staged.review.objects.filter((o) => o.groups.includes(group)),
  };
}

export interface ScopePicture { scope: string; name: string; before: string; after: string }
export interface GroupPicture {
  /** empty: the group changes nothing a plan shows */
  scopes: ScopePicture[];
  objects: ObjectChange[];
}
interface Resolved { house: House; scenes: Scenes }
const resolved = new Map<string, Resolved>();      // the draft is the "before" of most groups
function resolve(text: string): Resolved {
  let r = resolved.get(text);
  if (!r) {
    const house = HouseDocument.parse(text).house({ dir: '.' });
    resolved.set(text, r = { house, scenes: scenesOf(house) });
    if (resolved.size > 3) resolved.delete(resolved.keys().next().value!);
  }
  return r;
}

export function groupPicture(text: string, p: Proposal, group: string): GroupPicture {
  const g = groupTexts(text, p, group);
  const b = resolve(g.before), a = resolve(g.after), before = b.house, after = a.house;
  const scopes = changedScopes(b.scenes, a.scenes).slice(0, 3).map((c): ScopePicture => ({
    scope: c.scope, name: [...after.floors, ...before.floors].find((f) => f.id === c.scope)?.name || c.scope,
    before: sideSvg(before, c, 'before'), after: sideSvg(after, c, 'after'),
  }));
  return { scopes, objects: g.objects };
}

/** What a group changes, in a few words, for one with nothing to draw: "living (name), sofa (material)". */
export function changeWords(objects: ObjectChange[], max = 3): { list: string; more: number } {
  const words = objects.map((o) => o.fields ? `${o.id} (${Object.keys(o.fields).slice(0, 4).join(', ')})` : o.id);
  return { list: words.slice(0, max).join(', '), more: Math.max(0, words.length - max) };
}
