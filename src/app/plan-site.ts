// The site plan: the plot, the house's footprint, the garden's features (site.features) and things
// (site.outdoor) seen from above, as SVG in house coordinates (metres, y north; the group flips y, as
// the floor plans do). Pure: the CLI's `preview --view plan --floor site` draws it headless, and the
// browser's plan can call it the same way.

import type { Floor, House, Item, Rect, SiteFeature } from '../core/spec.ts';
import { Materials } from '../geom/materials.ts';
import { boatSize, isBoat } from '../geom/boats.ts';
import { boatSymbol } from './plan-boat.ts';
import { DECK_POSTS, deckPosts, footprint, fencePosts, gateFrames, itemFootprint, levels, railingRuns, runsOf, shapeOf, stepEdge, takesPavingPattern, widthSides } from '../geom/site-features.ts';
import { boundsOf, type P } from '../geom/site-shape.ts';
import { plantingItems } from '../geom/planting.ts';
import { railingPlanSvg } from './plan-railing.ts';
import { wallSvg } from './plan-walls.ts';
import { mainFloors } from '../core/outbuild.ts';
import { outbuildSvg } from './plan-outbuild.ts';
import { controlLabels, terrainOverSvg, terrainUnderSvg } from './plan-terrain.ts';

export interface SitePlanOptions {
  house?: boolean;          // the base floor's rooms and walls (default true)
  items?: boolean;          // site.outdoor (default true)
  labels?: boolean;         // feature and thing names (default true)
  buildingNames?: boolean;  // the detached buildings' and ramps' own names (default true); a sheet writes them itself
  ids?: boolean;            // uids instead of names (default false)
  contours?: boolean;       // the terrain's contour lines (default true; only with site.terrain)
  terrain?: boolean;        // the terrain's controls: points, lines, pads (default true)
  rank?: boolean;           // for the screen: writes how large a named area is (site-names.ts, #608; default false)
  relief?: boolean;         // hill-shade of the terrain (default false)
  /** View only (#743): the neighbouring buildings' outlines (site.context, in model metres), drawn faint. */
  neighbours?: readonly (readonly P[])[];
  /** The building the home is in (#917), drawn already, not flipped (within-view.ts). */
  within?: string;
  /** View only (#743): markup under everything, in house coordinates (y up): the map ground under the plot. */
  under?: string;
}

const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const f3 = (n: number) => Number(n.toFixed(3));
const d = (p: P[], closed: boolean) => 'M' + p.map(([x, y]) => `${f3(x)} ${f3(y)}`).join(' L') + (closed ? 'Z' : '');

/** The floor the garden lies round: the lowest at or above ground. */
export function baseFloor(house: House): Floor {
  const own = mainFloors(house.floors);               // the house's, not a detached building's (#122)
  const above = own.filter((f) => f.z >= -1e-6);
  const pool = above.length ? above : own;
  return pool.reduce((m, f) => (f.z < m.z ? f : m), pool[0]);
}

/** What the site plan covers: the plot, the house and every feature and thing. */
export function siteBounds(house: House): Rect {
  const s = house.site;
  const polys: P[][] = [[[s.plot[0], s.plot[1]], [s.plot[2], s.plot[3]]], [[s.footprint[0], s.footprint[1]], [s.footprint[2], s.footprint[3]]]];
  for (const f of s.features ?? []) polys.push(f.points as P[]);
  for (const it of s.outdoor) { const q = itemFootprint(it); if (q) polys.push(q); }
  return boundsOf(polys)!;
}

/** A feature's box (for a focus). */
export function featureBounds(f: SiteFeature): Rect {
  const b = boundsOf([f.points as P[]])!;
  const w = Math.max(f.width ?? 0, ...(f.widths ?? []).map((s) => s.width)) / 2;
  return [b[0] - w, b[1] - w, b[2] + w, b[3] + w];
}

/** Whether a feature of this material shows its laying pattern: the model's own rule (#365, #399). */
export function laysPattern(material: string | null | undefined, mats: Materials): boolean {
  if (!material) return true;
  try { return takesPavingPattern(material, mats); } catch { return true; }      // an unknown material: check names it
}

