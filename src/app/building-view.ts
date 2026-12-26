// Buildings in the views (#598): the name a building is listed under, the building under the pointer in the site
// plan and the 3D site view (a double click opens it), and the box round a building's roofs.
import * as THREE from 'three';
import type { House, P2 } from '../core/spec.ts';
import { type Building, floorGroups, manyBuildings } from './building-floors.ts';
import { floorOf } from './three-scene.ts';
import { toOwn } from '../core/frame.ts';
import { roofShapes } from './plan-roof.ts';
import { roofIndexOfSrc } from '../core/roof-level.ts';
import { polyDist } from './site-pick.ts';
import type { Editor } from './editor.ts';
import { t } from './i18n.ts';

export const buildingName = (b: Building): string => b ?? t('Main house');

const inRect = ([x, y]: P2, [x0, y0, x1, y1]: number[]) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

/** The house as the site plan draws it while buildings are hidden in the view (#746). */
export function withoutHidden(house: House, hidden: ReadonlySet<string>): House {
  if (!hidden.size) return house;
  const gone = new Set(house.floors.filter((f) => f.building && hidden.has(f.building)).map((f) => f.id));
  return { ...house, floors: house.floors.filter((f) => !gone.has(f.id)), site: { ...house.site, roofs: house.site.roofs.filter((r) => !r.floor || !gone.has(r.floor)) } };
}

/** The building whose walls or rooms cover a plan point, or undefined. */
export function buildingCovering(house: Pick<House, 'floors'>, q: P2): Building | undefined {
  for (const g of floorGroups(house.floors)) {
    if (g.floors.some((i) => {
      const f = house.floors[i], p = toOwn(f.frame, q);
      return f.walls.some((w) => inRect(p, w.rect)) || f.rooms.some((r) => (r.points ? polyDist(p, r.points as P2[]) === 0 : r.rects.some((x) => inRect(p, x))));
    })) return g.building;
  }
  return undefined;
}

/** At the Site level, with more than one building: the building under the pointer, else undefined. */
export function buildingUnder(ed: Editor, ev: { clientX: number; clientY: number }): Building | undefined {
  const vp = ed.vp, house = ed.house;
  // on a floor, the 3D view shows the other buildings closed: a double click on one of them goes there too (#746)
  if (!house || vp.roof || !manyBuildings(vp.floors) || (!vp.site && vp.drafting)) return undefined;
  if (vp.drafting) {
    const p = vp.floorPoint(ev);
    return p ? buildingCovering(house, p) : undefined;
  }
  const hit = vp.pick(ev, undefined, false, true);
  if (!hit || hit.extras.role === 'ground' || hit.extras.role === 'ground_item') return undefined;
  // the roofs hang on the roof level, not on a building's floor: each says which floor it stands on
  const roof = roofIndexOfSrc(String(hit.extras.src ?? ''));
  if (roof !== null) {
    const on = roofShapes(house).find((s) => s.i === roof)?.info.floor;
    const b = on === undefined ? undefined : house.floors.find((f) => f.id === on)?.building ?? null;
    return !vp.site && b === (vp.floors[vp.floor]?.building ?? null) ? undefined : b;
  }
  const f = vp.floors.find((x) => x.id === floorOf(hit.obj));
  // the garden's things hang on the house's floor too: only what stands over a building's own plan is that building
  const found = f && buildingCovering({ floors: house.floors.filter((x) => (x.building ?? null) === (f.building ?? null)) }, [hit.point[0], hit.point[1]]) !== undefined
    ? f.building ?? null : undefined;
  return !vp.site && found === (vp.floors[vp.floor]?.building ?? null) ? undefined : found;
}

/** Which building each roof stands on, for what the floor views show; undefined for a house alone. */
export function roofBuildings(house: House): Map<number, Building> | undefined {
  if (!manyBuildings(house.floors)) return undefined;
  return new Map(roofShapes(house).map((s) => [roofIndexOfSrc(s.roof.src) ?? s.i, house.floors.find((f) => f.id === s.info.floor)?.building ?? null]));
}

/** The roofs listed building by building, `first` on top; one list without names for a house alone. */
export function roofsByBuilding(house: House, first: Building): { name: string | null; roofs: number[] }[] {
  if (!manyBuildings(house.floors)) return [{ name: null, roofs: house.site.roofs.map((_, i) => i) }];
  const on = new Map(roofShapes(house).map((s) => [s.i, house.floors.find((f) => f.id === s.info.floor)?.building ?? null]));
  const groups = floorGroups(house.floors).map((g) => g.building).sort((a, b) => Number(b === first) - Number(a === first));
  return groups.map((b) => ({ name: buildingName(b), roofs: house.site.roofs.map((_, i) => i).filter((i) => (on.get(i) ?? null) === b) }))
    .filter((g) => g.roofs.length);
}

/** The floor the roof level draws faint under a detached building's roofs: that building's top one. */
export function roofUnderlay(house: House, building: Building): House['floors'][number] | null {
  if (!building) return null;
  const top = floorGroups(house.floors).find((g) => g.building === building)?.floors[0];
  return top === undefined ? null : house.floors[top];
}

/** A building's roofs and walls, in the coordinates its roof level is drawn in (its own). */
export function roofBox(house: House, building: Building): THREE.Box3 {
  const box = new THREE.Box3();
  const own = house.floors.filter((f) => (f.building ?? null) === building);
  const ids = new Set(own.map((f) => f.id));
  const add = ([x0, y0, x1, y1]: number[], z0: number, z1: number) => {
    box.expandByPoint(new THREE.Vector3(x0, y0, z0));
    box.expandByPoint(new THREE.Vector3(x1, y1, z1));
  };
  for (const f of own) for (const w of f.walls) add(w.rect, f.z, f.z + f.height);
  for (const s of roofShapes(house)) if (ids.has(s.info.floor)) add(s.outline, s.height, s.height + 1.5);
  return box;
}
