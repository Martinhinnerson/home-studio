// A measured wall elevation (A8, #221): one face of one wall on a sheet at a standard scale, as the plan
// drawings are. The face's outline, its openings (sill and head), its finish bands, the electrical points on
// that face at their heights (#232) and the things standing against it (a cabinet: its footprint touches the
// face; its z and height). Dimensioned: the length and the openings along the bottom, the openings' heights
// on the left, the points' and the things' heights on the right, the points' positions along the top.
// Heights are above the floor. Change a height with `item.set {z}` or `electrical.set {height}` and the
// drawing follows. Pure.

import { builtOnly, forOthers, type PlannedOption } from '../core/house-parts.ts';
import { floorTitle } from '../core/outbuild.ts';
import { arcLocal } from '../geom/arc.ts';
import { dirToSite } from '../core/frame.ts';
import type { Floor, House, Item, P2, Side, Wall } from '../core/spec.ts';
import { wallAxis } from '../core/electrical.ts';
import { openingLines } from '../geom/opening-lines.ts';
import { resolveOpening } from '../geom/openings.ts';
import { ceilingOf, type CeilingFn } from '../geom/site.ts';
import { itemFootprint } from '../app/plan-items.ts';
import { CATALOGUE } from '../app/catalogue.ts';
import { wallIds } from '../cli/render-marks.ts';
import type { DrawingScale, Orientation, SheetSize, Units } from './drawing.ts';
import { checkLine, textWidth } from './drawing.ts';
import { chimneysAgainst } from './chimney-drawings.ts';
import { pointWords, sheetWords, type SheetLanguage } from './sheet-words.ts';
import { compassWord, faceKey, faceNames, faceNormal, facesOf, fromDir, sideOf, type Face } from './elevation-names.ts';
import { itemType, materialName } from './thing-names.ts';
import { INK, Ink, LW, THIN, esc, f2, frame, place, placeBare, slug, svgDoc, type Pt } from './sheet.ts';
import { wallTop } from '../core/wall-top.ts';

export type { Face } from './elevation-names.ts';
export interface ElevationOptions extends SheetLanguage, PlannedOption {
  face?: Face;               // default: inner on an outer wall, else left (seen from `from` towards `to`)
  floor?: string;
  sheet?: SheetSize; scale?: DrawingScale; orientation?: Orientation;
  title?: string; date?: Date | string; units?: Units; note?: string; check?: boolean;
  /** The faces' names, when the caller has them (faceNames); worked out here otherwise. */
  named?: Map<string, string>;
  bare?: boolean;            // only the drawing at `scale` (required), no frame or title block (#230)
}
/** x: metres from the face's left end as seen; z: metres above the floor. */
export interface ElevationDrawing {
  svg: string; width: number; height: number; sheet: SheetSize; orientation: Orientation; scale: DrawingScale;
  title: string; name: string; fileName: string;
  wall: string; floor: string; face: Face; side: Side; length: number; top: number;
  /** The wall's `from` in x, which way the wall runs across the view, and which of its sides is seen (#268). */
  wallStart: number; wallDir: 1 | -1; faceSide: 'left' | 'right';
  openings: { id: string; kind: string; x0: number; x1: number; z0: number; z1: number }[];
  points: { id: string; type: string; x: number; z: number }[];
  items: { id: string; name: string; x0: number; x1: number; z0: number; z1: number }[];
  /** The face's top outline [x, z]: the room's sloping ceiling under a roof, else flat at `top`. */
  outline: [number, number][];
  notes: string[];
  toSheet(x: number, z: number): Pt;
}

const REACH = 0.15;          // a thing this near the face stands against it
const r3 = (n: number) => Math.round(n * 1000) / 1000 || 0;
const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];

function findWall(house: House, raw: unknown, id: string, floor?: string): { f: Floor; w: Wall; id: string } {
  const hits = house.floors.filter((f) => !floor || f.id === floor)
    .flatMap((f) => f.walls.map((w) => ({ f, w, id: wallIds(raw, f.id, w).id }))).filter((h) => h.id === id || h.w.src === id);
  if (hits.length !== 1) throw Error(`${hits.length ? 'More than one wall is' : 'No wall is'} '${id}'${floor ? ` on floor ${floor}` : ''}: use a wall id or place (ground.walls[0]) from inspect --kind wall`);
  return hits[0];
}

function itemHeight(it: Item): number {
  const h = Number(it.size?.[2] ?? (CATALOGUE.find((e) => e.type === it.type)?.size as number[] | undefined)?.[2] ?? it.h ?? 1);
  return Number.isFinite(h) && h > 0 ? h : 1;
}

