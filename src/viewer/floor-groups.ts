// Which floors belong together and which lie under which (#597). A detached building's floors stack only
// among themselves, like in the builder (src/core/outbuild.ts): heights are compared within one building,
// never across buildings. `of` is the building's name from twin.json floors[k].building, '' for the house;
// a twin from an older build names none, so all its floors are one group and nothing changes.

export interface GroupFloor { z: number; of?: string }
export type Floors = Readonly<Record<string, GroupFloor>>;

const of = (floors: Floors, key: string): string => floors[key]?.of || '';

/** Every floor, bottom up. */
export function byHeight(floors: Floors): string[] {
  return Object.keys(floors).sort((a, b) => floors[a]!.z - floors[b]!.z);
}

/** One building's floors ('' the house's), bottom up. All floors when the building has none. */
export function stack(floors: Floors, building: string): string[] {
  const own = byHeight(floors).filter((k) => of(floors, k) === building);
  return own.length ? own : byHeight(floors);
}

/** The floors that stack with this one, itself among them, bottom up. */
export function stackWith(floors: Floors, key: string): string[] {
  return stack(floors, of(floors, key));
}

/** A building's base floor: the lowest that is not underground (z at or above `level`), else the lowest.
 *  `level` is the garden's for the house; a detached building may stand a little into its ground. */
export function baseOf(floors: Floors, keys: readonly string[], level = -0.05): string | undefined {
  return keys.find((k) => floors[k]!.z >= level) ?? keys[0];
}

/** The floor of the same building right below this one, when this one is above the building's base floor. */
export function floorUnder(floors: Floors, key: string, base: string | undefined): string | null {
  const f = floors[key], b = base === undefined ? undefined : floors[base];
  if (!f || !b || f.z <= b.z + 0.1) return null;
  const below = stackWith(floors, key).filter((k) => floors[k]!.z < f.z - 0.1);
  return below.length ? below[below.length - 1]! : null;
}

/** Whether a floor view (of floor `key`, '' none) draws floor `k` as a floor of another building that stands
 *  in the garden: detached buildings in every view, and the house's base floor (which carries the ground)
 *  while a detached building's floor is looked at. */
export function standsBeside(floors: Floors & Readonly<Record<string, { building?: boolean }>>, k: string, key: string, houseBase: string | undefined): boolean {
  const mine = of(floors, key), theirs = of(floors, k);
  if (mine && !theirs) return k === houseBase;
  return !!(floors[k] as { building?: boolean }).building && (!theirs || theirs !== mine);
}
