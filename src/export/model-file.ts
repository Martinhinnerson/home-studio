// One file with the whole house for other programs: house.glb or house.ifc as the command line's `build --ifc` writes
// them, also for the editor's File > Export for other programs (#716, build-worker.ts). No DOM, no node.
import { build, writeHouseGlb, type BuildOptions } from '../build.ts';
import type { House } from '../core/spec.ts';
import type { BuildResult } from '../geom/scene.ts';
import { writeIfc } from './ifc.ts';

export type ModelFormat = 'glb' | 'ifc';

/** house.ifc for a build. */
export const houseIfc = (house: House, r: BuildResult, now?: Date): string => writeIfc(house, r, { name: house.name || 'house', now });

/** Builds the house and writes the file. Throws, as the command does, when a model or a material cannot be found. */
export async function houseModelFile(house: House, format: ModelFormat, opts: BuildOptions): Promise<Uint8Array> {
  const r = await build(house, opts);
  return format === 'glb' ? writeHouseGlb(r) : new TextEncoder().encode(houseIfc(house, r, opts.now));
}
