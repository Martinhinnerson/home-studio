// CONTRACT. Reading models and files, shared by the builder (furniture from .glb), the de-baking
// tools and the editor. Implemented by src/io/glb-read.ts (task B).

import type { Mesh } from '../geom/mesh.ts';
import type { Material } from '../geom/materials.ts';

/** One mesh node of a .glb, in house coordinates (z up): the node's world transform applied,
 *  so `mesh` sits where the node sat in the file. */
export interface ModelNode {
  name: string;
  extras: Record<string, unknown>;
  mesh: Mesh;
  /** the node's own origin (world, house coordinates) and turn about z, when it had a simple transform */
  origin: [number, number, number];
}

export interface Model {
  nodes: ModelNode[];
  materials: Material[];   // keys "glb:<material name>"; colours converted from linear to sRGB
}

/** Reads files relative to the house file: Bun (fs) on the command line, fetch or a picked folder in the browser. */
export type ReadFile = (path: string) => Promise<Uint8Array>;