function colours(house: House) {
  const mats = new Materials(house.materials);
  return (key: string | null | undefined, fallback = '#bbbbbb') => {
    if (!key) return fallback;
    try { return esc(String(mats.get(key).color)); } catch { return fallback; }       // the file's own text, put in an attribute (#564)
  };
}

/** The order the plan draws features in, bottom first (a lawn under paving under a deck); picking follows it (site-pick.ts). */
export const FEATURE_ORDER: Record<string, number> = { lawn: 0, bed: 1, water: 1, pool: 1, paving: 2, road: 3, driveway: 3, path: 4, kerb: 5, edging: 5,
  deck: 6, terrace: 6, hedge: 7, wall: 8, fence: 9, rail: 9, railing: 10 };

/** The features' markup (no y flip). */
export function featureSvg(house: House, opt: SitePlanOptions = {}): string {
  const col = colours(house), mats = new Materials(house.materials);
  const feats = [...(house.site.features ?? [])].sort((a, b) => (FEATURE_ORDER[a.type] ?? 5) - (FEATURE_ORDER[b.type] ?? 5));
  const out: string[] = [];
  for (const f of feats) {
    const c = col(f.material), line = shapeOf(f), w = f.width ?? 0;
    const at = `data-feature="${esc(f.uid)}" data-uid="${esc(f.uid)}"`;
    switch (f.type) {
      case 'lawn':
        out.push(`<path ${at} d="${d(line, true)}" fill="${c}" fill-opacity=".55" stroke="#6f9450" stroke-width=".04"/>`);
        break;
      case 'bed': case 'paving':
        out.push(`<path ${at} d="${d(line, true)}" fill="${c}" stroke="#00000040" stroke-width=".03"/>`);
        if (f.type === 'paving' && laysPattern(f.material, mats)) out.push(hatch(line, f.pattern === 'herringbone' ? 45 : 0, f.pattern === 'gravel' ? 0 : 0.3, '#0000002a'));
        break;
      case 'water':
        if (f.rim) out.push(`<path d="${d(line, true)}" fill="none" stroke="${col(f.rim)}" stroke-width=".3" stroke-linejoin="round"/>`);
        out.push(`<path ${at} d="${d(line, true)}" fill="${c}" stroke="#2f5d72" stroke-width=".03"/>`);
        break;
      case 'pool': {
        const o = footprint(f)[0];
        if (f.rim) out.push(`<path d="${d(o, true)}" fill="none" stroke="${col(f.rim)}" stroke-width=".7" stroke-linejoin="round"/>`);
        out.push(`<path ${at} d="${d(o, true)}" fill="${c}" stroke="#2f5d72" stroke-width=".05"/>`);
        out.push(`<path d="${d(o, true)}" fill="${col('water', '#a9dbe8')}" fill-opacity=".8" stroke="none"/>`);
        out.push(hatch(o, 20, 0.25, '#ffffff66'));
        const e = stepEdge(f);
        if (e && f.steps) out.push(stepsSvg(e, f.steps, c, Math.max(2, Math.round((f.depth ?? 1.4) / 0.25)) - 1, true));
        break;
      }
      case 'deck': case 'terrace': {
        out.push(`<path ${at} d="${d(line, true)}" fill="${c}" stroke="${col(f.sides, '#666')}" stroke-width=".08"/>`);
        if (f.type === 'deck') out.push(hatch(line, 0, 0.15, '#00000022'));
        // on posts (#913): the posts under the boards, dashed as hidden
        if (f.type === 'deck' && f.under === 'posts') for (const [x, y] of deckPosts(f)) out.push(`<circle data-post="${esc(f.uid)}" cx="${f3(x)}" cy="${f3(y)}" r="${f3(DECK_POSTS.size / 2)}" fill="none" stroke="#3b3e41" stroke-width=".025" stroke-dasharray=".05 .04"/>`);
        const e = stepEdge(f);
        const { base, top } = levels(f, house);
        if (e && f.steps && top - base >= 0.12) out.push(stepsSvg(e, f.steps, c, Math.max(2, Math.round((top - base) / 0.17)) - 1));
        for (const run of railingRuns(house, f)) out.push(`<path d="${d(run, false)}" fill="none" stroke="#5b5f63" stroke-width=".05"/>`);
        break;
      }
      case 'path': case 'road': case 'driveway': {
        const sides = widthSides(f);
        if (sides) out.push(ribbonSvg(f, sides, c, col, at));
        else {
        if (f.kerbs) out.push(`<path data-kerbs="${esc(f.uid)}" d="${d(line, f.closed)}" fill="none" stroke="${col(f.kerbs.material)}" stroke-width="${f3(w + 2 * f.kerbs.width)}" stroke-linejoin="round"/>`);
        else out.push(`<path d="${d(line, f.closed)}" fill="none" stroke="#00000033" stroke-width="${f3(w + 0.06)}" stroke-linejoin="round"/>`);
        out.push(`<path ${at} d="${d(line, f.closed)}" fill="none" stroke="${c}" stroke-width="${f3(w)}" stroke-linejoin="round"/>`);
        }
        if (f.type === 'road' && f.centre !== 'none') out.push(`<path d="${d(line, f.closed)}" fill="none" stroke="#f2f2f2" stroke-width=".1"${f.centre === 'solid' ? '' : ' stroke-dasharray="1.5 1.5"'}/>`);
        break;
      }
      case 'kerb': case 'edging': case 'wall':
        for (const run of runsOrLine(f)) {
          out.push(`<path ${at} d="${d(run.p, run.closed)}" fill="none" stroke="${f.type === 'wall' ? '#4a4540' : '#555'}" stroke-width="${f3(w + 0.03)}"/>`);
          out.push(`<path d="${d(run.p, run.closed)}" fill="none" stroke="${c}" stroke-width="${f3(Math.max(0.01, w - 0.03))}"/>`);
        }
        break;
      case 'hedge':
        for (const run of runsOrLine(f)) {
          out.push(`<path ${at} d="${d(run.p, run.closed)}" fill="none" stroke="#3f6a3a" stroke-width="${f3(w)}" stroke-linejoin="round"/>`);
          out.push(`<path d="${d(run.p, run.closed)}" fill="none" stroke="${c}" stroke-width="${f3(w - 0.08)}" stroke-linejoin="round"/>`);
        }
        break;
      case 'railing':
        out.push(railingPlanSvg(f, at));
        break;
      case 'fence': case 'rail': {
        for (const run of runsOrLine(f)) out.push(`<path ${at} d="${d(run.p, run.closed)}" fill="none" stroke="#5b5f63" stroke-width="${f.type === 'fence' ? 0.05 : 0.035}"/>`);
        const s = f.type === 'fence' ? 0.12 : 0.07;
        for (const [x, y] of fencePosts(f)) out.push(`<rect x="${f3(x - s / 2)}" y="${f3(y - s / 2)}" width="${s}" height="${s}" fill="#3b3e41"/>`);
        break;
      }
    }
    for (const g of gateFrames(f)) {
      const [hx, hy] = g.hinge, len = Math.hypot(g.free[0] - hx, g.free[1] - hy);
      const a1 = ((g.angle + g.sign * g.gate.swing) * Math.PI) / 180;
      const open: P = [hx + len * Math.cos(a1), hy + len * Math.sin(a1)];
      out.push(`<path data-gate="${esc(f.uid)}:${g.index}" d="M${f3(hx)} ${f3(hy)} L${f3(open[0])} ${f3(open[1])}" stroke="#7a4b22" stroke-width=".06"/>`);
      out.push(`<path d="M${f3(g.free[0])} ${f3(g.free[1])} A${f3(len)} ${f3(len)} 0 0 ${g.sign > 0 ? 1 : 0} ${f3(open[0])} ${f3(open[1])}" fill="none" stroke="#7a4b22" stroke-width=".025" stroke-dasharray=".08 .06"/>`);
    }
  }
  return out.join('');
}

