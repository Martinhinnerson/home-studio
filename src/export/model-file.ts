// One file with the whole house for other programs: house.glb or house.ifc, the IFC the command line's `build --ifc`
// writes and the GLB of `build` less the Home Assistant names and with the doors at full height, also for the editor's File > Export for other programs (#716, build-worker.ts). No DOM, no node.
import { build, writeHouseGlb, type BuildOptions } from '../build.ts';
import type { House } from '../core/spec.ts';
import { fullDoors, type BuildResult } from '../geom/scene.ts';
import { writeIfc } from './ifc.ts';
import { forOthers, type PlannedOption } from '../core/house-parts.ts';
import { withoutHa } from './without-ha.ts';

export type ModelFormat = 'glb' | 'ifc';

/** house.ifc for a build. Without what comes from Home Assistant (without-ha.ts, #722) unless `haNames` asks for it. */
export const houseIfc = (house: House, r: BuildResult, now?: Date, haNames?: boolean): string =>
  writeIfc(house, haNames ? r : withoutHa(house, r), { name: house.name || 'house', now });

/** Builds the house and writes the file for another program; `haNames` keeps the Home Assistant ids and areas in it,
 *  `planned` the planned parts of the house (#843).
 *  Throws, as the command does, when a model or a material cannot be found. */
export async function houseModelFile(house: House, format: ModelFormat, opts: Omit<BuildOptions, 'planned'> & PlannedOption & { haNames?: boolean }): Promise<Uint8Array> {
  house = forOthers(house, opts.planned);   // a planned part (#843) only when asked for, as built: never the editor's ghosts
  const r = await build(house, { ...opts, planned: false }), out = opts.haNames ? r : withoutHa(house, r);
  return format === 'glb' ? writeHouseGlb({ ...out, nodes: fullDoors(out.nodes) }) : new TextEncoder().encode(houseIfc(house, r, opts.now, opts.haNames));
}
