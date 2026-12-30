// What a linked building (#641) keeps of its own across building.refresh: its Home Assistant bindings, and a
// fingerprint of the copy (`source.copy_hash`) that tells whether anything was edited here since it was placed or
// last refreshed, whatever building.move or .turn did to its numbers since.
import { DOMAINS, ENTITY_ID } from '../../ha/match.ts';
import { at as turnAt, type Frame } from '../rigid.ts';
import { shiftFloor, shiftRoof } from '../building-shift.ts';
import { sha256 } from '../sha256.ts';

/** The hex sha256 of a text, as `source.hash` records it. */
export function textHash(text: string): string {
  return [...sha256(new TextEncoder().encode(text))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const clone = <T,>(v: T): T => structuredClone(v);

/** Keys that bind an element to Home Assistant: real twin data, which the copy here keeps. */
const BIND = new Set(['ha', 'area', 'entity', 'entities', 'entity_down', 'segments', 'sensor', 'sensors', 'sensor_doors', 'installs']);
const entityLike = (v: unknown): boolean =>
  typeof v === 'string' ? ENTITY_ID.test(v) && DOMAINS.has(v.split('.')[0]!) : Array.isArray(v) ? v.some(entityLike) : isObj(v) ? Object.values(v).some(entityLike) : false;
const childList = (v: unknown) => Array.isArray(v) && v.some(isObj);
export const isBinding = (k: string, v: unknown): boolean => !childList(v) && (BIND.has(k) || entityLike(v));

/** Identity of each item of a list: key, id, uid, else a unique name, else its place. */
function idsOf(items: unknown[]): string[] {
  const names = new Map<string, number>();
  for (const o of items) if (isObj(o) && typeof o.name === 'string') names.set(o.name, (names.get(o.name) ?? 0) + 1);
  return items.map((o, i) => {
    if (!isObj(o)) return `#${i}`;
    for (const k of ['key', 'id', 'uid'] as const) if (typeof o[k] === 'string' && o[k]) return `${k}:${o[k]}`;
    return typeof o.name === 'string' && names.get(o.name) === 1 ? `name:${o.name}` : `#${i}`;
  });
}

/** Puts `was`'s Home Assistant bindings on `now`, at any depth, matching list items by key, id or name. The copy's
 *  bindings win; the file's stay only where the copy has none of that key. Returns how many it carried. */
export function carryBindings(was: unknown, now: unknown): number {
  if (!isObj(was) || !isObj(now)) return 0;
  let n = 0;
  for (const [k, v] of Object.entries(was)) {
    if (childList(v) && Array.isArray(now[k])) {
      const a = idsOf(v), b = idsOf(now[k]);
      v.forEach((x: unknown, i: number) => { const j = b.indexOf(a[i]!); if (j >= 0 && !a[i]!.startsWith('#')) n += carryBindings(x, now[k][j]); });
    } else if (isBinding(k, v)) {
      if (JSON.stringify(now[k]) !== JSON.stringify(v)) n++;
      now[k] = clone(v);
    }
  }
  return n;
}

/** The copy as it would be in the file's own coordinates and height, without what is the copy's own to keep
 *  (bindings, certainty marks, its building's name) and without directions a turn only wrote out. */
function canonical(floors: any[], roofs: any[], f: Frame, raised: number): unknown {
  const q = ((4 - f.q) % 4) as Frame['q'];
  const k = turnAt({ q, k: [0, 0] }, f.k);
  const back: Frame = { q, k: [-k[0]!, -k[1]!] };
  const fl = floors.map((x) => { const e = clone(x); shiftFloor(e, back, -raised); return e; });
  const rf = roofs.map((x) => { const e = clone(x); shiftRoof(e, back, null); return e; });
  const tidy = (v: any, key = ''): any => {
    if (Array.isArray(v)) return v.map((x) => tidy(x, key));
    if (typeof v === 'number') {
      const n = key === 'rot' || key === 'facing' ? ((v % 360) + 360) % 360 : v;   // -90 and 270 are one angle
      return Math.round(n * 1000) / 1000 + 0;
    }
    if (!isObj(v)) return v;
    const out: Record<string, any> = {};
    for (const kk of Object.keys(v).sort()) {
      if (isBinding(kk, v[kk]) || ['confirmed', 'guessed', 'provenance', 'building'].includes(kk)) continue;
      out[kk] = tidy(v[kk], kk);
    }
    // a door's side written out by a quarter turn, the same as the one implied
    if (key === 'openings' && isObj(out.door) && out.door.opens !== undefined) delete out.door.opens;
    if (key === 'roofs' && out.ridge !== undefined && !Array.isArray(v.rect)) delete out.ridge;
    return out;
  };
  for (const e of fl) if (e.z === undefined) e.z = 0;
  return { floors: tidy(fl), roofs: tidy(rf, 'roofs') };
}

/** `source.copy_hash`: the copy's fingerprint, the same after a move or turn. `f`, `raised`: how it was placed. */
export function copyHash(floors: any[], roofs: any[], f: Frame, raised: number): string {
  return textHash(JSON.stringify(canonical(list(floors), list(roofs), f, raised)));
}
