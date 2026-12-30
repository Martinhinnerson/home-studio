// CONTRACT: HouseViewer v1, the interface between the house renderer and its two hosts (the Home
// Assistant card in ha-home-studio and Home Studio's Render view). Types plus checkPair(), which tells
// whether a house.glb and a twin.json belong together. No three.js and no DOM types here: hosts and
// tests import this file anywhere. See docs/viewer-contract.md for the rules.

import type { EnergyPicture } from '../core/energy-picture.ts';
import type { RobotDoubt, RobotTrack } from '../core/robot-track.ts';

/** The contract's major version. A host refuses a viewer whose apiVersion differs. */
export const VIEWER_API = 1 as const;

// ------------------------------------------------------------------------------------------------
// the model

/** What `build` looks like in twin.json and in house.glb's `asset.extras.build`. */
export interface BuildStamp { id: string; at?: string }

/** The model to show: house.glb by URL; the twin by URL or already loaded. */
export interface ModelSource {
  glbUrl: string;
  twinUrl?: string;
  twin?: Twin;
  /** The build id the host expects (Studio: the draft it built). Absent: the pair only has to agree. */
  buildId?: string;
}

/** twin.json, as far as the contract reads it (the renderer reads the rest). */
export interface Twin {
  name?: string;
  build?: BuildStamp;
  floors: Record<string, unknown>;
  elements?: { id: string }[];
  example?: boolean;
  [key: string]: unknown;
}

// ------------------------------------------------------------------------------------------------
// states: Home Assistant's state object shape

export interface EntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;           // ISO time
  last_updated?: string;
}

export type StateMap = Readonly<Record<string, EntityState>>;

/** offline: no states at all (plain model). simulated: made-up states, never HA. live: HA, current.
 *  stale: HA, but no update within the source's limit. disconnected: HA lost; the last states are kept
 *  and shown as such, actions stop. A source never switches from live to simulated by itself. */
export type SourceStatus = 'offline' | 'simulated' | 'live' | 'stale' | 'disconnected';

export interface StateEvent {
  /** Entities that changed (whole new state objects). Empty when only the status changed. */
  changed: StateMap;
  /** Entities that disappeared. */
  removed: string[];
  status: SourceStatus;
}

/** Areas, entity and device registry rows the renderer reads (a room's area temperature sensor,
 *  a battery's device). Same shapes as hass.areas / hass.entities / hass.devices. */
export interface Registry {
  areas?: Record<string, { area_id: string; name?: string; temperature_entity_id?: string | null; humidity_entity_id?: string | null }>;
  entities?: Record<string, { entity_id: string; area_id?: string | null; device_id?: string | null }>;
  devices?: Record<string, { id: string; area_id?: string | null; name?: string | null }>;
}

export interface StateSource {
  readonly status: SourceStatus;
  /** Every state now (a copy or a frozen map; the viewer never writes to it). */
  snapshot(): StateMap;
  /** cb runs on every change and every status change; the returned function unsubscribes. */
  subscribe(cb: (e: StateEvent) => void): () => void;
  registry?(): Registry;
  /** What was recorded of these entities, oldest first, with the attributes that say a place (1.20, #950). The viewer asks
   *  at most once for each source: for the robots of the house, to draw where they have driven the last hours. Absent, or
   *  a refusal: their lines start when the view opens. */
  /** The newest answers of the services that only answer (1.20, #952: a mower's own map and way), by `<service>@<entity>`.
   *  A new one is told as a change through subscribe. Which to ask, and how seldom: core/response-services.ts. */
  answers?(): Readonly<Record<string, { at: string; response?: unknown } | undefined>>;
  history?(entities: string[], start: Date, end: Date): Promise<Record<string, { state: string; at: string; attributes?: Record<string, unknown> }[]>>;
}

// ------------------------------------------------------------------------------------------------
// actions

/** One kind of call the host allows: a service in a domain, for these entities (absent: any entity
 *  the house binds). The viewer offers only what is listed: a tap on a lamp toggles it only if
 *  {domain: 'light', service: 'toggle'} is allowed for it. */
