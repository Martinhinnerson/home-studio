// What belongs to a building (#857): a garden feature (site.features) or garden thing (site.outdoor) may name one in
// `building:`, a detached building's name as floors write it, or `house` for the house's own floors. It then goes with
// the building when it is moved, turned, copied, saved to My houses or tried on another spot, and so do the railings
// standing on a deck that belongs. Without the key nothing changes. The site is in its own coordinates, so a
// building's turn and shift are applied to these as one rigid move about a point of the site.
import type { HouseDocument, Path } from './document.ts';
import { normalize } from './normalize.ts';
import { OpError } from './edit-ops.ts';
import { movedPoint, turned, type SiteMove } from '../geom/turn-outline.ts';
import { standing } from '../geom/outdoor-level.ts';
export { movedPoint, type SiteMove };
import { turnedSides } from './ops/garden.ts';
import { FEATURE_TYPES } from './site-features.ts';
import type { House, P2, SiteFeature } from './spec.ts';

/** The reference to the house's own floors. A detached building of that name wins. */
export const HOUSE = 'house';
export type BelongList = 'features' | 'outdoor';
export interface Belonging { list: BelongList; i: number; value: Record<string, any> }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const num2 = (p: unknown): p is number[] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number';

/** The detached buildings of a raw house. */
export const buildingNamesOf = (raw: any): string[] =>
  [...new Set<string>(list(raw?.floors).map((f) => f?.building).filter((b: unknown): b is string => typeof b === 'string' && !!b))];

/** A `building:` a command gives: a building's name or `house`. Null: none. */
export function checkBelongs(raw: any, v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const names = buildingNamesOf(raw);
  if (typeof v === 'string' && (v === HOUSE || names.includes(v))) return v;
  throw new OpError(`building is what it belongs to: ${[HOUSE, ...names].join(', ')}, not ${JSON.stringify(v)}`, 'building');
}

/** The features and garden things that belong to `b` (`house`: the house's own floors), with the railings standing on
 *  a deck or terrace that does. */
export function belongingTo(raw: any, b: string, house?: House): Belonging[] {
  const site = isObj(raw?.site) ? raw.site : {};
  const out: Belonging[] = [];
  const features = list(site.features);
  const mine = (e: any) => isObj(e) && e.building === b;
  let norm: SiteFeature[] | undefined = house?.site.features;
  // only a house with something belonging is read again, to resolve the railings' `on`
  if (!norm && features.some(mine) && features.some((e) => isObj(e) && e.type === 'railing' && e.on)) {
    try { norm = normalize(raw).site.features; } catch { norm = undefined; }
  }
  const decks = new Set(features.flatMap((e, i) => (mine(e) && norm?.[i] ? [norm[i]!.uid] : [])));
  features.forEach((e, i) => {
    if (mine(e) || (isObj(e) && e.type === 'railing' && !e.building && norm?.[i]?.on && decks.has(norm[i]!.on!))) out.push({ list: 'features', i, value: e });
  });
  list(site.outdoor).forEach((e, i) => { if (mine(e)) out.push({ list: 'outdoor', i, value: e }); });
  return out;
}

const still = (m: SiteMove) => !(m.deg % 360) && Math.hypot(m.by[0], m.by[1]) < 1e-9;

/** A copy of a feature or a garden thing moved by `m`. `norm` is the feature as the normalizer reads it (for the
 *  sides its steps and railing are given by). Heights stay: they are over the ground, or over a floor that moves. */
