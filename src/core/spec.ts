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
  style?: string;          // a window's or door's style from the openings library (#357): how its frame, sashes and glass are built
  entity?: string;         // a window's contact, pass-through (#970)
  covering?: Covering;     // a window's blind, curtain or shutter (#479)
  window_well?: import('./window-well.ts').WindowWell;   // the dug-out space outside a window or door under the ground (#890)
  sill_board?: { depth: number; overhang: number };   // a window style's own sill board (#222), for the plan
  threshold?: { height: number; depth?: number };     // a door style's threshold (#222), for the plan
  thermal?: Thermal;       // a window's or door's u or construction (#591), when given
  pocket?: 'a' | 'b';      // a pocket door's leaf slides into the wall at this end (#357)
  side_lights?: { a?: number; b?: number; bar: number };   // a door style's side lights (#883): their widths at the two ends, and the post between each and the leaf
  src?: string;            // where in the house file ("ground.walls[3].openings[0]"): only in a wall with an opening that a part of the house names (#935)
}

export type CoveringType = 'venetian' | 'roller' | 'curtain' | 'shutter' | 'pleated';
/** What hangs at a window (#479). `side`: indoors or outdoors (default: a shutter out, the rest in). */
export interface Covering {
  type: CoveringType;
  side?: 'in' | 'out';
  material?: string;       // a material id or "#rrggbb"
  entity?: string;         // cover.x: the viewer draws it as Home Assistant reports it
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
  height?: number;         // an inner wall's own height, below the ceiling (#888); absent: up to the ceiling
  finish?: Partial<Record<Side, string>>;   // each face's material/colour: a property of the wall, never a part of its own
  bands?: Partial<Record<Side, FinishBand[]>>;   // parts of a face in another material, over `finish` (later bands over earlier ones)
  out?: Side;              // which side is outside, when given
  corners?: CornerBoards;  // an outer wall's corner boards (#885), its own, its floor's or the house's
  line?: [P2, P2, number]; // the centre line from the house file and the thickness (straight walls)
  // an angled wall, built along its own axis and turned into place:
  angle?: number;          // degrees counter-clockwise from east
  origin?: P2;             // its `from` point
  length?: number;
  thickness?: number;
  /** A curved wall (#476): angle, origin and length are its chord's (from `from` to `to`); openings,
   *  bands and points are measured along the arc of its centre line (0 .. arc.length). */
  arc?: WallArc;
  /** One straight piece of a curved wall (geom/arc.ts arcPieces, for checks): never in a normalized house. */
  arcPiece?: { k: number; n: number; u0: number; u1: number };
  thermal?: Thermal;       // its u, layers or construction (#591), when given
  radio?: import('./radio-spec.ts').RadioMaterial;   // its radio attenuation (#589), when given
  src: string;             // where in the house file: "ground.walls[3]"
}

/** Boards over the corners of a panelled facade (#885). */
export interface CornerBoards { material: string; width: number }

/** A curved wall's centre line: a circular arc. */
export interface WallArc {
  bulge: number;           // as in the file: the arc's middle off the chord, metres, + to the left from `from`
  radius: number;
  centre: P2;
  start: number;           // degrees: the direction from the centre to `from`
  sweep: number;           // degrees it turns from `from` to `to` round the centre (counter-clockwise +)
  length: number;          // the centre line's length along the arc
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
  style?: string;          // the leaf's style from the openings library (#357): flush, half-glass, full-glass, panel, sectional, up-and-over ...
  entity?: string | null;  // pass-through for Home Assistant
  lock?: string | null;    // pass-through: the lock in it (#970)
  form?: 'double' | 'sliding' | 'pocket' | 'patio' | 'bypass' | 'folding';   // its style has two leaves or slides (#357, geom/door-forms.ts)
  thick?: number;          // with a form: its wall's thickness, metres
  fold?: 2 | 4 | 6;        // a folding door's panels (#883)
  overhead?: true;         // its style is an overhead (garage) door: the plan draws the raised leaf, not a swing (#552)
  lift?: number;           // an overhead (garage) door's rise when open, metres (default its height; #537)
  element?: string;        // its element id where the name alone would clash with another building's door (#609): door:<building>:<name>
  src: string;
}