/** A path whose width varies (#380, #463): its real outline filled, with the kerbs or edge along both sides. */
function ribbonSvg(f: SiteFeature, { left, right }: { left: P[]; right: P[] }, fill: string, col: (key: string) => string, at: string): string {
  const edges = `${d(left, f.closed)} ${d(right, f.closed)}`;
  const shape = f.closed ? `${d(left, true)} ${d(right, true)}` : d([...left, ...[...right].reverse()], true);
  const edge = f.kerbs ? `data-kerbs="${esc(f.uid)}" stroke="${col(f.kerbs.material)}" stroke-width="${f3(2 * f.kerbs.width)}"` : 'stroke="#00000033" stroke-width=".06"';
  return `<path d="${edges}" fill="none" ${edge} stroke-linejoin="round"/><path ${at} d="${shape}" fill="${fill}"${f.closed ? ' fill-rule="evenodd"' : ''}/>`;
}

/** A line feature's runs between its gates (the whole line without gates). */
function runsOrLine(f: SiteFeature): { p: P[]; closed: boolean }[] {
  if (!f.gates?.length) return [{ p: shapeOf(f), closed: f.closed }];
  return runsOf(f).map((p) => ({ p, closed: false }));
}

/** Lines across a polygon at an angle, every `gap` metres (paving joints, deck boards), clipped to it. */
function hatch(poly: P[], deg: number, gap: number, stroke: string): string {
  if (gap <= 0) return '';
  const id = 'c' + Math.abs(poly.reduce((h, [x, y]) => (h * 31 + Math.round(x * 100) * 7 + Math.round(y * 100)) | 0, 7)).toString(36);
  const b = boundsOf([poly])!, r = Math.hypot(b[2] - b[0], b[3] - b[1]) / 2 + gap;
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, a = (deg * Math.PI) / 180;
  const dx = Math.cos(a), dy = Math.sin(a);
  const ls: string[] = [];
  for (let t = -r; t <= r; t += gap) {
    const px = cx - dy * t, py = cy + dx * t;
    ls.push(`M${f3(px - dx * r)} ${f3(py - dy * r)} L${f3(px + dx * r)} ${f3(py + dy * r)}`);
  }
  return `<clipPath id="${id}"><path d="${d(poly, true)}"/></clipPath><path d="${ls.join(' ')}" stroke="${stroke}" stroke-width=".02" clip-path="url(#${id})"/>`;
}