export interface ActionSpec {
  domain: string; service: string; entities?: string[];
  /** what its data may hold besides entity_id (1.20, #965: brightness, rgb_color, color_temp_kelvin, effect, transition); absent: not said */
  data?: string[];
}

export interface Action { domain: string; service: string; data: { entity_id: string; [k: string]: unknown } }

/** done: the host made the call. denied: not allowed (not listed, view-only, controls off, disconnected).
 *  timeout: sent, no answer in time; never retried by the viewer or the host.
 *  dry-run: blocked by the viewer's dry run (1.7, #407); nothing was sent and no state was faked. */
export type ActionResult = 'done' | 'denied' | 'timeout' | 'dry-run';

export interface ActionAdapter {
  readonly allowed: readonly ActionSpec[];
  perform(action: Action): Promise<ActionResult>;
}

/** Does `allowed` admit this action? (A host's perform() still has the last word.) */
export function actionAllowed(allowed: readonly ActionSpec[], a: Pick<Action, 'domain' | 'service' | 'data'>): boolean {
  return allowed.some((s) => s.domain === a.domain && s.service === a.service && (!s.entities || s.entities.includes(a.data.entity_id))
    && (!s.data || Object.keys(a.data).every((k) => k === 'entity_id' || s.data!.includes(k))));
}

// ------------------------------------------------------------------------------------------------
// the house register (HA: websocket home_studio/get, /set, /subscribe; stand-alone: serve_house.py's api)

/** Per-element data people entered in the viewer: sizes (mm), properties, links, notes, zones. */
export interface RegisterData { zones: unknown[]; items: Record<string, Record<string, unknown>> }

/** Read always; `set` only where the host lets people write (HA: an administrator). Without `set` the
 *  register is read-only. Studio bakes the register into the build instead and may leave it out. */
export interface RegisterAdapter {
  get(): RegisterData;
  subscribe(cb: () => void): () => void;
  set?(elementId: string, item: Record<string, unknown> | null): Promise<ActionResult>;
}

// ------------------------------------------------------------------------------------------------
// host requests: things only the host can do (HA's dialogs and navigation, Studio's inspector)

export type HostRequest =
  | { type: 'more-info'; entityId: string }        // HA: hass-more-info; Studio: its entity panel
  | { type: 'navigate'; path: string }             // HA: pushState + location-changed; Studio: ignore or open
  | { type: 'element'; elementId: string };        // a door, window or floor was opened (info panel)

// ------------------------------------------------------------------------------------------------
// camera, events, errors

/** Metres, house coordinates (x east, y north, z up), like the house file. */
export interface CameraState {
  floor: string;                   // a twin floor key, 'outdoor' or 'all'
  target: [number, number, number];
  distance: number;
  azimuth: number;                 // degrees clockwise from north, where the camera looks from
  polar: number;                   // degrees from straight down (0) to level (90)
  mode?: 'perspective' | 'plan';
}

/** A saved view (#258, G3): where the camera is and what is shown. House coordinates, metres and degrees. (1.5) */
export interface ViewCamera {
  position: [number, number, number];
  target: [number, number, number];
  /** Vertical field of view on a landscape screen, degrees; absent: the viewer's own. Shown since 1.16 (#832), until
   *  another view, floor or lens is chosen; a narrow screen widens it as it widens the normal one. */
  fov?: number;
  /** Orthographic (plan) view: the visible height in metres; absent: perspective. Stored and interpolated, not applied by 1.5. */
  ortho?: number;
}
export interface SavedView {
  id: string;
  name?: string;
  camera: ViewCamera;
  /** A twin floor key, 'outdoor' or 'all'; absent: leave the floor as it is. */
  floor?: string;
  /** true: walls near the camera are cut away; false: whole walls; absent: leave as it is. */
  cutaway?: boolean;
  /** Exactly these layers on; absent: leave as they are. */
  layers?: TwinLayer[];
  /** How the building the home is in is shown; absent: leave as it is. (1.19, #924) */
  building?: BuildingMode;
  /** Seconds the editor's tour takes to fly here (0: cut) and pauses here (#404). The viewer ignores both. */
  travel?: number;
  hold?: number;
}
/** A view reached `at` seconds into a walkthrough. */
export interface Waypoint { at: number; view: SavedView }