export interface Room {
  key: string;
  name: string;
  rects: Rect[];           // with points: its bounding box
  points?: P2[];           // an outline, counter-clockwise
  arcs?: boolean;          // its outline follows a curved wall (#476): `points` has the arc's points, the file a straight edge
  floor?: string | null;   // floor material; null: none
  ceiling?: string | null; // ceiling material (#892); absent or null: the plain white ceiling
  area?: string | null;    // pass-through (HA area)
  temperature?: string | null;
  humidity?: string | null;
  co2?: string | null; pm25?: string | null; voc?: string | null;   // its air quality sensors (#970)
  buildup?: BuildupLayer[]; // its floor's layers, over the floor's own build-up (#37)
  counts_as?: 'living' | 'secondary' | 'none';   // what it is in the area totals (#882); default: worked out (geom/area-totals.ts)
  src: string;
}

/** One layer of a floor's build-up (#37), listed top-down: the floor's surface is the first layer's top. */
export interface BuildupLayer {
  name: string;            // "Screed", "Insulation"
  thickness: number;       // metres
  material: string;        // a material id (default concrete)
  lambda?: number;         // its thermal conductivity, W/(m·K) (#591); default: by its material (core/heat-spec.ts)
}

/** What an element is built of, for the heat-loss estimate (#591): a U-value given outright, its layers
 *  (outside in for a wall, top-down for a roof or floor), or a named construction from `heat.constructions`. */
export interface Thermal {
  u?: number;              // W/(m²·K)
  layers?: BuildupLayer[];
  construction?: string;
}

/** A part of a floor with a build-up of its own (a renovated bathroom), over the floor's and rooms' (#37). */
export interface BuildupZone {
  name: string;            // default "Zone N"
  rect?: Rect;
  points?: P2[];           // a convex outline, counter-clockwise
  buildup: BuildupLayer[];
  src: string;             // "ground.buildup_zones[0]"
}

export interface Stair {
  rect: Rect;
  up: Side;                // the direction of the first flight, going up
  rise?: number;
  steps?: number;
  flights?: number[];      // the steps of each flight, in the order walked (a landing is the last step of the flight before it); their sum is `steps`
  material?: string;
  z?: number;              // where it starts, above the floor (a landing or a half level); default 0
  shape?: 'straight' | 'l' | 'u' | 'spiral';   // default straight; a spiral stair fills its square rect (#876)
  turn?: 'left' | 'right'; // an L, U or spiral stair: the way it turns, going up
  width?: number;          // an L or U stair: the flights' width
  landing?: number;        // a straight stair: a landing this deep halfway up; an U stair: the landing's depth
  winders?: number;        // an L or U stair (#875): it turns on this many wedge steps instead of a landing
  degrees?: number;        // a spiral stair: how far it turns from the first step to the last; default 360
  pole?: number;           // a spiral stair: the diameter of its pole; default 0.1
  railing?: 'left' | 'right' | 'both' | 'none';   // posts and a handrail along its open sides (left/right going up); default none
  railing_material?: string;   // the posts' and handrail's material; default steel
  under?: 'solid' | number;    // below the treads: solid down to the floor, or this deep under each step (a closed stair); default open treads
  under_material?: string;     // what is below the treads; default white
  well?: boolean;              // the floor above is open over the stair (default true, when the stair climbs to a floor)
  well_shape?: 'round' | 'square';   // a spiral stair's opening above; default round
  well_rail?: boolean;         // a balustrade round that opening on the floor above (default true)
  well_rail_height?: number;   // its height over the floor above; default 0.9
  well_rail_material?: string; // default steel
  src: string;
}

/** The opening a stair leaves in the floor it climbs to (derived by normalize, geom/stairwell.ts):
 *  rects of the floor and room floors to cut away, and the pieces of its edge a balustrade stands on. */
export interface Well {
  src: string;             // the stair: "ground.stairs[0]", or the void: "upper.voids[0]"
  from: string;            // the floor it climbs from (a void: its own floor)
  kind?: 'void' | 'hatch'; // an opening without a stair (#475); absent: a stairwell
  rects: [number, number, number, number][];
  polys?: P2[][];          // over a spiral stair, or one that ends in wedge steps: the opening as convex pieces; `rects` is then the box round them
  outline?: P2[];          // with polys: its edge
  exit?: { at: P2; dir: P2 };   // with polys: where the stair comes up, and the way one steps off it
  rail: [number, number, number, number][];   // balustrade pieces [x0, y0, x1, y1] (empty without one); with polys they are where it stands
  height: number;
  material?: string;
}

/** An opening in a floor without a stair (#475): a double-height void, a gallery's edge, a loft hatch.
 *  Normalize turns each into a Well of its floor, so it is cut and drawn like a stairwell. */
