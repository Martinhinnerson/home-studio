// The foundations in 3D (#379, #640): the house's and each detached building's own, on the floor its figures are
// measured under, so that floor's level, place and angle (#603) carry it.
import type { House } from '../core/spec.ts';
import { baseFootprint, buildingAlone } from './foundation.ts';
import { foundationMesh } from './foundation-mesh.ts';
import type { FloorBuild } from './scene.ts';
import type { Materials } from './materials.ts';
import type { Surface } from './cut-fill.ts';

function add(house: House, floors: FloorBuild[], mats: Materials, name: string, alone: House, ground?: Surface): void {
  const base = baseFootprint(alone), mesh = base && foundationMesh(alone, mats.get('concrete'), ground);
  if (!mesh) return;
  const i = house.floors.findIndex((f) => f.id === base.floor.id);
  floors[i]?.objects.push({ name, mesh, loc: [0, 0, base.floor.z], extras: { role: 'foundation' } });
}

export function addFoundations(house: House, floors: FloorBuild[], mats: Materials): void {
  add(house, floors, mats, 'Foundation', house);
  for (const name of Object.keys(house.buildingFoundations ?? {})) {
    const alone = buildingAlone(house, name);
    add(house, floors, mats, `Foundation ${name}`, alone.house, alone.ground);
  }
}
