// Fetching the neighbours' outlines again without losing what somebody did to them (#894). The GeoJSON file beside the
// house (`site.context`) keeps, besides its outlines, `radius` (how far round the house they were asked for, m) and
// `fetched` (each outline's way number with a short mark of what it looked like when it came). So an outline that looks
// otherwise now was changed by somebody, one that is missing was taken out, and one that is not listed was added: all
// of that stays. A file without those marks (older, made by hand, from Lantmäteriet) is kept whole, and only buildings
// further out than it reaches are added. Pure: no file, no network, and no coordinate in any message.
import { latLonToModel, type SiteGeo } from './geo.ts';
import type { P2 } from './spec.ts';

export interface Collection { type: 'FeatureCollection'; features: unknown[]; attribution?: string; source?: string; radius?: number; fetched?: Record<string, string> }
type Feature = { properties?: Record<string, unknown> | null; geometry?: { type?: string; coordinates?: any } | null } | null;

const idOf = (f: unknown): string | null => {
  const id = (f as Feature)?.properties?.osm_id;
  return id === undefined || id === null ? null : String(id);
};
/** A short mark of what an outline looks like: its properties (in any order) and its geometry. */
export function markOf(f: unknown): string {
  const { properties, geometry } = (f ?? {}) as NonNullable<Feature>;
  const text = JSON.stringify([Object.entries(properties ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)), geometry?.type, geometry?.coordinates]);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
const marks = (features: readonly unknown[]): Record<string, string> =>
  Object.fromEntries(features.flatMap((f) => { const id = idOf(f); return id === null ? [] : [[id, markOf(f)]]; }));
const hasMarks = (f: Collection): f is Collection & { fetched: Record<string, string> } => !!f.fetched && typeof f.fetched === 'object' && !Array.isArray(f.fetched);

/** An answer as it is kept: with how far it was asked for and the marks of its outlines. */
export const stamped = <C extends Collection>(file: C, radius: number): C => ({ ...file, radius, fetched: marks(file.features) });

/** Whether somebody changed, added or took out an outline since it came; null: the file does not tell. */
export function changedByHand(file: Collection): boolean | null {
  if (!hasMarks(file) || !Array.isArray(file.features)) return null;
  const now = marks(file.features), ids = Object.keys(file.fetched);
  return file.features.some((f) => idOf(f) === null) || Object.keys(now).length !== ids.length || ids.some((id) => now[id] !== file.fetched[id]);
}

/** The outer rings of an outline, in model metres. */
function ringsOf(f: unknown, geo: SiteGeo): P2[][] {
  const g = (f as Feature)?.geometry, polys = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : [];
  return (Array.isArray(polys) ? polys : []).flatMap((p: any) => {
    const ring = (Array.isArray(p?.[0]) ? p[0] : []).filter((c: any) => Number.isFinite(c?.[0]) && Number.isFinite(c?.[1])).map((c: any) => latLonToModel(geo, c[1], c[0]));
    return ring.length > 2 ? [ring] : [];
  });
}
const middle = (r: readonly P2[]): P2 => { const n = r.length - 1; let x = 0, y = 0; for (let i = 0; i < n; i++) { x += r[i]![0]; y += r[i]![1]; } return [x / n, y / n]; };
/** How far an outline's middle is from the house's place (m). */
function awayOf(f: unknown, geo: SiteGeo): number {
  const all = ringsOf(f, geo).map((r) => { const c = middle(r); return Math.hypot(c[0] - geo.anchor[0], c[1] - geo.anchor[1]); });
  return all.length ? Math.min(...all) : 0;
}
const within = (p: P2, r: readonly P2[]): boolean => {
  let n = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) n = !n;
  }
  return n;
};

/** How far round the house a file's outlines reach (m): what it says, else its furthest building, and at least the
 *  usual 150 m for one that was fetched. */
export function reachOf(file: Collection, geo: SiteGeo): number {
  if (Number.isFinite(file.radius) && file.radius! > 0) return file.radius!;
  const far = Math.floor(Math.max(0, ...(Array.isArray(file.features) ? file.features : []).map((f) => awayOf(f, geo))));
  const fetched = !!file.source || !!file.attribution || (file.features ?? []).some((f) => idOf(f) !== null);
  return fetched ? Math.max(150, far) : far;
}

/** An answer for `radius` metres put into the file that is there: what somebody changed, added or took out stays. */
export function mergeFetched(old: Collection, got: Collection, radius: number, geo: SiteGeo): Collection {
  const reach = reachOf(old, geo), fresh = new Map(got.features.map((f) => [idOf(f), f])), had = new Set(old.features.map(idOf));
  const attribution = [old.attribution, got.attribution].filter((a, i, all) => a && !all[i - 1]?.includes(a)).join('; ');
  const head = { ...old, ...(attribution && { attribution }), radius: Math.max(reach, radius) };
  if (hasMarks(old)) {
    const known = old.fetched, fetched = { ...known }, features: unknown[] = [];
    for (const f of old.features) {
      const id = idOf(f), untouched = id !== null && known[id] === markOf(f);
      if (!untouched) features.push(f);                                   // changed or added by somebody
      else if (fresh.has(id)) features.push(fresh.get(id));
      else if (awayOf(f, geo) > radius) features.push(f);                 // not asked for this time
      else delete fetched[id];                                            // no longer on the map
    }
    for (const [id, f] of fresh) if (id !== null && !had.has(id) && known[id] === undefined) features.push(f);
    return { ...head, features, fetched: { ...fetched, ...marks(got.features) } };
  }
  const rings = old.features.flatMap((f) => ringsOf(f, geo));
  const added = got.features.filter((f) => !had.has(idOf(f)) && awayOf(f, geo) > reach && !ringsOf(f, geo).some((r) => rings.some((o) => within(middle(r), o) || within(middle(o), r))));
  return { ...head, features: [...old.features, ...added], fetched: { ...marks(old.features), ...marks(got.features) } };
}