export interface Void {
  id?: string;
  kind: 'void' | 'hatch';
  rect?: Rect;             // as given
  points?: P2[];           // as given: an axis-aligned outline
  rects: Rect[];           // the opening as rects
  guard: boolean;          // a balustrade along its open edges (default: a void yes, a hatch no)
  guard_height?: number;   // its height (guard: {height, material}, e.g. from a railing component, #222); default 0.9
  guard_material?: string; // its material; default steel
  name?: string;
  src: string;             // "upper.voids[0]"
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
  sensor_doors?: number[]; // closet: its sliding doors (1-based from the left, seen from the front) that `entity` (a binary_sensor) slides open
  model?: string;          // a library model ("lib:<id>"), a house model ("house:<id>"), a kit model name, or a .glb path relative to the house file
  keep_materials?: boolean | 'painted';  // a model drawn in its own colours, in the item's, or (painted, #995) its own except the parts the item names
  upper_material?: string; // kitchen: the wall units' fronts (#1000); default `material`
  plant?: string; cultivar?: string;   // a garden thing that grows (#1014): which plant it is (plant-identity.ts); on other things `plant` is the colour of a model's leaves; `planted` as written
  source?: string;         // a garden thing from open data (#726): chm (a canopy height model) or osm; `site trees` replaces its own
  [key: string]: unknown;
}

/** A thing with no body: a listening position is a plan/CLI annotation (#325), never built in 3D and never measured for clipping. */
export const isMarker = (it: Item) => it.kind === 'listening';

export interface Ceiling {           // a floor under the roof
  knee?: number;
  slope?: number;
  across?: 'x' | 'y';
  from?: number;
  to?: number;
  flat?: Rect[];
}

/** A plan image traced over in the editor (#224). Never built or exported. `at` is its centre, metres. */
export interface Underlay { image: string; at: [number, number]; width: number; rot: number; opacity: number; locked: boolean; crop?: [number, number, number, number]; source?: string; credit?: string }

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
  /** `above: closed` (#629): a slab that belongs to someone else lies over this floor (a flat), so it is never open to the sky. */
  above?: 'closed';
  /** `below: closed` (#689), on the lowest floor of a building: someone else's flat lies under it, so no heat goes to the ground. */
  below?: 'closed';
  walls: Wall[];
  doors: Door[];
  rooms: Room[];
  stairs: Stair[];
  frame?: import('./frame.ts').SiteFrame;   // where its building stands: every coordinate of this floor is the building's own (#603); absent: the site's
  building?: string | null; // a detached building (a garage): its floors stack only among themselves, apart from the house (#122)
  balconies?: Balcony[];   // slabs with a railing against an outer wall (#123)
  blocks?: Block[];        // solid masses that are not rooms: a chimney core, a built-in closet (#87)
  chimneys?: import('./chimneys.ts').Chimney[];   // the chimneys that start on this floor (#859); on every floor they pass they are in `blocks` too
  buildup?: BuildupLayer[];         // the layers the floor is built of, top-down (#37)
  buildup_zones?: BuildupZone[];    // parts with a build-up of their own (#37)
  thermal?: Thermal;       // its floor slab's u or construction (#591; layers: its buildup), when given
  radio?: import('./radio-spec.ts').RadioMaterial;   // its slab's radio attenuation (#589), when given
  underlay?: Underlay;     // drafting aid (#224)
  dimensions?: import('./dims-settings.ts').DimSettings;   // manual changes to the automatic plan dimensions (#229)
  voids?: Void[];          // openings in this floor without a stair (#475)
  railings?: SiteFeature[];   // the railings (site.features, type railing) held at this floor, in its own coordinates (derived, not in the file; #762)
  wells?: Well[];          // openings in this floor: the stairs below's and the voids' (derived, not in the file)
  wells_below?: import('../geom/well-plan.ts').WellPlan[];   // the window wells of the floor under this one, which one looks down on from here (derived; #890)
  hidden?: import('./hidden.ts').HiddenRun[];   // wiring, pipes, studs behind walls (H9, #268); private unless house.hiddenExport
  electrical?: ElectricalPoint[];   // wall-hosted switches, outlets, sensors ... from the walls' `electrical:` (B9, #232); only when any
  furniture: Item[];
  devices: Item[];
  lamps: Item[];
  motion: { entity?: string; room: string; at?: number[]; z?: number }[];   // entity: left out until bound (#38)
  leaks: { entity?: string; at: number[] }[];
  power: { sensor?: string; label?: string; kind?: string; at: number[] }[];
}

export type ElectricalType = 'switch' | 'outlet' | 'sensor' | 'data' | 'tv' | 'thermostat';