export type ViewerErrorCode =
  | 'load'          // house.glb or twin.json could not be fetched or parsed
  | 'pair'          // checkPair refused them
  | 'webgl'         // no WebGL
  | 'api'           // a host asked for another VIEWER_API
  | 'disposed'      // used after dispose()
  | 'internal';

/** Why a model did not load (1.14, #664): no connection (network), an HTTP status (http), a file that is no house model
 *  (file) or a pair from two builds (pair: a publish may be switching them). `file` names the one at fault. */
export interface LoadDetail { reason: 'network' | 'http' | 'file' | 'pair'; status?: number; file?: 'house.glb' | 'twin.json' }

export class ViewerError extends Error {
  constructor(readonly code: ViewerErrorCode, message: string, readonly detail?: LoadDetail) { super(message); this.name = 'ViewerError'; }
}

export interface ViewerEvents {
  ready: { buildId: string | null; floors: string[] };
  /** `problem`: a mark of the problems layer was tapped (1.13); the viewer itself says what is wrong, so a host that
   *  would open something of its own over the view can leave it. */
  select: { entityId: string | null; elementId: string | null; floor: string | null; problem?: boolean;
    /** A camera was tapped whose box the viewer itself opens (1.20): a host opens none of its own. */
    camera?: boolean };
  camera: CameraState;
  request: HostRequest;
  /** `detail` (1.14) for 'load' and 'pair': why. A failed reload() emits it too, while the house shown stays. */
  error: { code: ViewerErrorCode; message: string; detail?: LoadDetail };
  /** An action the viewer sent (a tap): 'pending' when sent, then its result. Not allowed: 'denied' only. (1.1) */
  action: { action: Action; result: 'pending' | ActionResult };
  /** The layers on now, after setLayers() or the host's own menu changed them. (1.4) */
  layers: { layers: TwinLayer[] };
  /** The robots that are not shown where they drive because their map is in doubt, at the start and each time
   *  that changes (1.20, #957). */
  robots: { doubts: { id: string; name?: string; doubt: RobotDoubt }[] };
  /** Dry run switched on or off, or at start. `pinned`: the switch must be disabled. (1.7) */
  dryrun: { on: boolean; pinned: boolean };
  /** The rendering profile changed by itself: a GPU without what it needs, or first frames over budget (1.9, #272). */
  profile: ProfileInfo;
}

/** Rendering profiles (1.9, #272; src/viewer/profiles.ts): draft (fast, reproducible), studio (the everyday look,
 *  the old quality 'high'), presentation (stills). */
export type RenderProfileName = 'draft' | 'studio' | 'presentation';
/** The profile in use, what the host asked for, why they differ (null: as asked), time to first frame (ms from
 *  mount until it is drawn) and the first frames' average gap (ms; only measured while the step-down watch is on). */
export interface ProfileInfo { profile: RenderProfileName; requested: RenderProfileName; reason: string | null;
  firstFrameMs: number | null; firstFramesMs: number | null }

// ------------------------------------------------------------------------------------------------
// mount and the viewer

/** The building round the home (1.18, #917): whole, see-through, without what is above the home, or not at all. A floor's
 *  own view ends under that floor in every mode, with a flat area for what lies beside the home. */
export type BuildingMode = 'whole' | 'through' | 'cut' | 'off';

/** Renderer features a host may turn off (all default on, as the card's config does). Dashboard UI
 *  (tabs, room sheet, alarm, kiosk, editor) is never a viewer feature: it lives in the host. */
