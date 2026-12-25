// The foundations of detached buildings in 3D (#640): each one's own slab and wall, on its base floor, so the floor's
// place and angle (#603) carry it. The house's own is added with the ground (geom/site.ts).
import type { House } from '../core/spec.ts';
import { baseFootprint, buildingAlone, foundationMesh } from './foundation.ts';
import type { FloorBuild } from './scene.ts';
import type { Materials } from './materials.ts';

export function addBuildingFoundations(house: House, floors: FloorBuild[], mats: Materials): void {
  for (const name of Object.keys(house.buildingFoundations ?? {})) {
    const alone = buildingAlone(house, name), base = baseFootprint(alone.house);
    const mesh = base && foundationMesh(alone.house, mats.get('concrete'), alone.ground);
    if (!mesh) continue;
    const i = house.floors.findIndex((f) => f.id === base.floor.id);
    floors[i]?.objects.push({ name: `Foundation ${name}`, mesh, loc: [0, 0, base.floor.z], extras: { role: 'foundation' } });
  }
}
