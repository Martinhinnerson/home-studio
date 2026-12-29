// Where a photographer cannot stand (#932): geom/camera-place.ts asked of what a photo draws, which is more ground than the
// model has (the land and the water outside the plot) and other trees (one right in front of the camera is left out).
import { heightAt, stuckIn, type Around, type Stuck } from '../geom/camera-place.ts';
import type { House } from '../core/spec.ts';
import type { V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';
import { beyond, isGlass, isWater, openWater, treeKind, type Gathered } from './scene.ts';

const leaf = (p: Gathered['pieces'][number]) => p.material.extras.cover === 'leaf';
/** What light does not pass, of the model alone. */
export const opaqueOf = (g: Gathered): number[][] => g.pieces.filter((p) => !isGlass(p.material) && !isWater(p.material) && !leaf(p)).map((p) => p.pos);

/** The model as it is drawn without a photo's extras: the ground and the water on the plot, every tree. */
export function aroundModel(g: Gathered): Around {
  const land = g.pieces.filter((p) => p.ground).map((p) => p.pos), water = g.pieces.filter((p) => isWater(p.material)).map((p) => p.pos);
  return { opaque: opaqueOf(g), ground: (x, y) => heightAt(land, x, y), water: (x, y) => heightAt(water, x, y) };
}

/** Asks for one photo after another: the work common to all is done once, at the first question. */
export function stuckInPhoto(house: House, nodes: readonly SceneNode[], g: Gathered): (eye: V3) => Stuck | null {
  let w: Around | undefined;
  return (eye) => {
    if (!w) {
      const plain = aroundModel(g), sea = openWater(g), rest = g.plot ? beyond(g.pieces.filter((p) => p.ground), g.plot, sea, g.pieces.filter((p) => isWater(p.material))).pos : [], [x0, y0, x1, y1] = g.plot ?? [0, 0, 0, 0];
      const off = (x: number, y: number) => x < x0 || x > x1 || y < y0 || y > y1;
      w = { ...plain, ground: (x, y) => (off(x, y) ? heightAt([rest], x, y) : plain.ground(x, y)), water: (x, y) => (sea !== null && off(x, y) ? sea : plain.water!(x, y)), skip: (n) => treeKind(n) !== null };
    }
    return stuckIn(house, nodes, eye, w);
  };
}