export interface ViewerFeatures {
  weather?: boolean; sky?: boolean; seasons?: boolean; surroundings?: boolean; traffic?: boolean;
  /** The neighbours from twin.json site.context (1.8, #406; default on when the twin has them): plain massing that fades
   *  out with distance from the plot (1.15, #691). false starts them hidden; setNeighbours() switches them. */
  neighbours?: boolean;
  /** How the building an apartment is in is shown at start (1.18, twin.json site.within, #917); absent: 'whole'. */
  building?: BuildingMode;
  shadows?: boolean; ao?: boolean; cutaway?: boolean; labels?: boolean; power?: boolean; temperatures?: boolean;
  /** Opt-in decorations (the twin shows only what is real unless the owner asks). */
  decorations?: { advent_stars?: boolean; advent_candles?: boolean; wreath?: boolean; eave_lights?: boolean | string };
}

/** A switchable digital twin layer (1.4, #242): lighting (lamps glow as they are), temperature (each room's own
 *  sensor, with unit and time; rooms without one show nothing), availability (unavailable, unknown and stale
 *  devices marked) and problems (1.13, #395: a mark at each device that is unavailable, silent or low on battery,
 *  those with one shared cause grouped), energy (1.20, #960: the power flow; see setEnergy), robots (1.20, #949: where
 *  mowers and vacuums are, have been and will go; listed only for a house that has one), network (1.20, #968:
 *  which device talks through which, from the map the host gave with setNetwork; not listed without one), people (1.20,
 *  #967: dots where a radar sees somebody and a badge in the room somebody is in; listed only for a house with such
 *  sensors, off at the start for a guest), and four that only show and are listed only for a house that has such things
 *  (1.20, #970): air_quality (rooms coloured by their own CO₂, PM2.5, VOC and humidity sensors), security (doors,
 *  windows, locks and the alarm), water (leaks, taps, valves and flow) and occupancy (rooms where a sensor sees somebody
 *  now). Several can be on at once, but only one of temperature, energy, air_quality and occupancy: the one asked for
 *  last is on. */
export type TwinLayer = 'lighting' | 'temperature' | 'availability' | 'problems' | 'energy' | 'robots' | 'network' | 'people' | 'air_quality' | 'security' | 'water' | 'occupancy';
/** A radio device where it stands (1.20, #968). `at`: x, y in the floor's own metres, z as the floors' levels are. */
export interface NetworkNode { id: string; name: string; role: 'coordinator' | 'router' | 'end_device'; floor: string; at: readonly [number, number, number]; /** its way in is poor */ weak?: boolean }
/** `from` talks through `to`. */
export interface NetworkLink { from: string; to: string; quality: 'good' | 'fair' | 'poor' }
/** What the network layer draws. Only the host has it: it is in no published file. How old it is, is the host's to say. */
export interface NetworkMap { nodes: readonly NetworkNode[]; links: readonly NetworkLink[] }
/** How the house is drawn (#259, G4). 'material' is as built. (1.6) */
export type ViewerStyle = 'material' | 'white' | 'clay' | 'xray' | 'exploded';

/** A simulated season (1.10, #326): a season (its default day this year, at noon), a date, or both. */
export interface SeasonSpec { season?: 'spring' | 'summer' | 'autumn' | 'winter'; date?: string | number | Date; badge?: boolean }
/** What a simulated season shows (1.10): always `simulated: true`; `label` is the picture's label. */
export interface SeasonInfo {
  simulated: true; season: 'spring' | 'summer' | 'autumn' | 'winter'; date: string; label: string;
  place: { latitude: number; longitude: number };
  autumn: number; winter: number; bare: number; snow: number; frost: number; temperature: number;
  sun: { elevation: number; azimuth: number }; lightsOn: boolean; grown: number;
}

/** How the walls of a floor view stand (1.16, #831). Whole at the whole house and at eye height whatever is chosen. */
export interface WallChoice {
  /** Full height (default), or cut off at 1.25 m. */
  whole?: boolean;
  /** Whole walls between the camera and what it looks at are lowered to the cut (default as features.cutaway). */
  lower?: boolean;
  /** Whole walls carry the roof's gable walls and windows, and things standing on the ceiling show (default, as the
   *  card always did). false: they go with the roof, so a floor ends at the top of its walls, as in Home Studio's 3D view. */
  gables?: boolean;
}
/** The camera's angle (1.16, #832), degrees up and down on a landscape screen, 10 to 100. */
export interface LensChoice {
  /** Looking at the house: null or absent is the normal lens, 25. The camera moves so that the house keeps its size. */
  orbit?: number | null;
  /** At eye height: null or absent is 72. */
  walk?: number | null;
}

