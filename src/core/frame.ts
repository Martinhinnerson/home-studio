// Where a detached building stands on the site (#603, docs/design/buildings.md). A house file may give one an entry
// in `buildings:`; its floors, and the roofs on them, are then written in the building's own metres, straight along
// x and y, and the frame turns and moves them to the site: site = at + R(rot) · own, rot counter-clockwise.
// A floor without a frame is in the site's coordinates already. Heights are the site's either way.
import type { P2 } from './spec.ts';

export interface SiteFrame { at: P2; rot: number }
type Framed = { frame?: SiteFrame };

const D2R = Math.PI / 180;
/** cos and sin, exact at quarter turns: a building at 90 degrees is as straight as one at 0. */
function turn(rot: number): [number, number] {
  const q = rot / 90;
  if (Number.isInteger(q)) return ([[1, 0], [0, 1], [-1, 0], [0, -1]] as [number, number][])[((q % 4) + 4) % 4]!;
  return [Math.cos(rot * D2R), Math.sin(rot * D2R)];
}

export function toSite(f: SiteFrame | undefined, p: readonly number[]): P2 {
  if (!f) return [p[0]!, p[1]!];
  const [c, s] = turn(f.rot);
  return [f.at[0] + p[0]! * c - p[1]! * s, f.at[1] + p[0]! * s + p[1]! * c];
}
export function toOwn(f: SiteFrame | undefined, p: readonly number[]): P2 {
  if (!f) return [p[0]!, p[1]!];
  const [c, s] = turn(f.rot), x = p[0]! - f.at[0], y = p[1]! - f.at[1];
  return [x * c + y * s, -x * s + y * c];
}
/** A direction [x, y] turned from the building's own to the site's, and back. */
export function dirToSite(f: SiteFrame | undefined, v: readonly number[]): P2 {
  if (!f) return [v[0]!, v[1]!];
  const [c, s] = turn(f.rot);
  return [v[0]! * c - v[1]! * s, v[0]! * s + v[1]! * c];
}
export function dirToOwn(f: SiteFrame | undefined, v: readonly number[]): P2 {
  if (!f) return [v[0]!, v[1]!];
  const [c, s] = turn(f.rot);
  return [v[0]! * c + v[1]! * s, -v[0]! * s + v[1]! * c];
}
/** A direction in degrees counter-clockwise, from the building's own to the site's. */
export const angleToSite = (f: SiteFrame | undefined, deg: number): number => (f ? (((deg + f.rot) % 360) + 360) % 360 : deg);
/** A ring of points (or a rectangle's corners, counter-clockwise) on the site. The same list back without a frame. */
export function ringToSite<T extends readonly number[]>(f: SiteFrame | undefined, ring: readonly T[]): [number, number][] {
  return f ? ring.map((p) => toSite(f, p)) : (ring as unknown as [number, number][]);
}
export const rectRing = (r: readonly number[]): [number, number][] => [[r[0]!, r[1]!], [r[2]!, r[1]!], [r[2]!, r[3]!], [r[0]!, r[3]!]];
/** The upright box round a rectangle once it stands on the site. */
export function boxOnSite(f: SiteFrame | undefined, r: readonly number[]): [number, number, number, number] {
  if (!f) return [r[0]!, r[1]!, r[2]!, r[3]!];
  const q = ringToSite(f, rectRing(r)), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
/** The ground's height as a floor's own coordinates see it. */
export const onSite = <T>(f: Framed, h: (x: number, y: number) => T) => (x: number, y: number): T => (f.frame ? h(...toSite(f.frame, [x, y])) : h(x, y));
/** SVG transform (y up) from frame `from`'s coordinates to frame `to`'s; '' when they are the same. */
export function betweenFrames(from: SiteFrame | undefined, to: SiteFrame | undefined): string {
  if (frameKey({ frame: from }) === frameKey({ frame: to })) return '';
  const [x, y] = toOwn(to, toSite(from, [0, 0])), n = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
  return `translate(${n(x)} ${n(y)}) rotate(${n((from?.rot ?? 0) - (to?.rot ?? 0))})`;
}
export const frameKey = (f: Framed): string => (f.frame ? `${f.frame.at[0]},${f.frame.at[1]},${f.frame.rot}` : '');

const KEYS = ['name', 'at', 'rot', 'foundation', 'source'];   // foundation: the building's own (#640), read by normalize.ts; source: the file it came from (#641)
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** `buildings:` of a house file: name -> its frame. `used`: the names its floors give. An entry that changes nothing gives no frame. */
export function framesOf(v: unknown, used: ReadonlySet<string>, fail: (m: string) => never): Map<string, SiteFrame> {
  const out = new Map<string, SiteFrame>(), seen = new Set<string>();
  if (v === undefined || v === null) return out;
  if (!Array.isArray(v)) return fail('buildings: a list of {name, at, rot}, where each detached building stands');
  v.forEach((e, i) => {
    const src = `buildings[${i}]`;
    if (!isObj(e)) fail(`${src}: {name, at, rot}`);
    for (const k of Object.keys(e)) if (!KEYS.includes(k)) fail(`${src}: '${k}' is not a key (${KEYS.join(', ')})`);
    const name = typeof e.name === 'string' ? e.name.trim() : '';
    if (!name) fail(`${src}.name: the detached building's name, as its floors give it (building: ...)`);
    if (seen.has(name)) fail(`${src}: '${name}' is given twice`);
    seen.add(name);
    if (!used.has(name)) fail(`${src}: no floor has building: ${name}`);
    const at = e.at ?? [0, 0], rot = e.rot ?? 0;
    if (!Array.isArray(at) || at.length !== 2 || !at.every(finite)) fail(`${src}.at: [x, y] in metres, where the building's own [0, 0] is on the site`);
    if (!finite(rot)) fail(`${src}.rot: degrees, counter-clockwise`);
    if (e.source !== undefined && e.source !== null) {   // #641: the house file it was placed from
      const s = e.source;
      if (!isObj(s) || typeof s.file !== 'string' || !s.file) fail(`${src}.source: {file, building, hash, ids}, the house file it was placed from (file relative to this one)`);
      if (s.ids !== undefined && !isObj(s.ids)) fail(`${src}.source.ids: a mapping of the file's ids to this house's`);
      if (s.hash !== undefined && typeof s.hash !== 'string') fail(`${src}.source.hash: the file's sha256 when it was placed`);
    }
    const r = ((rot % 360) + 360) % 360;
    if (at[0] || at[1] || r) out.set(name, { at: [at[0], at[1]], rot: r });
  });
  return out;
}