function stepsSvg([a, b]: [P, P], s: NonNullable<SiteFeature['steps']>, fill: string, n: number, inward = false): string {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]), u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], out: P = inward ? [-u[1], u[0]] : [u[1], -u[0]];
  const w = Math.min(s.width, L), mid = L / 2 + s.offset, s0 = Math.max(0, mid - w / 2), s1 = Math.min(L, mid + w / 2);
  const p = (t: number, o: number): string => `${f3(a[0] + u[0] * t + out[0] * o)} ${f3(a[1] + u[1] * t + out[1] * o)}`;
  const parts: string[] = [];
  for (let k = n; k >= 1; k--) parts.push(`<path d="M${p(s0, 0)} L${p(s1, 0)} L${p(s1, k * 0.3)} L${p(s0, k * 0.3)}Z" fill="${fill}" stroke="#555" stroke-width=".02"/>`);
  return parts.join('');
}

/** How the plan draws the garden things the 3D shapes by what they are: fill, edge and a leafy or stony rim. */
const GARDEN_LOOK: Record<string, { fill: string; stroke: string; rim?: string; dash?: string }> = {
  water: { fill: '#6ea8c0', stroke: '#2f5d72', rim: '#a7a49c' },
  hedge: { fill: '#4f8a43', stroke: '#2f5d2c', dash: '.12 .06' },
  planter: { fill: '#7a5638', stroke: '#4b3322' },
  flowerbed: { fill: '#7a5638', stroke: '#4b3322', dash: '.05 .05' },
};

/** A pond is its oval in the box (as the 3D makes it) or its polygon with `points`; hedges, beds and planters
 *  are their box, green or soil brown with a rim. Undefined when the thing has no place or size. */