export function elevationSvg(house: House, raw: unknown, wallId: string, opts: ElevationOptions = {}): ElevationDrawing {
  house = forOthers(house, opts.planned);   // a planned part (#843) is not drawn for others unless asked for
  const words = sheetWords(opts, house.language), { say } = words;
  const { f, w, id } = findWall(house, raw, wallId, opts.floor);
  const { from, dir, length, t } = fromDir(w);
  const left: P2 = [-dir[1], dir[0]];
  const face: Face = opts.face ?? (w.outer ? 'inner' : 'left'), n = faceNormal(f, w, face);
  if (!n) throw Error(`Wall ${id} is not an outer wall: it has no inner or outer face; use --face left or right (seen from its from point)`);
  const side = sideOf(n);
  const right: P2 = [-n[1], n[0]];          // the viewer's right, facing the wall
  const sRaw = (p: P2) => (p[0] - from[0]) * right[0] + (p[1] - from[1]) * right[1];
  const end: P2 = [from[0] + dir[0] * length, from[1] + dir[1] * length];
  const s0 = Math.min(sRaw(from), sRaw(end));
  const xOf = (p: P2) => sRaw(p) - s0;
  // in front of the face: off a curved wall's arc, not its chord (#476)
  const dist = (p: P2) => w.arc ? arcLocal(w.arc, p).v * dot(n, left) - t / 2 : (p[0] - from[0]) * n[0] + (p[1] - from[1]) * n[1] - t / 2;
  const axisPoint = (c: number): P2 => {
    if (w.angle != null) { const ax = wallAxis(w); return [ax.origin[0] + ax.u[0] * c, ax.origin[1] + ax.u[1] * c]; }
    const o = wallAxis(w).origin;
    return w.horiz ? [c, o[1]] : [o[0], c];
  };
  const top = wallTop(w, f);
  const notes: string[] = [];
  if (w.outer && face === 'outer') notes.push(say('gables not drawn'));
  if (w.arc) notes.push(say('curved wall: drawn unrolled along its arc'));
  // under a roof slope the room's ceiling follows the roof: a face seen from inside tops out on that outline
  let ceil: CeilingFn | null = null;
  if (face !== 'outer') { try { ceil = ceilingOf(f, house)?.ceil ?? null; } catch { /* a ceiling that cannot be built is drawn flat */ } }
  const inset = t / 2 + 0.02, dr = dot(dir, right) || 1, x0f = sRaw(from) - s0;
  const topAt = (x: number): number => {
    if (!ceil) return top;
    const u = (x - x0f) / dr;
    return Math.max(0, Math.min(top, ceil(from[0] + dir[0] * u + n[0] * inset, from[1] + dir[1] * u + n[1] * inset)));
  };
  /** The face's top outline from x0 to x1: the ceiling's, stepped finely (kinks included), else flat. */
  const topLine = (x0: number, x1: number): [number, number][] => {
    if (!ceil) return [[x0, top], [x1, top]];
    const n2 = Math.max(1, Math.ceil((x1 - x0) / 0.02)), pts: [number, number][] = [];
    for (let i = 0; i <= n2; i++) { const x = x0 + (x1 - x0) * i / n2; pts.push([x, topAt(x)]); }
    return pts.filter((p, i) => i === 0 || i === pts.length - 1 || Math.abs((pts[i + 1][1] - p[1]) * (p[0] - pts[i - 1][0]) - (p[1] - pts[i - 1][1]) * (pts[i + 1][0] - p[0])) > 1e-6);
  };
  const lowTop = (x0: number, x1: number) => Math.min(...topLine(x0, x1).map((p) => p[1]));

  const ids = wallIds(raw, f.id, w).openings;
  const openings = w.ops.map((op, i) => {
    const r = resolveOpening(op, f), a = xOf(axisPoint(r.a)), b = xOf(axisPoint(r.b));
    return { id: ids[i]?.id ?? `${w.src}.openings[${i}]`, kind: op.kind, x0: Math.min(a, b), x1: Math.max(a, b), z0: r.sill, z1: Math.min(r.head, top, lowTop(Math.min(a, b), Math.max(a, b))), leaf: r.leaf,
      outline: op.outline?.map(([c, z]) => [xOf(axisPoint(c)), z] as P2), lines: openingLines(op, r.sill, r.head, house.openingStyles) };
  }).filter((o) => o.z1 > o.z0 + 0.01);
  const points = (f.electrical ?? []).filter((p) => p.wall === w.src && dot(p.normal, n) > .5)
    .map((p) => ({ id: p.id, type: p.type, gang: p.gang, label: pointWords(p, say), x: xOf([p.at[0], p.at[1]]), z: p.height }))
    .sort((p, q) => p.x - q.x);
  const items: { id: string; name: string; x0: number; x1: number; z0: number; z1: number }[] = [];
  for (const it of [...f.furniture, ...f.devices]) {
    const fp = itemFootprint(it);
    if (!fp) continue;
    const c = Math.cos(fp.rot * Math.PI / 180), s = Math.sin(fp.rot * Math.PI / 180);
    const corners: P2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [fp.x + i * fp.w / 2 * c - j * fp.d / 2 * s, fp.y + i * fp.w / 2 * s + j * fp.d / 2 * c]);
    const ds = corners.map(dist), xs = corners.map(xOf), near = Math.min(...ds);
    if (near < -0.05 || near > REACH || dist([fp.x, fp.y]) <= 0) continue;
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(length, Math.max(...xs));
    if (x1 - x0 < 0.05) continue;
    const z0 = Number(it.z ?? 0) || 0;
    items.push({ id: it.uid, name: it.name ? String(it.name) : words.name(itemType(it.type)), x0, x1, z0, z1: z0 + itemHeight(it) });
  }
  items.push(...chimneysAgainst(f, { dist, xOf, length, top, reach: REACH, say }));   // #859
  const bands = (w.bands?.[side] ?? []).map((b) => {
    const a = b.a ?? null, e = b.b ?? null;
    const xa = a === null ? 0 : xOf(axisPoint(a)), xb = e === null ? length : xOf(axisPoint(e));
    return { material: b.material, x0: Math.max(0, Math.min(xa, xb)), x1: Math.min(length, Math.max(xa, xb)), z0: b.z0 ?? 0, z1: Math.min(top, b.z1 ?? top, lowTop(Math.max(0, Math.min(xa, xb)), Math.min(length, Math.max(xa, xb)))) };
  });

  // --- the sheet ---
  const zTop = Math.max(top, ...items.map((i) => i.z1)) + 0.15, zBot = -0.3;
  const units = opts.units ?? 'mm', sheet = opts.sheet ?? 'A3', title = opts.title ?? (house.name || say('House'));
  const R = { n: 16, e: 30, s: 20, w: 24 };
  const name = (opts.named ?? faceNames(house, words)).get(faceKey(w.src, face))!;
  const P = opts.bare ? placeBare(length, zTop - zBot, R, opts.scale) : place(length, zTop - zBot, R, { sheet, scale: opts.scale, orientation: opts.orientation, units }, `Elevation of ${id}`);
  const K = P.k, dw = length * K, dh = (zTop - zBot) * K;
  const ox = P.x0 + R.w + ((P.x1 - P.x0) - R.w - R.e - dw) / 2, oy = P.y0 + R.n + ((P.y1 - P.y0) - R.n - R.s - dh) / 2;
  const X = (x: number) => ox + x * K, Y = (z: number) => oy + (zTop - z) * K;
  const toSheet = (x: number, z: number): Pt => [X(x), Y(z)];
  const box = (x0: number, x1: number, z0: number, z1: number): Pt[] => [[X(x0), Y(z0)], [X(x1), Y(z0)], [X(x1), Y(z1)], [X(x0), Y(z1)]];
  const S = new Ink('el');

  // the floor under the face: a hatched band, and the face itself
  const slab = box(-0.15, length + 0.15, -0.2, 0);
  S.poly(slab, { fill: '#fff' }); S.hatch(slab, 1.6, -45); S.line([X(-0.15), Y(0)], [X(length + 0.15), Y(0)], LW.cut);
  S.poly([toSheet(0, 0), toSheet(length, 0), ...topLine(0, length).reverse().map(([x, z]) => toSheet(x, z))], { fill: '#f6f3ec', stroke: INK, w: .35, data: `data-face="${esc(id)}"` });
  for (const b of bands) S.poly(box(b.x0, b.x1, b.z0, b.z1), { fill: '#e7eef0', stroke: THIN, w: LW.ext, data: `data-band="${esc(b.material)}"` });
  for (const b of bands) if (b.x1 - b.x0 > .4) S.text([X((b.x0 + b.x1) / 2), Y(b.z1) + 2.4], materialName(house, b.material, words), 1.8, { fill: THIN });
  // openings: holes in the face; a door's leaf
  for (const o of openings) {
    const fill = o.kind === 'window' ? '#dfeaf2' : '#fff';
    if (o.outline) S.poly(o.outline.map(([x, z]) => toSheet(x, z)), { fill, stroke: INK, w: .3, data: `data-opening="${esc(o.id)}"` });
    else S.poly(box(o.x0, o.x1, o.z0, o.z1), { fill, stroke: INK, w: .3, data: `data-opening="${esc(o.id)}"` });
    // its panes, glazing bars, side lights and folding panels (#883), under the ceiling as the opening is
    const at = (u: number) => xOf(axisPoint(u)), part = (r: { a: number; b: number; z0: number; z1: number }, ink: string, w: number) => {
      const [u, v] = [at(r.a), at(r.b)].sort((p, q) => p - q), z1 = Math.min(r.z1, o.z1);
      if (z1 > r.z0) S.poly(box(u, v, r.z0, z1), { fill: '#dfeaf2', stroke: ink, w, data: 'data-pane=""' });
    };
    for (const r of o.lines?.glass ?? []) part(r, THIN, LW.ext);
    for (const r of o.lines?.bars ?? []) part(r, THIN, LW.ext / 2);
    const [l0, l1] = o.lines?.leaf ? o.lines.leaf.map(at).sort((p, q) => p - q) : [o.x0, o.x1];
    if (o.kind === 'door' && o.leaf) {
      S.poly(box(l0 + .04, l1 - .04, 0, Math.min(o.leaf, o.z1)), { stroke: THIN, w: LW.ext });
      for (const u of o.lines?.joints ?? []) S.line([X(at(u)), Y(0)], [X(at(u)), Y(Math.min(o.leaf, o.z1))], LW.ext);
    }
  }
  // things against the face
  for (const it of items) {
    S.poly(box(it.x0, it.x1, it.z0, it.z1), { fill: '#e3ece6', stroke: '#3d5e4b', w: .3, data: `data-item="${esc(it.id)}" data-z="${f2(it.z0)}"` });
    // its name inside it: along it, else up it, a little smaller where that makes it fit
    const label = it.name.length > 24 ? it.name.slice(0, 23) + '…' : it.name, cx = X((it.x0 + it.x1) / 2), cy = Y((it.z0 + it.z1) / 2);
    const bw = (it.x1 - it.x0) * K - 1, bh = (it.z1 - it.z0) * K - 1, fit = [2, 1.8, 1.6].flatMap((z) => [[z, 0], [z, -90]]).find(([z, r]) => textWidth(label, z) <= (r ? bh : bw) && z <= (r ? bw : bh));
    if (fit) S.text(fit[1] ? [cx + .7, cy] : [cx, cy + .7], label, fit[0], { fill: '#2c4537', halo: true, rot: fit[1] || undefined });
  }
  // electrical points: a plate at the point's height, its height beside it
  for (const p of points) {
    const wd = (p.type === 'switch' || p.type === 'outlet') && p.gang === 2 ? .15 : .08, h = .08;
    S.poly(box(p.x - wd / 2, p.x + wd / 2, p.z - h / 2, p.z + h / 2), { fill: '#fff', stroke: INK, w: .3, data: `data-point="${esc(p.id)}" data-height="${f2(p.z)}"` });
    if (p.type === 'outlet') S.push(`<circle cx="${f2(X(p.x))}" cy="${f2(Y(p.z))}" r="${f2(.025 * K)}" fill="none" stroke="${INK}" stroke-width=".15"/>`);
    S.text([X(p.x + wd / 2) + .8, Y(p.z) + .7], `${say(`${p.type[0].toUpperCase()}|${p.type}`)} ${Math.round(p.z * 1000)}`, 1.8, { anchor: 'start', halo: true });
  }

  // --- dimensions ---
  const ends = [X(0), X(length)];
  S.hChain([...ends, ...openings.flatMap((o) => [X(Math.max(0, o.x0)), X(Math.min(length, o.x1))])], Y(zBot) + 5, K, units, { from: Y(0), key: 'openings' });
  S.hChain(ends, Y(zBot) + 11, K, units, { key: 'overall' });
  if (points.length) S.hChain([...ends, ...points.map((p) => X(p.x))], Y(zTop) - 6, K, units, { from: Y(top), key: 'points' });
  S.vChain([Y(0), Y(top), ...openings.flatMap((o) => [Y(o.z0), Y(o.z1)])], X(0) - 8, K, units, { from: X(0), key: 'opening-heights' });
  if (points.length) S.vChain([Y(0), ...points.map((p) => Y(p.z))], X(length) + 8, K, units, { from: X(length), key: 'point-heights' });
  if (items.length) S.vChain([Y(0), ...items.flatMap((i) => [Y(i.z0), Y(i.z1)])], X(length) + (points.length ? 16 : 8), K, units, { from: X(length), key: 'item-heights' });

  if (!opts.bare) frame(S, P, { sheet, title, subject: name, note: [...(name.includes(floorTitle(f)) ? [] : [floorTitle(f)]), ...(compassWord(house, dirToSite(f.frame, n) as P2) ? [] : [say('sides as on the plan')]), say('heights above the floor'), ...notes, opts.note ?? ''].filter(Boolean).join(' · '), words, check: checkLine(opts, words.lang), date: opts.date, units });
  const svg = svgDoc(P, sheet, `${title} · ${name} · 1:${P.scale}`, S.parts, ` data-elevation="${esc(id)}" data-face-side="${face}"`, !!opts.bare);
  const fileName = [slug(title) || 'house', 'elevation', slug(id) || 'wall', face, '1', String(P.scale), sheet.toLowerCase()].join('-');
  return {
    svg, width: P.W, height: P.H, sheet, orientation: P.orientation, scale: P.scale, title, name, fileName,
    wall: id, floor: f.id, face, side, length: r3(length), top: r3(top),
    wallStart: r3(x0f), wallDir: dr < 0 ? -1 : 1, faceSide: dot(n, left) > 0 ? 'left' : 'right',
    openings: openings.map((o) => ({ id: o.id, kind: o.kind, x0: r3(o.x0), x1: r3(o.x1), z0: r3(o.z0), z1: r3(o.z1) })),
    points: points.map((p) => ({ id: p.id, type: p.type, x: r3(p.x), z: r3(p.z) })),
    items: items.map((i) => ({ ...i, x0: r3(i.x0), x1: r3(i.x1), z0: r3(i.z0), z1: r3(i.z1) })),
    outline: topLine(0, length).map(([x, z]) => [r3(x), r3(z)] as [number, number]),
    notes, toSheet,
  };
}