/** A wall-hosted electrical or low-voltage point (B9, #232, src/core/electrical.ts), placed like an opening. */
export interface ElectricalPoint {
  id: string;              // its `id`, else its place (src)
  type: ElectricalType;
  gang: 1 | 2;             // switch: 1- or 2-gang; outlet: single or double
  dimmer?: boolean; usb?: boolean; outdoor?: boolean;   // outdoor: an IP44 outlet
  offset: number;          // metres along the wall from its `from` point (the middle)
  height: number;          // the middle's height above the floor
  side: 'left' | 'right';  // the face it is on, seen from the wall's `from`
  at: P3;                  // x, y on the face; z = height above the floor
  normal: P2;              // out of the face
  wall: string;            // the wall's src
  floor: string;
  name?: string;
  entity?: string | null;  // pass-through for Home Assistant, separate from circuits
  src: string;             // "ground.walls[3].electrical[0]"
}

/** A fuse box circuit (B9, #232): the points and lamps it feeds and which switch works which lamps. */
export interface Circuit {
  id: string;
  name: string;
  fuse?: number;           // A
  rcd: boolean;
  phase?: string;
  points: string[];        // point ids
  lamps: string[];         // lamp uid, name or entity
  switches: Record<string, string[]>;   // switch point id -> lamps
  src: string;
}

/** A solid block (#87): a chimney or closet core. Cut at the floor view's height like a wall (a filled top), a boundary for rooms. */
export interface Block {
  points: P2[];            // the outline in plan (a `rect` is read as its four corners)
  rect?: Rect | null;      // when given as a rect
  height: number | null;   // from the floor up; null: the floor's height
  material: string;        // its faces (wall)
  name?: string | null;
  cuts?: import('../geom/block-solid.ts').CutVolume[];   // what its recesses and holes take away (#223); only when any
  chimney?: true;          // this floor's part of a chimney through the floors (#859, derived); its src is the chimney's
  src: string;
}

/** A balcony's railing as an object: a deck railing's style, height and material (no sides or gaps). */
export interface BalconyRailing { style: Railing['style']; height: number; material: string }

/** A balcony: a slab level with the floor, outside an outer wall, with a railing on its other three sides (#123). */
export interface Balcony {
  rect: Rect;              // the slab in plan
  against: Side;           // the side of the rect that lies on the house's wall (no railing there)
  railing: boolean | BalconyRailing;   // true: a glass railing, 1 m high, on the three free sides (default); or {style, height, material} like a deck's; false: none
  thickness: number;       // the slab's (0.18); its top is 2 cm under the floor
  material: string;        // the slab (concrete)
  name?: string | null;
  src: string;
}

/** A window lying in a roof's slope (a Velux): cut through the slope with a frame and glass (#123). */
export interface RoofWindow {
  side: Side;              // the slope it sits on, by the way that slope faces
  at: number;              // its middle along the ridge (x for a ridge along x)
  up: number;              // metres up the slope from the wall line to its lower edge
  width: number;
  height: number;          // along the slope
  frame?: string | null;   // the sash's material (default frame)
  entity?: string | null;  // a contact sensor (or cover) for it: the twin lists it (#202)
  src: string;
}