/** Where a camera's still comes from (1.20, #969). The viewer asks only while that camera's box is open, on live states:
 *  at once, then every 10 s. The host makes the one request, checks that it may, and keeps nothing. null: no picture. */
export interface CameraPictures { still(entityId: string, signal: AbortSignal): Promise<Blob | null> }

export interface MountOptions {
  model: ModelSource;
  /** Stills for the box a tap on a camera opens (1.20). Absent: no pictures, no box, and a tap asks the host for `more-info`. */
  pictures?: CameraPictures;
  /** The walls at start (1.16); absent: whole, lowered in front of the camera, with the gables. */
  walls?: WallChoice;
  /** The lens at start (1.16); absent: the normal one. */
  lens?: LensChoice;
  /** An element of the host's own for the problems layer's box (1.13), for a host whose view has no free corner (Studio's
   *  Render puts it in its panel). Absent: the box lies over the view, bottom left. The marks stay on the view. */
  problemsBox?: HTMLElementLike;
  /** What the `energy` layer shows at start (1.20, #960); see setEnergy(). */
  energy?: EnergyPicture;
  /** An element of the host's own for the energy layer's list (1.20). Absent: the card's own, or none. */
  energyBox?: HTMLElementLike;
  /** An element of the host's own for the legend of the layers of 1.20 (#970). Absent: a box over the view, bottom right. */
  liveBox?: HTMLElementLike;
  /** Metres from the plot's edge at which the neighbours have faded out (1.15, #691; default 150, 20..1000). */
  neighbourFade?: number;
  /** Metres from the plot's edge to which the land, the streets, the map and the neighbours all reach (1.17, #894;
   *  20..1000). Absent: each its usual distance. `map.radius` and `neighbourFade`, when given, win for theirs. */
  around?: number;
  /** The layers on at start (1.4); absent: ['lighting', 'robots', 'people'] (no people for a guest) plus whatever the host remembered. Unknown ids are ignored. */
  layers?: readonly TwinLayer[];
  states?: StateSource;            // absent: 'offline'
  actions?: ActionAdapter;         // absent: no actions at all, every tap only selects
  register?: RegisterAdapter;      // absent: only the model's own data
  camera?: Partial<CameraState>;
  features?: ViewerFeatures;
  quality?: 'auto' | 'low' | 'high';
  /** Rendering profile (1.9, #272); wins over `quality` (whose low/high are aliases of draft/studio). A GPU that lacks
   *  what it needs steps down at start; absent with quality auto, slow first frames step down too. */
  profile?: RenderProfileName;
  /** Step down one profile when the first frames are over the profile's budget (default: only with quality auto). */
  profileFallback?: boolean;
  /** Where and when: HA's config.latitude/longitude/time_zone; Studio: the house file's site. */
  place?: { latitude?: number; longitude?: number; timeZone?: string };
  /** BCP 47 language for the viewer's few words (labels); default the document's. */
  language?: string;
  /** A clock for simulated time (replay, the simulation's slider); default real time. */
  now?: () => Date;
  /** Strict pair check: a model without build ids is refused (Studio). The card is lenient. */
  strict?: boolean;
  /** The viewer's own pill for a stale or disconnected source: false hides it (the host shows the status),
   *  `top` moves it below the host's bars (px, default 10). (1.1) */
  statusBadge?: boolean | { top?: number };
  /** Dry run (1.7, #407): true pins it on (and the switch off); `?dry_run=1` in the page URL does the same. Else this
   *  browser's stored choice (key `home-studio-dry-run`). While on, every device command is blocked and answers 'dry-run'. */
  dryRun?: boolean;
  /** A map under the house (1.8, #406): raster tiles from `tiles`, a URL template with {z}/{x}/{y} (and {s}); placed by
   *  twin.json site.geo, out to `radius` metres (default 150). `tiles` may be relative to the page, such as a proxy of its own server (#692). Absent: no map, and nothing is fetched. Privacy: the tile
   *  provider sees which area is shown (and the viewer's address). `attribution` is shown in a corner (default for
   *  openstreetmap.org: "© OpenStreetMap contributors"). */
  map?: { tiles: string; radius?: number; zoom?: number; opacity?: number; attribution?: string };
  /** A simulated season at start (1.10, #326); absent: off (the default look). See HouseViewer.setSeason. */
  season?: SeasonSpec;
}