function gardenItemSvg(it: Item, look: { fill: string; stroke: string; rim?: string; dash?: string }, at: string): string | undefined {
  const pts = Array.isArray(it.points) && it.points.length >= 3 ? (it.points as number[][]).map(([x, y]) => [Number(x), Number(y)] as P) : null;
  const dash = look.dash ? ` stroke-dasharray="${look.dash}"` : '';
  if (pts) {
    const rim = look.rim ? `<path d="${d(pts, true)}" fill="none" stroke="${look.rim}" stroke-width=".2" stroke-linejoin="round" stroke-dasharray=".18 .12"/>` : '';
    return `${rim}<path ${at} d="${d(pts, true)}" fill="${look.fill}" stroke="${look.stroke}" stroke-width=".04"${dash}/>`;
  }
  const q = itemFootprint(it) ?? (it.at ? itemFootprint({ ...it, size: [2, it.type === 'water' ? 1.4 : 1] }) : null);
  if (!q) return;
  if (it.type === 'water') {
    const cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2, rx = Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]) / 2, ry = Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1]) / 2;
    const rot = Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]) * 180 / Math.PI, tf = rot ? ` transform="rotate(${f3(rot)} ${f3(cx)} ${f3(cy)})"` : '';
    const rim = it.rim === false ? '' : `<ellipse cx="${f3(cx)}" cy="${f3(cy)}" rx="${f3(rx + .05)}" ry="${f3(ry + .05)}"${tf} fill="none" stroke="${look.rim}" stroke-width=".2" stroke-dasharray=".18 .12"/>`;
    return `${rim}<ellipse ${at} cx="${f3(cx)}" cy="${f3(cy)}" rx="${f3(rx)}" ry="${f3(ry)}"${tf} fill="${look.fill}" stroke="${look.stroke}" stroke-width=".04"/>`;
  }
  const r = `<path ${at} d="${d(q, true)}" fill="${look.fill}" stroke="${look.stroke}" stroke-width=".06" stroke-linejoin="round"${dash}/>`;
  return r;
}

function itemsSvg(items: Item[], col: (k: string | null | undefined, f?: string) => string): string {
  const out: string[] = [];
  for (const it of items) {
    const at = `data-item="${esc(it.uid)}" data-uid="${esc(it.uid)}"`;
    if ((it.type === 'tree' || it.type === 'bush') && it.at) {
      const r = Number(it.r ?? (it.type === 'tree' ? 1.5 : 0.5));
      out.push(`<circle ${at} cx="${f3(Number(it.at[0]))}" cy="${f3(Number(it.at[1]))}" r="${f3(r)}" fill="${it.type === 'tree' ? '#6e9e5f' : '#86b46c'}" fill-opacity=".8" stroke="#3f6b4a" stroke-width=".04"/>`);
      if (it.type === 'tree') out.push(`<circle cx="${f3(Number(it.at[0]))}" cy="${f3(Number(it.at[1]))}" r=".12" fill="#8a6a4f"/>`);
      continue;
    }
    if (it.type === 'stones' && Array.isArray(it.points)) {
      for (const q of it.points as number[][]) out.push(`<circle cx="${f3(q[0])}" cy="${f3(q[1])}" r=".22" fill="#a7a49c" stroke="#777" stroke-width=".02"/>`);
      continue;
    }
    if (isBoat(it) && it.at) {
      const [w, d] = boatSize(it);
      out.push(`<g ${at} transform="translate(${f3(Number(it.at[0]))} ${f3(Number(it.at[1]))}) rotate(${f3(Number(it.rot ?? 0))}) translate(${f3(-w / 2)} ${f3(-d / 2)})" stroke="#555" stroke-width=".03" stroke-linejoin="round">${boatSymbol(it.type, w, d, col(it.material as string | undefined, '#faf9f5'))}</g>`);
      continue;
    }
    const kind = GARDEN_LOOK[it.type];
    if (kind) {
      const shaped = gardenItemSvg(it, kind, at);
      if (shaped) { out.push(shaped); continue; }
    }
    // a thing given by its radius is round (a trampoline, a parasol, a lamp post), and a trampoline always is
    const box = itemFootprint(it), round = !it.model && it.at && (it.r ? !box : it.type === 'trampoline');
    if (round) {
      const at0 = it.at!, [rx, ry] = box ? [Math.hypot(box[1][0] - box[0][0], box[1][1] - box[0][1]) / 2, Math.hypot(box[3][0] - box[0][0], box[3][1] - box[0][1]) / 2] : [Number(it.r ?? 1.5), Number(it.r ?? 1.5)];
      const turn = box && it.rot ? ` transform="rotate(${f3(Number(it.rot))} ${f3(Number(at0[0]))} ${f3(Number(at0[1]))})"` : '';
      out.push(`<ellipse ${at} cx="${f3(Number(at0[0]))}" cy="${f3(Number(at0[1]))}" rx="${f3(rx)}" ry="${f3(ry)}"${turn} fill="${col(it.material as string | undefined, '#d8d4cc')}" fill-opacity=".85" stroke="#555" stroke-width=".03"/>`);
      continue;
    }
    const q = box ?? (it.at ? itemFootprint({ ...it, size: [Number(it.r ?? 0.5) * 2, Number(it.r ?? 0.5) * 2] }) : null);
    if (!q) continue;
    out.push(`<path ${at} d="${d(q, true)}" fill="${col(it.material as string | undefined, '#d8d4cc')}" fill-opacity=".85" stroke="#555" stroke-width=".03"${it.model ? ' stroke-dasharray=".1 .06"' : ''}/>`);
  }
  return out.join('');
}