/** Solar panels lying on a roof's slope, in rows and columns, a little above its covering (#878, core/solar-panels.ts). */
export interface SolarPanels {
  side: Side;              // the slope they lie on, by the way that slope faces
  at: number;              // their middle along the ridge (x on a slope facing n or s)
  up: number;              // metres up the slope from the wall line to their lower edge
  rows: number;            // up the slope
  columns: number;         // along the ridge
  lay: 'portrait' | 'landscape';   // the panels' long side up the slope, or along the ridge
  panel?: [number, number];        // one panel's short and long side (default SOLAR_PANEL)
  peak_w?: number;         // one panel's rated power in watts (default: from its area, core/solar-yield.ts)
  entity?: string | null;  // what they produce now (a power sensor): the twin lists it
  src: string;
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

/** A roof's outline (#546): the walls' outer faces, counter-clockwise. */
export interface RoofOutline {
  points: P2[];
  against?: number;        // the edge (from this point to the next) that stands against the house: no slope or overhang
}

/** A flat roof's parapet (#881). */
export interface Parapet {
  height: number;          // from the roof's surface to the top of the capping
  cap: string;             // the capping's material
}

export interface Roof {
  name: string;
  type: 'gable' | 'hip' | 'flat' | 'shed' | 'gambrel' | 'half-hip';
  rect?: Rect | null;      // the walls it covers; default: the outer walls of `floor`
  floor?: string | null;   // the floor it sits on (default: the top floor)
  eave?: number | null;    // height of the eaves above that floor (default: its height, or an attic's knee)
  ridge?: 'x' | 'y';       // the ridge's direction (default: along the long side)
  pitch: number;           // degrees (a gambrel: its upper slopes)
  lower_pitch?: number | null;   // a gambrel's lower slopes, degrees (default 60, #871)
  break?: number | null;   // a gambrel: how far in from the walls its slopes break, metres (default a quarter of the half span)
  ridge_offset?: number | null;   // a gable roof: how far its ridge lies off the middle, metres (+: towards the north on a ridge along x, the east along y, #887)
  other_pitch?: number | null;    // a gable roof: the north (east) slope's pitch when unlike `pitch` (then the south or west one's), degrees (#887)
  hip_drop?: number | null;   // a half-hipped roof: how far down from the ridge its hips come, metres (default a third of the way to the eaves, #886)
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
  continues?: string | null;   // a shed roof: the name of the roof it leans on; its pitch and eave are worked out from that one (lean-to.ts, #858)
  dormers?: Dormer[];
  windows?: RoofWindow[];  // roof windows in the slopes
  solar?: SolarPanels[];   // solar panels on the slopes (#878)
  posts?: Posts | null;    // a canopy on posts (a porch roof, a carport): the posts under its free corners (#122)
  follow?: boolean;        // a flat or hip roof: along the outer walls' outline (default: when one of them is curved), not their box
  wall?: string | null;    // over one curved wall only (a bay, a round end): its id or src
  parapet?: Parapet;       // a flat roof: the walls carried up round it in place of an overhang (#881)
  outline?: RoofOutline;   // what it covers then, worked out from the walls
  thermal?: Thermal;       // its u, layers (top-down) or construction (#591), when given
  src: string;
}

/** The roof level (#368): the last entry of `floors` (`kind: roof`), holding every roof (site.roofs is
 *  them, normalized; each roof's src is "<id>.roofs[i]"). Not one of House.floors: it has no walls. */
export interface RoofLevel {
  id: string;
  name: string;            // default Roof
  z: number;               // where it starts: the top of the house's top floor (its z + height)
  on: string;              // that floor's id (a roof's default floor)
  src: string | null;      // "floors[k]"; null: an old file (site.roofs) that has no roof level written yet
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

export type LineFeatureType = 'path' | 'road' | 'driveway' | 'kerb' | 'edging' | 'fence' | 'hedge' | 'wall' | 'rail' | 'railing';
export type AreaFeatureType = 'lawn' | 'paving' | 'deck' | 'bed' | 'water' | 'terrace' | 'pool';

/** A garden feature drawn as a line (`points` and `width`) or an area (a polygon). Heights are above
 *  the garden's level (site.grade) plus `z`, or above a floor's level with `level`. */
/** A deck's or terrace's railing: fence geometry on the top, on the free sides (not against the house, not where the steps are). */
export interface Railing {
  style: 'picket' | 'board' | 'panel' | 'mesh' | 'glass' | 'bars';
  height: number;
  material: string;
  sides?: Side[];          // only these sides (default: every free side)
  gaps?: { side: Side; width: number; offset: number }[];   // openings, centred on the side's edge and moved `offset` along it
}

/** A path's or driveway's vertical profile (#249): heights (above site.grade) at stations along the centre line.
 *  A station sits `at` metres along the line (its start is 0; bends count along the curve) or at a `point` index of
 *  `points`. A landing is a flat stretch of `length` metres from `at` at height `z` (default: the profile's there). */
export interface PathProfile {
  stations: { at?: number; point?: number; z: number }[];
  maxSlope?: number;       // the steepest allowed fall or rise, in percent
  landings: { at: number; length: number; z?: number }[];
  runout?: number;         // metres past each end of the graded stretch over which the ground eases from the end height to the natural ground (default 3, 0 = none)
}

export interface SiteFeature {
  uid: string;             // its `id`, else site:<type>:<slug of name>
  building?: string;       // what it belongs to (#857): a detached building's name, or `house`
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
  style?: 'picket' | 'board' | 'panel' | 'mesh' | 'glass' | 'bars' | 'rail';   // fence; railing (also rail: posts and a handrail)
  handrail?: boolean;      // railing (#762): a round handrail on top of it
  on?: string | null;      // railing (#762): the deck or terrace (its uid) it stands on: its base is that top, plus z
  stair?: string;          // railing (#764): the stair it follows (its id, or its place "ground.stairs[0]"): its line and heights come from the flight
  side?: 'left' | 'right'; // railing on a stair: which side, as you walk up
  from?: number;           // railing on a stair: where it starts and ends along the stair's railing line, fractions of its plan length (0, 1)
  to?: number;
  zs?: number[];           // railing on a stair: the tread's top under each point, above its floor (derived, not in the file)
  pattern?: 'herringbone' | 'stretcher' | 'slabs' | 'gravel';   // paving
  fill?: 'soil' | 'mulch';                                  // bed
  plants?: import('./plant-identity.ts').BedPlant[];   // bed: what grows in it (#1014)
  plant?: string; cultivar?: string; planted?: string;   // hedge: which plant it is and when it was planted (#1014)
  colors?: string[]; density?: number;   // bed: flowers and low shrubs on it (#861; geom/bed-plants.ts)
  soil?: import('./climate.ts').Soil; moisture?: import('./climate.ts').Moisture;   // bed: what it grows in, where it is not as the plot (#1015)
  depth?: number;          // water: how deep the pond is; pool: how deep its floor lies below the rim
  rim?: string | null;     // water, pool: the stones (coping) round it (null: none); wall: its coping
  sides?: string | null;   // deck, terrace: the material of its sides
  under?: 'posts';         // deck (#913): on posts, a thin top open beneath (a jetty); absent: solid down to the ground
  steps?: { side: Side; width: number; offset: number } | null;   // terrace, deck: steps down on a side
  gates?: Gate[];          // fence, wall, hedge
  retain?: Retain | null;   // wall: a retaining wall (#160), the ground's height above grade on its left (upper) and right (lower), looking along it
  railing?: Railing | null;   // deck, terrace: a railing on its free sides
  kerbs?: { material: string; width: number; height: number } | null;   // path, driveway: thin strips along both edges
  widths?: { at?: number; point?: number; width: number }[] | null;   // path, driveway, road: the width at stations along the centre line, linear between (#380)
  profile?: PathProfile | null;   // path, driveway: the vertical profile along the centre line (#249)
  centre?: 'dashed' | 'solid' | 'none';   // road: its centre marking (dashed)
  spacing?: number;        // fence, rail, railing: the most between posts (2.0, panel 1.8, rail 1.5)
  [key: string]: unknown;  // entity, kind, alert ... pass through to the viewer
}

/** The posts under a canopy roof (#122): square posts from `base` (above the roof's floor) up to its eaves. */
export interface Posts {
  at: P2[];                // their middles
  size: number;            // square, metres (0.12)
  material: string;        // default white
  base: number;            // their foot above the roof's floor (default: the garden's level)
}

/** A retaining wall's ground heights above grade (#160): `upper` on its left, `lower` on its right. With `stations`
 *  (#383) they vary along the wall: linear between stations, `at` metres along its line; upper/lower then summarise. */
export interface Retain { upper: number; lower: number; stations?: { at: number; upper: number; lower: number }[] }

/** A ramp (#122): a sloping drive down to a garage door, between retaining walls. `points` is its centre
 *  line, `levels` the surface's height at each point above the garden's level (linear between them). */
export interface Ramp {
  uid: string;             // its `id`, else site:ramp:<slug of name>
  src: string;             // "site.ramps[0]"
  name: string;
  points: P2[];
  levels: number[];        // one per point, above site.grade
  width: number;           // the surface between the walls (3)
  material: string;        // the surface (pavers)
  walls: { height: number; thickness: number; material: string; sides: 'both' | 'left' | 'right' } | null;   // height: above the ground (or the surface where that is higher)
  [key: string]: unknown;
}

/** A spot height on the terrain (#151): the ground passes through it. `h` is above site.grade. */
export interface TerrainPoint {
  uid: string;             // its `id`, else site:terrain:<slug of name>, else site:terrain:point-<i>
  src: string;             // "site.terrain.points[0]"
  name: string;
  at: P2;
  h: number;               // above site.grade
}

/** A contour line (#151): every point on it is at `h` above site.grade. A closed line with `flat` is a pad:
 *  all the ground inside it is at `h`. */
export interface TerrainLine {
  uid: string;             // its `id`, else site:terrain:<slug of name>, else site:terrain:line-<i>
  src: string;             // "site.terrain.lines[0]"
  name: string;
  points: P2[];
  h: number;               // above site.grade
  closed: boolean;
  flat: boolean;           // closed lines only: the inside is held at h
  derived?: string;        // not in the file: a pad the normalizer derives from a garden feature ('pool'); not an editable control
}

/** The ground's shape over the plot (#151, docs/terrain-plan.md): a smooth surface (a spline in tension on a
 *  grid) through the controls. Heights are above site.grade. No terrain: flat ground at grade. */
export interface Terrain {
  corners: [number, number, number, number] | null;   // spot heights at the plot's SW, SE, NE, NW corners
  points: TerrainPoint[];
  lines: TerrainLine[];
  step: number;            // grid spacing in metres (0.5)
  tension: number;         // 0 smoothest (may overshoot) .. 1 tight (no overshoot); 0.35
  sculpt?: TerrainSculpt;  // the brushes' height offsets (#246); absent: none
  import?: TerrainImport;  // where heights from a file must not come (#798); absent: anywhere but near what stays
}

/** Where `terrain import` and terrain.import put no heights (site.terrain.import, #798), besides the margin round what
 *  stays (controls made by hand, pads, pools, retaining walls, ramps). */
export interface TerrainImport {
  exclude: P2[][];         // outlines on the plan
  keep_clear: string[];    // garden features (site.features) by name or id: their area, or their line and width
}

/** What the sculpting brushes add to the surface the controls make (#246): a grid of height offsets, `cell`
 *  metres apart and anchored at the house's origin. Row j lies at y = j * cell; its values start at x = i * cell. */
export interface TerrainSculpt {
  cell: number;
  rows: { i: number; j: number; h: number[] }[];
}

/** The property outline and its setbacks (site.parcel, #253): a polygon with a default setback and per-edge overrides
 *  (edge i runs from point i to point i+1). Guides and checks only; nothing is built from it. */
export interface Parcel {
  outline: P2[];
  /** count_eaves: the roofs' overhang counts as part of the building for the setbacks (default: the walls only) */
  setbacks: { default: number; edges: Record<number, number>; count_eaves?: boolean };
  /** The outline as last imported (#385): reimport keeps vertices that now differ from it (hand edits). */
  imported?: P2[];
}

/** Survey registration (site.registration, #255): control points tying project-local coordinates to survey/world ones.
 *  Only inputs are stored; the transform is refitted on load (src/io/registration.ts). z_local = z_survey - datum. */
export interface SiteRegistration {
  units: 'm' | 'mm' | 'cm' | 'ft';   // units of the survey coordinates and heights
  crs?: string;                       // the coordinate system of the survey coordinates, `EPSG:3011`; absent: not known (#674)
  rigid?: boolean;                    // true: rotation and translation only, lengths as in the survey (with crs: as on the ground)
  datum: number;                      // metres subtracted from survey heights to get project z
  controls: { name?: string; local: P2; survey: P2; local_z?: number; survey_z?: number }[];
}

/** The building the home is in (site.within, #917), with its defaults filled in (within.ts): context, never part of the
 *  home. Its outline is in the home's metres; side i runs from corner i to i+1. */
export interface Within {
  name?: string;
  outline: P2[];
  floors: number;          // storeys above the ground
  on_floor: number;        // the storey of the home's lowest floor; 0 is the ground floor
  floor_height: number;    // floor to floor
  ground_height?: number;  // the ground floor's, when it differs
  plinth: number;          // the ground floor's level above the ground
  roof: { type: 'flat' | 'gable' | 'hip'; height: number; overhang: number };
  windows: { spacing: number; width: number; height: number; sill: number; sides: Record<number, boolean> } | false;   // sides: false where a side has none
  color: string;
  guessed: string[];       // the keys that are guesses
}

export interface Site {
  grade: number;           // the garden's level relative to z = 0 (with `within`: worked out from the storey the home is on)
  within?: Within;         // the building the home is in (site.within, #917)
  plot: Rect;
  footprint: Rect;         // the house's outer walls (lowest floor at or above ground)
  ground: string | false;
  roofs: Roof[];
  outdoor: Item[];
  features?: SiteFeature[];   // paths, roads, fences, hedges, lawns, paving ... (site.features)
  ramps?: Ramp[];          // driveway ramps with retaining walls (site.ramps, #122)
  plantings?: import('./plantings.ts').Planting[];   // brush-planted areas, grown at build time (site.plantings, #254)
  /** The height above the sea of z = 0 (site.datum, #765), for a house whose survey points do not give it. */
  datum?: number;
  registration?: SiteRegistration;   // survey control points (site.registration, #255)
  parcel?: Parcel;         // the property outline and setbacks (site.parcel, #253)
  limits?: import('./limits.ts').SiteLimit[];   // the owner's limits on what may be built (site.limits, #687)
  terrain?: Terrain;       // sloped ground (site.terrain, #151); absent: flat at grade
  /** Where the house is on the earth (site.geo, #406): lat/lon of `anchor`, the bearing of +y. Legacy
   *  site.latitude/longitude load as a geo with north 0 at the origin. */
  geo?: import('./geo.ts').SiteGeo;
  /** The growing zone, and the soil and wind as usual on the plot (site.climate, #1015). */
  climate?: import('./climate.ts').Climate;
  /** Neighbouring building footprints (site.context, #406): a GeoJSON file next to the house; context only. */
  context?: string;
  latitude?: number;       // = geo.lat, kept for the sun and the viewer
  longitude?: number;      // = geo.lon
  center?: P2;
  outdoor_center?: P2;
  lift?: number;
  /** where rain stops in the viewer, given by hand: {axis, ridge, half, eave, slope, low} (a gable). Else it is
   *  worked out from the main roof in `roofs`; needed when the roof is a model of its own. */
  rain?: Record<string, number | string>;
}

/** How the house meets sloping ground (#248, roadmap F3). Absent = slab: the floors stay where they are. */
export interface Foundation {
  type: 'slab' | 'stepped' | 'walkout' | 'piers' | 'raised';
  level?: number;                          // the lowest house floor's level (default: its z)
  axis?: 'x' | 'y';                        // stepped: the axis the steps run along (default x)
  steps?: { at: number; level: number }[]; // stepped: from `at` on the floor is `level` m from the base level
  spacing?: number;                        // piers: grid spacing, m
  crawl?: number;                          // piers, raised: least clear height under the floor, m
  sill?: number;                           // walkout: floor above the lowest ground under the footprint, m
  slab?: number;                           // slab thickness, m (default 0.15): drives the slab mesh and the concrete volume
  wall?: number;                           // perimeter foundation wall thickness, m (default 0.3)
}

export interface House {
  format: 1;
  name: string;
  language: string;        // 'en' | 'sv': names and element ids
  defaults: Defaults;
  site: Site;
  hiddenExport?: boolean;    // `hidden_export: true`: public exports may carry the hidden runs (#268)
  foundation?: Foundation;   // only when the file has one (#248)
  /** detached buildings' own, by name (`buildings: [{name, foundation}]`, #640); only the ones the file gives */
  buildingFoundations?: Record<string, Foundation>;
  materials: Record<string, import('../geom/materials.ts').MaterialSpec>;
  /** the house's own furniture models (`model: house:<id>`, #418); only the valid ones */
  models?: Record<string, import('./model-spec.ts').ModelSpec>;
  floors: Floor[];         // bottom up (without the roof level)
  roofLevel?: RoofLevel;   // the roof level (#368): when the file has one, or roofs the old way (site.roofs)
  views?: import('../viewer/contract.ts').SavedView[];   // saved views, project scope (#258); only when the file has any
  paths?: import('./views.ts').WalkPath[];               // walkthroughs over them (#258)
  sections?: import('./sections.ts').SectionCut[];       // section cuts (A8, #221); only when the file has any
  sheets?: import('./sheets.ts').SheetSpec[];           // drawing sheets (B7, #230); only when the file has any
  ha_sensors?: import('./spatial-sensors.ts').SensorDef[];   // user-defined spatial aggregate sensors (O5, #320); absent: none
  ha_entities?: import('./derived-entities.ts').HaEntitiesSpec;   // opt-in model-derived HA entities (K8, #285); absent: none
  heat?: import('./heat-spec.ts').HeatSettings;   // the heat-loss estimate's settings (#591); only when the file has `heat:`
  radio?: import('./radio-spec.ts').RadioSettings;   // the radio coverage estimate's settings (#589); only when the file has `radio:`
  installs?: import('./installs.ts').InstallRecord[];   // installation histories (#319); only when the file has any
  rules?: import('./rules.ts').RuleSettings;   // the design rules the house changed (`inspect.rules`, #827); only when it has any
  /** parts of the house (`house_parts`, #843) with their members' places; only when it has any. builtOnly() leaves the planned ones out, and what the built ones replace (#935) */
  parts?: import('./house-parts.ts').ResolvedPart[];
  grid?: Record<string, unknown> | null;     // pass-through: the fuse box (HA)
  energy?: import('./energy-model.ts').EnergySettings;   // which entities are the grid, the panels and the batteries (#959); only when the file has any
  people?: import('./whereabouts.ts').Followed[];   // who is followed to a room, and the sensor that says which (#967); only when the file has any
  circuits?: Circuit[];                      // the fuse box's circuits (B9, #232); only when the file has any
  car?: Record<string, unknown> | null;      // pass-through
  extra?: Record<string, unknown> | null;    // pass-through card data (old `twin:`)
  openingStyles?: Record<string, import('../geom/opening-styles.ts').OpeningStyle>;   // the house's own door and window styles, resolved (#357); only when it has any
}
