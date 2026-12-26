// The floor list by building (#598): which floors belong together, what one step up or down means inside a
// building, and which floor to show when the one looked at is taken away. Pure: the floors are the viewport's,
// an index is a place in that list. `null` is the main house (floors without `building`).

export interface FloorRef { id: string; z: number; building?: string | null }
export type Building = string | null;
export interface FloorGroup { building: Building; floors: number[] }   // top down, as the list shows them

export const buildingAt = (floors: readonly FloorRef[], i: number): Building => floors[i]?.building ?? null;

/** The buildings' floors: the main house first, then the detached ones in the file's order. */
export function floorGroups(floors: readonly FloorRef[]): FloorGroup[] {
  const groups = new Map<Building, number[]>();
  if (floors.some((f) => !f.building)) groups.set(null, []);
  floors.forEach((f, i) => {
    const b = f.building ?? null;
    groups.set(b, [...(groups.get(b) ?? []), i]);
  });
  return [...groups].map(([building, list]) => ({ building, floors: list.sort((a, b) => floors[b].z - floors[a].z || b - a) }));
}

/** Whether roof `i` stands on another building than `here`, by which building each roof stands on. A roof not
 *  listed (just added, or a house alone) is nobody else's. */
export const otherBuildings = (of: ReadonlyMap<number, Building> | undefined, here: Building, i: number): boolean =>
  !!of?.has(i) && (of.get(i) ?? null) !== here;

export const manyBuildings = (floors: readonly FloorRef[]): boolean => floorGroups(floors).length > 1;

const inBuilding = (floors: readonly FloorRef[], building: Building): number[] =>
  floorGroups(floors).find((g) => g.building === building)?.floors ?? [];

/** The floor a building is opened on: its lowest at or above the ground (`grade`), else its top one. */
export function groundFloor(floors: readonly FloorRef[], building: Building, grade = 0): number {
  const list = inBuilding(floors, building);
  return [...list].reverse().find((i) => floors[i].z >= Math.min(0, grade) - 0.5) ?? list[0] ?? -1;
}

export interface Level { site: boolean; roof: boolean; floor: number; roofBuilding: Building }
export type Step = { to: 'floor'; floor: number } | { to: 'roof'; building: Building } | { to: 'site' } | null;

/** PageUp (1) or PageDown (-1) when there is more than one building: inside the building on screen, with its
 *  roof above its top floor (when the house has a roof level) and the shared site under its bottom one.
 *  From the site, `floor` is the last one looked at. */
export function stepLevel(floors: readonly FloorRef[], at: Level, dir: 1 | -1, hasRoof: boolean): Step {
  if (at.roof) {
    const top = inBuilding(floors, at.roofBuilding)[0];
    return dir < 0 && top !== undefined ? { to: 'floor', floor: top } : null;
  }
  const building = buildingAt(floors, at.floor), list = inBuilding(floors, building), k = list.indexOf(at.floor);
  if (at.site) {
    const next = dir > 0 ? list[0] : list[k + 1];
    return next === undefined ? null : { to: 'floor', floor: next };
  }
  const next = list[k - dir];
  if (next !== undefined) return { to: 'floor', floor: next };
  if (dir < 0) return { to: 'site' };
  return hasRoof ? { to: 'roof', building } : null;
}

export interface Shown { id: string; index: number; z: number; building: Building; ids: string }
export const shownFloor = (floors: readonly FloorRef[], index: number): Shown =>
  ({ id: floors[index]?.id ?? '', index, z: floors[index]?.z ?? 0, building: buildingAt(floors, index), ids: floors.map((f) => f.id).join('\n') });

/** The floor to show after floors were added, removed or reordered (an undo, an edit) under a view that did not
 *  choose another one: the same floor, else the nearest of the same building, else the main house's. */
export function keptFloor(floors: readonly FloorRef[], was: Shown, index: number): number {
  if (floors.map((f) => f.id).join('\n') === was.ids) return index;                  // the same floors
  if (index !== Math.min(was.index, floors.length - 1)) return index;               // another one was chosen
  const same = floors.findIndex((f) => f.id === was.id);
  if (same >= 0) return same;
  const near = [...inBuilding(floors, was.building)].sort((a, b) => Math.abs(floors[a].z - was.z) - Math.abs(floors[b].z - was.z))[0];
  return near ?? Math.max(0, groundFloor(floors, null));
}
