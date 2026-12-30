// CONTRACT. What the builder makes: a tree of nodes in house coordinates (z up). The GLB writer
// (src/export/glb.ts) turns it y-up for glTF: (x, y, z) -> (x, z, -y), a turn about z -> about y.
// The editor turns the same tree into three.js objects (src/app/three-scene.ts).

import type { Mesh, V3 } from './mesh.ts';

export interface SceneNode {
  name: string;
  mesh?: Mesh;                          // in the node's own coordinates
  loc?: V3;                             // where its origin is (absolute for children of a floor root, which sits at 0)
  rot?: number;                         // degrees counter-clockwise about z, seen from above
  scale?: V3;
  extras?: Record<string, unknown>;     // glTF extras: role, upper, shell, src, uid, entity_id, kind, room, element ...
  children?: SceneNode[];
}

/** A node's scale with its door at full height. A leaf is built as low as the cut-open view needs it, with `stretch` to raise it;
 *  the viewer does that itself, anything else that shows the whole house needs this. */
export function fullScale(n: SceneNode): V3 {
  const [x, y, z] = n.scale ?? [1, 1, 1];
  return [x, y, z * (Number(n.extras?.stretch) || 1)];
}
/** The nodes with every door at its full height (the given ones stay as they are). */
export const fullDoors = (nodes: readonly SceneNode[]): SceneNode[] => nodes.map((n) => ({ ...n,
  ...(n.extras?.stretch ? { scale: fullScale(n) } : {}), ...(n.children ? { children: fullDoors(n.children) } : {}) }));

/** What building one floor gives (src/geom/floor.ts and the parts that add to a floor). */
export interface FloorBuild {
  key: string;
  frame?: import('../core/frame.ts').SiteFrame;   // its building's place on the site: the floor's root node takes it (#603)
  z: number;
  objects: SceneNode[];                 // under the floor's root node
  exterior: SceneNode[];                // only the outside view shows these (roofs, gables)
  bim: BimFloor;                        // building data: plan drawings, the viewer's elements
  twin: {                               // viewer data
    rooms: Record<string, unknown>[];
    motion: Record<string, unknown>[];
    leaks: Record<string, unknown>[];
    lamps: Record<string, unknown>[];
    power: Record<string, unknown>[];
    locks?: Record<string, unknown>[];      // the locks in its doors (#970)
    contacts?: Record<string, unknown>[];   // the contacts of the windows in its walls
  };
  boxOut?: [number, number, number, number];   // the outer walls' bounding box
  knee?: number | null;                        // an attic's knee height
  ceil?: ((x: number, y: number) => number) | null;   // a sloping ceiling's height
}

export interface BimWall {
  rect: [number, number, number, number];
  horiz: boolean;
  mat: string;                          // material name
  kind: 'wall' | 'skin';                // skin: an outer wall's façade layer
  ops: [number, number, string][];
  op_heights?: ([number, number] | null)[];   // beside ops: the bottom and top of each opening that has its own (#911); null and left out: the floor's
  height?: number;                      // its own height above the floor, when it stops below the ceiling (#888)
  src: string;
  line?: [[number, number], [number, number], number];
  finish?: Record<string, string>;
  bands?: Record<string, { material: string; a?: number; b?: number; z0?: number; z1?: number }[]>;   // finish bands per face (n/s/e/w; an angled wall: left/right)
  side?: string;                        // skin: which side
  z0?: number; z1?: number; plinth?: string; open_top?: number;
  angle?: number; origin?: [number, number]; length?: number; thickness?: number;
  /** a curved wall (#476): its centre line's arc (angle, origin and length are the chord's; ops along the arc) */
  arc?: { bulge: number; radius: number; centre: [number, number]; start: number; sweep: number; length: number };
}

export interface BimFloor {
  z: number;
  name?: string;
  ceiling: number;
  sloped: boolean;
  sill: number;
  head: number;
  door_h: number;
  walls: BimWall[];
  doors: { name: string; object: string; hinge: [number, number]; width: number; height: number; closed: number; dir: number;
           outer: boolean; entity?: string | null; src: string; element?: string }[];   // element: its building-qualified id (#609)
  rooms: { key: string; area?: string | null; label: string; rects: [number, number, number, number][]; points?: [number, number][]; src: string; area_190?: number }[];
  stairs?: unknown[];
  headroom?: unknown;
  buildup?: BimBuildup[];               // the floor's build-up layers (#37); left out without one
}

/** One build-up of a floor (#37): its layers top-down (each one part, `object`) and where it lies. */
export interface BimBuildup {
  id: string;                           // "floor", "room:<key>" or "zone:<n>"
  label: string;
  src?: string;
  layers: { name: string; thickness: number; material: string; object: string }[];
  polys: [number, number][][];          // its pieces in plan, counter-clockwise
}

/** The whole build: what src/build.ts returns. */
export interface BuildResult {
  nodes: SceneNode[];                   // one root per floor: extras {floor, floor_z}; its exterior under it: extras {exterior}
  twin: Record<string, unknown>;        // twin.json for the Home Assistant card
  building: Record<string, unknown>;    // building.json: per-floor BimFloor, for drawings
  stats: { triangles: number; objects: number };
}