export interface HouseViewer {
  readonly apiVersion: typeof VIEWER_API;
  /** Resolves when the model is shown; rejects with a ViewerError ('load', 'pair', 'webgl'). After reload(): that load's. */
  readonly ready: Promise<void>;
  /** Show another model, or the same URLs again (1.14, #663): a new version was published, or a failed load is retried.
   *  The new pair is fetched and checked first; if that fails the promise rejects (ViewerError 'load' or 'pair', with
   *  its detail) and the house on show stays as it was. Then the scene is rebuilt in place, keeping the camera, the
   *  floor (when the new house has it), layers, style, simulated season, dry run, state source, actions and every
   *  listener; 'ready' fires again. `model` is merged over the current one (give twinUrl to drop a twin object).
   *  `version` replaces the cache-buster of both URLs, so no cache serves the old pair. `beforeSwap` runs after the
   *  new pair loaded and right before the old scene goes, for a host to close panels that hold on to it. */
  reload?(model?: Partial<ModelSource>, opts?: { version?: string; beforeSwap?: () => void }): Promise<void>;
  getCamera(): CameraState;
  setCamera(c: Partial<CameraState>, opts?: { animate?: boolean }): void;
  setFloor(floor: string): void;
  /** Swap the state source (house switch, Simulated <-> Live): the old one is unsubscribed first. */
  setStates(src: StateSource | null): void;
  setActions(a: ActionAdapter | null): void;
  /** Switch the twin layers: exactly these are on afterwards (unknown ids ignored). Temperature turns the power
   *  overlay off, as the card's menu does. Optional so older viewers and stand-ins still fit. (1.4) */
  setLayers?(layers: readonly TwinLayer[]): void;
  /** What the home makes, stores, buys, sells and uses now, and the price of electricity (1.20, #960, #963): plain
   *  numbers, made by energyPicture() of core/energy-picture.ts. Give it again when something changes. null, or never
   *  called: the energy layer is the plain power flow of twin.json's `grid` and `power`. */
  setEnergy?(energy: EnergyPicture | null): void;
  /** The layers on now, in menu order. (1.4) */
  getLayers?(): TwinLayer[];
  /** Of the layers that depend on what the house has (#970), those it has something for: the others need no button. (1.20) */
  layersHere?(): TwinLayer[];
  /** Where the host says the robots are (1.20, #949): shown in place of what the viewer finds in the states for the same
   *  id; null: only those. The list is read at once and may be made anew each time: only what changed is drawn again. */
  setRobotTracks?(tracks: readonly RobotTrack[] | null): void;
  /** The radio map the network layer draws; null: none, and the layer is not listed. Kept over reload(). (1.20, #968) */
  setNetwork?(map: NetworkMap | null): void;
  /** Show or hide the neighbours' houses (twin.json site.context) at once, without a new scene. (1.15, #691) */
  setNeighbours?(on: boolean): void;
  /** Whether the neighbours are switched on, and whether the twin has any to show. (1.15) */
  getNeighbours?(): { on: boolean; available: boolean };
  /** Show the building the home is in another way, at once, without a new scene. (1.18, #917) */
  setBuilding?(mode: BuildingMode): void;
  /** How it is shown, and whether the twin has one. (1.18) */
  getBuilding?(): { mode: BuildingMode; available: boolean };
  /** Change how the walls stand; what is left out stays. Not remembered by the viewer: that is the host's. (1.16, #831) */
  setWalls?(walls: WallChoice): void;
  /** The walls now. (1.16) */
  getWalls?(): Required<WallChoice>;
  /** Change the lens; what is left out stays, null is the normal one. Not remembered by the viewer. (1.16, #832) */
  setLens?(lens: LensChoice): void;
  /** The lens chosen: only what differs from the normal one. (1.16) */
  getLens?(): LensChoice;
  /** Camera, floor, cutaway, layers and, when the twin has one, the building round the home now, as a saved view (id 'current'). (1.5) */
  getView?(): SavedView;
  /** Show a saved view. transition (ms, default 0) eases the camera there; 0, or the user's reduced-motion setting,
   *  jumps. Floor, cutaway, layers and building switch at once. Resolves when the camera is there (or the move was replaced). (1.5) */
  setView?(view: SavedView, opts?: { transition?: number; reducedMotion?: boolean }): Promise<void>;
  /** Fly through the waypoints, each reached at its `at` seconds. Resolves at the end or when stopped. (1.5) */
  playPath?(waypoints: readonly Waypoint[], opts?: { reducedMotion?: boolean }): Promise<void>;
  /** Stop a running setView or playPath where it is. (1.5) */
  stopPath?(): void;
  /** Draw the house in a style: white model, clay, transparent structure, exploded floors, or `material` (as built).
   *  Never changes the model's own materials; switching back restores them exactly. Unknown names are ignored.
   *  Exploded floors ease apart (jump with reducedMotion, default the user's setting). (1.6) */
  setStyle?(style: ViewerStyle, opts?: { reducedMotion?: boolean }): void;
  /** The style now. (1.6) */
  getStyle?(): ViewerStyle;
  /** Dry run now (1.7, #407). setDryRun is ignored while pinned (option or `?dry_run=1`). Stored per browser. */
  getDryRun?(): { on: boolean; pinned: boolean };
  setDryRun?(on: boolean): void;
  /** The rendering profile in use and why (1.9, #272). Change it by mounting again with `profile`. */
  getProfile?(): ProfileInfo;
  /** Show a simulated season (1.10, #326): deciduous foliage (autumn tints, bare in winter), snow and frost on the
   *  ground and roofs (a layer on the materials, never new objects), plants with a `planted` date grown to that date,
   *  exterior lights on after sunset and the sun at that date and time at the house's place. While on, no observed
   *  state is shown (the weather entity's included) and the picture is labelled "Simulated: … — not observed weather"
   *  (unless `badge: false`). null turns it off and restores the live view. The camera is never touched. */
  setSeason?(spec: SeasonSpec | null): void;
  /** The simulated season shown, or null (1.10). */
  getSeason?(): SeasonInfo | null;
  on<K extends keyof ViewerEvents>(type: K, cb: (e: ViewerEvents[K]) => void): () => void;
  /** Ask for a frame (after the host changed something the viewer cannot see). */
  invalidate(): void;
  /** Releases GPU resources, observers, timers and subscriptions; removes the canvas. Idempotent. */
  dispose(): void;
}

