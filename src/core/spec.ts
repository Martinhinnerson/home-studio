// CONTRACT. The normalized house: what normalize() (src/core/normalize.ts) makes of a house file,
// with every default filled in, and what the builder (src/geom/*) builds from. Coordinates: metres,
// x east, y north, z up; heights inside a floor are relative to the floor's level (z).
// Change this file only by agreement: every part of the system reads it.

export type Side = 'n' | 's' | 'e' | 'w';
export type Rect = [number, number, number, number];     // x0, y0, x1, y1 (x0 <= x1, y0 <= y1)
export type P2 = [number, number];
export type P3 = [number, number, number];

export interface Defaults {
  wall: number;            // inner wall thickness (0.12)
  outer_wall: number;      // 0.3
  sill: number;            // 0.9
  head: number;            // 2.1: top of windows and doors
  door_height: number;     // 2.05
  door_width: number;      // 0.9
  window_width: number;    // 1.2
  height: number;          // ceiling height (2.5)
  cut: number;             // plan views cut walls here (1.25)
  furniture: 'library' | 'simple';
}

export interface Opening {
  a: number;               // from, along the wall's axis (x on an east-west wall, y on a north-south one; local u on an angled wall)
  b: number;               // to (a < b)
  kind: 'window' | 'door' | 'open';
  sill?: number;
  head?: number;
  frame?: boolean;         // false: only the hole
  /** A shaped opening (a window or an open hole; not a door): its outline in the wall's plane as
   *  [u along the wall's axis, z above the floor], counter-clockwise, inside a..b and sill..head. */
  shape?: 'round' | 'hex' | 'arch' | 'polygon';
  outline?: P2[];
}

/** A band of a wall face's finish: a material over part of the face (tiles from 0.91 m to 1.5 m
 *  between two points along the wall). Still a property of the wall, never a part of its own. */
export interface FinishBand {
  material: string;
  a?: number;              // from, along the wall's axis (as an opening's a); default: the wall's start
  b?: number;              // to; default: the wall's end
  z0?: number;             // from this height above the floor (default 0)
  z1?: number;             // to this height (default: the top)
}

export interface Wall {
  rect: Rect;              // its footprint (an angled wall: the bounding box)
  horiz: boolean;          // runs east-west
  ops: Opening[];          // sorted by a
  outer: boolean;
  material: string;        // inside faces
  facade?: string | null;  // this wall's own façade material
  plinth?: string | null;  // an outer wall's plinth material
  top?: number | null;     // an outer wall's own top (a bay under a lower roof)
  finish?: Partial<Record<Side, string>>;   // each face's material/colour: a property of the wall, never a part of its own
  bands?: Partial<Record<Side, FinishBand[]>>;   // parts of a face in another material, over `finish` (later bands over earlier ones)
  out?: Side;              // which side is outside, when given
  line?: [P2, P2, number]; // the centre line from the house file and the thickness (straight walls)
  // an angled wall, built along its own axis and turned into place:
  angle?: number;          // degrees counter-clockwise from east
  origin?: P2;             // its `from` point
  length?: number;
  thickness?: number;
  src: string;             // where in the house file: "ground.walls[3]"
}

export interface Door {
  name: string;
  hinge: P2;
  free: P2;                // the leaf's free end when closed
  width: number;
  height: number;
  opens: Side;             // the side it swings to (an angled wall: see opens_vec)
  opens_vec?: P2;
  swing: number;           // degrees it opens to (80)
  open: number;            // drawn open at this angle without a sensor
  outer: boolean;
  material: string;
  glass?: [number, number] | null;   // a glass strip, metres from the hinge
  entity?: string | null;  // pass-through for Home Assistant
  src: string;
}

export interface Room {
  key: string;
  name: string;
  rects: Rect[];           // with points: its bounding box
  points?: P2[];           // an outline, counter-clockwise
  floor?: string | null;   // floor material; null: none
  area?: string | null;    // pass-through (HA area)
  temperature?: string | null;
  humidity?: string | null;
  src: string;
}

