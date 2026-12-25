// A detached building's own foundation (#640): `foundation:` on its entry in `buildings:`, with the same keys as the
// house's. `level` is an absolute height, `axis` and `steps[].at` are in the coordinates the building's floors are
// written in. So when building.move, .copy, .turn, .settle or .import rewrites those, the foundation goes along.
import type { HouseDocument } from './document.ts';
import type { Frame } from './rigid.ts';

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** Its index in `buildings:`, or -1. */
export const buildingEntry = (raw: any, b: unknown): number => (Array.isArray(raw?.buildings) ? raw.buildings.findIndex((e: any) => isObj(e) && e.name === b) : -1);
/** True when the entry gives the building a place of its own (at, rot), so its floors are in its own metres. */
export function hasPlace(raw: any, b: unknown): boolean {
  const e = raw?.buildings?.[buildingEntry(raw, b)];
  return !!e && (e.at !== undefined || e.rot !== undefined);
}
export const foundationOfBuilding = (raw: any, b: string): Record<string, any> | undefined => {
  const f = raw?.buildings?.[buildingEntry(raw, b)]?.foundation;
  return isObj(f) ? f : undefined;
};
/** Steps cannot be said the other way round, so a building that has them is turned by its place, not by new numbers. */
export const hasSteps = (raw: any, b: string): boolean => !!foundationOfBuilding(raw, b)?.steps?.length;

/** The foundation after its building's coordinates are moved by `f` (no quarter turn with steps) and raised by `dz`. */
export function shiftedFoundation(was: Record<string, any>, f: Frame, dz: number): Record<string, any> {
  const out = structuredClone(was);
  if (typeof out.level === 'number' && dz) out.level = r3(out.level + dz);
  if (f.q % 2 && out.axis !== undefined) out.axis = out.axis === 'y' ? 'x' : 'y';
  const k = f.k[out.axis === 'y' ? 1 : 0]!;
  if (!f.q && k && Array.isArray(out.steps)) out.steps = out.steps.map((s: any) => ({ ...s, at: r3(Number(s.at) + k) }));
  return out;
}

/** Writes `foundation` on building `b`'s entry, making the entry (a name alone) when there is none. */
export function writeFoundation(doc: HouseDocument, b: string, foundation: Record<string, unknown>): void {
  writeEntryKey(doc, b, 'foundation', foundation);
}

/** Writes one key of building `b`'s entry (`foundation`, `source` #641), making the entry (a name alone) when there is none. */
export function writeEntryKey(doc: HouseDocument, b: string, key: string, value: unknown): void {
  const raw = doc.raw(), i = buildingEntry(raw, b);
  if (i >= 0) doc.set(['buildings', i, key], value);
  else if (Array.isArray(raw.buildings) && raw.buildings.length) doc.insert(['buildings'], raw.buildings.length, { name: b, [key]: value });
  else doc.set(['buildings'], [{ name: b, [key]: value }]);
}

/** Shifts building `b`'s foundation in place, leaf by leaf, so its comments stay. */
export function shiftFoundation(doc: HouseDocument, b: string, f: Frame, dz: number): void {
  const raw = doc.raw(), i = buildingEntry(raw, b), was = foundationOfBuilding(raw, b);
  if (i < 0 || !was) return;
  const now = shiftedFoundation(was, f, dz);
  for (const key of ['level', 'axis'] as const) if (now[key] !== was[key]) doc.set(['buildings', i, 'foundation', key], now[key]);
  (now.steps ?? []).forEach((s: any, k: number) => { if (s.at !== was.steps[k].at) doc.set(['buildings', i, 'foundation', 'steps', k, 'at'], s.at); });
}

/** Drops the entry of a building with no floor left, when it says no place (#603 keeps refusing for one that does). */
export function dropEmptyEntry(doc: HouseDocument, b: unknown): boolean {
  const raw = doc.raw(), i = buildingEntry(raw, b);
  if (i < 0 || hasPlace(raw, b) || (raw.floors ?? []).some((f: any) => f?.building === b)) return false;
  doc.remove(raw.buildings.length > 1 ? ['buildings', i] : ['buildings']);
  return true;
}