/** What the viewer module exports. */
export interface ViewerModule {
  readonly apiVersion: typeof VIEWER_API;
  readonly version: string;        // the package's semver, e.g. "1.0.0"
  mount(el: HTMLElementLike, opts: MountOptions): HouseViewer;
}

/** The element the viewer draws into (an HTMLElement; kept structural so this file needs no DOM lib). */
export interface HTMLElementLike { appendChild(child: unknown): unknown; clientWidth: number; clientHeight: number }

// ------------------------------------------------------------------------------------------------
// the pair check

/** house.glb's JSON chunk, as far as the check reads it (three's gltf.parser.json is one). */
export interface GlbJson {
  asset?: { version?: string; generator?: string; extras?: { build?: Partial<BuildStamp> } & Record<string, unknown> };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; extras?: Record<string, unknown>; children?: number[] }[];
}

export type PairStatus = 'match' | 'legacy';

export interface PairCheck {
  ok: boolean;
  /** match: both carry the same build id. legacy: neither or only the twin has one (older builds). */
  status?: PairStatus;
  buildId: string | null;
  error?: string;                  // a sentence for people, when !ok
  warnings: string[];
}

const short = (s: string | undefined | null) => (s ? `"${s}"` : 'none');

/** Do this house.glb and twin.json belong together? The build ids decide when both have one; the
 *  floors (every twin floor has a floor root in the model and back) and the elements (every
 *  element the model names is in the twin) are checked always, so an old pair from two houses fails too. */