export function movedThing(entry: Record<string, any>, which: BelongList, m: SiteMove, norm?: SiteFeature): Record<string, any> {
  const e = structuredClone(entry);
  if (still(m)) return e;
  const deg = ((m.deg % 360) + 360) % 360;
  const pts = (l: any[]) => l.map((p) => (num2(p) ? movedPoint(m, p) : p));
  if (which === 'features') {
    const was: any[] | undefined = Array.isArray(e.points) && e.points.every(num2) ? e.points : norm?.points;
    if (was && !e.stair) e.points = pts(was);
    for (const l of [e.profile?.stations, e.widths]) for (const s of list(l)) if (isObj(s) && num2(s.point)) s.point = movedPoint(m, s.point);
    if (deg && norm && !norm.stair) {
      try { Object.assign(e, turnedSides(norm, entry, norm.points, turned(norm.points, m.c, deg))); }
      catch (x) { throw x instanceof OpError ? new OpError(`${norm.name}, which belongs to it: ${x.message}`, 'deg') : x; }
    }
    return e;
  }
  const turnIt = (at0: unknown) => { const r = (((Number(at0 ?? 0) + deg) % 360) + 360) % 360; return r3(r); };
  if (num2(e.at)) {
    e.at = movedPoint(m, e.at);                      // with a place, points are not read
    if (deg) e.rot = turnIt(e.rot);
  } else if (Array.isArray(e.rect) && e.rect.length === 4) {
    const [x0, y0, x1, y1] = e.rect.map(Number), mid = movedPoint(m, [(x0 + x1) / 2, (y0 + y1) / 2]);
    const w = Math.abs(x1 - x0), d = Math.abs(y1 - y0);
    if (!deg) e.rect = [r3(mid[0] - w / 2), r3(mid[1] - d / 2), r3(mid[0] + w / 2), r3(mid[1] + d / 2)];
    else {                                           // a box cannot be turned: written as a place, a size and an angle
      delete e.rect;
      Object.assign(e, { at: mid, size: e.size ?? [r3(w), r3(d)], rot: turnIt(e.rot) });
    }
  } else if (Array.isArray(e.points)) e.points = pts(e.points);
  return e;
}

/** Writes `building:` for `from` as `to` (a building renamed, or its last floor moved). */
export function renameBelongs(doc: HouseDocument, from: string, to: string): void {
  const site = doc.raw()?.site;
  for (const k of ['features', 'outdoor'] as const) list(site?.[k]).forEach((e, i) => { if (isObj(e) && e.building === from && from !== to) doc.set(['site', k, i, 'building'], to); });
}

/** After floors went: what belonged to a building that is gone stays where it is without the reference, and what was
 *  held at a deleted floor's level keeps its height over the garden instead. `before`: the house as it was. Returns
 *  what was let go, by name. */
export function releaseBelongs(doc: HouseDocument, before: House | null): string[] {
  const raw = doc.raw(), site = raw?.site;
  const names = new Set([HOUSE, ...buildingNamesOf(raw)]);
  const floors = new Set(list(raw?.floors).map((f) => String(f?.id)));
  const out: string[] = [];
  for (const k of ['features', 'outdoor'] as const) list(site?.[k]).forEach((e, i) => {
    if (!isObj(e) || typeof e.building !== 'string' || names.has(e.building)) return;
    const path: Path = ['site', k, i];
    doc.remove([...path, 'building']);
    out.push(String(e.name ?? e.id ?? e.type));
    if (e.level !== undefined && !floors.has(String(e.level))) overGarden(doc, path, e, before);
  });
  return out;
}

/** `level` (a floor that is going away or not coming along) written as a height over the garden (`z`); null: as it is.
 *  `i`: the place of a garden thing in `house`'s site.outdoor: a `z` it has counts from the garden already (#925). */
export function heightOverGarden(e: Record<string, any>, house: House, i?: number): number | null {
  if (i !== undefined) {
    const it = house.site.outdoor[i], at = it && standing(house, it);
    return at && at !== it ? r3(Number(at.z)) : null;
  }
  const fl = house.floors.find((f) => f.id === String(e.level));
  if (!fl) return null;
  const deck = e.type === 'deck' || e.type === 'terrace';
  // a deck held at a floor has its top there; anything else its base
  return r3(fl.z + Number(e.z ?? 0) - house.site.grade - (deck ? Number(e.height ?? FEATURE_TYPES[e.type as 'deck'].height) : 0));
}

function overGarden(doc: HouseDocument, path: Path, e: Record<string, any>, before: House | null): void {
  const z = before && heightOverGarden(e, before, path[1] === 'outdoor' ? Number(path[2]) : undefined);
  doc.remove([...path, 'level']);
  if (typeof z === 'number') doc.set([...path, 'z'], z);
}
