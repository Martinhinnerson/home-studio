// Where a photographer cannot stand (#932): geom/camera-place.ts asked of what a photo draws, which is more ground than the
// model has (the land and the water outside the plot) and other trees (one right in front of the camera is left out).
import { heightAt, stuckIn, type Around, type Stuck } from '../geom/camera-place.ts';
import type { House } from '../core/spec.ts';
import { contextPieces, NO_CONTEXT, type PhotoContext } from './context.ts';
import type { V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';
import { beyond, isGlass, isWater, openWater, treeKind, type Gathered } from './scene.ts';

const leaf = (p: Gathered['pieces'][number]) => p.material.extras.cover === 'leaf';
/** What light does not pass: the model, and what stands round it in the picture. */
export const opaqueOf = (g: Gathered): number[][] => [...g.pieces, ...g.context ?? []].filter((p) => !isGlass(p.material) && !isWater(p.material) && !leaf(p)).map((p) => p.pos);

/** The model as it is drawn without a photo's extras: the ground and the water on the plot, every tree. */
export function aroundModel(g: Gathered): Around {
  const land = g.pieces.filter((p) => p.ground).map((p) => p.pos), water = g.pieces.filter((p) => isWater(p.material)).map((p) => p.pos);
  return { opaque: opaqueOf(g), ground: (x, y) => heightAt(land, x, y), water: (x, y) => heightAt(water, x, y) };
}

/** The ground a photo draws: the plot's, and outside it the land that goes on (scene.ts beyond); null where there is none. */
export function photoGround(g: Gathered): (x: number, y: number) => number | null {
  const land = g.pieces.filter((p) => p.ground).map((p) => p.pos), sea = openWater(g), [x0, y0, x1, y1] = g.plot ?? [0, 0, 0, 0];
  const rest = g.plot ? beyond(g.pieces.filter((p) => p.ground), g.plot, sea, g.pieces.filter((p) => isWater(p.material))).pos : [];
  return (x, y) => (x < x0 || x > x1 || y < y0 || y > y1 ? heightAt([rest], x, y) : heightAt(land, x, y));
}

/** Asks for one photo after another: the work common to all is done once, at the first question. `ctx`: what the photo
 *  draws round the house (context.ts), which a camera cannot stand in either. */
export function stuckInPhoto(house: House, nodes: readonly SceneNode[], g: Gathered, ctx: PhotoContext = NO_CONTEXT): (eye: V3) => Stuck | null {
  let w: Around | undefined;
  return (eye) => {
    if (!w) {
      const plain = aroundModel(g), sea = openWater(g), [x0, y0, x1, y1] = g.plot ?? [0, 0, 0, 0];
      const off = (x: number, y: number) => x < x0 || x > x1 || y < y0 || y > y1;
      w = { ...plain, ground: photoGround(g), water: (x, y) => (sea !== null && off(x, y) ? sea : plain.water!(x, y)), skip: (n) => treeKind(n) !== null, neighbours: ctx.neighbours, within: ctx.within };
    }
    return stuckIn(house, nodes, eye, w);
  };
}

/** The gathered model with what stands round it in the picture (context.ts): it is drawn, casts shadows and is in the way. */
export function withContext(house: House, g: Gathered, ctx: PhotoContext): Gathered {
  if (!ctx.within && !ctx.neighbours?.length) return g;
  const plot = g.plot && ([[g.plot[0], g.plot[1]], [g.plot[2], g.plot[1]], [g.plot[2], g.plot[3]], [g.plot[0], g.plot[3]]] as [number, number][]);
  const context = contextPieces(house, ctx, photoGround(g), plot);
  return context.length ? { ...g, context } : g;
}