export function checkPair(glb: GlbJson, twin: Twin, opts: { expect?: string; strict?: boolean } = {}): PairCheck {
  const warnings: string[] = [];
  const fail = (error: string): PairCheck => ({ ok: false, buildId: null, error, warnings });
  if (!twin || typeof twin !== 'object' || !twin.floors || typeof twin.floors !== 'object') return fail('twin.json has no floors: it is not a house twin.');
  if (!glb || !Array.isArray(glb.nodes)) return fail('house.glb has no nodes: it is not a house model.');

  const g = glb.asset?.extras?.build, gid = typeof g?.id === 'string' ? g.id : null;
  const t = twin.build, tid = typeof t?.id === 'string' ? t.id : null;
  let status: PairStatus = 'match';
  if (gid && tid) {
    if (gid !== tid) return fail(`house.glb (build ${short(gid)}) and twin.json (build ${short(tid)}) come from different builds; publish them together.`);
    if (g?.at && t?.at && g.at !== t.at) warnings.push(`Same house, built at different times (model ${g.at}, twin ${t.at}).`);
  } else if (gid && !tid) {
    return fail(`house.glb has build ${short(gid)} but twin.json has none; publish them together.`);
  } else {
    if (opts.strict) return fail(`house.glb carries no build id (built before ids were written); rebuild it.`);
    status = 'legacy';
    warnings.push('house.glb carries no build id; the pair is only checked by its floors and elements.');
  }
  const id = gid ?? tid;
  if (opts.expect && id !== opts.expect) return fail(`Expected build ${short(opts.expect)} but the model is ${short(id)}: it is stale.`);

  // floors: the roots of the scene with extras.floor
  const sc = glb.scenes?.[glb.scene ?? 0];
  const roots = (sc?.nodes ?? []).map((i) => glb.nodes![i]).filter(Boolean);
  const glbFloors = new Set(roots.map((n) => n.extras?.floor).filter((f): f is string => typeof f === 'string'));
  const twinFloors = new Set(Object.keys(twin.floors));
  const onlyTwin = [...twinFloors].filter((f) => !glbFloors.has(f)), onlyGlb = [...glbFloors].filter((f) => !twinFloors.has(f));
  if (onlyTwin.length || onlyGlb.length) {
    return fail(`house.glb and twin.json describe different floors (model: ${[...glbFloors].join(', ') || 'none'}; twin: ${[...twinFloors].join(', ') || 'none'}).`);
  }
  // elements the model names must be in the twin
  if (Array.isArray(twin.elements)) {
    const known = new Set(twin.elements.map((e) => e.id));
    const missing = new Set<string>();
    for (const n of glb.nodes) { const e = n.extras?.element; if (typeof e === 'string' && !known.has(e)) missing.add(e); }
    if (missing.size) {
      const list = [...missing].slice(0, 3).join(', ') + (missing.size > 3 ? ` and ${missing.size - 3} more` : '');
      return fail(`house.glb has doors or windows twin.json does not know (${list}); they are not a pair.`);
    }
  }
  return { ok: true, status, buildId: id, warnings };
}

/** The JSON chunk of a .glb (no three.js). Throws on anything that is not a glTF binary. */
export function glbJson(bytes: Uint8Array): GlbJson {
  if (bytes.byteLength < 20) throw new ViewerError('load', 'house.glb is too short to be a glTF binary.');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new ViewerError('load', 'house.glb is not a glTF binary (no "glTF" magic).');
  const len = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== 0x4e4f534a || 20 + len > bytes.byteLength) throw new ViewerError('load', 'house.glb has no JSON chunk.');
  return JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + len))) as GlbJson;
}