export interface Stair {
  rect: Rect;
  up: Side;                // the direction of the first flight, going up
  rise?: number;
  steps?: number;
  material?: string;
  z?: number;              // where it starts, above the floor (a landing or a half level); default 0
  shape?: 'straight' | 'l' | 'u';   // default straight
  turn?: 'left' | 'right'; // an L or U stair: the way it turns, going up
  width?: number;          // an L or U stair: the flights' width
  landing?: number;        // a straight stair: a landing this deep halfway up; an U stair: the landing's depth
  railing?: 'left' | 'right' | 'both' | 'none';   // posts and a handrail along its open sides (left/right going up); default none
  railing_material?: string;   // the posts' and handrail's material; default steel
  under?: 'solid' | number;    // below the treads: solid down to the floor, or this deep under each step (a closed stair); default open treads
  under_material?: string;     // what is below the treads; default white
  src: string;
}

/** A movable thing: furniture, a device, a lamp or a garden thing (a lamp has type "lamp" and its lamp kind in `kind`). The builder reads the keys it
 *  knows (type, at, rect, size, rot, z, material, model, name ...); everything else (entity, kind,
 *  alert ...) passes through to the viewer. */
export interface Item {
  uid: string;             // stable id: its `id`, else <section>:<type>:<slug of name>
  src: string;             // "ground.furniture[4]"
  type: string;
  name?: string;
  at?: number[];
  rect?: Rect;
  size?: number[];
  rot?: number;
  z?: number;
  material?: string;
  model?: string;          // a library model ("lib:<id>"), a kit model name, or a .glb path relative to the house file
  [key: string]: unknown;
}

export interface Ceiling {           // a floor under the roof
  knee?: number;
  slope?: number;
  across?: 'x' | 'y';
  from?: number;
  to?: number;
  flat?: Rect[];
}

export interface Floor {
  id: string;
  name: string;
  z: number;
  height: number;
  cut: number;
  sill: number;
  head: number;
  door_height: number;
  ceiling?: Ceiling | number | null;
  facade: string | false;  // the outer walls' outside skin
  facade_from?: number | null;
  walls: Wall[];
  doors: Door[];
  rooms: Room[];
  stairs: Stair[];
  furniture: Item[];
  devices: Item[];
  lamps: Item[];
  motion: { entity?: string; room: string; at?: number[]; z?: number }[];   // entity: left out until bound (#38)
  leaks: { entity?: string; at: number[] }[];
  power: { sensor?: string; label?: string; kind?: string; at: number[] }[];
}

/** A dormer on a roof's slope: it cuts into the slope and has its own front wall with a window. */
export interface Dormer {
  type: 'gable' | 'shed';
  side: Side;              // the slope it sits on, by the side that slope faces
  at: number;              // its middle along the roof's ridge (x for a ridge along x)
  width: number;
  setback: number;         // from the roof's edge over the wall to the dormer's front
  eave?: number | null;    // its eaves above the floor (default: the floor's height under a roof with knee walls, else the roof's eaves + 1.2)
  pitch: number;           // its own roof's pitch
  overhang: number;
  material?: string | null;    // its roof (default: the roof's)
  walls?: string | null;       // its front and cheeks (default: the roof's gables)
  window?: { width: number; sill?: number | null; head?: number | null } | null;   // null: none
  src: string;
}

export interface Roof {
  name: string;
  type: 'gable' | 'hip' | 'flat' | 'shed';
  rect?: Rect | null;      // the walls it covers; default: the outer walls of `floor`
  floor?: string | null;   // the floor it sits on (default: the top floor)
  eave?: number | null;    // height of the eaves above that floor (default: its height, or an attic's knee)
  ridge?: 'x' | 'y';       // the ridge's direction (default: along the long side)
  pitch: number;           // degrees
  overhang: number;
  material: string;
  gables?: string | null;  // gable triangles' material (default: the floor's façade)
  gutters?: string | null;
  low?: Side;              // a shed roof: its low side
  chimney?: { at: P2; size?: P2; material?: string } | null;
  verge?: number | null;   // the overhang at the gables (default: overhang, which is the eaves')
  fascia?: string | null;  // boards along the eaves in this material (default: the gutters' metal strip)
  barge?: string | null;   // boards along the gables' edges
  ridge_cap?: string | null;   // a cap along the ridge (and a hip roof's hips)
  gable_facade?: boolean;  // false: its gable walls are part of the roof, not the façade (the card hides them in floor views)
  against?: Side[];        // sides that butt against a wall: no overhang, gutter, fascia or gable there
  joins?: string | null;   // the name of a higher roof it runs into: cut where the two meet
  dormers?: Dormer[];
  src: string;
}

