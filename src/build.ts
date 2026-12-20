// CONTRACT (entry point). House file text -> normalized house -> scene, viewer data and building data.
// Owned by the integrator; the parts it calls are src/core/normalize.ts (task A), src/geom/floor.ts
// (task C), src/geom/{site,roof,furniture,lamps}.ts (task D) and src/export/twin.ts (task E).

import type { House } from './core/spec.ts';
import type { BuildResult } from './geom/scene.ts';
import type { ReadFile } from './io/contracts.ts';

export interface BuildOptions {
  readFile: ReadFile;                       // for .glb models and library files
  register?: Record<string, unknown> | null; // sizes people entered in the viewer win over the house file
  now?: Date;
}

export async function build(_house: House, _opts: BuildOptions): Promise<BuildResult> {
  throw new Error('build(): not wired up yet (integration step)');
}