function label(x: number, y: number, text: string, size = 0.3, fill = '#243d35', attrs = ''): string {
  return `<text${attrs} transform="translate(${f3(x)} ${f3(y)}) scale(1 -1)" text-anchor="middle" font-family="sans-serif" font-size="${size}" stroke="white" stroke-width="${f3(size / 3)}" paint-order="stroke" fill="${fill}">${esc(text)}</text>`;
}

/** Places texts so that they do not cover each other: each goes where asked, or else a line or two below or above.
 *  Sizes are estimated (a sans-serif letter is about 0.55 of the font size wide); y is up, as in the house. */
export function labelPlacer(): { take(x: number, y: number, text: string, size: number): void; place: { (x: number, y: number, text: string, size: number): P; (x: number, y: number, text: string, size: number, drop: boolean): P | null } } {
  const used: [number, number, number, number][] = [];
  const box = (x: number, y: number, text: string, size: number): [number, number, number, number] => {
    const w = text.length * size * 0.55 / 2;
    return [x - w, y - size * 0.2, x + w, y + size * 0.8];
  };
  const free = (b: [number, number, number, number]) => used.every((u) => b[0] >= u[2] || b[2] <= u[0] || b[1] >= u[3] || b[3] <= u[1]);
  const take = (x: number, y: number, text: string, size: number) => { used.push(box(x, y, text, size)); };
  const place = ((x: number, y: number, text: string, size: number, drop = false): P | null => {
    const dy = [0, -1.1, 1.1, -2.2, 2.2].find((k) => free(box(x, y + k * size, text, size))) ?? (drop ? undefined : 0);
    if (dy === undefined) return null;
    take(x, y + dy * size, text, size);
    return [x, y + dy * size];
  }) as { (x: number, y: number, text: string, size: number): P; (x: number, y: number, text: string, size: number, drop: boolean): P | null };
  return { take, place };
}

/** Where a feature's name goes: an area's middle, a line's middle point. */
export function labelPoint(f: SiteFeature): P {
  const line = shapeOf(f);
  if (f.shape === 'area') { const b = boundsOf([line])!; return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2]; }
  let L = 0;
  for (let i = 1; i < line.length; i++) L += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  let acc = 0;
  for (let i = 1; i < line.length; i++) {
    const l = Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
    if (acc + l >= L / 2) { const t = (L / 2 - acc) / (l || 1); return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]; }
    acc += l;
  }
  return line[0];
}

/** The box round a feature, square metres: which of two names is worth more. */
function extent(f: SiteFeature): number {
  const b = boundsOf([shapeOf(f)]);
  return b ? (b[2] - b[0]) * (b[3] - b[1]) : 0;
}