/** A gate in a fence, garden wall or hedge: a gap at `at` metres along the line (its middle) with a
 *  leaf hinged at one end. With an `entity` (a contact sensor) the viewer swings it open. */
export interface Gate {
  at: number;              // metres along the line from its first point to the gate's middle
  width: number;           // 1.0
  hinge: 'start' | 'end';  // the end of the gap the leaf hangs on, by the line's direction (default start)
  opens: 'left' | 'right'; // the side it swings to, looking along the line (default left)
  swing: number;           // degrees it opens to (90)
  open: number;            // drawn open at this angle without a sensor (0)
  height?: number;         // default: the fence's height
  material?: string;       // default: the fence's
  name?: string;
  entity?: string | null;  // pass-through for Home Assistant
}

export type LineFeatureType = 'path' | 'road' | 'driveway' | 'kerb' | 'edging' | 'fence' | 'hedge' | 'wall' | 'rail';
export type AreaFeatureType = 'lawn' | 'paving' | 'deck' | 'bed' | 'water' | 'terrace';

/** A garden feature drawn as a line (`points` and `width`) or an area (a polygon). Heights are above
 *  the garden's level (site.grade) plus `z`, or above a floor's level with `level`. */
export interface SiteFeature {
  uid: string;             // its `id`, else site:<type>:<slug of name>
  src: string;             // "site.features[3]"
  type: LineFeatureType | AreaFeatureType;
  shape: 'line' | 'area';
  name: string;
  points: P2[];            // as given (a line: its centre line; an area: its outline, counter-clockwise)
  closed: boolean;         // a line that runs round back to its first point (areas are always closed)
  radius: number;          // corners rounded with this radius (lines: the centre line's)
  material: string;
  z: number;               // its base above grade (or above `level`'s floor)
  level?: string | null;   // a floor id: measured from that floor's level instead of the garden's
  width?: number;          // lines: across (a fence's or wall's thickness)
  height?: number;         // fence, hedge, wall, rail, kerb, edging: its height; deck, terrace: its top above the base
  style?: 'picket' | 'board' | 'panel';                     // fence
  pattern?: 'herringbone' | 'stretcher' | 'slabs' | 'gravel';   // paving
  fill?: 'soil' | 'mulch';                                  // bed
  depth?: number;          // water: how deep the pond is
  rim?: string | null;     // water: the stones round it (null: none); wall: its coping
  sides?: string | null;   // deck, terrace: the material of its sides
  steps?: { side: Side; width: number; offset: number } | null;   // terrace, deck: steps down on a side
  gates?: Gate[];          // fence, wall, hedge
  spacing?: number;        // fence, rail: the most between posts (2.0, panel 1.8, rail 1.5)
  [key: string]: unknown;  // entity, kind, alert ... pass through to the viewer
}

export interface Site {
  grade: number;           // the garden's level relative to z = 0
  plot: Rect;
  footprint: Rect;         // the house's outer walls (lowest floor at or above ground)
  ground: string | false;
  roofs: Roof[];
  outdoor: Item[];
  features?: SiteFeature[];   // paths, roads, fences, hedges, lawns, paving ... (site.features)
  latitude?: number;
  longitude?: number;
  center?: P2;
  outdoor_center?: P2;
  lift?: number;
  /** where rain stops in the viewer, given by hand: {axis, ridge, half, eave, slope, low} (a gable). Else it is
   *  worked out from the main roof in `roofs`; needed when the roof is a model of its own. */
  rain?: Record<string, number | string>;
}

export interface House {
  format: 1;
  name: string;
  language: string;        // 'en' | 'sv': names and element ids
  defaults: Defaults;
  site: Site;
  materials: Record<string, import('../geom/materials.ts').MaterialSpec>;
  floors: Floor[];         // bottom up
  grid?: Record<string, unknown> | null;     // pass-through: the fuse box (HA)
  car?: Record<string, unknown> | null;      // pass-through
  extra?: Record<string, unknown> | null;    // pass-through card data (old `twin:`)
}