/** The faces with something on them: electrical points or things against them. */
export function elevationFaces(house: House, raw: unknown, named?: Map<string, string>): { wall: string; floor: string; face: Face }[] {
  house = builtOnly(house);   // a planned part (#843) is not drawn for others
  const out: { wall: string; floor: string; face: Face }[] = [], names = named ?? faceNames(house, sheetWords({}, house.language));
  for (const f of house.floors) for (const w of f.walls) {
    for (const face of facesOf(w)) {
      try {
        const d = elevationSvg(house, raw, w.src, { face, floor: f.id, date: '', named: names });
        if (d.points.length || d.items.length) out.push({ wall: w.src, floor: f.id, face });
      } catch { /* a face that does not fit any scale is left out */ }
    }
  }
  return out;
}

export interface ElevationChoice { wall: string; floor: string; face: Face; name: string; /** an outer wall's outside */ facade: boolean }
/** What a drawing set can hold: the facades first (not a bare stub of wall beside a bay), then the inner faces with something on them. */
export function elevationChoices(house: House, raw: unknown, o: SheetLanguage & PlannedOption = {}): ElevationChoice[] {
  house = forOthers(house, o.planned);   // a planned part (#843) is not drawn for others unless asked for
  const named = faceNames(house, sheetWords(o, house.language)), name = (wall: string, face: Face) => named.get(faceKey(wall, face))!;
  const facades = house.floors.flatMap((f) => f.walls.filter((w) => w.outer && (w.ops.length || fromDir(w).length >= 1))
    .map((w) => ({ wall: w.src, floor: f.id, face: 'outer' as Face, name: name(w.src, 'outer'), facade: true })));
  return [...facades, ...elevationFaces(house, raw, named).filter((x) => x.face !== 'outer').map((x) => ({ ...x, name: name(x.wall, x.face), facade: false }))];
}

/** Which elevations go into a set: a group of them, or walls by id or place, `wall` or `wall:face`. */
export type ElevationPick = 'facades' | 'inside' | 'all' | 'none' | string[];
export function pickElevations(house: House, raw: unknown, pick: ElevationPick): { wall: string; floor?: string; face?: Face }[] {
  house = builtOnly(house);   // a planned part (#843) is not drawn for others
  if (pick === 'none') return [];
  if (Array.isArray(pick)) return pick.map((p) => {
    const m = /^(.*):(inner|outer|left|right)$/.exec(p), wall = m ? m[1]! : p;
    const { f, w } = findWall(house, raw, wall);
    if (m && !faceNormal(f, w, m[2] as Face)) throw Error(`Wall ${wall} is not an outer wall: its faces are left and right`);
    return { wall: w.src, floor: f.id, ...(m ? { face: m[2] as Face } : {}) };
  });
  return elevationChoices(house, raw).filter((c) => pick === 'all' || c.facade === (pick === 'facades'));
}