/** The whole site plan as one group in house coordinates (y flipped, as planLayers). */
export function sitePlanSvg(house: House, opt: SitePlanOptions = {}): string {
  const s = house.site, col = colours(house);
  const [x0, y0, x1, y1] = s.plot;
  const parts: string[] = [];
  if (opt.under) parts.push(opt.under);
  const nb = (opt.neighbours ?? []).filter((r) => r.length >= 3);
  if (nb.length) parts.push(`<path class="plan-neighbours" pointer-events="none" d="${nb.map((r) => d(r as P[], true)).join(' ')}" fill="#8a8f8a" fill-opacity=".12" stroke="#6d736e" stroke-opacity=".55" stroke-width=".06"/>`);
  parts.push(`<rect x="${x0}" y="${y0}" width="${f3(x1 - x0)}" height="${f3(y1 - y0)}" fill="${s.ground === false ? '#eef0ec' : col(s.ground, '#a9bf8f')}" fill-opacity=".45" stroke="#7a8a70" stroke-width=".05" stroke-dasharray=".4 .2"/>`);
  parts.push(terrainUnderSvg(s, opt));
  // the building the home is in covers what is drawn on the ground under it, never the home's own balconies (#917)
  const aloft = (f: SiteFeature) => !!opt.within && !!f.level && (f.type === 'deck' || f.type === 'terrace');
  const some = (keep: (f: SiteFeature) => boolean) => featureSvg({ ...house, site: { ...s, features: (s.features ?? []).filter(keep) } }, opt);
  if (opt.within) parts.push(some((f) => !aloft(f)), opt.within, some(aloft)); else parts.push(featureSvg(house, opt));
  if (opt.items !== false) parts.push(itemsSvg([...s.outdoor, ...plantingItems(house)], col));   // the plantings' plants too (#254)
  if (opt.house !== false) {
    const f = baseFloor(house);
    for (const r of f.rooms) {
      const p = r.points ? d(r.points as P[], true) : r.rects.map(([a, b, c, e]) => `M${a} ${b}H${c}V${e}H${a}Z`).join(' ');
      parts.push(`<path data-room="${esc(r.key)}" d="${p}" fill="#fffdf8"/>`);
    }
    parts.push(wallSvg(f));
  }
  parts.push(outbuildSvg(house, opt.house !== false, opt.buildingNames !== false));   // detached buildings, canopies, ramps (#122)
  parts.push(terrainOverSvg(s, { contours: opt.contours, controls: opt.terrain }));   // contours and the terrain's controls (#153)
  if (opt.labels !== false || opt.ids) {
    const names = labelPlacer(), put = (x: number, y: number, text: string, size: number, fill: string, attrs = '', drop = false) => {
      const at = names.place(x, y, text, size, drop);
      if (at) parts.push(label(at[0], at[1], text, size, fill, attrs));
    };
    if (opt.terrain !== false) for (const l of controlLabels(s)) names.take(l.at[0], l.at[1], l.text, 0.3);
    for (const f of s.features ?? []) {
      if (!opt.ids && (f.type === 'kerb' || f.type === 'edging')) continue;   // thin lines: their names would only crowd the plan
      const [x, y] = labelPoint(f);
      put(x, y, opt.ids ? f.uid : f.name, opt.ids ? 0.18 : 0.3, opt.ids ? '#7a2a1e' : '#243d35', opt.rank ? ` data-rank="${f3(extent(f))}"` : '', !opt.ids && (f.type === 'rail' || f.type === 'fence'));
    }
    for (const it of s.outdoor) {
      const q = itemFootprint(it), at = it.at ?? (q ? [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2] : null);
      if (!at) continue;
      const text = opt.ids ? it.uid : (it.name as string | undefined) ?? '';
      if (text) put(Number(at[0]), Number(at[1]), text, opt.ids ? 0.18 : 0.22, opt.ids ? '#7a2a1e' : '#2f3b33', '', !opt.ids);   // a name that would cover another is left out
    }
    if (opt.house !== false && !opt.ids) {
      const fp = s.footprint;
      put((fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2, house.name, 0.4, '#3a3a3a');
    }
  }
  return `<g transform="scale(1 -1)">${parts.join('')}</g>`;
}
