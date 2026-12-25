// @ts-nocheck — the card's renderer, ported from ha-house3d's house-3d-card.js (95213fb) by moving its scene
// methods here unchanged (#78). Typed edges are in index.ts and host.ts; this file stays the card's code so
// the look and behaviour stay exactly the card's. Names the host owns (its DOM, panels, config: HOST_NAMES in
// host-names.ts) read and write through to the host; see docs/viewer-contract.md section 6.
//
// Live 3D house card for Home Assistant (type: custom:house-3d-card).
//
// Shows the house model made by the builder (house.glb and twin.json) and keeps
// it in step with Home Assistant: lamps follow on/off, brightness and colour,
// doors swing with their contact sensors, a room's floor glows while its motion
// sensor is on, leak sensors show a puddle, rooms get temperature labels, the
// TV glows while playing, speakers send out rings of sound, machines show a status light while
// running, the radiator glows while heating, the car (with battery, lock and
// charging) stands on the driveway while it is home and the charging cable
// glows while it charges, the garage door opens, the sun follows sun.sun, and
// tapping a lamp toggles it (hold for details; tap anything else for details). Doors, windows and
// floors open an information panel (house-3d-info.js): sizes from the model, plus properties, links,
// notes and floor build-ups from the house register, shared with the stand-alone viewer (index.html).
// A long press on a floor shows that room on its own (room mode).
// Also: the record player spins while it plays, the garden tap sprays while the hose
// valve is open, the robot mower drives its zone while it mows, the heat pump's pipes
// glow and its label says what it does, devices with a low battery get a marker, and
// the ⚡ button shows how power flows from the main fuse box to the big consumers (in
// whichever view is open).
//
// Config:
//   model:   URL of house.glb        (default /house3d_house/house.glb with the integration, else /local/house3d/house.glb)
//   twin:    URL of twin.json        (default /house3d_house/twin.json with the integration, else /local/house3d/twin.json)
//   language: UI language (default: Home Assistant's; see i18n.js)
//   floor:   a floor's key from twin.json (basement, ground, upper ...) | outdoor | all
//            (view when the card opens; default the floor at garden level)
//   start:   per device type, e.g. {phone: ground, tablet: outdoor, desktop: all} (also `saved`); see house-3d-view.js
//   quality: auto | low | high       (low: no shadows, one light per lamp, 1x resolution; for slow
//                                     tablets. auto: high on iPhone/iPad and Apple GPUs, low on
//                                     Android and old GPUs, and it steps down by itself if the frame
//                                     rate drops while moving; a device found slow is remembered in
//                                     its browser storage, key house3d-quality). ⚙ → Graphics shows
//                                     what is rendered (pixels, shadows, AO, GPU) and lets the viewer
//                                     pick quality and resolution for that browser (key house3d-graphics)
//   profile: draft | studio | presentation  (rendering profiles, src/viewer/profiles.ts and docs/rendering-profiles.md;
//            wins over quality, whose low and high are draft and studio)
//   ao:      false turns off ambient occlusion (soft contact shadows in corners and under
//            furniture; on in high quality, and the first thing dropped on a slow device; off on a
//            poster unless ao: true)
//   height:  CSS height of the card  (default calc(100dvh - 190px))
//   persons: person entities shown as badges (default: every person.* entity; [] for none)
//   weather: weather entity whose current weather the scene shows (default: the first one,
//            preferring weather.forecast_home; false turns it off): sky colour, stars and moon, clouds, rain,
//            snow, fog and lightning, rain and snow leaning with the wind, and a weather chip
//   seasons: false keeps the trees green all year (default: autumn colours and a winter tone by the date)
//   surroundings: false ends the world at the plot's edge (default: the ground and the street go on and fade out)
//     (the street gets lamp posts on its far side that light up after dark)
//   traffic: false: no cars driving by on that street now and then (by day and with their lights at night)
//   fireworks: false: no fireworks behind the house round midnight on New Year's Eve
//   advent_stars: true: glowing paper stars in the windows from Advent to 13 January (default off: the model
//            shows only what the house has; so are advent_candles, wreath and eave_lights)
//   sleigh: false: no sleigh and reindeer flying over the garden on the evening of 24 December
//   eave_lights: true: Christmas lights along the eaves after dark from Advent to 6 January; an entity id: shown
//            after dark whenever that light or switch is on, whatever the date
//   advent_candles: true: Advent candle bridges on the base floor's window sills, Advent to 13 January
//   lightning: false: thunderstorms flash without a visible bolt
//   now_playing: false: no tag with the song over a playing speaker (default: shown)
//   meteors: false: no shooting stars (default: about one a minute on dark clear nights, six on the Quadrantids',
//            Perseids' and Geminids' peak nights)
//   wreath: true: a Christmas wreath on the front door from Advent to 6 January
//   compass: false: no compass under the view's buttons (its needle points north; a tap turns north up)
//   map:     a map under the house and round the plot (#406): {tiles: URL template with {z}/{x}/{y}, radius: 150 (m),
//            opacity, attribution} or just the URL. Needs twin.json site.geo. Default off: nothing is fetched
//            unless it is set, and then the tile provider sees which area is shown
//   neighbours: false: no grey blocks for the neighbouring buildings (twin.json site.context; shown when there)
//   view_from: where the usual view looks from: a compass point (n, ne, e, se, s, sw, w, nw) or degrees
//            clockwise from north (default sw); e.g. the street side. The start view and ⌂ use it
//   chimney_smoke: smoke rises from the chimney in the outside view. Default: while it is below 5 °C
//            outdoors (the weather entity's temperature); an entity: while that entity is on (a stove,
//            a fireplace's plug); false: never
//   rainbow: false: never a rainbow (default: in a sunny shower, or just after the rain, when the sun is low enough)
//   fireflies: false keeps the garden dark (default: on summer nights, dry and at least 12 °C, a few
//            fireflies blink over the lawn in the outside view)
//   leaves:  false draws trees, bushes and hedges as plain shapes that stand still (always so in low
//            quality; otherwise they sway in the outside view when the weather's wind is above 1.5 m/s).
//            false also leaves the lawn without fallen leaves in autumn, and no leaves blowing past on a
//            windy autumn day
//   snowman: false: no snowman (default: once the snow lies deep, one is built on a clear patch of lawn
//            the outside view sees; it goes when the snow melts)
//   aurora:  false: no northern (or southern) lights (default: on some clear nights, September to March,
//            at latitudes from 55 degrees)
//   birds:   false: no birds (default: every few minutes on a dry day, a small flock flies over the garden
//            in the outside view)
//   batteries: true to show low-battery markers from the start (default off; 📊 → 🪫 toggles them)
//   battery_threshold: a battery sensor at or below this (%) counts as low (default 15)
//   battery_count: a sensor whose state is the number of low batteries, for the chip (default:
//            every battery sensor at or below the threshold)
//   battery_link: a path the battery chip opens, e.g. /config/devices (default: none)
//   attention_exclude: entity ids, device names or integrations the "Needs attention" layer leaves out
//   attention_max_days: devices offline longer than this are left out unless the house names them (default 30)
//   notes:   a to-do entity for edit mode's notes to agents (house-3d-edit.js; default: none, and
//            then the ✏️ button is hidden)
//   temperatures: true to show the temperature overlay from the start (default off; 📊 → 🌡️ toggles it)
//   ground:  sensor with snow, frost and wet (0-1) attributes for the ground and roofs
//            (default: none; without it the ground is only white while it snows)
//   info:    false turns the information panel off
//   room_popup: false: a tap on a room's floor opens its information panel instead of the room sheet
//            (house-3d-room.js: lamps, doors, media, machines, motion of that room; default on)
//   fallback: URL of a picture shown when the browser has no WebGL (default: a message)
//   outdoor_temperature: sensor for the temperature overlay's lawn tint (default: the temperature
//            sensor of the area `outdoor` in Home Assistant, else the weather entity's temperature)
//   smart_walls: false starts with see-through walls off (the 👻 button under ⚙ toggles them;
//            the choice is remembered per browser, key house3d-smart)
//   api:     URL of the stand-alone register server (serve_house.py: ./api/register). In Home
//            Assistant the register comes from the house3d integration instead.
//
// Where the house stands comes from twin.json's `site` (Blender metres: x east, y north): footprint
// [x0, y0, x1, y1] of the outer walls, plot [x0, y0, x1, y1] (where rain falls and the game figure
// may walk), center [x, y] and outdoor_center [x, y] (what the camera looks at), grade (the garden's
// height, m), lift (how far floors move apart in the whole-house view), roof (a gable roof for where rain
// stops: {axis, ridge, half, eave, slope, low}) and latitude/longitude for the
// simulated sun when Home Assistant gives none. Everything has a default worked out from the walls.
//
// Without Home Assistant (no `hass`) the card still shows the house; index.html runs it that way
// and can connect to Home Assistant for live states.
//
// The scene is only drawn when something changes (a state, a drag, a fade),
// so an idle card costs nothing.
import { createAO } from './ao.ts';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { NightSky, makeHalo } from './sky.ts';
import { growthScale, leafSeason, resolveSeason, seasonLabel, seasonState } from './season.ts';
import { t as tr, num as fnum, locale, weatherName, compass, monthShort } from './i18n.ts';
import { View } from './view.ts';
import { coverDrawing, coverTap } from '../core/capabilities.ts';
import { posePart, restPose } from '../geom/coverings.ts';
import { actionAllowed, checkPair, ViewerError } from './contract.ts';
import { forwardNames, disposeTree, disposeAny } from './host.ts';
import { HOST_NAMES } from './host-names.ts';
import { grassFor } from '../geom/grass-colour.ts';
import { differsFromPattern } from '../geom/grass-colour.ts';   // #400, shared with the editor (#437)
import { groundFn, isTwinTerrain } from './terrain.ts';
import { latLonToTile, modelToLatLon, tilesAround, tileUrl, zoomFor } from '../core/geo.ts';
import { categoryOf, explodedOffsets, overrideFor, isTransparent } from './styles.ts';
import { boxOnSite, frameOfFloor, rectRing, siteTwin, toOwn, toSite } from './frames.ts';
import { baseOf, byHeight, floorUnder, stack, stackWith, standsBeside } from './floor-groups.ts';
import { PROFILES, profileName, fitCaps, firstFramesVerdict, pixelRatioFor, stepDown, cameraFov, CAMERA } from './profiles.ts';
import { DRY_RUN_KEY, dryRunNote, dryRunState, guardAction } from './dry-run.ts';
import { age, availabilityMarks, DEFAULT_LAYERS, lampReading, layerList, roomTemperatures, STALE_AFTER_MS } from './layers.ts';


// Icons from Material Design Icons (Apache 2.0, pictogrammers.com), the set Home Assistant uses; inline
// so they also show outside Home Assistant (the preview, the stand-alone viewer)
const ICONS = {
  'lightbulb-outline': 'M12,2A7,7 0 0,1 19,9C19,11.38 17.81,13.47 16,14.74V17A1,1 0 0,1 15,18H9A1,1 0 0,1 8,17V14.74C6.19,13.47 5,11.38 5,9A7,7 0 0,1 12,2M9,21V20H15V21A1,1 0 0,1 14,22H10A1,1 0 0,1 9,21M12,4A5,5 0 0,0 7,9C7,11.05 8.23,12.81 10,13.58V16H14V13.58C15.77,12.81 17,11.05 17,9A5,5 0 0,0 12,4Z',
  'alert-circle-outline': 'M11,15H13V17H11V15M11,7H13V13H11V7M12,2C6.47,2 2,6.5 2,12A10,10 0 0,0 12,22A10,10 0 0,0 22,12A10,10 0 0,0 12,2M12,20A8,8 0 0,1 4,12A8,8 0 0,1 12,4A8,8 0 0,1 20,12A8,8 0 0,1 12,20Z',
  'cog-outline': 'M12,8A4,4 0 0,1 16,12A4,4 0 0,1 12,16A4,4 0 0,1 8,12A4,4 0 0,1 12,8M12,10A2,2 0 0,0 10,12A2,2 0 0,0 12,14A2,2 0 0,0 14,12A2,2 0 0,0 12,10M10,22C9.75,22 9.54,21.82 9.5,21.58L9.13,18.93C8.5,18.68 7.96,18.34 7.44,17.94L4.95,18.95C4.73,19.03 4.46,18.95 4.34,18.73L2.34,15.27C2.21,15.05 2.27,14.78 2.46,14.63L4.57,12.97L4.5,12L4.57,11L2.46,9.37C2.27,9.22 2.21,8.95 2.34,8.73L4.34,5.27C4.46,5.05 4.73,4.96 4.95,5.05L7.44,6.05C7.96,5.66 8.5,5.32 9.13,5.07L9.5,2.42C9.54,2.18 9.75,2 10,2H14C14.25,2 14.46,2.18 14.5,2.42L14.87,5.07C15.5,5.32 16.04,5.66 16.56,6.05L19.05,5.05C19.27,4.96 19.54,5.05 19.66,5.27L21.66,8.73C21.79,8.95 21.73,9.22 21.54,9.37L19.43,11L19.5,12L19.43,13L21.54,14.63C21.73,14.78 21.79,15.05 21.66,15.27L19.66,18.73C19.54,18.95 19.27,19.04 19.05,18.95L16.56,17.95C16.04,18.34 15.5,18.68 14.87,18.93L14.5,21.58C14.46,21.82 14.25,22 14,22H10M11.25,4L10.88,6.61C9.68,6.86 8.62,7.5 7.85,8.39L5.44,7.35L4.69,8.65L6.8,10.2C6.4,11.37 6.4,12.64 6.8,13.8L4.68,15.36L5.43,16.66L7.86,15.62C8.63,16.5 9.68,17.14 10.87,17.38L11.24,20H12.76L13.13,17.39C14.32,17.14 15.37,16.5 16.14,15.62L18.57,16.66L19.32,15.36L17.2,13.81C17.6,12.64 17.6,11.37 17.2,10.2L19.31,8.65L18.56,7.35L16.15,8.39C15.38,7.5 14.32,6.86 13.12,6.62L12.75,4H11.25Z',
  'layers-outline': 'M12,18.54L19.37,12.8L21,14.07L12,21.07L3,14.07L4.62,12.81L12,18.54M12,16L3,9L12,2L21,9L12,16M12,4.53L6.26,9L12,13.47L17.74,9L12,4.53Z',
  'wall': 'M3,16H12V21H3V16M2,10H8V15H2V10M9,10H15V15H9V10M16,10H22V15H16V10M13,16H21V21H13V16M3,4H11V9H3V4M12,4H21V9H12V4Z',
  'monitor': 'M21,16H3V4H21M21,2H3C1.89,2 1,2.89 1,4V16A2,2 0 0,0 3,18H10V20H8V22H16V20H14V18H21A2,2 0 0,0 23,16V4C23,2.89 22.1,2 21,2Z',
  'pin-outline': 'M16,12V4H17V2H7V4H8V12L6,14V16H11.2V22H12.8V16H18V14L16,12M8.8,14L10,12.8V4H14V12.8L15.2,14H8.8Z',
  'pencil-outline': 'M14.06,9L15,9.94L5.92,19H5V18.08L14.06,9M17.66,3C17.41,3 17.15,3.1 16.96,3.29L15.13,5.12L18.88,8.87L20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18.17,3.09 17.92,3 17.66,3M14.06,6.19L3,17.25V21H6.75L17.81,9.94L14.06,6.19Z',
  'thermometer': 'M15 13V5A3 3 0 0 0 9 5V13A5 5 0 1 0 15 13M12 4A1 1 0 0 1 13 5V8H11V5A1 1 0 0 1 12 4Z',
  'flash-outline': 'M7,2H17L13.5,9H17L10,22V14H7V2M9,4V12H12V14.66L14,11H10.24L13.76,4H9Z',
  'devices': 'M3 6H21V4H3C1.9 4 1 4.9 1 6V18C1 19.1 1.9 20 3 20H7V18H3V6M13 12H9V13.78C8.39 14.33 8 15.11 8 16C8 16.89 8.39 17.67 9 18.22V20H13V18.22C13.61 17.67 14 16.88 14 16S13.61 14.33 13 13.78V12M11 17.5C10.17 17.5 9.5 16.83 9.5 16S10.17 14.5 11 14.5 12.5 15.17 12.5 16 11.83 17.5 11 17.5M22 8H16C15.5 8 15 8.5 15 9V19C15 19.5 15.5 20 16 20H22C22.5 20 23 19.5 23 19V9C23 8.5 22.5 8 22 8M21 18H17V10H21V18Z',
  'battery-alert-variant-outline': 'M14 20H6V6H14M14.67 4H13V2H7V4H5.33C4.6 4 4 4.6 4 5.33V20.67C4 21.4 4.6 22 5.33 22H14.67C15.4 22 16 21.4 16 20.67V5.33C16 4.6 15.4 4 14.67 4M21 7H19V13H21V8M21 15H19V17H21V15Z',
  'weather-partly-cloudy': 'M12.74,5.47C15.1,6.5 16.35,9.03 15.92,11.46C17.19,12.56 18,14.19 18,16V16.17C18.31,16.06 18.65,16 19,16A3,3 0 0,1 22,19A3,3 0 0,1 19,22H6A4,4 0 0,1 2,18A4,4 0 0,1 6,14H6.27C5,12.45 4.6,10.24 5.5,8.26C6.72,5.5 9.97,4.24 12.74,5.47M11.93,7.3C10.16,6.5 8.09,7.31 7.31,9.07C6.85,10.09 6.93,11.22 7.41,12.13C8.5,10.83 10.16,10 12,10C12.7,10 13.38,10.12 14,10.34C13.94,9.06 13.18,7.86 11.93,7.3M13.55,3.64C13,3.4 12.45,3.23 11.88,3.12L14.37,1.82L15.27,4.71C14.76,4.29 14.19,3.93 13.55,3.64M6.09,4.44C5.6,4.79 5.17,5.19 4.8,5.63L4.91,2.82L7.87,3.5C7.25,3.71 6.65,4.03 6.09,4.44M18,9.71C17.91,9.12 17.78,8.55 17.59,8L19.97,9.5L17.92,11.73C18.03,11.08 18.05,10.4 18,9.71M3.04,11.3C3.11,11.9 3.24,12.47 3.43,13L1.06,11.5L3.1,9.28C3,9.93 2.97,10.61 3.04,11.3M19,18H16V16A4,4 0 0,0 12,12A4,4 0 0,0 8,16H6A2,2 0 0,0 4,18A2,2 0 0,0 6,20H19A1,1 0 0,0 20,19A1,1 0 0,0 19,18Z',
  'history': 'M13.5,8H12V13L16.28,15.54L17,14.33L13.5,12.25V8M13,3A9,9 0 0,0 4,12H1L4.96,16.03L9,12H6A7,7 0 0,1 13,5A7,7 0 0,1 20,12A7,7 0 0,1 13,19C11.07,19 9.32,18.21 8.06,16.94L6.64,18.36C8.27,20 10.5,21 13,21A9,9 0 0,0 22,12A9,9 0 0,0 13,3Z',
  'gamepad-variant-outline': 'M6,9H8V11H10V13H8V15H6V13H4V11H6V9M18.5,9A1.5,1.5 0 0,1 20,10.5A1.5,1.5 0 0,1 18.5,12A1.5,1.5 0 0,1 17,10.5A1.5,1.5 0 0,1 18.5,9M15.5,12A1.5,1.5 0 0,1 17,13.5A1.5,1.5 0 0,1 15.5,15A1.5,1.5 0 0,1 14,13.5A1.5,1.5 0 0,1 15.5,12M17,5A7,7 0 0,1 24,12A7,7 0 0,1 17,19C15.04,19 13.27,18.2 12,16.9C10.73,18.2 8.96,19 7,19A7,7 0 0,1 0,12A7,7 0 0,1 7,5H17M7,7A5,5 0 0,0 2,12A5,5 0 0,0 7,17C8.64,17 10.09,16.21 11,15H13C13.91,16.21 15.36,17 17,17A5,5 0 0,0 22,12A5,5 0 0,0 17,7H7Z',
};
const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[n]}"/></svg>`;

const FLOOR_LABELS = { basement: 'Basement', ground: 'Ground floor', upper: 'Upper floor', outdoor: 'Outside', all: 'Exploded view' };
const floorLabel = (k) => tr(FLOOR_LABELS[k] || k);
const VIEW_DIR = new THREE.Vector3(-0.353, 0.788, 0.504).normalize();   // from the south-west, 52° up
const BEARING = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
const WARM = [1.0, 0.78, 0.52];

const b2t = (p) => new THREE.Vector3(p[0], p[2], -p[1]);   // Blender (z up) -> three.js (y up)
// the model's walls and façade (the builder's English names, or older Swedish ones), for game mode's walkable map
// What an object is. The builder writes it into the model (glTF extras `role`): walls (the walls
// below the cut), wall_upper, facade, window, door, trim, stairs, floor, ground_item. Older models
// have no roles; there the object's name says it (Swedish or English).
const NAME_ROLES = [
  [/^((Käll?ar)?[Tt]rappa|Stairs|Basement stairs)/, 'stairs'],
  [/^(Vägg.övre|Wall upper)/, 'wall_upper'],
  [/^(Väggar|Trappväggar|Badrum glasvägg|Walls|Stair walls|Glass wall)/, 'walls'],
  [/^(Fasad|Facade)/, 'facade'],
  [/^(Fönster|Källarfönster|Window|Basement window)/, 'window'],
  [/^(Dörr|Ytterdörr|Innerdörr|Door)/, 'door'],
  [/^(Lister|Trim)/, 'trim'],
];
let namesSayRole = true;                             // false once a model with roles is loaded
function roleOf(o) {
  if (o.userData.role) return o.userData.role;
  if (!namesSayRole) return null;
  const n = (o.name || '').replace(/_/g, ' ');
  for (const [re, r] of NAME_ROLES) if (re.test(n)) return r;
  return null;
}
const WALL_ROLES = new Set(['walls', 'wall_upper', 'facade']);              // walls you can tap to keep, and that block the figure
const BUILDUP_GAP = 0.35;      // how far apart a build-up's layers float when lifted apart (#37), metres
const BUILDUP_BASE = 1.5;      // and how high the lowest floats over the floor: above the cut walls
const CUT_ROLES = new Set([...WALL_ROLES, 'window', 'door', 'trim']);       // lowered with the cutaway
const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// Floor patterns, drawn once on a canvas: [plank or tile width, height] in metres, colours
const FLOOR_PATTERNS = {
  'Wood floor': { draw: 'planks', metres: [4.8, 2.24], rows: 16, colors: ['#c99b6a', '#c39363', '#cfa271', '#bd8d5d', '#c6975f'], gap: '#a87f54' },
  'Floor tiles': { size: [0.3, 0.3], rows: 12, colors: ['#d7dcdf', '#d2d7db', '#dde1e3'], gap: '#b9c0c5', offset: 0 },
  'Stone tiles': { size: [0.6, 0.3], rows: 12, colors: ['#9aa1a6', '#949ba0', '#a0a7ab'], gap: '#80878c', offset: 0 },
  'Decking': { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#b98b5e', '#b08359', '#c09265', '#b58859'], gap: '#8a6846' },
  'Grass': { draw: 'grass', metres: [7.0, 7.0] },
  'Lawn': { draw: 'grass', metres: [12.0, 12.0], base: '#7ba35c', patches: ['104,144,76', '146,184,110'], specks: ['rgba(96,138,70,0.55)', 'rgba(170,204,128,0.45)', 'rgba(118,158,84,0.5)'], stripes: 8 },
  'Slabs': { size: [0.6, 0.6], rows: 6, colors: ['#cfccc5', '#c8c5be', '#d4d1ca', '#c3c0b9'], gap: '#9e9b95', offset: 0 },
  'Herringbone': { draw: 'herringbone', metres: [0.594, 0.594], colors: ['#c8955e', '#d2a26a', '#bf8a55', '#d8ad78', '#c4915a'], gap: '#9c7246' },
  'Decking grey': { draw: 'planks', metres: [8.0, 2.24], rows: 16, colors: ['#8f877c', '#857d72', '#978f84', '#7f776d'], gap: '#5f5850' },
  'Pavers': { size: [0.24, 0.16], rows: 18, colors: ['#c9c7c2', '#bfbdb8', '#d2d0cb', '#c4c1bb'], gap: '#a3a19c', offset: 0.5 },
  'Gravel': { draw: 'gravel', metres: [1.5, 1.5] },
  'Pavers herringbone': { draw: 'herringbone', metres: [0.6, 0.6], colors: ['#7d5a4c', '#73513f', '#86624f', '#6e4d40', '#7a5747'], gap: '#4f3a31' },
  // walls (wall: true maps the pattern upright on vertical faces): after the user's photos
  'Brick': { wall: true, size: [0.25, 0.075], rows: 40, colors: ['#ebe8e1', '#e3dfd7', '#efece6', '#dcd8cf'], gap: '#c3bfb6', offset: 0.5 },
  'Roof tiles': { wall: true, size: [0.3, 0.12], rows: 32, colors: ['#2c2e31', '#323539', '#2a2b2e'], gap: '#17181a', offset: 0.5, shade: true },
  'Fence': { wall: true, size: [0.11, 3.0], rows: 1, colors: ['#e9ebea', '#e2e4e3', '#eeefee'], gap: '#b5babd', offset: 0 },
  'Lattice': { wall: true, draw: 'lattice', metres: [1.0, 1.0] },
  'Wall tiles': { wall: true, size: [0.15, 0.075], rows: 40, colors: ['#f5f5f3', '#f1f1ee', '#f7f7f5'], gap: '#c9cccd', offset: 0.5 },
  'Panel white': { wall: true, size: [0.12, 3.0], rows: 1, colors: ['#f3f3f0', '#eeeeea', '#f6f6f3'], gap: '#c8ccce', offset: 0 },
  'Boards black': { wall: true, size: [0.14, 6.0], rows: 1, colors: ['#3a3e41', '#36393c', '#3e4245'], gap: '#1d1f21', offset: 0 },
  'Standing seam': { wall: true, size: [0.48, 30.0], rows: 1, colors: ['#2e3134', '#2b2e31', '#303336'], gap: '#151618', offset: 0 },
  'Boards': { wall: true, size: [0.1, 3.0], rows: 1, colors: ['#4d3d31', '#47382d', '#523f33'], gap: '#2c231c', offset: 0 },
  'Garage panel': { wall: true, size: [4.0, 0.16], rows: 8, colors: ['#6f7a86', '#6a7581', '#75808b'], gap: '#535c66', offset: 0.3 },
};

// Older houses name their materials in Swedish: the same patterns under those names
const MATERIAL_ALIASES = { 'Trägolv': 'Wood floor', 'Klinker': 'Floor tiles', 'Klinker entré': 'Stone tiles', 'Trall': 'Decking', 'Gräs': 'Lawn', 'Fiskben': 'Herringbone', 'Trall grå': 'Decking grey', 'Marksten': 'Pavers', 'Grus': 'Gravel', 'Marksten fiskben': 'Pavers herringbone', 'Fasad': 'Brick', 'Takpannor': 'Roof tiles', 'Staket': 'Fence', 'Spaljé': 'Lattice', 'Kakel': 'Wall tiles', 'Panel vit': 'Panel white', 'Plank': 'Boards', 'Garagepanel': 'Garage panel' };
for (const [old, name] of Object.entries(MATERIAL_ALIASES)) FLOOR_PATTERNS[old] = FLOOR_PATTERNS[name];
// The builder names a material's pattern in its extras (`pattern: wood_floor`, the English name in
// snake case); older models only have the material's name.
const PATTERN_IDS = Object.fromEntries(Object.keys(FLOOR_PATTERNS).map((k) => [k.toLowerCase().replace(/ /g, '_'), k]));
PATTERN_IDS.roof_seam = 'Standing seam';
const patternName = (m) => (m.userData && m.userData.pattern ? PATTERN_IDS[m.userData.pattern] : FLOOR_PATTERNS[m.name] ? m.name : null);
// What a material is for the weather (extras `cover`: grass | leaf | roof | paved), glass and screens
const isGlass = (m) => !!(m.userData && m.userData.glass) || m.name === 'Glas' || m.name === 'Glass';
const isScreen = (m) => !!(m.userData && m.userData.screen) || /^(Skärm|Screen)/.test(m.name);

function patternTexture(p, fine) {
  if (!p.draw) return floorTexture(p, fine);
  const W = p.draw === 'herringbone' && fine ? 1024 : 512, c = document.createElement('canvas');
  c.width = c.height = W;
  const g = c.getContext('2d');
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (p.draw === 'planks') {                           // boards of random length, each its own shade, with a little grain
    const rh = W / p.rows;
    g.fillStyle = p.gap; g.fillRect(0, 0, W, W);
    for (let r = 0; r < p.rows; r++) {
      const joints = [rnd() * W * 0.5, W * 0.5 + rnd() * W * 0.5];          // two boards per row, wrapping round
      for (let k = 0; k < 2; k++) {
        const x0 = joints[k], len = k === 0 ? joints[1] - joints[0] : W - joints[1] + joints[0];
        const col = p.colors[Math.floor(rnd() * p.colors.length)], lines = [];
        for (let i = 0; i < 5; i++) lines.push([rnd() * (rh - 4) + 2, rnd() < 0.5 ? 'rgba(90,55,25,0.10)' : 'rgba(255,235,200,0.10)']);
        for (const ox of [0, -W]) {
          g.fillStyle = col; g.fillRect(x0 + ox + 1, r * rh + 1, len - 2, rh - 2);
          for (const [y, c2] of lines) { g.fillStyle = c2; g.fillRect(x0 + ox + 1, r * rh + y, len - 2, 1); }
        }
      }
    }
  } else if (p.draw === 'herringbone') {               // parquet: planks at 45° in two mirrored columns, half a plank apart
    // several zigzags before it repeats, each plank its own shade (the ones cut by an edge go on at the other)
    g.fillStyle = p.gap; g.fillRect(0, 0, W, W);
    const n = 4, cw = W / (2 * n), N = 6 * n, sh = W / N, over = Math.ceil(cw / sh) + 1, e = W / 1024;
    for (let c = 0; c < 2 * n; c++) {
      const x0 = c * cw, dir = c % 2 ? -1 : 1, shade = Array.from({ length: N }, () => p.colors[Math.floor(rnd() * p.colors.length)]);
      for (let j = -over; j < N + over; j++) {
        const y0 = j * sh + (c % 2 ? sh / 2 : 0);
        g.fillStyle = shade[(j + N) % N];
        g.beginPath();
        g.moveTo(x0 + e, y0 + e); g.lineTo(x0 + cw - e, y0 + dir * cw + e);
        g.lineTo(x0 + cw - e, y0 + dir * cw + sh - e); g.lineTo(x0 + e, y0 + sh - e);
        g.closePath(); g.fill();
      }
    }
  } else if (p.draw === 'grass') {                     // a mown lawn: soft lighter and darker patches and fine specks
    g.fillStyle = p.base || '#a3c088'; g.fillRect(0, 0, W, W);
    if (p.stripes) {                                   // mowing stripes: every other band a shade lighter
      g.fillStyle = 'rgba(255,255,230,0.07)';
      for (let k = 0; k < p.stripes; k += 2) g.fillRect(k * W / p.stripes, 0, W / p.stripes, W);
    }
    const pc = p.patches || ['150,186,120', '176,206,146'];
    const sc = p.specks || ['rgba(120,160,95,0.5)', 'rgba(190,215,160,0.45)', 'rgba(140,175,110,0.5)'];
    const wrap = (x, y, r, fn) => { for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) if (x + ox > -r && x + ox < W + r && y + oy > -r && y + oy < W + r) fn(x + ox, y + oy); };
    for (let i = 0; i < 70; i++) {
      const x = rnd() * W, y = rnd() * W, r = 30 + rnd() * 70, c2 = pc[i % 2];
      wrap(x, y, r, (px, py) => {
        const gr = g.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, `rgba(${c2},0.35)`); gr.addColorStop(1, `rgba(${c2},0)`);
        g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r);
      });
    }
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = sc[i % 3];
      g.fillRect(rnd() * W, rnd() * W, 1.5, 2.5);
    }
  } else if (p.draw === 'gravel') {                           // pebbles: many small dots in earthy greys
    g.fillStyle = '#a39a8f'; g.fillRect(0, 0, W, W);
    const cols = ['#8c8378', '#b8afa4', '#7a7268', '#c4bcb2', '#968c80', '#ada398'];
    for (let i = 0; i < 2600; i++) {
      const x = rnd() * W, y = rnd() * W, r = 2 + rnd() * 4;
      g.fillStyle = cols[i % cols.length];
      for (const [ox, oy] of [[0, 0], [W, 0], [-W, 0], [0, W], [0, -W]]) {      // wrap at the edges
        g.beginPath(); g.ellipse(x + ox, y + oy, r, r * 0.75, rnd() * 3, 0, 7); g.fill();
      }
    }
  } else if (p.draw === 'lattice') {                   // diagonal slats over a dark gap
    g.fillStyle = '#3a3e42'; g.fillRect(0, 0, W, W);
    g.strokeStyle = '#aeb3b7'; g.lineWidth = 22;
    for (let k = -4; k <= 8; k++) {
      g.beginPath(); g.moveTo(k * 128, 0); g.lineTo(k * 128 + W, W); g.stroke();
      g.beginPath(); g.moveTo(k * 128, W); g.lineTo(k * 128 + W, 0); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = fine ? 8 : 4;
  t.userData = { metres: p.draw === 'herringbone' ? p.metres.map((v) => v * 4) : p.metres };
  return t;
}

// A pattern in another colour: every colour of it moved by how the material's colour differs from
// the pattern's main colour (in linear light, per channel), so the shades between tiles stay.
function recolor(p, target) {
  const base = new THREE.Color(p.colors[0]);
  const f = [target.r / Math.max(base.r, 0.01), target.g / Math.max(base.g, 0.01), target.b / Math.max(base.b, 0.01)];
  const move = (h) => { const c = new THREE.Color(h); c.setRGB(Math.min(1, c.r * f[0]), Math.min(1, c.g * f[1]), Math.min(1, c.b * f[2])); return '#' + c.getHexString(); };
  return { ...p, colors: p.colors.map(move), gap: p.gap ? move(p.gap) : p.gap };
}

// Tiles, bricks and boards in rows. The shades are shuffled over about 3 m: in a fixed order, or over a
// shorter piece, they line up into stripes on a large wall. One row = boards, without joints across them.
function floorTexture(p, fine) {
  const W = fine ? 1024 : 512, H = W, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = p.gap; g.fillRect(0, 0, W, H);
  const cols = Math.max(1, Math.round((p.rows * p.size[1]) / p.size[0])) || 1;
  const rh = H / p.rows, cw = W / cols, e = Math.min(1.5 * W / 1024, cw * 0.08), ey = p.rows === 1 ? 0 : e;
  let seed = 23;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let r = 0; r < p.rows; r++) {
    const shift = (r % 2) * p.offset * cw, shade = Array.from({ length: cols }, () => p.colors[Math.floor(rnd() * p.colors.length)]);
    for (let k = -1; k <= cols; k++) {
      g.fillStyle = shade[(k + cols) % cols];          // one cut by the edge goes on at the other side
      g.fillRect(k * cw + shift + e, r * rh + ey, cw - 2 * e, rh - 2 * ey);
      if (p.shade) { g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(k * cw + shift + e, r * rh + rh * 0.62, cw - 2 * e, rh * 0.38 - ey); }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = fine ? 8 : 4;
  t.userData = { metres: [cols * p.size[0], p.rows * p.size[1]] };    // how many metres one texture covers
  return t;
}

// Weather: condition -> [clouds, rain, snow, fog] (0-1) and thunder
const WX = {
  'sunny': [0.05, 0, 0, 0], 'clear-night': [0.05, 0, 0, 0], 'partlycloudy': [0.45, 0, 0, 0], 'cloudy': [0.9, 0, 0, 0],
  'fog': [0.8, 0, 0, 1], 'rainy': [0.9, 0.5, 0, 0.2], 'pouring': [1, 1, 0, 0.35], 'snowy': [0.9, 0, 0.6, 0.25],
  'snowy-rainy': [0.95, 0.35, 0.35, 0.25], 'hail': [0.95, 0.6, 0.25, 0.2], 'lightning': [0.95, 0, 0, 0.1, 1],
  'lightning-rainy': [1, 0.8, 0, 0.3, 1], 'windy': [0.3, 0, 0, 0], 'windy-variant': [0.6, 0, 0, 0], 'exceptional': [0.9, 0.5, 0, 0.2],
};
const TO_MS = { 'km/h': 1 / 3.6, 'm/s': 1, 'mph': 0.447, 'kn': 0.514, 'ft/s': 0.305 };
const DROP_TOP = 18;
const SIM_GROUND = 'sensor.house3d_simulated_ground';  // stands in for the ground-cover sensor while simulating without one

// Where the house stands (twin.json `site`, Blender metres), with defaults from the outer walls.
// Returns three.js values: center/outdoor (Vector3), plot {x0, x1, z0, z1}, footprint {x0, x1, z0, z1}.
function siteFrom(twin) {
  const s = twin.site || {};
  let fp = s.footprint;
  if (!fp) {
    const rs = Object.values(twin.walls || {}).flat().filter((w) => w.outer).map((w) => w.rect);
    fp = rs.length ? [Math.min(...rs.map((r) => r[0])), Math.min(...rs.map((r) => r[1])), Math.max(...rs.map((r) => r[2])), Math.max(...rs.map((r) => r[3]))]
      : [0, 0, 10, 10];
  }
  const plot = s.plot || [fp[0] - 12, fp[1] - 10, fp[2] + 12, fp[3] + 12];
  const c = s.center || [(fp[0] + fp[2]) / 2, (fp[1] + fp[3]) / 2];
  const o = s.outdoor_center || [(plot[0] + plot[2]) / 2, (plot[1] + plot[3]) / 2];
  // the ground's height at a three.js (x, z): site.terrain's grid (#159), and past the plot its slope carried on
  // and levelling out; flat at grade without terrain. `low`/`high`: its range over the plot.
  const grade = s.grade ?? 0, terrain = isTwinTerrain(s.terrain), at = groundFn(s.terrain, grade);
  const hs = terrain ? s.terrain.h.map((v) => v / 100) : [grade];
  return {
    footprint: { x0: fp[0], x1: fp[2], z0: -fp[3], z1: -fp[1] },
    plot: { x0: plot[0], x1: plot[2], z0: -plot[3], z1: -plot[1] },
    center: new THREE.Vector3(c[0], 0, -c[1]),
    outdoor: new THREE.Vector3(o[0], 0, -o[1]),
    grade,
    terrain,
    ground: (x, z) => at(x, -z),
    low: Math.min(...hs), high: Math.max(...hs),
    lift: s.lift ?? 4.5,
    roof: s.roof,             // {axis: x|y (the ridge's direction), ridge (its y or x), half, eave, slope, low}
    latitude: s.latitude, longitude: s.longitude,
    // where it is on the earth (#406): {lat, lon, north (the bearing of +y), anchor}; the neighbours' outlines
    geo: s.geo && Number.isFinite(Number(s.geo.lat)) && Number.isFinite(Number(s.geo.lon))
      ? { lat: Number(s.geo.lat), lon: Number(s.geo.lon), north: Number(s.geo.north) || 0, anchor: Array.isArray(s.geo.anchor) ? s.geo.anchor : [0, 0] } : null,
    north: (s.geo && Number(s.geo.north)) || 0,
    context: Array.isArray(s.context) ? s.context : null,
  };
}

// The house's outline from its outer walls (every floor), as a 10 cm grid: a cell is in the house
// when the outside can't reach it without crossing an outer wall, so bays and L-shapes work. Grown
// by `grow` metres, so things standing against a wall still count. Blender metres (x east, y north).
// Without outer walls, the footprint rectangle.
// (x, y) is on the site; the walls of a building with a place of its own (#603) are an outline of their own,
// in its own metres, asked about the point as that building sees it.
function houseOutline(twin, site, grow = 0.3, floor = null) {
  const by = new Map();                            // one set of walls per frame ('' the site's)
  for (const k of floor ? [floor] : Object.keys(twin.walls || {})) {
    const rs = ((twin.walls || {})[k] || []).filter((w) => w.outer).map((w) => w.rect);
    if (!rs.length) continue;
    const frame = frameOfFloor(twin, k), key = frame ? `${frame.at},${frame.rot}` : '';
    if (!by.has(key)) by.set(key, { frame, rs: [] });
    by.get(key).rs.push(...rs);
  }
  const F = site.footprint;
  if (!by.size) return { inside: (x, y) => x >= F.x0 - grow && x <= F.x1 + grow && y >= -F.z1 - grow && y <= -F.z0 + grow };
  const parts = [...by.values()].map((g) => ({ frame: g.frame, grid: outlineGrid(g.rs, grow) }));
  if (parts.length === 1 && !parts[0].frame) return parts[0].grid;
  return { inside: (x, y) => parts.some((p) => p.grid.inside(...toOwn(p.frame, [x, y]))) };
}

function outlineGrid(rs, grow) {
  const S = 0.1, pad = Math.ceil(grow / S) + 2;
  const x0 = Math.min(...rs.map((r) => r[0])) - pad * S, y0 = Math.min(...rs.map((r) => r[1])) - pad * S;
  const nx = Math.ceil((Math.max(...rs.map((r) => r[2])) - x0) / S) + pad, ny = Math.ceil((Math.max(...rs.map((r) => r[3])) - y0) / S) + pad;
  const g = new Uint8Array(nx * ny);                 // 0 not known yet, 1 wall, 2 outside
  for (const r of rs) {                              // a wall takes every cell it touches, so small gaps at corners close
    for (let j = Math.floor((r[1] - y0) / S); j <= Math.floor((r[3] - y0) / S); j++)
      for (let i = Math.floor((r[0] - x0) / S); i <= Math.floor((r[2] - x0) / S); i++) g[j * nx + i] = 1;
  }
  const todo = [0];
  g[0] = 2;
  while (todo.length) {
    const c = todo.pop(), i = c % nx, j = (c - i) / nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= nx || b >= ny || g[b * nx + a]) continue;
      g[b * nx + a] = 2;
      todo.push(b * nx + a);
    }
  }
  const k = Math.round(grow / S), house = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (g[j * nx + i] === 2) continue;
    for (let b = Math.max(0, j - k); b <= Math.min(ny - 1, j + k); b++)
      for (let a = Math.max(0, i - k); a <= Math.min(nx - 1, i + k); a++) house[b * nx + a] = 1;
  }
  return {
    inside: (x, y) => {
      const i = Math.floor((x - x0) / S), j = Math.floor((y - y0) / S);
      return i >= 0 && j >= 0 && i < nx && j < ny && house[j * nx + i] === 1;
    },
  };
}

// The house's outline (houseOutline) as a few rectangles in the scene's x, z (x0, z0, x1, z1), for a shader:
// the 10 cm cells, greedily joined into the widest, then tallest runs. More than 8: the footprint instead;
// no real notch: the box round them.
function houseRects(plan, F) {
  const S = 0.1, nx = Math.ceil((F.x1 - F.x0) / S) + 6, nz = Math.ceil((F.z1 - F.z0) / S) + 6, x0 = F.x0 - 3 * S, z0 = F.z0 - 3 * S;
  const cell = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) cell[j * nx + i] = plan.inside(x0 + (i + 0.5) * S, -(z0 + (j + 0.5) * S)) ? 1 : 0;
  const out = [];
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    if (cell[j * nx + i] !== 1) continue;
    let w = 1;
    while (i + w < nx && cell[j * nx + i + w] === 1) w++;
    let h = 1;
    const full = (b) => { for (let a = i; a < i + w; a++) if (cell[b * nx + a] !== 1) return false; return true; };
    while (j + h < nz && full(j + h)) h++;
    for (let b = j; b < j + h; b++) for (let a = i; a < i + w; a++) cell[b * nx + a] = 2;
    out.push([x0 + i * S, z0 + j * S, x0 + (i + w) * S, z0 + (j + h) * S]);
  }
  const big = out.filter((r) => (r[2] - r[0]) * (r[3] - r[1]) > 0.5);   // slivers left by the grid don't matter
  if (!big.length || big.length > 8) return [[F.x0, F.z0, F.x1, F.z1]];
  // each rectangle costs the garden's shaders a test per lamp (about 2 ms a frame for a second one), so
  // only a real notch (an L, a terrace in a corner: 3 m² or more) is worth it; else the box round them
  const box = [Math.min(...big.map((r) => r[0])), Math.min(...big.map((r) => r[1])), Math.max(...big.map((r) => r[2])), Math.max(...big.map((r) => r[3]))];
  const gap = (box[2] - box[0]) * (box[3] - box[1]) - big.reduce((t, r) => t + (r[2] - r[0]) * (r[3] - r[1]), 0);
  return gap < 3 ? [box] : big;
}

// Snow and frost cover, added to a material's shader: patchy (noise over the ground plane,
// coarse patches plus fine grain) and only on surfaces that face up. uCoverAmt 0-1.
// leaf (high quality only): trees, bushes and hedges get clumps of lighter and darker leaves and a ragged
// edge instead of smooth balls; u.season turns the leaves of those that shed them (see _season).
const LEAF_FNS = `uniform vec3 uLeafAutumn;
float lHash(vec3 p) { p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3)); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float lNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(lHash(i), lHash(i + vec3(1, 0, 0)), f.x), mix(lHash(i + vec3(0, 1, 0)), lHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(lHash(i + vec3(0, 0, 1)), lHash(i + vec3(1, 0, 1)), f.x), mix(lHash(i + vec3(0, 1, 1)), lHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`;
const AUTUMN = [new THREE.Color().setRGB(0.72, 0.42, 0.07), new THREE.Color().setRGB(0.62, 0.22, 0.05)], WINTER = new THREE.Color();

// Bark: furrows up the trunk, or on a birch dark dashes round the white stem
function patchBark(m, birch) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vBark;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBark = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', LEAF_FNS.replace(/^uniform.*\n/, '') + 'varying vec3 vBark;\nvoid main() {')
      .replace('#include <map_fragment>', birch ? `#include <map_fragment>
float bk = smoothstep(0.66, 0.74, lNoise(vBark * vec3(9.0, 34.0, 9.0))) * smoothstep(0.35, 0.6, lNoise(vBark * vec3(3.0, 5.0, 3.0)));
bk = mix(bk, 0.12, smoothstep(0.5, 1.4, length(fwidth(vBark * 34.0))));     // too small to see from here: its average
diffuseColor.rgb *= mix(1.0, 0.16, bk) * (0.9 + 0.15 * lNoise(vBark * 6.0));` : `#include <map_fragment>
float bk = lNoise(vBark * vec3(38.0, 5.0, 38.0));
bk = mix(bk, 0.5, smoothstep(0.5, 1.4, length(fwidth(vBark * 38.0))));
diffuseColor.rgb *= 0.55 + 0.7 * bk + 0.2 * lNoise(vBark * 4.0);`);
  };
  m.customProgramCacheKey = () => (birch ? 'birch' : 'bark');
  m.needsUpdate = true;
}

// after dark snow on lit surfaces (roofs, the car) gives off a little light of its own, so that it reads
// like the moonlit snow on the unlit night lawn rather than vanishing into a black roof (_paintGround)
const COVER_GLOW = { value: 0 };
// The garden's lamps on the unlit night lawn (it takes no lights, so that light from indoors can't leak out
// onto it): up to 12 pools of light, position and reach in uYardP, colour times strength in uYardC (_yardGlow)
const YARD = { uYardN: { value: 0 }, uYardP: { value: Array.from({ length: 12 }, () => new THREE.Vector4()) },
               uYardC: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) } };

function patchCover(m, u, leaf) {
  const chained = !!(m.userData.cutPatched || m.userData.farPatched), prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    if (chained) prev.call(m, sh, r);
    sh.uniforms.uCoverAmt = u.amt;
    sh.uniforms.uCoverColor = u.color;
    sh.uniforms.uCoverGrain = u.grain;
    sh.uniforms.uCoverGlow = COVER_GLOW;
    if (u.litter) sh.uniforms.uLitter = u.litter;
    if (u.bare) sh.uniforms.uBare = u.bare;
    if (u.yard) Object.assign(sh.uniforms, YARD);
    if (u.wet) { sh.uniforms.uCoverWet = u.wet; sh.uniforms.uCoverSky = u.sky; sh.uniforms.uCoverRain = u.rain; }
    if (leaf) sh.uniforms.uLeafAutumn = u.season;
    if (leaf && u.sway) {                             // trees and hedges sway with the wind (_weatherFrame)
      sh.uniforms.uSway = u.sway;
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'uniform vec4 uSway;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
if (dot(uSway.xy, uSway.xy) > 1e-6) {
  vec3 sP = (modelMatrix * vec4(transformed, 1.0)).xyz;
  float sH = max(0.0, sP.y - uSway.w - 0.3), ph = sP.x * 0.37 + sP.z * 0.53;
  float gust = 0.55 + 0.35 * sin(uSway.z * 1.3 + ph) + 0.15 * sin(uSway.z * 3.1 + ph * 2.3);
  vec3 sD = vec3(uSway.x, 0.0, uSway.y) * 0.0022 * pow(sH, 1.3) * gust;
  sD.y = -0.25 * length(sD.xz) * min(1.0, sH * 0.2);                   // bending tips dip a little
  transformed += inverse(mat3(modelMatrix)) * sD;
}`);
    }
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec3 vCoverPos;\nvarying vec3 vCoverN;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoverPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvCoverN = normalize(mat3(modelMatrix) * normal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `varying vec3 vCoverPos;
varying vec3 vCoverN;
uniform float uCoverAmt;
uniform vec3 uCoverColor;
uniform float uCoverGrain;
uniform float uCoverGlow;
${u.litter ? 'uniform vec3 uLitter;' : ''}
${u.bare ? 'uniform vec3 uBare;' : ''}
${u.yard ? 'uniform int uYardN;\nuniform vec4 uYardP[12];\nuniform vec3 uYardC[12];' : ''}
float cCoverM = 0.0;
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), f.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {`)
      .replace('#include <map_fragment>', `#include <map_fragment>${u.bare ? `
// a simulated season (#326): deciduous crowns thin out leaf clump by leaf clump as their leaves fall (uBare.z 0-1)
if (uBare.z > 0.001 && fract(sin(dot(floor(vCoverPos * 7.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453) < uBare.z) discard;` : ''}
//LEAF${u.litter ? `
// autumn: fallen leaves lie scattered on the lawn, in drifts, under any snow
if (uLitter.x > 0.01) {
  vec2 lq = vCoverPos.xz;
  float lN = cNoise(lq * 11.0) * 0.65 + cNoise(lq * 1.6) * 0.35;
  float lM = uLitter.x * smoothstep(0.6, 0.66, lN) * smoothstep(0.7, 0.9, vCoverN.y);
  float lH = cHash(floor(lq * 11.0));
  // tinted from the grass's own brightness, so they darken with it (the unlit night lawn is darkened by its colour)
  float lG = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  diffuseColor.rgb = mix(diffuseColor.rgb, lG * 2.4 * mix(vec3(0.62, 0.27, 0.06), vec3(0.78, 0.55, 0.12), lH) * (0.75 + 0.3 * cHash(floor(lq * 23.0))), lM * 0.9);
}` : ''}
if (uCoverAmt > 0.001) {
  vec2 q = vCoverPos.xz;
  float fine = cNoise(q * 23.0);
  float patches = cNoise(q * 0.9) * 0.6 + cNoise(q * 3.1) * 0.4;
  float a = pow(uCoverAmt, 0.6);
  // snow: patches that grow together; frost (uCoverGrain 1): a soft, grainy whitening
  // (the last term closes them up when it is deep: at full depth the lowest tenth of the noise stayed bare,
  // a black and white camouflage on a dark roof)
  float sLo = 1.0 - a * 1.1 - 0.35 * a * a * a * a;
  float snowM = smoothstep(sLo, sLo + 0.3, patches * 0.85 + fine * 0.15) * (0.9 + 0.1 * fine);
  // (frost stays a whitening the grass shows through: at 0.85 it read as a thin snow)
  float frostM = clamp(uCoverAmt * 1.2 * (0.35 + 0.65 * fine) * (0.75 + 0.5 * patches), 0.0, 0.62);
  float m = mix(snowM, frostM, uCoverGrain) * smoothstep(0.3, 0.8, vCoverN.y);
  diffuseColor.rgb = mix(diffuseColor.rgb, uCoverColor, m);
  cCoverM = m;
}${u.yard ? `
vec3 yL = vec3(0.0);
for (int i = 0; i < 12; i++) {
  if (i >= uYardN) break;
  vec3 yv = vCoverPos - uYardP[i].xyz;
  float yd = length(yv * vec3(1.0, 0.5, 1.0)) / uYardP[i].w;      // the height counts half: a lamp up a wall still lights the grass below
  yL += uYardC[i] * (1.0 - smoothstep(0.0, 1.0, yd)) * (1.0 - smoothstep(0.0, 1.0, yd));
}
diffuseColor.rgb *= 1.0 + yL;` : ''}${u.wet ? `
// puddles on wet paving: dark, smooth patches in the hollows that mirror the sky, more at a slant
float cPud = uCoverWet * smoothstep(0.715, 0.74, cNoise(vCoverPos.xz * 1.3) * 0.7 + cNoise(vCoverPos.xz * 4.1) * 0.3) * smoothstep(0.85, 0.97, vCoverN.y);
diffuseColor.rgb *= 1.0 - 0.55 * cPud;
// rain rings: drops land at random spots in the puddles and send out a ring that widens and fades
float cRip = 0.0;
if (uCoverRain.x > 0.01 && cPud > 0.01) {
  vec2 rp = vCoverPos.xz * 2.5;
  for (int i = 0; i < 3; i++) {
    vec2 c = floor(rp), f = fract(rp) - 0.5;
    float h = fract(sin(dot(c + float(i) * 17.0, vec2(12.9898, 78.233))) * 43758.5453);
    float t = fract(uCoverRain.y * (0.8 + 0.4 * h) + h * 9.0);
    float d = length(f - (vec2(fract(h * 7.0), fract(h * 13.0)) - 0.5) * 0.5), w = fwidth(d) + 0.012;
    cRip += (1.0 - smoothstep(0.0, w, abs(d - t * 0.4))) * (1.0 - t) * step(h, 0.35 + 0.6 * uCoverRain.x);
    rp += vec2(0.37, 0.61);
  }
  cRip *= cPud * min(1.0, uCoverRain.x * 2.0);
}` : ''}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += uCoverColor * cCoverM * uCoverGlow;');
    if (u.wet) sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform float uCoverWet;\nuniform vec3 uCoverSky;\nuniform vec2 uCoverRain;\nvoid main() {')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.05, cPud);')
      .replace('#include <opaque_fragment>', `float cF = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(normal))), 3.0);
outgoingLight = mix(outgoingLight, uCoverSky * 0.8, cPud * (0.08 + 0.75 * cF));
outgoingLight = mix(outgoingLight, uCoverSky, min(1.0, cRip) * 0.6);
#include <opaque_fragment>`);
    if (!leaf) return;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', LEAF_FNS + 'void main() {')
      .replace('//LEAF', `// the noise's grid turned off the axes: on a clipped hedge's flat side, lined up, it showed as square pixels
const mat3 lRot = mat3(0.788, -0.317, 0.528, 0.476, 0.858, -0.193, -0.392, 0.404, 0.827);
vec3 lP = lRot * vCoverPos * 13.0, lP2 = lRot * lP * 2.3 + 5.0;
float lFar = smoothstep(0.35, 1.1, length(fwidth(lP))), lFar2 = smoothstep(0.35, 1.1, length(fwidth(lP2)));   // too small to see from here: no glitter
float lFine = mix(lNoise(lP), 0.5, lFar) * 0.7 + mix(lNoise(lP2), 0.5, lFar2) * 0.3, lClump = lNoise(lRot * vCoverPos * 3.7);
// ragged edges, on round shapes only (a clipped hedge's flat side seen at a slant would turn to lace)
float lRim = abs(dot(normalize(vViewPosition), normalize(vNormal)));
if (length(fwidth(vNormal)) > 1e-4 && lRim < 0.5 * (lFine - 0.35) + 0.2 * (lClump - 0.5)) discard;
if (uLeafAutumn.x + uLeafAutumn.y > 0.001) {                           // each tree turns in its own shade
  float lT = lNoise(vec3(vCoverPos.x * 0.3, 3.0, vCoverPos.z * 0.3)), lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.72, 0.42, 0.07), vec3(0.6, 0.16, 0.05), smoothstep(0.25, 0.75, lT + 0.3 * (lClump - 0.5))), uLeafAutumn.x * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0, 0.8, 0.5) * lum * 0.8, uLeafAutumn.y * 0.7);
}
diffuseColor.rgb *= 0.62 + 0.5 * lFine + 0.36 * lClump;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec3 lBump = (vec3(lNoise(lP + 7.0), lNoise(lP + 19.0), lNoise(lP + 31.0)) - 0.5) * (1.0 - lFar)
           + (vec3(lNoise(lP2 + 7.0), lNoise(lP2 + 19.0), lNoise(lP2 + 31.0)) - 0.5) * 0.6 * (1.0 - lFar2);
normal = normalize(normal + (viewMatrix * vec4(lBump, 0.0)).xyz * 1.1);`);
  };
  m.customProgramCacheKey = () => (leaf ? 'leaf' : u.wet ? 'puddle' : 'cover') + (u.litter ? 'litter' : '') + (u.bare ? 'bare' : '') + (u.yard ? 'yard' : '') + (chained ? prevKey.call(m) : '');
  m.needsUpdate = true;
}

// The land round the plot melts into the sky: opaque at the plot's edge, gone FAR metres out.
// rect: the plot in three.js x/z [x0, z0, x1, z1]
const FAR = 26;
function patchFar(m, rect) {
  m.transparent = true;
  m.depthWrite = false;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uFarRect = { value: rect };
    sh.vertexShader = sh.vertexShader
      .replace('void main() {', 'varying vec2 vFarPos;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFarPos = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'varying vec2 vFarPos;\nuniform vec4 uFarRect;\nvoid main() {')
      .replace('#include <map_fragment>', `#include <map_fragment>
float farT = clamp(1.0 - length(max(max(uFarRect.xy - vFarPos, vFarPos - uFarRect.zw), 0.0)) / ${FAR.toFixed(1)}, 0.0, 1.0);
diffuseColor.a *= farT * farT * (3.0 - 2.0 * farT);`);
  };
  m.customProgramCacheKey = () => 'far';
  m.userData.farPatched = true;
}

// Glass reflects the sky: a Fresnel term mixes the sky's colour in, more at a slant (where real glass
// is a mirror) and less head-on (where you see through it), and makes the pane more opaque at a slant.
// Without it the pale blue glass at 30 % let the lawn through tinted cyan, and windows read green.
// Chains onto the smart walls' patch (window panes are wall meshes).
// After dark, from outside, a pane glows in the colour of the lamps that are lit behind it (_windowGlow):
// GLOW.n lamps at most, uGlowP: their place in x/y/z and their floor's level, uGlowC: colour times brightness.
// shell: a pane with no room drawn behind it (the floors the outside view shows as shells) glows fully.
const GLOW = { n: 24, reach: 4.2 };
const glowUniforms = () => ({ uGlowK: { value: 0 }, uGlowN: { value: 0 },
  uGlowP: { value: Array.from({ length: GLOW.n }, () => new THREE.Vector4()) },
  uGlowC: { value: Array.from({ length: GLOW.n }, () => new THREE.Vector3()) } });
function addGlow(sh, u, shell) {
  Object.assign(sh.uniforms, u);
  sh.vertexShader = sh.vertexShader.replace('void main() {', 'varying vec3 vGlowPos;\nvoid main() {')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader
    .replace('void main() {', `varying vec3 vGlowPos;
uniform float uGlowK;
uniform float uGlowN;
uniform vec4 uGlowP[${GLOW.n}];
uniform vec3 uGlowC[${GLOW.n}];
void main() {`)
    .replace('#include <opaque_fragment>', `if (uGlowK > 0.01) {
  vec3 gl = vec3(0.0);
  for (int i = 0; i < ${GLOW.n}; i++) {
    if (float(i) >= uGlowN) break;
    vec4 g = uGlowP[i];
    if (vGlowPos.y < g.w || vGlowPos.y > g.w + 2.6) continue;
    float near = 1.0 - smoothstep(0.4, ${GLOW.reach.toFixed(1)}, distance(vGlowPos, g.xyz));
    gl += uGlowC[i] * near * near;
  }
  float gm = max(gl.r, max(gl.g, gl.b)), gk = uGlowK * (1.0 - exp(-2.5 * gm)) * ${shell ? '0.9' : '0.45'};
  outgoingLight = mix(outgoingLight, gl / max(gm, 0.001) * ${shell ? '0.75' : '0.9'}, gk);
  diffuseColor.a = mix(diffuseColor.a, 1.0, gk * ${shell ? '0.9' : '0.5'});
}
#include <opaque_fragment>`);
}

function patchGlass(m, sky, glow) {
  const chained = !!m.userData.cutPatched, prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey;
  m.onBeforeCompile = (sh, r) => {
    if (chained) prev.call(m, sh, r);
    sh.uniforms.uGlassSky = sky;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 uGlassSky;\nvoid main() {')
      .replace('#include <opaque_fragment>', `float gF = pow(1.0 - abs(dot(normalize(vViewPosition), normalize(normal))), 2.0);
outgoingLight = mix(outgoingLight, uGlassSky, 0.45 + 0.45 * gF);
diffuseColor.a = mix(diffuseColor.a, 0.92, gF);
#include <opaque_fragment>`);
    addGlow(sh, glow, false);
  };
  m.customProgramCacheKey = () => 'glass' + (chained ? prevKey.call(m) : '');
  m.userData.glassPatched = true;
  m.needsUpdate = true;
}

// Temperature overlay: a diverging scale, blue (cold) - grey (the comfortable middle) - red (warm),
// from the dataviz reference palette. Indoors centred on 21 °C (18.5 full blue, 23.5 full red);
// outdoors its own range, centred on 10 °C (-5 full blue, 25 full red).
const TEMP = { cold: new THREE.Color('#2a78d6'), mid: new THREE.Color('#f0efec'), warm: new THREE.Color('#e34948'),
               inside: [21, 2.5], outside: [10, 15] };
function tempColor(v, [mid, span]) {
  const t = THREE.MathUtils.clamp((v - mid) / span, -1, 1);
  return TEMP.mid.clone().lerp(t < 0 ? TEMP.cold : TEMP.warm, Math.abs(t));
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// a picture's address from Home Assistant as a src attribute's value: http(s) (or relative to the page), blob and data:image only, else ''
const picSrc = (u) => {
  try { const p = new URL(u, document.baseURI); return /^(https?|blob):$/.test(p.protocol) || /^data:image\//i.test(p.href) ? esc(u) : ''; } catch { return ''; }
};
const OVERLAY_KEY = 'house3d-overlays2';     // v2: all overlays off by default (the first key saved temperature on)

// Smart walls, two techniques (as games do it):
// 1. Cutaway, as in The Sims (with full walls): whole wall segments that stand between the camera
//    and what it looks at are lowered to the cut height (1.25 m, where the lower wall has its cap):
//    outer walls whose outside faces the camera, inner walls on the camera's side of the target.
//    The parts above are discarded in the shader (uCutLow boxes, per wall, animated), so the edge is
//    clean and the far walls stay full height, like a dollhouse.
// 2. Near fade: walls within 2.6 m of the camera dither away (ordered dither, no sorting, depth and
//    shadows stay), for a camera low in a room or close to the façade in the outside view.
// Walls that never fade: those the user tapped to keep (pins), and with the camera inside the
// house (uCutIn) the outer walls and the façade, so you don't see out through them.
// The same rules in JS (cutAmount) let taps go through what is gone.
const CUT = { near: 2.6, ghost: 0.9, outs: 48, pins: 8, low: 64, gone: 16, paint: 24, h: 1.25 };   // paint: wall faces edit mode painted   // gone: walls edit mode moved or removed   // ghost 0.9 = a 10 % trace stays
function cutUniforms() {
  const v4 = (n) => Array.from({ length: n }, () => new THREE.Vector4());
  return { uCutCam: { value: new THREE.Vector3() }, uCutOn: { value: 0 }, uCutIn: { value: 0 }, uCutFull: { value: 0 },
           uCutOut: { value: v4(CUT.outs) }, uCutOutY: { value: v4(CUT.outs) }, uCutOutN: { value: 0 },
           uCutPin: { value: v4(CUT.pins) }, uCutPinY: { value: v4(CUT.pins) }, uCutPinN: { value: 0 },
           uCutLow: { value: v4(CUT.low) }, uCutLowY: { value: v4(CUT.low) }, uCutLowN: { value: 0 },
           uCutGone: { value: v4(CUT.gone) }, uCutGoneY: { value: v4(CUT.gone) }, uCutGoneN: { value: 0 },
           uPaint: { value: v4(CUT.paint) }, uPaintY: { value: v4(CUT.paint) }, uPaintC: { value: Array.from({ length: CUT.paint }, () => new THREE.Vector3()) }, uPaintN: { value: 0 } };
}
function cutIn(r, y, p) {                              // r: (x0, z0, x1, z1), y: (y0, y1, cos - 1, sin) in three.js
  const x = p.x * (1 + y.z) - p.z * y.w, z = p.x * y.w + p.z * (1 + y.z);
  return x >= r.x && x <= r.z && z >= r.y && z <= r.w && p.y >= y.x && p.y <= y.y;
}
// A wall box of a building with a place of its own (#603): where cutTurn() takes a point, a box given in the
// building's own metres (three.js x/z) lies moved by dx, dz; (c, s) go in the box's y.zw.
function cutFrame(frame) {
  if (!frame) return { dx: 0, dz: 0, c: 0, s: 0 };
  const a = THREE.MathUtils.degToRad(frame.rot), o = toOwn(frame, [0, 0]);
  return { dx: -o[0], dz: o[1], c: Math.cos(a) - 1, s: Math.sin(a) };
}
function cutPinned(u, p) {
  for (let i = 0; i < u.uCutPinN.value; i++) if (cutIn(u.uCutPin.value[i], u.uCutPinY.value[i], p)) return true;
  return false;
}
function cutLowered(u, p) {
  for (let i = 0; i < u.uCutLowN.value; i++) if (cutIn(u.uCutLow.value[i], u.uCutLowY.value[i], p)) return true;
  return false;
}
function cutKept(u, p, ext) {                          // a wall point that does not fade near the camera
  if (!u.uCutIn.value) return false;
  if (ext) return true;
  for (let i = 0; i < u.uCutOutN.value; i++) if (cutIn(u.uCutOut.value[i], u.uCutOutY.value[i], p)) return true;
  return false;
}
function cutGone(u, p) {                               // a wall edit mode moved or removed (house-3d-walls.js)
  for (let i = 0; i < u.uCutGoneN.value; i++) if (cutIn(u.uCutGone.value[i], u.uCutGoneY.value[i], p)) return true;
  return false;
}
function cutAmount(u, p, ext) {                        // 0 = wall shown, 1 = gone (lowered, or faded before the ghost)
  if (cutGone(u, p)) return 1 / CUT.ghost;
  if (!u.uCutOn.value || cutPinned(u, p)) return 0;
  if (cutLowered(u, p)) return 1 / CUT.ghost;
  if (cutKept(u, p, ext)) return 0;
  const dist = p.distanceTo(u.uCutCam.value);
  const t = THREE.MathUtils.clamp((dist - CUT.near * 0.6) / (CUT.near * 0.4), 0, 1);
  return 1 - t * t * (3 - 2 * t);
}
// Hidden faces in the floors. A floor is built of boxes (the slab, the finishes on it), and where two
// boxes meet, or a finish sinks into the slab, their side faces stand inside the floor with their top
// edge right under its surface. From a camera low in a room, looking along the floor, such a face is
// seen edge on, its depth is too coarse, and its top edge shows through the surface as a dotted line
// along the view (game mode). A side face is dropped when what is in front of it is inside the floor:
// the nearest level face above that point faces up (the top of a box it is in), within 0.3 m.
function dropInnerFloorFaces(meshes) {
  const tops = [], v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3();
  const tri = (m, i, idx) => { for (let c = 0; c < 3; c++) v[c].fromBufferAttribute(m.geometry.attributes.position, idx ? idx[i + c] : i + c).applyMatrix4(m.matrixWorld); };
  for (const m of meshes) {
    const idx = m.geometry.index && m.geometry.index.array, cnt = idx ? idx.length : m.geometry.attributes.position.count;
    for (let i = 0; i < cnt; i += 3) {
      tri(m, i, idx);
      n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).normalize();
      if (Math.abs(n.y) > 0.99) tops.push({ a: v[0].clone(), b: v[1].clone(), c: v[2].clone(), up: n.y > 0 });
    }
  }
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 1, 0)), hit = new THREE.Vector3();
  const inside = (p) => {
    ray.origin.copy(p);
    let best = 0.3, up = false;
    for (const t of tops) {
      if (!ray.intersectTriangle(t.a, t.b, t.c, false, hit)) continue;
      const d = hit.y - p.y;
      if (d > 0 && d < best) { best = d; up = t.up; }
    }
    return up;
  };
  let dropped = 0;
  for (const m of meshes) {
    const g = m.geometry, idx = g.index && g.index.array, cnt = idx ? idx.length : g.attributes.position.count;
    const keep = [];
    for (let i = 0; i < cnt; i += 3) {
      tri(m, i, idx);
      n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).normalize();
      if (Math.abs(n.y) < 0.01) {
        const p = v[0].clone().add(v[1]).add(v[2]).divideScalar(3).addScaledVector(n, 0.01);
        p.x += 1.3e-4; p.z += 0.7e-4;                   // not exactly on a seam between two tops
        if (inside(p)) { dropped++; continue; }
      }
      keep.push(i);
    }
    if (keep.length * 3 === cnt) continue;
    const ni = [];
    for (const i of keep) for (let c = 0; c < 3; c++) ni.push(idx ? idx[i + c] : i + c);
    const geo = g.clone();
    geo.setIndex(ni);
    m.geometry = geo;
  }
  return dropped;
}

// Every lamp's light is in every shader, lit or not (changing their number rebuilds the shaders, which
// stutters), and three.js works out the full shading for each of them at every pixel. Skip it where a
// lamp is off or out of reach: the result is the same, and a frame takes a fraction of the time.
(() => {
  const key = 'lights_fragment_begin', call = /^([ \t]*)(RE_Direct\( directLight,.*\);)$/gm;
  const [head, dir] = THREE.ShaderChunk[key].split('#if ( NUM_DIR_LIGHTS > 0 )');
  if (dir === undefined) { console.warn('house-3d-card: three.js has changed, unlit lamps are not skipped'); return; }
  let h = head.replace(call, '$1if ( directLight.visible ) { $2 }');
  // a garden material (HOUSE_N rectangles, tested by HOUSE_IN(w, m)) takes no light from a lamp in the house
  const shut = (v) => `\n\t\t#ifdef HOUSE_N\n\t\tif ( hOutside && directLight.visible && hInHouse( ${v}.position, 0.15 ) ) directLight.visible = false;\n\t\t#endif`;
  const pt = 'getPointLightInfo( pointLight, geometryPosition, directLight );', sp = 'getSpotLightInfo( spotLight, geometryPosition, directLight );';
  if (h.includes(pt) && h.includes(sp) && h.includes('vec3 geometryPosition = - vViewPosition;')) {
    const gp = 'vec3 geometryPosition = - vViewPosition;';
    h = h.replace(pt, pt + shut('pointLight')).replace(sp, sp + shut('spotLight'))
      .replace(gp, gp + '\n#ifdef HOUSE_N\nbool hOutside = ! hInHouse( geometryPosition, 0.0 );\n#endif');
    THREE.ShaderChunk.lights_pars_begin += `
#ifdef HOUSE_N
bool hInHouse( vec3 v, float m ) {
  vec3 w = transpose( mat3( viewMatrix ) ) * ( v - viewMatrix[ 3 ].xyz );
  return HOUSE_IN( w, m );
}
#endif
`;
  } else console.warn('house-3d-card: three.js has changed, indoor light reaches the garden');
  THREE.ShaderChunk[key] = h + '#if ( NUM_DIR_LIGHTS > 0 )' + dir;
})();

// The sun's shadow map covers the plot only: shadows fade out towards its edge instead of ending in a straight line.
(() => {
  const key = 'shadowmap_pars_fragment', from = 'return mix( 1.0, shadow, shadowIntensity );', src = THREE.ShaderChunk[key];
  if (!src.includes(from)) { console.warn('house-3d-card: three.js has changed, shadows end sharply at the edge'); return; }
  THREE.ShaderChunk[key] = src.replace(from, `vec2 shEdge = min( shadowCoord.xy, 1.0 - shadowCoord.xy );
return mix( 1.0, shadow, shadowIntensity * smoothstep( 0.0, 0.08, min( shEdge.x, shEdge.y ) ) );`);
})();

// Under a whole wall the cut face lies inside it, and its edge showed through as a row of dark dots:
// with full walls it is drawn only where the wall above is (being) lowered, or fades near the camera.
const CAP_OPEN = `bool cutCapOpen(vec3 p) {
  if (uCutOn < 0.5 || cutPinned(p + vec3(0., 0.02, 0.))) return false;
  for (int i = 0; i < ${CUT.low}; i++) {
    if (float(i) >= uCutLowN) break;
    vec4 b = uCutLow[i], y = uCutLowY[i];
    vec2 q = cutTurn(y, p);
    if (q.x >= b.x && q.x <= b.z && q.y >= b.y && q.y <= b.w && y.y > p.y && y.x > p.y - 0.1 && y.x < p.y + 2.2) return true;
  }
  return length(p - uCutCam) < ${CUT.near.toFixed(2)};
}`;

// upper: a wall's part above the cut. It is lowered from a little below the cut, so that its bottom edge,
// which reaches into the part below, leaves no dashed line of stray pixels on the cut face.
const CAP = /^(Wall cut|Vägg ?snitt)$/;     // the walls' dark cut faces
function patchCutaway(m, u, ext, upper) {
  m.userData.cutPatched = true;
  const own = { uCutExt: { value: ext ? 1 : 0 }, uCutDown: { value: upper ? 0.03 : 0 } };
  const cap = CAP.test(m.name);                       // a shader of its own: the extra test slowed every wall down     // façade and outside windows: outer by definition
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, own);
    sh.vertexShader = sh.vertexShader
      // centroid: with antialiasing a pixel on a wall's edge is otherwise given a position just outside the
      // wall, so outside its box too, and the edges of lowered walls stayed behind as dotted lines in the air
      .replace('void main() {', 'centroid varying vec3 vCutPos;\nvoid main() {')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCutPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `centroid varying vec3 vCutPos;
uniform vec3 uCutCam;
uniform float uCutOn;
uniform float uCutIn;
uniform vec4 uCutLow[${CUT.low}];
uniform vec4 uCutLowY[${CUT.low}];
uniform float uCutLowN;
uniform float uCutDown;
${cap ? 'uniform float uCutFull;' : ''}
uniform float uCutExt;
uniform vec4 uCutOut[${CUT.outs}];
uniform vec4 uCutOutY[${CUT.outs}];
uniform float uCutOutN;
uniform vec4 uCutPin[${CUT.pins}];
uniform vec4 uCutPinY[${CUT.pins}];
uniform float uCutPinN;
uniform vec4 uCutGone[${CUT.gone}];
uniform vec4 uCutGoneY[${CUT.gone}];
uniform float uCutGoneN;
uniform vec4 uPaint[${CUT.paint}];
uniform vec4 uPaintY[${CUT.paint}];
uniform vec3 uPaintC[${CUT.paint}];
uniform float uPaintN;
// y.zw: (cos - 1, sin) of a turned building's walls (#603), whose boxes are given turned back; (0, 0) elsewhere
vec2 cutTurn(vec4 y, vec3 p) {
  return vec2(p.x * (1.0 + y.z) - p.z * y.w, p.x * y.w + p.z * (1.0 + y.z));
}
bool cutInBox(vec4 r, vec4 y, vec3 p) {
  vec2 q = cutTurn(y, p);
  return q.x >= r.x && q.x <= r.z && q.y >= r.y && q.y <= r.w && p.y >= y.x && p.y <= y.y;
}
bool cutGone(vec3 p) {
  for (int i = 0; i < ${CUT.gone}; i++) { if (float(i) >= uCutGoneN) break; if (cutInBox(uCutGone[i], uCutGoneY[i], p)) return true; }
  return false;
}
bool cutPinned(vec3 p) {
  for (int i = 0; i < ${CUT.pins}; i++) { if (float(i) >= uCutPinN) break; if (cutInBox(uCutPin[i], uCutPinY[i], p)) return true; }
  return false;
}
bool cutLowered(vec3 p) {
  for (int i = 0; i < ${CUT.low}; i++) { if (float(i) >= uCutLowN) break; if (cutInBox(uCutLow[i], uCutLowY[i] - vec4(uCutDown, 0., 0., 0.), p)) return true; }
  return false;
}
${cap ? CAP_OPEN : ''}
bool cutKept(vec3 p) {
  if (uCutIn < 0.5) return false;
  if (uCutExt > 0.5) return true;
  for (int i = 0; i < ${CUT.outs}; i++) { if (float(i) >= uCutOutN) break; if (cutInBox(uCutOut[i], uCutOutY[i], p)) return true; }
  return false;
}
float cutBayer(vec2 p) {
  const float m[16] = float[16](0., 8., 2., 10., 12., 4., 14., 6., 3., 11., 1., 9., 15., 7., 13., 5.);
  ivec2 q = ivec2(mod(floor(p), 4.0));
  return (m[q.x + q.y * 4] + 0.5) / 16.0;
}
void main() {
if (uCutGoneN > 0.5 && cutGone(vCutPos)) discard;
${cap ? 'if (uCutFull > 0.5 && !cutCapOpen(vCutPos)) discard;' : ''}
if (uCutOn > 0.5 && !cutPinned(vCutPos)) {
  if (cutLowered(vCutPos)) discard;
  if (!cutKept(vCutPos)) {
    float f = 1.0 - smoothstep(${(CUT.near * 0.6).toFixed(2)}, ${CUT.near.toFixed(2)}, length(vCutPos - uCutCam));
    if (f * ${CUT.ghost.toFixed(2)} > cutBayer(gl_FragCoord.xy)) discard;
  }
}`);
  };
  // a wall face painted in edit mode (house-3d-walls.js): the faces lying in its plane (a thin slab), facing
  // across it (yUP.zw: the face's direction), take its colour; the wall's object and material stay one
  const ob = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    ob(sh, r);
    sh.fragmentShader = sh.fragmentShader.replace('vec4 diffuseColor = vec4( diffuse, opacity );', `vec4 diffuseColor = vec4( diffuse, opacity );
if (uPaintN > 0.5) {
  vec3 pn = normalize(cross(dFdx(vCutPos), dFdy(vCutPos)));
  for (int i = 0; i < ${CUT.paint}; i++) {
    if (float(i) >= uPaintN) break;
    if (cutInBox(uPaint[i], vec4(uPaintY[i].xy, 0.0, 0.0), vCutPos) && abs(dot(pn, vec3(uPaintY[i].z, 0.0, uPaintY[i].w))) > 0.8) diffuseColor.rgb = uPaintC[i];
  }
}`);
  };
  m.customProgramCacheKey = () => (cap ? 'cutcap' : 'cut');
  m.needsUpdate = true;
}

// Quality for quality: auto. iPhones/iPads and Apple GPUs get full quality; Android (also
// tablets whose browser asks for the desktop site: Linux with a touch screen) and slow or
// software GPUs get low. A device that turned out slow (see _adapt) is remembered.
const QUALITY_KEY = 'house3d-quality';
function autoQuality() {
  try { if (localStorage.getItem(QUALITY_KEY) === 'low') return 'low'; } catch (e) { /* no storage */ }
  const ua = navigator.userAgent, touch = navigator.maxTouchPoints || 0;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const android = /Android/i.test(ua) || (/Linux/.test(ua) && touch > 0);
  let gpu = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    gpu = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
    const lose = gl && gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (e) { /* no WebGL info */ }
  if (ios || /Apple/i.test(gpu)) return 'high';
  if (android || /Mali|PowerVR|Vivante|VideoCore|SwiftShader|llvmpipe|Adreno \(TM\) [1-5]\d\d/i.test(gpu)) return 'low';
  return (navigator.hardwareConcurrency || 8) <= 2 ? 'low' : 'high';
}

// The viewer's own graphics choice (⚙ → Graphics), per browser: {quality: auto|high|low, res: 0 (auto) | pixel ratio}.
// It wins over the card's quality config; a poster ignores it.
const GFX_KEY = 'house3d-graphics';
const GFX_RES = [0, 1, 1.5, 2];
function gfxPrefs() {
  try { return JSON.parse(localStorage.getItem(GFX_KEY) || '{}') || {}; } catch (e) { return {}; }
}

export class HouseCore {
  // ------------------------------------------------------------------ the viewer's own (#78)
  // `host` is the card (ha-house3d) or, for any other host, a BareHost (host.ts). Every name the host owns
  // (HOST_NAMES: its DOM, its panels, its config) reads and writes through to it, so the methods below,
  // ported from the card, run unchanged.
  constructor(el, opts, host) {
    this._opts = opts || {};
    this._t0 = performance.now();                      // time to first frame (#272)
    this._modelSrc = this._opts.model;
    this._strict = !!this._opts.strict;
    this._nowFn = typeof this._opts.now === 'function' ? this._opts.now : null;
    this._place = this._opts.place || {};
    this._events = new Map();
    this._stateSrc = null;
    this._unsubStates = null;
    this._actions = this._opts.actions || null;
    this._dry = { on: false, pinned: false };
    this._status = 'offline';
    forwardNames(this, host, HOST_NAMES);
    // what the card's setConfig and DOM set before the scene started (a host's own values replace them)
    this._fullWalls = true;
    this._dryLoad();
    this._smartWalls = this._config.smart_walls !== false;
    this._showTemps = this._config.temperatures === true;
    this._showBat = this._config.batteries === true;
    this._showDev = false;
    // twin layers (#242): lighting and availability here, temperature is _showTemps (the host may replace them)
    const startLayers = layerList(this._opts.layers ?? this._config.layers ?? DEFAULT_LAYERS);
    this._lightLayer = startLayers.includes('lighting');
    this._showAvail = startLayers.includes('availability');
    if (startLayers.includes('temperature')) this._showTemps = true;
    this._availTags = [];
    this._site = siteFrom({});
    this._floor = this._config.floor;
    if (host._attachCore) host._attachCore(this);
    this._readyP = new Promise((res, rej) => { this._readyRes = res; this._readyRej = rej; });
    this._readyP.catch(() => {});
    const reg = this._opts.register;
    if (reg && reg.subscribe) this._unsubReg = reg.subscribe(() => this._invalidate());
  }

  // A state source's event (or a new source): the states the house shows are the source's, in the shape
  // of Home Assistant's hass (the ported code reads this._hass). A burst of changes is applied once per
  // frame: the first one at the next frame (or within 100 ms where frames are paused), the rest with it.
  _setStates(src) {
    if (this._unsubStates) { this._unsubStates(); this._unsubStates = null; }
    this._stateSrc = src || null;
    if (src) this._unsubStates = src.subscribe(() => this._statesChanged());
    this._statesChanged();
  }

  _composeHass() {
    const src = this._stateSrc;
    if (!src) return null;
    const base = this._hassBase() || {}, reg = (src.registry && src.registry()) || {}, p = this._place;
    const config = base.config || { latitude: p.latitude, longitude: p.longitude, time_zone: p.timeZone };
    return { ...base, states: src.snapshot(), areas: reg.areas || base.areas || {}, entities: reg.entities || base.entities || {},
      devices: reg.devices || base.devices || {}, config, ...(base.language ? {} : { language: this._opts.language }) };
  }

  _statesChanged() {
    if (this._disposed) return;
    this._hass = this._composeHass();
    const st = this._stateSrc ? this._stateSrc.status : 'offline';
    if (st !== this._status) { this._status = st; this._showStatus(st); }
    if (!this._hass || this._hassDue) return;
    this._hassDue = true;
    const go = () => {
      if (!this._hassDue || this._disposed) return;
      this._hassDue = false;
      cancelAnimationFrame(raf); clearTimeout(to);
      if (this._ready) this._applyStates();
      else { this._alarmHook(this._simHass()); if (this._dash) this._dash.hass(this._simHass()); }   // the alarm chip and view-only lock (house-3d-alarm.js)
      this._afterStates();                          // the card: its poster lists the alerts and low batteries the states count
    };
    const raf = requestAnimationFrame(go), to = setTimeout(go, 100);
  }

  // stale and disconnected sources: the last states stay, marked as such
  _showStatus(st) {
    const opt = this._opts.statusBadge, bad = (st === 'stale' || st === 'disconnected') && opt !== false;
    if (!bad) { if (this._statusEl) { this._statusEl.remove(); this._statusEl = null; } return; }
    if (!this._statusEl) {
      const d = (this._statusEl = document.createElement('div'));
      d.className = 'hv-status';
      d.style.cssText = `position:absolute;left:50%;top:${Number(opt && opt.top) || 10}px;transform:translateX(-50%);padding:3px 10px;border-radius:999px;' +
        'background:rgba(170,30,30,0.85);color:#fff;font:500 12px sans-serif;pointer-events:none;z-index:4`;
      this._wrap.appendChild(d);
    }
    this._statusEl.textContent = st === 'stale' ? tr('Not updated lately') : tr('Disconnected: the last known states');
  }

  _emit(type, e) {
    const l = this._events.get(type);
    if (l) for (const cb of [...l]) { try { cb(e); } catch (err) { console.error('house viewer', type, err); } }
  }

  // things only the host can do: Home Assistant's dialogs and navigation, Studio's panels
  _request(r) {
    if (r.type === 'more-info' && this._dry.on) {    // a detail dialog could expose controls (locks, covers): not in a dry run
      const act = { domain: String(r.entityId).split('.')[0], service: 'more-info', data: { entity_id: r.entityId } };
      this._dryNote(dryRunNote(act));
      this._emit('action', { action: act, result: 'dry-run' });
      return false;
    }
    this._emit('request', r); return true;
  }

  // dry run (#407): per browser, pinned by the option or ?dry_run=1
  _dryLoad() {
    let stored = null, search = '';
    try { stored = localStorage.getItem(DRY_RUN_KEY); } catch (e) { /* no storage */ }
    try { search = location.search; } catch (e) { /* no location */ }
    this._dry = dryRunState(this._opts.dryRun === true || this._config.dry_run === true ? true : undefined, search, stored);
  }
  getDryRun() { return { ...this._dry }; }
  setDryRun(on) {
    if (this._dry.pinned) return;
    this._dry = { ...this._dry, on: !!on };
    try { localStorage.setItem(DRY_RUN_KEY, on ? 'on' : 'off'); } catch (e) { /* private mode */ }
    this._emit('dryrun', this.getDryRun());
  }
  _dryNote(text) {
    if (!this._wrap) return;
    if (!this._dryEl) {
      const d = (this._dryEl = document.createElement('div'));
      d.className = 'hv-dryrun';
      d.style.cssText = 'position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:4px 12px;border-radius:999px;' +
        'background:rgba(20,20,20,0.85);color:#fff;font:500 12px sans-serif;pointer-events:none;z-index:4;max-width:90%';
      this._wrap.appendChild(d);
    }
    this._dryEl.textContent = text; this._dryEl.style.display = '';
    clearTimeout(this._dryTimer);
    this._dryTimer = setTimeout(() => { if (this._dryEl) this._dryEl.style.display = 'none'; }, 3000);
  }

  // an action, through the host's ActionAdapter: only what it allows (otherwise the tap only selected, which
  // the pointer already said). 'action' events: pending, then the result; not allowed: denied only
  _perform(domain, service, data) {
    const a = this._actions, act = { domain, service, data };
    if (this._dry.on) {                              // dry run (#407): the single guard; nothing is sent, nothing faked
      this._dryNote(dryRunNote(act));
      this._emit('action', { action: act, result: 'dry-run' });
      return guardAction(true, act, () => Promise.resolve('done'));
    }
    if (!a || !actionAllowed(a.allowed, act)) {
      this._emit('action', { action: act, result: 'denied' });
      return Promise.resolve('denied');
    }
    this._emit('action', { action: act, result: 'pending' });
    return a.perform(act).catch(() => 'denied').then((r) => { this._emit('action', { action: act, result: r }); return r; });
  }

  _clock() { return this._nowFn ? this._nowFn() : new Date(); }

  async _load() {
    const m = this._modelSrc || {};
    const bust = (u) => (/^(blob|data):/.test(u) ? u : u + (u.includes('?') ? '&' : '?') + 'v=' + (this._config.version || '1'));
    let gltf, twin;
    try {
      [gltf, twin] = await Promise.all([
        new GLTFLoader().loadAsync(bust(m.glbUrl)),
        m.twin ? Promise.resolve(m.twin) : fetch(bust(m.twinUrl)).then((res) => { if (!res.ok) throw new Error('twin.json: HTTP ' + res.status); return res.json(); }),
      ]);
    } catch (err) { throw new ViewerError('load', String((err && err.message) || err)); }
    const pc = checkPair(gltf.parser.json, twin, { expect: m.buildId, strict: this._strict });
    if (!pc.ok) throw new ViewerError('pair', pc.error);
    for (const w of pc.warnings) console.warn('house viewer:', w);
    this._pair = pc;
    return [gltf, twin];
  }

  _fail(code, err) {
    // by name, not instanceof: a dev-server hot reload can leave the imported class unset, and the
    // original error must still come through
    const msg = String((err && err.message) || err);
    let e = err;
    if (!(err && err.name === 'ViewerError')) {
      try { e = new ViewerError(code, msg); } catch { e = Object.assign(new Error(msg), { name: 'ViewerError', code }); }
    }
    if (code === 'internal') console.error('house viewer:', err);
    this._emit('error', { code: e.code, message: e.message });
    this._readyRej(e);
  }

  // ---------------------------------------------------------------- start
  async _start() {
    const pref = this._config.poster || this._config.explicitGraphics ? {} : gfxPrefs();
    // Rendering profile (#272, profiles.ts): MountOptions.profile (card config `profile`) wins, then this browser's
    // Graphics choice, then the old `quality` (low → draft, high → studio, auto → by device).
    const asked = profileName(this._opts.profile) || profileName(this._config.profile);
    const q = asked ? asked : ['auto', 'high', 'low'].includes(pref.quality) ? pref.quality : this._config.quality;
    this._auto = !asked && q === 'auto';
    const req = asked || (this._auto ? (autoQuality() === 'low' ? 'draft' : 'studio') : profileName(q) || 'studio');
    this._profReq = req;
    this._prof = PROFILES[req];
    this._profWhy = null;
    // the first-frames watch steps down when asked (profileFallback), and always for auto
    this._profWatch = this._opts.profileFallback ?? this._auto;
    this._low = this._prof.name === 'draft';
    this._res = GFX_RES.includes(Number(pref.res)) ? Number(pref.res) : 0;   // 0: the quality decides
    // the start view per device type and the saved view (view.ts)
    const viewMod = this._config.poster ? null : Promise.resolve({ View });
    if (this._config.poster && await this._posterStart()) return;   // the card's poster: stills first (house-3d-poster.js)
    try {
      this._renderer = new THREE.WebGLRenderer({ antialias: this._prof.antialias, alpha: true, powerPreference: 'high-performance' });
    } catch (err) {
      this._fail('webgl', err);
      return this._fallback();
    }
    if (this._disposed) return this._renderer.dispose();
    const r = this._renderer;
    // a GPU without what the profile needs (shadow map size, float targets for SSAO) gets the next one down
    const fit = fitCaps(this._prof.name, { maxTextureSize: r.capabilities.maxTextureSize, maxAnisotropy: r.capabilities.getMaxAnisotropy(),
      floatTargets: r.capabilities.isWebGL2 ? r.extensions.has('EXT_color_buffer_float') || r.extensions.has('EXT_color_buffer_half_float') : r.extensions.has('EXT_color_buffer_half_float') });
    if (fit.reason) this._stepProfile(fit.profile, fit.reason, true);
    // a poster is rendered rarely, so it can afford more pixels than the screen has (sharper edges)
    this._setPR(this._poster ? Math.min(2, Math.max(1.5, window.devicePixelRatio || 1)) * (Number(this._config.scale) || 1)
                : this._res || pixelRatioFor(this._prof, window.devicePixelRatio || 1, 0, 0));
    this._pr0 = this._prWant;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.shadowMap.enabled = this._prof.shadows !== 'off';
    r.shadowMap.type = this._prof.shadows === 'basic' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    r.shadowMap.autoUpdate = false;
    this._wrap.insertBefore(r.domElement, this._wrap.firstChild);

    this._scene = new THREE.Scene();
    this._camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, CAMERA.near, CAMERA.far);
    this._controls = new OrbitControls(this._camera, r.domElement);
    // Zoom (wheel or pinch) goes towards the pointer, so you can zoom straight into a room; pan
    // (right-drag or two fingers) slides along the ground. Floor buttons reset the view.
    Object.assign(this._controls, { enablePan: true, screenSpacePanning: false, zoomToCursor: true, enableDamping: false,
                                    minDistance: 2.5, maxDistance: 80, minPolarAngle: 0.05, maxPolarAngle: 1.5,
                                    rotateSpeed: 0.6, zoomSpeed: 1.2, panSpeed: 0.9 });
    this._controls.addEventListener('change', () => {
      this._cameraMoved();
      if (this._game) return this._invalidate();       // the camera follows the figure
      const t = this._controls.target;                 // keep the view over the plot
      const P = this._pan || { x0: -14, x1: 14, z0: -12, z1: 8 };
      const cx = THREE.MathUtils.clamp(t.x, P.x0, P.x1), cz = THREE.MathUtils.clamp(t.z, P.z0, P.z1);
      if (cx !== t.x || cz !== t.z) {
        const d = new THREE.Vector3(cx - t.x, 0, cz - t.z);
        t.add(d);
        this._camera.position.add(d);
      }
      this._invalidate();
    });

    // Soft light from all around (a neutral studio room, pre-filtered): materials get depth, gloss
    // and reflections instead of the flat look of hemisphere light alone. Its strength follows the
    // daylight (_lightSky). Not on low quality: the pre-filtering costs a moment on slow GPUs.
    if (this._prof.environment) {
      const pm = new THREE.PMREMGenerator(r), room = new RoomEnvironment();
      this._envRT = pm.fromScene(room, 0.04);           // (kept to be released by dispose())
      this._scene.environment = this._envRT.texture;
      room.dispose();
      pm.dispose();
    }
    this._hemi = new THREE.HemisphereLight(0xdfeaff, 0x8a8478, 0.9);
    this._sun = new THREE.DirectionalLight(0xfff2e0, 3);
    this._sun.castShadow = this._prof.shadows !== 'off';
    this._sun.shadow.mapSize.set(this._prof.shadowMapSize || 2048, this._prof.shadowMapSize || 2048);
    this._sun.shadow.bias = -0.0005;
    this._sun.shadow.normalBias = 0.03;
    Object.assign(this._sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 80 });
    // a weak light from the side away from the sun, so walls and roofs in shade keep their colour
    this._fill = new THREE.DirectionalLight(0xdfe8ff, 0);
    this._scene.add(this._hemi, this._sun, this._sun.target, this._fill, this._fill.target);

    try {
      const [gltf, twin] = await this._load();
      if (this._disposed) { disposeTree(gltf.scene); return; }
      this._setupModel(gltf.scene, twin);
      this._setupWeather();
      if (twin.example) this._exampleHint();
    } catch (err) {
      console.error('house-3d-card', err);
      delete this._msg.dataset.loading;
      this._msg.textContent = tr('Could not load the house model');
      this._fail('load', err);
      return;
    }
    this._msg.remove();
    await this._setupAO();
    if (this._disposed) return;
    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(this._wrap);
    this._resize();
    this._bindPointer();
    this._bindKeys();
    this._splitOutside();
    this._ready = true;
    this._makeFloorButtons();                           // the card: one button per floor, bottom to top
    if (this._style && this._style !== 'material') this.setStyle(this._style, true);   // asked for before the model was there
    if (!this._floor || (this._floor !== 'outdoor' && this._floor !== 'all' && !this._floors[this._floor])) this._floor = this._base;
    const vm = viewMod && await viewMod;
    if (vm) { this._view = new vm.View(this); this._floor = this._view.startFloor(); }
    if (this._opts.camera && this._opts.camera.floor && (this._opts.camera.floor === 'outdoor' || this._opts.camera.floor === 'all' || this._floors[this._opts.camera.floor])) this._floor = this._opts.camera.floor;
    this._setFloor(this._floor, true);
    if (this._view) { this._view.applySaved(); if (this._viewUi) this._view.build(this._viewUi.cfg, this._viewUi.tools, this._viewUi.close); }
    if (this._opts.camera) this._setCam(this._opts.camera, false);
    this._applyStates(true);
    if (this._seasonWant !== undefined) this.setSeason(this._seasonWant);   // asked for before the model was there
    this._readyRes();
    this._emit('ready', { buildId: this._pair ? this._pair.buildId : null, floors: byHeight(this._floors) });
    this._afterReady();                                 // the card: dashboard, poster, devices, energy, info, edits
  }

  // ---------------------------------------------------------------- camera, in house metres
  // three.js is y up with -z north; the house is z up, y north (b2t)
  _getCam() {
    const c = this._camera, t = this._controls ? this._controls.target : new THREE.Vector3();
    if (!c) return { floor: this._floor || 'all', target: [0, 0, 0], distance: 0, azimuth: 0, polar: 0, mode: 'perspective' };
    const o = c.position.clone().sub(t), d = o.length() || 1e-9;
    const az = (THREE.MathUtils.radToDeg(Math.atan2(o.x, -o.z)) + 360) % 360;
    const pol = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(o.y / d, -1, 1)));
    const r = (v) => Math.round(v * 1e4) / 1e4;
    return { floor: this._floor || 'all', target: [r(t.x), r(-t.z), r(t.y)], distance: r(d), azimuth: r(az), polar: r(pol), mode: 'perspective' };
  }

  _setCam(c, animate) {
    if (!c || !this._camera) return;
    if (c.floor && c.floor !== this._floor && (c.floor === 'outdoor' || c.floor === 'all' || (this._floors && this._floors[c.floor]))) this._setFloor(c.floor, !animate);
    const cur = this._getCam();
    const tg = c.target || cur.target, dist = c.distance ?? cur.distance, az = THREE.MathUtils.degToRad(c.azimuth ?? cur.azimuth);
    const pol = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(c.polar ?? cur.polar, 0.5, 89.5));
    const t = b2t(tg), h = Math.sin(pol) * dist;
    const off = new THREE.Vector3(Math.sin(az) * h, Math.cos(pol) * dist, -Math.cos(az) * h);
    this._focus = this._focusTo = null;
    this._controls.target.copy(t);
    this._camera.position.copy(t).add(off);
    this._camera.lookAt(t);
    this._controls.update();
    this._invalidate();
  }

  _cameraMoved() {
    if (this._camDue || !this._events.get('camera')) return;
    this._camDue = requestAnimationFrame(() => { this._camDue = 0; if (!this._disposed) this._emit('camera', this._getCam()); });
  }

  // ---------------------------------------------------------------- dispose
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this._ready = false;
    if (this._map) { for (const img of this._map.tiles) { img.onload = null; img.src = ''; } if (this._map.attr) this._map.attr.remove(); this._map = null; }
    if (this._raf) cancelAnimationFrame(this._raf);
    if (this._camDue) cancelAnimationFrame(this._camDue);
    this._raf = 0;
    clearInterval(this._simTimer);
    clearInterval(this._layerTimer); clearTimeout(this._dryTimer);
    if (this._unsubStates) { this._unsubStates(); this._unsubStates = null; }
    if (this._unsubReg) { this._unsubReg(); this._unsubReg = null; }
    this._stateSrc = null; this._actions = null;
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._controls) this._controls.dispose();
    this._dropAO();
    // everything the scene and the core hold: geometries, materials and their textures, lights' shadow maps
    const seen = new Set();
    if (this._scene) {
      disposeTree(this._scene, seen);
      if (this._envRT) this._envRT.dispose();
      if (this._scene.background && this._scene.background.isTexture) this._scene.background.dispose();
    }
    for (const v of Object.values(this)) disposeAny(v, seen, 0);
    const r = this._renderer;
    if (r) {
      this._memory = { geometries: r.info.memory.geometries, textures: r.info.memory.textures };
      r.renderLists.dispose();
      r.dispose();
      r.forceContextLoss();
      r.domElement.remove();
    }
    if (this._statusEl) this._statusEl.remove();
    for (const el of this._tags || []) if (el && el.el && el.el.remove) el.el.remove();
    this._events.clear();
    this._detach();                                     // the host lets go (the bare host removes its wrap)
  }


  // a hall or entrance on a floor (by its key or name), where game mode puts the figure
  _hallOn(key) {
    const HALL = /^(entr|hall|foyer|landing|corridor|k(a|ä)llarhall)/i;
    return Object.entries(this._rooms || {}).map(([k, r]) => (r.def && (HALL.test(k) || HALL.test(r.def.label || '')) ? r.def : null))
      .find((r) => r && r.floor === key);
  }

  // ---------------------------------------------------------------- model
  _setupModel(model, given) {
    const twin = siteTwin(given);                     // a building with a place of its own: its points on the site (#603)
    this._site = siteFrom(twin);
    this._scene.add(model);
    this._model = model;
    this._twin = twin;
    let roles = false;
    model.traverse((o) => { if (o.userData.role) roles = true; });
    namesSayRole = !roles;
    // Floors: the model has no texture coordinates, so map the pattern from the floor's own x/z
    const textures = {};
    model.traverse((o) => {
      if (!o.isMesh || !o.material || Array.isArray(o.material) || !patternName(o.material)) return;
      const name = patternName(o.material);
      let p = FLOOR_PATTERNS[name], key = name;
      // a material clearly another colour than its pattern's (red brick, terracotta tiles, a black fence ...):
      // the pattern is drawn again in that colour
      const own = o.material.color;
      if (!o.material.map && differsFromPattern(p, own)) { p = recolor(p, own); key = name + '|' + own.getHexString(); }
      // grass and lawn: the base, patches and specks take the material's colour (the same as the editor's, #148)
      if (p.draw === 'grass' && !o.material.map) { const q = grassFor(p, '#' + own.getHexString()); if (q !== p) { p = q; key = name + '|' + own.getHexString(); } }
      let tex = textures[key];
      if (!tex) {
        tex = textures[key] = patternTexture(p, !this._low);
        tex.anisotropy = Math.min(this._prof.anisotropy, this._renderer ? this._renderer.capabilities.getMaxAnisotropy() : 1);
      }
      const pos = o.geometry.attributes.position, nor = o.geometry.attributes.normal, uv = new Float32Array(pos.count * 2);
      const [mw, mh] = tex.userData.metres;
      for (let i = 0; i < pos.count; i++) {
        if (p.wall && nor) {                          // upright: along the face, rows follow the height
          const alongZ = Math.abs(nor.getX(i)) > Math.abs(nor.getZ(i));
          uv[2 * i] = (alongZ ? pos.getZ(i) : pos.getX(i)) / mw; uv[2 * i + 1] = pos.getY(i) / mh;
        } else { uv[2 * i] = pos.getX(i) / mw; uv[2 * i + 1] = pos.getZ(i) / mh; }
      }
      o.geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      if (!o.material.map) {                          // the pattern carries the colours
        o.material.color.set(0xffffff);
        o.material.map = tex; o.material.needsUpdate = true;
      }
    });
    // the floors' hidden side faces (dropInnerFloorFaces), floor by floor
    model.updateMatrixWorld(true);
    let dropped = 0;
    model.traverse((fl) => {
      if (!fl.userData.floor) return;
      const meshes = [];
      fl.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material) || o.material.transparent) return;
        for (let p = o; p && p !== fl; p = p.parent) {
          if (p.userData.entity_id || p.userData.kind || p.userData.room || p.userData.floor) return;
          if (p.userData.role === 'floor' || /^(Golv|Floor)/.test(p.name)) { meshes.push(o); return; }
        }
      });
      if (meshes.length) dropped += dropInnerFloorFaces(meshes);
    });
    if (dropped) console.debug('house-3d-card: dropped ' + dropped + ' hidden faces in the floors');
    if (this._low) {                                  // Lambert shading is much cheaper than PBR on old GPUs
      const cache = new Map();
      model.traverse((o) => {
        if (!o.isMesh || !o.material || !o.material.isMeshStandardMaterial) return;
        const m = o.material;
        if (!cache.has(m)) {
          cache.set(m, new THREE.MeshLambertMaterial({ name: m.name, color: m.color, map: m.map, emissive: m.emissive,
            emissiveIntensity: m.emissiveIntensity, transparent: m.transparent, opacity: m.opacity, side: m.side }));
        }
        o.material = cache.get(m);
      });
    }
    this._styleCur = new Map();
    this._floors = {};          // key -> { node, z, lift (current extra height), liftTo, show (0-1), showTo }
    this._glow = {};            // entity -> its glowing materials (a lamp can have fittings in several places)
    this._hits = [];            // meshes that can be tapped
    const framed = [];
    model.traverse((o) => {
      const k = o.userData.floor;
      if (k) {
        this._floors[k] = { node: o, kids: o, frame: frameOfFloor(twin, k), z: o.userData.floor_z || 0, lift: 0, liftTo: 0, building: !!o.userData.building, of: ((((this._twin || {}).floors || {})[k] || {}).building) || '' };
        if (this._floors[k].frame) framed.push(this._floors[k]);
      }
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = true;
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          const g = /^(Glöd|Glow) (.+)$/.exec(m.name);
          if (g) {
            const list = this._glow[g[2]] || (this._glow[g[2]] = []);
            if (!list.includes(m)) list.push(m);
          }
          if (m.transparent) { m.depthWrite = false; o.castShadow = false; }
        }
      }
    });
    // A framed floor (#603): the frame moves from the floor's root to a group inside it, so the root is in the
    // site's metres like every other floor (what the viewer adds there, and lifts), and the model under the group
    // keeps the building's own (door slides, patterns, the walls' rectangles).
    for (const f of framed) {
      const own = new THREE.Group();
      own.position.set(f.node.position.x, 0, f.node.position.z);
      own.quaternion.copy(f.node.quaternion);
      own.add(...f.node.children);
      f.node.position.x = f.node.position.z = 0;
      f.node.quaternion.identity();
      f.node.add(own);
      f.kids = own;
    }
    // the base floor: the lowest one at or above the garden (z ≥ 0), else the lowest
    const ks = byHeight(this._floors), up = ks.filter((k) => this._floors[k].z >= -0.05 && !this._floors[k].building);
    this._base = up[0] || ks[0];
    this._stack = this._floors[this._base] ? this._floors[this._base].of : '';   // the building last looked at (#597)
    this._pan = { x0: -14, x1: 14, z0: -12, z1: 8 };  // where the view can be moved: the detached buildings too
    for (const k of ks) if (this._floors[k].of) {
      const c = this._centerOf(k), P = this._pan;
      this._pan = { x0: Math.min(P.x0, c.x - 4), x1: Math.max(P.x1, c.x + 4), z0: Math.min(P.z0, c.z - 4), z1: Math.max(P.z1, c.z + 4) };
    }
    // The lamps cast no shadows (too slow for many lights), so indoor light would spill onto the
    // ground outside. After dark the ground plate therefore uses a material lamps don't affect.
    this._ground = [];
    const mark = model.getObjectByName('Ground') || model.getObjectByName('Mark');
    if (mark) mark.traverse((m) => {
      if (m.isMesh) this._ground.push({ mesh: m, lit: m.material, flat: new THREE.MeshBasicMaterial({ color: 0xffffff, map: m.material.map }), base: m.material.color.clone() });
    });
    const floorOf = (o) => { for (let p = o; p; p = p.parent) if (p.userData.floor) return p.userData.floor; return null; };
    const floorNode = (o) => { for (let p = o; p; p = p.parent) if (p.userData.floor) return p; return this._scene; };
    // Game mode: the meshes a figure can stand on or bump into (everything but door leaves, so
    // doorways are open, and the rooms' glow plates)
    this._navSrc = [];
    model.traverse((o) => {
      if (!o.isMesh) return;
      let stairs = false, above = false;
      for (let p = o; p && !p.userData.floor; p = p.parent) {
        // parts above the cut are only for looks, except the top half of a stair, which is walked on (#586)
        if (p.userData.upper) { if (roleOf(p) !== 'stairs') return; above = true; }
        if (p.userData.well) return;                    // the rail round a stairwell: the drop itself keeps one out (#586)
        if (roleOf(p) === 'door' || p.userData.room || ['door', 'slide', 'lift'].includes(p.userData.kind)) return;
        if (roleOf(p) === 'stairs') stairs = true;      // indoor stairs: steps to stand on above floor level
      }
      const k = floorOf(o);
      if (k) this._navSrc.push({ mesh: o, floor: k, stairs, above, wall: WALL_ROLES.has(roleOf(o)) || WALL_ROLES.has(roleOf(o.parent)) });
    });
    if (this._config.surroundings !== false) this._surround(model);
    this._mapAndContext();
    this._tags = [];            // HTML labels pinned to a point on a floor (heat pump, batteries, power)
    // Where each entity in the model is (for battery markers): objects, doors, leaks, lamps and rooms
    this._where = {};
    this._boxes = {};
    const at = (e, floor, v) => { if (e && floor && !this._where[e]) this._where[e] = { floor, pos: v }; };
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      if (!o.userData.entity_id || o.userData.floor) return;
      const box = new THREE.Box3().setFromObject(o);
      if (box.isEmpty()) return;
      at(o.userData.entity_id, floorOf(o), new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.3, (box.min.z + box.max.z) / 2));
      const b = this._boxes[o.userData.entity_id];     // for game mode: what the figure can walk up to
      if (b) b.box.union(box); else this._boxes[o.userData.entity_id] = { floor: floorOf(o), box };
    });
    model.traverse((o) => {                   // an object with several materials loads as a group of meshes
      if (!o.userData.entity_id || o.userData.floor) return;
      const floorKey = floorOf(o);
      o.traverse((m) => {
        if (!m.isMesh) return;
        m.userData.entity_id = o.userData.entity_id;
        m.userData.floorKey = floorKey;
        this._hits.push(m);
      });
    });

    this._setupCovers(model, floorOf);

    // Lamps: lights and an easy-to-hit invisible ball per light source
    this._lamps = {};
    const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
    const hitGeo = new THREE.SphereGeometry(0.32, 10, 8);
    for (const l of twin.lamps) {
      const floor = this._floors[l.floor];
      if (!floor) continue;
      const pts = l.points.map(b2t);
      let sources = pts;
      let each = l.watts / 12;                         // Blender watts -> three.js intensity, tuned by eye
      if (this._low && pts.length > 1) {               // one light per lamp on slow devices
        sources = [pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length)];
        each *= Math.sqrt(pts.length) * 1.5;
      }
      const lights = sources.map((p) => {
        let light;
        if (l.kind === 'SPOT' && !(this._low && pts.length > 1)) {
          light = new THREE.SpotLight(0xffffff, 0, 6.5, l.beam ? THREE.MathUtils.clamp(THREE.MathUtils.degToRad(l.beam) * 0.6, 0.1, 1.3) : 0.9, l.beam ? 0.4 : 0.7, 1.6);   // twin lamps[].beam (#257): the cone's half angle from the fixture's beam angle (a little wide: the soft edge)
          if (Array.isArray(l.aim)) light.target.position.copy(p).add(b2t([l.aim[0], l.aim[1], l.aim[2]]).sub(b2t([0, 0, 0])).multiplyScalar(2));   // twin lamps[].aim: the way it shines
          else light.target.position.set(p.x, p.y - 2, p.z);
          floor.node.add(light.target);
        } else {
          light = new THREE.PointLight(0xffffff, 0, 6.5, 1.6);
        }
        light.position.copy(p);
        floor.node.add(light);
        return light;
      });
      for (const p of pts) {
        const ball = new THREE.Mesh(hitGeo, hitMat);
        ball.position.copy(p);
        ball.userData = { entity_id: l.entity, floorKey: l.floor };
        floor.node.add(ball);
        this._hits.push(ball);
      }
      // one entity can have lamps in several places (three light strings on one plug), each with its own lights
      const lamp = this._lamps[l.entity] || (this._lamps[l.entity] = { def: l, parts: [], cur: { i: 0, c: [...WARM] }, to: { i: 0, c: [...WARM] } });
      const part = { def: l, lights, each, floor: l.floor, halo: null };
      lamp.parts.push(part);
      if (l.halo) {                                     // outdoor lamps with bare bulbs glow a little (twin.json halo)
        const nodes = [];
        model.traverse((o) => { if (o.userData.entity_id === l.entity && roleOf(o) === 'lamp' && !(o.parent && roleOf(o.parent) === 'lamp')) nodes.push(o); });
        const at = b2t(l.halo[0]), near = (o) => new THREE.Box3().setFromObject(o).distanceToPoint(at);
        const node = nodes.length > 1 ? nodes.reduce((a, b) => (near(b) < near(a) ? b : a)) : nodes[0];
        if (node) { part.halo = makeHalo(node, l.halo.map(b2t), l.halo_size || 0.5); lamp.bulbs = true; }
      }
    }

    // Doors: swing (hinged) or slide. Those with a contact sensor follow it; every door also opens
    // and closes on a tap (and with "use" in game mode), a sensor's door until the sensor next changes.
    this._doors = [];
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const k = o.userData.kind;
      if (k === 'door' || k === 'slide' || k === 'lift') {
        this._doors.push({ node: o, entity: o.userData.entity_id, kind: k,
                           amount: k === 'door' ? o.userData.swing : k === 'lift' ? o.userData.lift : o.userData.slide,
                           baseQ: o.quaternion.clone(), baseP: o.position.clone(), cur: 0, to: 0 });
      } else if (roleOf(o) === 'door' && !(o.parent && roleOf(o.parent) === 'door')) {
        const d = this._freeDoor(o, twin, floorOf(o));
        if (d) this._doors.push(d);
      }
    });
    for (const d of this._doors) if (d.entity && d.entity.startsWith('cover.')) this._ownMats(d.node);   // greyed when unknown
    this._doors.forEach((d, i) => {
      d.floor = floorOf(d.node);
      const el = d.node.userData.element && (twin.elements || []).find((e) => e.id === d.node.userData.element);
      d.name = ((el && el.name) || d.node.name.replace(/_/g, ' ')).replace(/^(Dörr|Door) /, (w) => w.toLowerCase());
      d.node.traverse((m) => {
        if (!m.isMesh) return;
        m.userData.doorIdx = i;                         // an index, not the door: userData is copied as JSON when cloned
        m.userData.floorKey = m.userData.floorKey || d.floor;
        if (!this._hits.includes(m)) this._hits.push(m);
      });
    });

    // The outside view: façade above the cut height, roofs and porch (shown only there), and
    // outer doors stretched to their full height. The roof also blocks taps on lamps inside.
    this._exterior = [];
    this._occluders = [];
    this._stretch = [];
    model.traverse((o) => {
      if (o.userData.exterior) {
        this._exterior.push(o);
        o.traverse((m) => { if (m.isMesh) { m.userData.occluder = true; this._occluders.push(m); } });
      }
      if (o.userData.stretch) this._stretch.push(o);
    });

    // The walls' parts above the cut (model: upper = 1, or 2 for window parts that never fade).
    // Hidden, except in game mode's first-person view: then the walls are full height and there is a ceiling.
    this._uppers = [];
    model.traverse((o) => {
      if (!o.userData.upper) return;
      let ext = false;
      for (let p = o.parent; p; p = p.parent) if (p.userData.exterior) ext = true;
      const u = { node: o, floor: floorOf(o), ext, shell: !!o.userData.shell, fade: o.userData.upper === 1, ceiling: !!o.userData.ceiling, mats: [], cur: 1, to: 1,
                  box: new THREE.Box3().setFromObject(o).expandByScalar(0.12) };
      if (u.fade) o.traverse((m) => {
        if (!m.isMesh) return;
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
        u.mats.push(...[].concat(m.material));
      });
      if (!ext) o.visible = false;
      this._uppers.push(u);
    });

    // A floor's build-up (#37, extras role floor_layer): its layers, hidden until the build-up is shown
    // lifted apart (_setBuildup). The floors' own surfaces (role floor, the base slab) hide meanwhile.
    this._layers = [];
    this._finishes = [];
    model.traverse((o) => {
      const x = o.userData;
      if (x.role === 'floor_layer') {
        this._layers.push({ node: o, floor: floorOf(o), i: Number(x.layer) || 0, n: Number(x.layers) || 1, y: o.position.y });
        o.visible = false;
      } else if ((x.role === 'floor' || x.role === 'base_slab') && floorOf(o)) this._finishes.push({ node: o, floor: floorOf(o) });
    });

    // Smart walls (patchCutaway): walls, façades, windows and door leaves get their own material
    // copies with the cutaway in the shader. The upper parts' copies (for fading) are patched as they are.
    this._cut = cutUniforms();
    this._cutMeshes = [];
    if (!this._poster) {
      // (Lister/Trim: door and window casings above the cut, lowered with their wall)
      const own = new Set(this._uppers.flatMap((u) => u.mats));
      model.traverse((m) => {
        if (!m.isMesh || m.userData.cutWall) return;
        let hit = null, ext = null, fk = null;
        for (let p = m; p; p = p.parent) {
          if (!hit && !fk && CUT_ROLES.has(roleOf(p))) hit = roleOf(p);
          if (p.userData.exterior && !ext) ext = p.userData.exterior;
          if (p.userData.floor && !fk) fk = p.userData.floor;
        }
        if (!hit) return;
        const mats = [].concat(m.material).map((x) => (own.has(x) || x.userData.cutPatched ? x : x.clone()));
        for (const x of mats) if (!x.userData.cutPatched) patchCutaway(x, this._cut, !!ext, own.has(x));
        m.material = Array.isArray(m.material) ? mats : mats[0];
        m.userData.ownMat = true;                      // _clipFacade keeps these copies
        m.userData.cutWall = true;
        m.userData.cutExt = !!ext;
        // a wall you can tap to keep (not windows or doors); its floor for finding the wall's rectangle
        if (WALL_ROLES.has(hit)) { m.userData.cutPinnable = ext || fk; this._cutMeshes.push(m); }
      });
    }
    // the walls' rectangles (twin.json walls, from the builder) and the walls kept by a tap
    this._wallBase = twin.walls || {};
    this._wallRects = this._wallBase;
    this._wallGone = [];
    // pins last until the page is reloaded (they were remembered per browser at first, and a wall
    // tapped by mistake then never went down again, with nothing showing why)
    this._pins = [];
    try { localStorage.removeItem('house3d-pins'); } catch (e) { /* private mode */ }

    // window glass reflects the sky (patchGlass); the sky colour follows the weather and time (_lightSky)
    this._glassSky = { value: new THREE.Color('#b8d4ea') };
    this._glow3 = glowUniforms();
    model.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) {
        if (!isGlass(m) || m.userData.glassPatched) continue;
        m.opacity = Math.max(m.opacity, 0.4);
        m.color.set('#d6e2e8');                         // a cool, nearly neutral tint instead of light blue
        patchGlass(m, this._glassSky, this._glow3);
      }
    });

    // A floor's shell (model: shell = 1): its outer walls, whose outside is the façade, with their
    // windows and outer doors. A view that doesn't draw a floor still shows its shell where the house
    // needs it: the floors below the one looked at (it stands on them), and every floor from outside.
    // Stand-ins share the meshes' geometry and materials and follow the originals' world matrices
    // (a door swings). Their windows are tinted: the rooms behind them aren't there.
    this._shells = [];
    const tinted = new THREE.MeshStandardMaterial({ color: 0x46586a, roughness: 0.08, transparent: true, opacity: 0.62 });
    tinted.onBeforeCompile = (sh) => addGlow(sh, this._glow3, true);
    tinted.customProgramCacheKey = () => 'shellglow';
    for (const [k, f] of Object.entries(this._floors)) {
      const g = new THREE.Group();
      g.visible = false;
      for (const o of f.kids.children) if (o.userData.shell) o.traverse((m) => {
        if (!m.isMesh) return;
        const swap = (x) => (x.userData.glassPatched ? tinted : x);
        const p = new THREE.Mesh(m.geometry, Array.isArray(m.material) ? m.material.map(swap) : swap(m.material));
        p.name = m.name;
        p.castShadow = m.castShadow;
        p.receiveShadow = m.receiveShadow;
        p.matrixAutoUpdate = false;
        p.matrixWorldAutoUpdate = false;
        p.userData.src = m;
        g.add(p);
      });
      if (g.children.length) { this._scene.add(g); this._shells.push({ floor: k, group: g }); }
    }

    // Rooms: a floor plate that glows while a motion sensor in the room is on
    this._rooms = {};
    model.traverse((o) => {
      if (!o.userData.room) return;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffc46b, transparent: true, opacity: 0, depthWrite: false,
                                                blending: THREE.AdditiveBlending });
      o.traverse((m) => { if (m.isMesh) { m.material = mat; m.castShadow = m.receiveShadow = false; m.renderOrder = 2; } });
      o.visible = false;
      this._rooms[o.userData.room] = { node: o, mat, cur: 0, to: 0, sensors: [] };
    });
    // A room without its own sensors takes its Home Assistant area's (Settings → Areas: temperature and
    // humidity sensor), for the labels, the overlay and the low-battery markers
    const areas = (this._hass && this._hass.areas) || {};
    for (const r of twin.rooms || []) {
      const a = r.area && areas[r.area];
      if (!a) continue;
      if (!r.temperature && a.temperature_entity_id) r.temperature = a.temperature_entity_id;
      if (!r.humidity && a.humidity_entity_id) r.humidity = a.humidity_entity_id;
    }
    for (const r of twin.rooms || []) if (this._rooms[r.key]) Object.assign(this._rooms[r.key], { def: r });
    // Temperature overlay: a copy of each room's floor plate, tinted by the room's temperature
    for (const r of Object.values(this._rooms)) {
      if (!r.def) continue;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false,
                                                polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const t = r.node.clone(true);
      t.traverse((m) => { if (m.isMesh) { m.material = mat; m.renderOrder = 1; m.userData = {}; } });
      t.userData = {};
      t.visible = false;
      r.node.parent.add(t);
      r.temp = { node: t, mat, v: NaN };
    }
    for (const m of twin.motion || []) if (this._rooms[m.room]) this._rooms[m.room].sensors.push(m.entity);

    for (const r of twin.rooms || []) {
      const c = b2t([r.center[0], r.center[1], r.center[2] + 0.9]);
      for (const e of [r.temperature, r.humidity]) at(e, r.floor, c);
    }
    for (const m of twin.motion || []) {
      const r = (twin.rooms || []).find((x) => x.key === m.room && x.floor === m.floor);
      if (r) at(m.entity, m.floor, b2t([r.center[0], r.center[1], r.center[2] + 0.6]));
    }
    for (const l of twin.leaks || []) at(l.entity, l.floor, b2t([l.point[0], l.point[1], l.point[2] + 0.5]));
    for (const l of twin.lamps || []) at(l.entity, l.floor, b2t(l.points[0]).add(new THREE.Vector3(0, 0.3, 0)));
    this._roomsByArea = {};
    for (const r of twin.rooms || []) if (r.area) this._roomsByArea[r.area] = r;
    this._batteries = [];

    // Temperature labels (HTML, so they stay sharp)
    this._labels = [];
    for (const r of twin.rooms || []) {
      if (!(r.temperature || r.area) || !this._floors[r.floor]) continue;   // an area's sensor may come with the states
      const el = document.createElement('div');
      el.className = 'label';
      this._labelLayer.appendChild(el);
      this._labels.push({ el, def: r, pos: b2t([r.center[0], r.center[1], r.center[2] + 1.35]), floor: r.floor, text: '' });
    }

    // Leak sensors: a pulsing blue puddle while wet
    this._leaks = [];
    const puddleGeo = new THREE.CircleGeometry(0.45, 32).rotateX(-Math.PI / 2);
    for (const l of twin.leaks || []) {
      const floor = this._floors[l.floor];
      if (!floor) continue;
      const mat = new THREE.MeshBasicMaterial({ color: 0x2f8cff, transparent: true, opacity: 0.75, depthWrite: false });
      const mesh = new THREE.Mesh(puddleGeo, mat);
      mesh.position.copy(b2t(l.point));
      mesh.renderOrder = 3;
      mesh.visible = false;
      mesh.userData = { entity_id: l.entity, floorKey: l.floor };
      floor.node.add(mesh);
      this._hits.push(mesh);
      this._leaks.push({ mesh, entity: l.entity, on: false });
    }

    // Devices (screen, speaker, running, heat). Each gets its own copy of its materials so
    // that only it glows, and remembers its resting transform for the small animations.
    this._devices = [];
    const statusGeo = new THREE.SphereGeometry(0.07, 12, 8);
    model.traverse((o) => {
      const k = o.userData.kind;
      if (k === 'car') {
        this._car = { node: o, battery: o.userData.entity_id, presence: o.userData.presence, lock: o.userData.lock };
        if (o.userData.navigate) (this._navigate = this._navigate || {})[o.userData.entity_id] = o.userData.navigate;
        return;
      }
      if (k === 'mower') { this._mower = { node: o, baseP: o.position.clone(), baseQ: o.quaternion.clone(), entity: o.userData.entity_id,
                                            activity: o.userData.activity, charging: o.userData.charging, location: o.userData.location,
                                            floor: floorOf(o), mode: 'dock', s: 0 }; return; }
      if (!['screen', 'speaker', 'running', 'heat', 'charger', 'turntable', 'water', 'heatpump'].includes(k)) return;
      const mats = [];
      o.traverse((m) => {
        if (!m.isMesh) return;
        m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone();
        for (const x of Array.isArray(m.material) ? m.material : [m.material]) mats.push(x);
      });
      const d = { node: o, kind: k, entity: o.userData.entity_id, mats, on: 0, to: 0, floor: floorOf(o),
                  baseP: o.position.clone(), baseS: o.scale.clone() };
      if (k === 'screen') {
        d.glowMats = mats.filter(isScreen);
        const tb = new THREE.Box3().setFromObject(o), tc = tb.getCenter(new THREE.Vector3());
        d.tag = this._addTag('htag hmusic', floorOf(o), new THREE.Vector3(tc.x, tb.max.y + 0.3, tc.z));   // what it shows
        d.tag.view = true;
        this._tagMoreInfo(d);
        // the screen is often seen from behind or edge-on, so it also lights the room in front of it
        const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3());
        const toRoom = new THREE.Vector3(this._site.center.x - c.x, 0, this._site.center.z - c.z).normalize().multiplyScalar(0.8);
        d.light = new THREE.PointLight(0xffffff, 0, 5, 1.6);
        d.light.position.copy(o.worldToLocal(c.add(toRoom)));
        o.add(d.light);
      }
      if (k === 'turntable') d.baseQ = o.quaternion.clone();
      if (k === 'speaker') {                           // sound waves: rings that spread out and fade while it plays
        const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3());
        d.tag = this._addTag('htag hmusic', floorOf(o), new THREE.Vector3(c.x, box.max.y + 0.45, c.z));   // what it plays
        d.tag.view = true;                             // also in the exploded view
        this._tagMoreInfo(d);
        d.waves = [0, 1, 2].map(() => {
          const ring = new THREE.Mesh(this._waveGeo || (this._waveGeo = new THREE.RingGeometry(0.92, 1.0, 48).rotateX(-Math.PI / 2)),
            new THREE.MeshBasicMaterial({ color: 0x7fc4ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
          ring.position.set(c.x, box.max.y - 0.04, c.z);
          ring.visible = false;
          ring.renderOrder = 4;
          floorNode(o).add(ring);
          return ring;
        });
      }
      if (k === 'water') {                             // a spray of drops from the tap, outwards from the wall
        const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3());
        const dir = b2t([...(o.userData.dir || [0, -1]), 0]);
        const n = 70, geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
        d.spray = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0x9fd8ff, size: 0.09, transparent: true, opacity: 0.85, depthWrite: false }));
        d.spray.frustumCulled = false;
        d.spray.visible = false;
        d.origin = new THREE.Vector3(c.x, box.max.y - 0.08, c.z).addScaledVector(dir, 0.12);
        d.dir = dir;
        d.drops = Array.from({ length: n }, () => [Math.random(), (Math.random() - 0.5) * 0.25]);
        floorNode(o).add(d.spray);
      }
      if (k === 'heatpump') {                          // a label over the heat pump says what it does
        const box = new THREE.Box3().setFromObject(o);
        d.tag = this._addTag('htag', floorOf(o), new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.35, (box.min.z + box.max.z) / 2));
        d.tag.view = true;
        d.u = o.userData;
      }
      if (k === 'running' || k === 'charger') {         // a small status light above the machine
        const box = new THREE.Box3().setFromObject(o);
        const dot = new THREE.Mesh(statusGeo, new THREE.MeshBasicMaterial({ color: 0x5dff8a, transparent: true, opacity: 0 }));
        dot.position.copy(o.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.15, (box.min.z + box.max.z) / 2)));
        dot.visible = false;
        o.add(dot);
        d.dot = dot;
        if ((o.userData.remaining || o.userData.status) && k === 'running') {   // time left (or done), over the machine
          d.rem = o.userData.remaining;
          d.status = o.userData.status;
          d.label = o.userData.label || o.name.replace(/[._]\d+$/, '').replace(/_/g, ' ');
          d.tag = this._addTag('htag', floorOf(o), new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.45, (box.min.z + box.max.z) / 2));
          d.tag.view = true;
        }
        if (o.userData.steam && k === 'running') {        // a kettle: steam rises from its top while it runs
          const par = o.parent, top = par.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2));
          const map = this._steamMap || (this._steamMap = (() => {
            const cv = document.createElement('canvas'); cv.width = cv.height = 32;
            const g = cv.getContext('2d'), gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
            gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
            g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
            return new THREE.CanvasTexture(cv);
          })());
          d.steam = { top, puffs: [] };
          for (let i = 0; i < 7; i++) {
            const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0 }));
            sp.raycast = () => {};
            sp.visible = false;
            sp.userData.k = Math.random();
            par.add(sp);
            d.steam.puffs.push(sp);
          }
        }
      }
      this._devices.push(d);
    });
    // alerts: a red tag over an object while its alert entity is on (a dehumidifier's tank full, a filter to clean ...)
    this._alerts = [];
    this._model.traverse((o) => {
      if (!o.userData.alert) return;
      const box = new THREE.Box3().setFromObject(o);
      const tag = this._addTag('htag halert', floorOf(o), new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.3, (box.min.z + box.max.z) / 2));
      tag.view = true;
      // alert: an entity (with alert_text), or {entity: text, ...} for several, each with its own text
      const a = o.userData.alert, list = typeof a === 'string' ? [[a, o.userData.alert_text]] : Object.entries(a);
      const al = { list, entity: list[0][0], tag, node: o };
      this._alerts.push(al);
      this._tagMoreInfo(al);                           // tap it: the dialog of the sensor that is on
    });

    // The car: shown while it is home, with a label (battery, lock, charging) and a charging cable
    if (this._car) {                                   // without twin.json car: a label over the car, no cable
      const c = this._car, tc = twin.car || {};
      const box = new THREE.Box3().setFromObject(c.node), top = box.getCenter(new THREE.Vector3()).setY(box.max.y + 0.4);
      let fk = null;
      for (let p = c.node; p; p = p.parent) if (p.userData.floor) { fk = p.userData.floor; break; }
      Object.assign(c, { mode: tc.charger_mode, windows: [].concat(tc.windows || []), doors: [].concat(tc.doors || []), floor: tc.floor || fk, name: tc.name || c.node.name, text: '',
                         labelPos: tc.label ? b2t(tc.label) : top });
      c.el = document.createElement('div');
      c.el.className = 'label car';
      this._labelLayer.appendChild(c.el);
    }
    if (this._car && twin.car && twin.car.cable && this._floors[twin.car.floor]) {
      const c = this._car, floor = this._floors[twin.car.floor];
      const curve = new THREE.CatmullRomCurve3(twin.car.cable.map(b2t));
      c.cableMat = new THREE.MeshStandardMaterial({ color: 0x222428, emissive: 0x5dff8a, emissiveIntensity: 0, roughness: 0.5 });
      c.cable = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.025, 6, false), c.cableMat);
      c.cable.visible = false;
      floor.node.add(c.cable);
    }

    // The mower's zones: a back-and-forth path over each (three.js x/z)
    if (this._mower && twin.mower) {
      const m = this._mower;
      m.zones = {};
      for (const [name, [x0, y0, x1, y1]] of Object.entries(twin.mower.zones || {})) {
        const pts = [], step = 0.7;
        let k = 0;
        for (let x = x0 + 0.4; x <= x1 - 0.4; x += step, k++) {
          const a = new THREE.Vector3(x, 0, -(y0 + 0.4)), b = new THREE.Vector3(x, 0, -(y1 - 0.4));
          pts.push(...(k % 2 ? [b, a] : [a, b]));
        }
        const curve = new THREE.CurvePath();
        for (let i = 1; i < pts.length; i++) curve.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
        m.zones[name] = { curve, len: curve.getLength() };
      }
    }
    this._setupPower(twin);
  }

  // A label pinned to a point (floor-local three.js coordinates)
  // What stands outside the house (garden, garage, fences, the car, the deck ...) goes on render
  // layer 1, so "Hela huset" can show just the house: its camera leaves that layer out.
  // Raycasters take the camera's layers, so what is hidden can't be tapped.
  _splitOutside() {
    let plan = houseOutline(this._twin || {}, this._site);
    const inside = (x, z) => plan.inside(x, -z);
    let F = this._site.footprint;
    const house = { plan, F }, own = {};              // a detached building: its own outline and box (#597)
    const place = (name) => (!name ? house : (own[name] ||= this._buildingPlace(name) || house));
    const box = new THREE.Box3(), p = new THREE.Vector3();
    let frame;                                        // of the floor looked at: its boxes are taken in its own metres (#603)
    const outside = (o) => {
      if (o.userData.role === 'ground_item' || o.userData.role === 'deck') return true;   // the builder marks everything in the garden
      this._ownBox(o, frame, box);
      if (box.isEmpty()) { o.getWorldPosition(p); return !inside(...(frame ? this._ownXZ(frame, p) : [p.x, p.z])); }
      const { min: a, max: b } = box;
      if (a.x < F.x0 - 3 || b.x > F.x1 + 3 || a.z < F.z0 - 3 || b.z > F.z1 + 3) return true;   // the lawn, fences
      let n = 0;                                            // in the house: at least half of what it covers
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) n += inside(a.x + (b.x - a.x) * (i + 0.5) / 5, a.z + (b.z - a.z) * (j + 0.5) / 5);
      return n < 13;
    };
    this._model.updateMatrixWorld(true);
    for (const f of Object.values(this._floors)) {
      ({ plan, F } = place(f.of));
      frame = f.frame;
      if (frame) {                                    // the building's own outline and box, not turned
        const { own } = place(f.of);
        if (own) ({ F, plan } = own);
      }
      for (const o of f.kids.children) if (!o.userData.exterior && outside(o)) o.traverse((m) => m.layers.set(1));
      // and the parts that hang down below their own floor (the plinth with the basement windows, the top
      // of the basement stairs): in the exploded view they would hang in the gap under the floor. Not the
      // floor itself or the room patches on it: those end at the floor level too, but are thin.
      const below = (o) => {
        if (o.userData.exterior) return;                // the façade is cut by clipping planes instead
        if (o.isMesh) {
          box.setFromObject(o);
          const y0 = box.min.y - f.node.position.y, y1 = box.max.y - f.node.position.y;
          if (!box.isEmpty() && y1 <= f.z + 0.02 && y0 < f.z - 0.3) o.layers.set(1);
        }
        for (const c of o.children) below(c);
      };
      for (const o of f.kids.children) below(o);
    }
    F = house.F;
    // The lamps cast no shadows, so a lamp inside lit the gravel, beds and paths outside through the wall.
    // The garden's materials get the house's outline as rectangles (HOUSE_N, HOUSE_IN; see the light loop
    // patch): a lamp inside it gives no light to a point outside it. Garden lamps and string lights still light the garden.
    const rects = houseRects(houseOutline(this._twin || {}, this._site, 0), F);
    const f = (v) => v.toFixed(2);                    // written out as one test, no loop: a loop over a constant array cost 5 ms a frame
    const defs = { HOUSE_N: String(rects.length),
      'HOUSE_IN(w, m)': '(' + rects.map((r) => `(w.x > ${f(r[0])} + m && w.x < ${f(r[2])} - m && w.z > ${f(r[1])} + m && w.z < ${f(r[3])} - m)`).join(' || ') + ')' };
    const marked = new Set();
    this._model.traverse((o) => {
      if (!o.isMesh || o.layers.mask !== 2) return;
      for (const m of [].concat(o.material)) {
        if (!m || marked.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial)) continue;
        marked.add(m);
        m.defines = { ...(m.defines || {}), ...defs };
        m.needsUpdate = true;
      }
    });
  }

  _addTag(cls, floor, pos) {
    const el = document.createElement('div');
    el.className = 'label ' + cls;
    el.style.display = 'none';
    this._labelLayer.appendChild(el);
    const t = { el, floor, pos, text: '', show: false, any: false };
    this._tags.push(t);
    return t;
  }

  // a now-playing tag opens its player's dialog (pause, volume, the next song) when tapped, an alert its sensor's
  // (found by the canvas's own tap handling, so a drag that starts on a tag still turns the view)
  _tagMoreInfo(d) {
    (this._tapTags || (this._tapTags = [])).push(d);
  }

  _setTag(t, text, show) {
    t.show = !!show && !!text;
    if (text !== t.text) { t.text = text; t.el.innerHTML = text; t.w = 0; }   // measured again when next shown
  }

  // ------------------------------------------------------------ power flow
  // twin.grid: the main fuse box (in the basement) and where the feed comes in from the street;
  // twin.power: consumers with their power sensor. Each flow is a glowing tube from the fuse box
  // up a riser to the consumer's floor and along to it, with dots that run faster the more power
  // it draws. Lights are left out (too small to show).
  _setupPower(twin) {
    const g = twin.grid;
    if (!g || !twin.power || !this._floors[g.floor]) return;
    const COL = { heat: '#ff8a3d', water: '#ff5d8f', car: '#5dff8a', appliance: '#4aa8ff', cold: '#8be9ff', grid: '#ffd54f' };
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const dg = dot.getContext('2d'), grad = dg.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.4, 'rgba(255,255,255,0.9)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    dg.fillStyle = grad; dg.fillRect(0, 0, 32, 32);
    const dotTex = new THREE.CanvasTexture(dot);
    const group = new THREE.Group();
    group.visible = false;
    this._scene.add(group);
    const mk = (def, color) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, depthTest: false, depthWrite: false, toneMapped: false });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.renderOrder = 10;
      mesh.userData = { entity_id: def.sensor, power: true };
      const n = 48, geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const dots = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.22, map: dotTex, transparent: true, depthTest: false,
                                                                   depthWrite: false, toneMapped: false }));
      dots.renderOrder = 11;
      dots.frustumCulled = false;
      group.add(mesh, dots);
      return { def, color, mesh, dots, w: 0, built: null, curve: null, len: 1, phase: Math.random(), n };
    };
    const flows = twin.power.filter((p) => this._floors[p.floor]).map((p) => mk(p, COL[p.kind] || '#cccccc'));
    flows.forEach((f, i) => { f.off = (i - (flows.length - 1) / 2) * 0.06; });
    const feed = mk({ sensor: g.sensor, label: tr('Grid') }, COL.grid);
    feed.feed = true;
    this._power = { g, flows, feed, group, total: 0, dirty: true };
    feed.tag = this._addTag('pw grid', g.floor, b2t(g.box));
    feed.tag.any = true;
    for (const f of flows) { f.tag = this._addTag('pw', f.def.floor, b2t(f.def.point)); f.tag.any = true; }
  }

  _setTemps(on) {
    this._showTemps = !!on;
    if (on && this._powerOn) this._setPower(false);
    this._saveOverlays();
    if (this._hass && this._ready) this._applyTemps(this._hass);
    this._layersChanged();
  }

  // Temperature overlay: each room's floor tinted by its temperature (the room's sensor, or its area's
  // temperature sensor in Home Assistant), the lawn by the outdoor temperature, and a legend.
  _applyTemps(hass) {
    const num = (e) => { const st = e && hass.states[e]; const v = st ? parseFloat(st.state) : NaN; return Number.isFinite(v) ? v : NaN; };
    const areaTemp = (a) => a && hass.areas && hass.areas[a] && hass.areas[a].temperature_entity_id;
    // each room's own reading (#242): its sensor or its area's; none, unavailable or unknown: not coloured, never guessed
    const reads = this._tempReads(hass);
    for (const r of Object.values(this._rooms)) {
      if (!r.temp) continue;
      const rd = reads[r.def.key];
      r.temp.v = rd && rd.value != null ? rd.value : NaN;
      r.temp.unit = rd ? rd.unit : '';
      if (Number.isFinite(r.temp.v)) {
        const c = /F$/i.test(r.temp.unit) ? (r.temp.v - 32) * 5 / 9 : r.temp.v;      // the scale is in °C
        r.temp.mat.color.copy(tempColor(c, TEMP.inside));
        // stronger the further from the comfortable middle, so a normal room stays calm; a stale reading stays faint
        r.temp.mat.opacity = rd.freshness === 'stale' ? 0.18 : 0.3 + 0.45 * Math.min(1, Math.abs(c - TEMP.inside[0]) / TEMP.inside[1]);
      }
    }
    const outE = this._config.outdoor_temperature || areaTemp('outdoor');
    let out = num(outE);
    if (!Number.isFinite(out) && this._wxEntity) out = parseFloat((hass.states[this._wxEntity] || {}).attributes?.temperature);
    const tint = this._showTemps && Number.isFinite(out) ? tempColor(out, TEMP.outside) : null;
    const key = tint ? tint.getHexString() : '';
    if (key !== this._outTintKey) {
      this._outTintKey = key;
      this._outTint = tint;
      if (this._wx && this._wx.g) this._paintGround();
      this._shadowDirty = true;
    }
    // legend: the two scales and the values now
    const grad = ([mid, span]) => `linear-gradient(90deg, #${tempColor(mid - span, [mid, span]).getHexString()}, #${tempColor(mid, [mid, span]).getHexString()}, #${tempColor(mid + span, [mid, span]).getHexString()})`;
    const d = (v) => fnum(v, 1) + '°';
    const ins = Object.values(this._rooms).filter((r) => r.temp && Number.isFinite(r.temp.v) && !/F$/i.test(r.temp.unit || ''));
    const [im, is] = TEMP.inside, [om, os] = TEMP.outside;
    const html = `<b>${tr('Temperature')}</b>
      <div class="row">${tr('Inside')}${ins.length ? ` · ${d(Math.min(...ins.map((r) => r.temp.v)))}–${d(Math.max(...ins.map((r) => r.temp.v)))}` : ''}</div>
      <div class="bar2" style="background:${grad(TEMP.inside)}"></div><div class="ticks"><span>${d(im - is)}</span><span>${d(im)}</span><span>${d(im + is)}</span></div>
      <div class="row">${tr('Outside')}${Number.isFinite(out) ? ` · ${d(out)}` : ''}</div>
      <div class="bar2" style="background:${grad(TEMP.outside)}"></div><div class="ticks"><span>${d(om - os)}</span><span>${d(om)}</span><span>${d(om + os)}</span></div>
      <div class="tnote">${tr('Rooms without a temperature sensor are not coloured.')} ${tr('Each value is its own sensor\'s reading.')}</div>`;
    if (html !== this._tLegendHtml) { this._tLegendHtml = html; this._tLegend.innerHTML = html; }
  }

  // ------------------------------------------------------------ twin layers (#242, src/viewer/layers.ts)
  // When a reading counts as stale: the source is stale or disconnected, or not heard of for `stale_after` minutes.
  _freshOpts() {
    const m = Number(this._config.stale_after);
    return { connectionStale: this._status === 'stale' || this._status === 'disconnected',
      staleAfterMs: Number.isFinite(m) && this._config.stale_after != null ? m * 60e3 : STALE_AFTER_MS, now: this._now().getTime() };
  }

  // room key -> its temperature reading (rooms with a sensor only)
  _tempReads(hass) {
    const unit = hass.config && hass.config.unit_system && hass.config.unit_system.temperature;
    const rooms = (this._twin && this._twin.rooms) || [];
    return Object.fromEntries(roomTemperatures(rooms, hass.states, hass.areas || {}, { ...this._freshOpts(), unit }).map((r) => [r.room, r]));
  }

  // '5 min ago', or '' without a time
  _ago(iso) {
    const a = age(iso, this._now().getTime());
    if (!a) return '';
    return a.unit === 's' ? tr('just now') : tr(`{n} ${a.unit} ago`, { n: a.n });
  }

  // the temperature labels: value and unit, humidity, when it was read; unavailable, unknown and stale said in words
  _applyTempLabels(hass, fmt) {
    if (!this._labels) return;
    const reads = this._tempReads(hass);
    for (const lab of this._labels) {
      const rd = reads[lab.def.key];
      let text = '', cls = '';
      if (rd) {
        const when = this._ago(rd.updated);
        const h = rd.value != null ? fmt(lab.def.humidity, ' %', 0) : null;
        if (rd.value == null) {
          cls = 'tunk';
          text = `${esc(lab.def.label)} <small>${tr(rd.freshness === 'unavailable' ? 'unavailable' : 'unknown')}${when ? ' · ' + when : ''}</small>`;
        } else {
          if (rd.freshness === 'stale') cls = 'tstale';
          const v = fnum(rd.value, 1, 1) + (rd.unit.length > 1 ? ' ' : '') + esc(rd.unit);
          const small = [h, rd.freshness === 'stale' ? tr('stale') : '', when].filter(Boolean).join(' · ');
          text = `${esc(lab.def.label)} ${v}${small ? ` <small>${small}</small>` : ''}`;
        }
      }
      lab.el.classList.toggle('tunk', cls === 'tunk');
      lab.el.classList.toggle('tstale', cls === 'tstale');
      if (text !== lab.text) { lab.text = text; lab.el.innerHTML = text; }
    }
  }

  // the availability layer: a mark on every device the house binds that is unavailable, unknown or stale
  _applyAvail(hass) {
    if (!this._where || (!this._showAvail && !this._availTags.length)) return;
    // a room's temperature sensor already says how it is on its label while temperature is shown: no second mark there
    const told = new Set(this._showTemps && !this._powerOn ? Object.values(this._tempReads(hass)).map((r) => r.entity) : []);
    const marks = this._showAvail ? availabilityMarks(Object.keys(this._where).filter((e) => !told.has(e)), hass.states, this._freshOpts()) : [];
    const key = marks.map((m) => m.entity + ':' + m.freshness + ':' + this._ago(m.updated)).join();
    if (key === this._availKey) return;
    this._availKey = key;
    const byEntity = new Map(this._availTags.map((t) => [t.entity, t]));
    const keep = new Set();
    for (const m of marks) {
      const w = this._where[m.entity];
      let t = byEntity.get(m.entity);
      if (!t) { t = this._addTag('avail', w.floor, w.pos.clone().add(new THREE.Vector3(0, 0.15, 0))); t.avail = true; t.entity = m.entity; this._availTags.push(t); }
      keep.add(t);
      t.el.dataset.entity = m.entity;
      t.el.dataset.freshness = m.freshness;
      const word = tr(m.freshness === 'unavailable' ? 'unavailable' : m.freshness === 'stale' ? 'stale' : 'unknown');
      const when = this._ago(m.updated);
      this._setTag(t, `${m.freshness === 'stale' ? '◷' : '⚠'} ${esc(m.name)} <small>${word}${when ? ' · ' + when : ''}</small>`, true);
    }
    for (const t of this._availTags) if (!keep.has(t)) { t.el.remove(); this._tags.splice(this._tags.indexOf(t), 1); }
    this._availTags = this._availTags.filter((t) => keep.has(t));
    this._invalidate();
  }

  // Which layers are on, in menu order. Temperature is off while the power overlay is (they exclude each other).
  // ---- styles (#259, G4): swap shared override materials onto meshes; the model's own materials are never edited.
  style() { return this._style || 'material'; }

  setStyle(name, instant) {
    this._style = name;
    if (!this._ready || !this._model) return;
    this._styleOrig = this._styleOrig || new Map();          // mesh -> its own material, kept until it is put back
    this._styleMats = this._styleMats || new Map();          // override key -> shared material (one per look)
    this._model.traverse((m) => {
      if (!m.isMesh) return;
      // put the mesh's own material back first (unless someone else replaced it meanwhile: then theirs stands)
      if (this._styleOrig.has(m)) {
        if (m.material === this._styleCur.get(m)) m.material = this._styleOrig.get(m);
        this._styleOrig.delete(m); this._styleCur.delete(m);
      }
      const o = overrideFor(name, this._styleCategory(m));
      if (!o || Array.isArray(m.material)) return;
      let mat = this._styleMats.get(o.key);
      if (!mat) {
        const P = this._low ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
        mat = new P({ color: o.color, side: THREE.DoubleSide, transparent: isTransparent(o), opacity: o.opacity, depthWrite: !isTransparent(o) });
        if (!this._low) mat.roughness = o.roughness;
        mat.name = 'style-' + o.key;
        this._styleMats.set(o.key, mat);
      }
      this._styleOrig.set(m, m.material);
      this._styleCur.set(m, mat);
      m.material = mat;
    });
    // exploded: each floor group rises by its offset on top of its own lift; off again, the offset eases to exactly 0
    const list = Object.keys(this._floors).map((k) => ({ key: k, z: this._floors[k].z }));
    const off = {};                                   // each building's floors step among themselves (#597)
    for (const b of new Set(list.map((x) => this._floors[x.key].of))) Object.assign(off, explodedOffsets(list.filter((x) => this._floors[x.key].of === b), name === 'exploded'));
    for (const k of Object.keys(this._floors)) {
      const f = this._floors[k];
      f.slTo = off[k] || 0;
      if (instant) f.sl = f.slTo;
      else f.sl = f.sl || 0;
      if (instant) f.node.position.y = f.lift + f.sl;
    }
    this._shadowDirty = true;
    this._invalidate();
  }

  _styleCategory(m) {
    let role = null, ent = false;
    for (let p = m; p; p = p.parent) {
      if (p.userData.entity_id) ent = true;
      if (!role) role = roleOf(p);
      if (p.userData.floor) break;
    }
    return categoryOf(role, ent);
  }

  layers() {
    const on = [];
    if (this._lightLayer !== false) on.push('lighting');
    if (this._showTemps && !this._powerOn) on.push('temperature');
    if (this._showAvail) on.push('availability');
    return on;
  }

  // Exactly these layers on (unknown ids ignored); the host's buttons follow through _saveOverlays.
  setLayers(ids) {
    const want = layerList(ids);
    this._lightLayer = want.includes('lighting');
    this._showAvail = want.includes('availability');
    const temps = want.includes('temperature');
    if (temps && this._powerOn) this._setPower(false);
    this._showTemps = temps;
    this._availKey = null;
    if (this._saveOverlays) this._saveOverlays(false);
    this._layersChanged();
  }

  // after a layer changed (setLayers or the host's menu): apply, refresh the ages while shown, tell the host
  _layersChanged() {
    if (this._hass && this._ready) this._applyStates();
    this._layerClock();
    this._emitLayers();
    this._invalidate();
  }

  // while temperature or availability is shown, their ages ('5 min ago') and staleness are refreshed every 30 s
  _layerClock() {
    const want = !!(this._showTemps || this._showAvail) && !this._disposed;
    if (want === !!this._layerTimer) return;
    clearInterval(this._layerTimer);
    this._layerTimer = want ? setInterval(() => {
      if (this._disposed || !this._hass || !this._ready) return;
      const h = this._simHass();
      this._applyTemps(h);
      this._applyTempLabels(h, (e, unit, dec) => { const st = e && h.states[e]; const v = st ? parseFloat(st.state) : NaN; return Number.isFinite(v) ? fnum(v, dec, dec) + unit : null; });
      this._applyAvail(h);
      this._invalidate();
    }, 30000) : null;
  }

  _emitLayers() {
    const now = this.layers();
    if (now.join() !== this._layersKey) { this._layersKey = now.join(); this._emit('layers', { layers: now }); }
  }

  _setPower(on) {
    this._powerOn = on;
    this._powerBtn.classList.toggle('on', on);
    if (this._saveOverlays) this._saveOverlays(this._ready);
    if (this._events) this._emitLayers();
    if (!this._power) return;
    this._power.group.visible = on;
    this._legend.style.display = on ? 'block' : 'none';
    this._renderer.toneMappingExposure = on ? 0.55 : 1.0;
    this._power.dirty = true;
    this._applyStates();
    this._invalidate();
  }

  _watts(e) {
    const st = this._hass && this._hass.states[e];
    const v = st ? parseFloat(st.state) : NaN;
    if (!Number.isFinite(v)) return 0;
    const u = (st.attributes.unit_of_measurement || 'W').toLowerCase();
    return Math.max(0, u === 'kw' ? v * 1000 : u === 'mw' ? v * 1e6 : v);
  }

  // A turntable often plays through a speaker that also streams (a Sonos with a line-in): the record
  // turns only while the player says its input is the line (or says nothing about what it plays).
  _fromRecord(st) {
    const a = (st && st.attributes) || {};
    if (a.source == null && a.media_title == null && a.media_content_id == null) return true;
    const line = /line|phono|vinyl|analog|aux/i;
    return line.test(a.source || '') || line.test(a.media_title || '') || /x-rincon-stream/.test(a.media_content_id || '');
  }

  _applyPower() {
    const P = this._power;
    if (!P || !this._powerOn) return;
    const fmt = (w) => w >= 1000 ? fnum(w / 1000, 2) + ' kW' : Math.round(w) + ' W';
    let sum = 0;
    for (const f of P.flows) { f.w = this._watts(f.def.sensor); sum += f.w; }
    P.feed.w = this._watts(P.g.sensor);
    const rest = Math.max(0, P.feed.w - sum);
    // with the Energy dashboard: each one's kWh since midnight beside its watts, and today's total and cost
    const E = this._energy, D = E && E.today, day = (f) => (D && D.byFlow.get(f.def.sensor)) || null;
    const kwh = (f) => { const d = day(f); return d ? `<small>${E.kwh(d.kwh)}</small>` : ''; };
    const rows = [...P.flows].filter((f) => f.w >= 1 || (day(f) && day(f).kwh >= 0.05)).sort((a, b) => b.w - a.w)
      .map((f) => `<div><i style="background:${f.color}"></i><span>${esc(f.def.label)}</span><b>${fmt(f.w)}</b>${D ? kwh(f) || '<small></small>' : ''}</div>`);
    rows.push(`<div><i style="background:#777"></i><span>${tr('Other')}</span><b>${fmt(rest)}</b>${D ? '<small></small>' : ''}</div>`);
    rows.push(`<div class="tot"><i style="background:#ffd54f"></i><span>${tr('From the grid')}</span><b>${fmt(P.feed.w)}</b>${D && D.hasGrid ? `<small>${E.kwh(D.kwh)}</small>` : D ? '<small></small>' : ''}</div>`);
    if (D && D.hasGrid) {
      rows.push(`<div class="eday"><i></i><span>${tr('Today')}</span><b>${E.kwh(D.kwh)}${D.cost != null ? ' · ' + esc(E.money(D.cost)) : ''}</b></div>`);
      if (D.price != null) rows.push(`<div class="eday"><i></i><span>${tr('Price now')}</span><b>${esc(E.money(D.price, true))}</b></div>`);
    }
    this._legend.innerHTML = rows.join('');
    for (const f of P.flows) {
      const d = day(f);
      this._setTag(f.tag, `<b>${fmt(f.w)}</b> ${esc(f.def.label)}${d && d.kwh >= 0.05 ? ` <small>· ${E.kwh(d.kwh)} ${tr('today')}</small>` : ''}`, f.w >= 100);   // small ones only in the list
    }
    this._setTag(P.feed.tag, `<b>${fmt(P.feed.w)}</b> ${tr('Fuse box')}`, true);
    P.dirty = true;
  }

  // Rebuild the tubes (after a floor change, while floors move apart, or when the watts change)
  _buildPower() {
    const P = this._power, g = P.g;
    const node = (k) => this._floors[k].node;
    const W = (k, p) => node(k).localToWorld(b2t(p));
    const floorY = (k) => this._floors[k].z + this._floors[k].lift + 0.15;
    const box = W(g.floor, g.box), showBox = this._shows(g.floor);
    const radius = (w) => 0.012 + 0.05 * Math.sqrt(Math.min(w, 6000) / 6000);
    const build = (f, pts, show) => {
      const segs = [];
      for (let i = 1; i < pts.length; i++) if (pts[i].distanceTo(pts[i - 1]) > 0.01) segs.push(new THREE.LineCurve3(pts[i - 1], pts[i]));
      f.mesh.visible = f.dots.visible = show && segs.length > 0 && f.w >= 1;
      f.tag.show = f.tag.show && f.mesh.visible;
      if (!f.mesh.visible) return;
      const curve = new THREE.CurvePath();
      for (const s of segs) curve.add(s);
      f.curve = curve;
      f.len = curve.getLength();
      f.mesh.geometry.dispose();
      f.mesh.geometry = new THREE.TubeGeometry(curve, Math.max(8, segs.length * 12), radius(f.w), 6, false);
      f.built = f.w;
    };
    for (const f of P.flows) {
      const k = f.def.floor, y = floorY(k), end = W(k, f.def.point), o = f.off;
      const start = showBox ? box : new THREE.Vector3(box.x + o, y - 0.8, box.z);
      build(f, [start, new THREE.Vector3(box.x + o, y, box.z + o), new THREE.Vector3(end.x + o, y, box.z + o),
                new THREE.Vector3(end.x + o, y, end.z), end], this._shows(k));
    }
    // the feed comes in from the street (default: straight north from the fuse box to the plot's edge)
    const gk = this._base || g.floor, S = this._site;
    const street = W(gk, g.street || [g.box[0], -S.plot.z0, S.ground(g.box[0], S.plot.z0) - 0.05]);
    const entry = W(gk, g.entry || [g.box[0], -S.footprint.z0 + 0.4, S.ground(g.box[0], S.footprint.z0 - 0.4) - 0.3]);
    const fe = P.feed;
    build(fe, [street, entry, new THREE.Vector3(box.x, entry.y, box.z), showBox ? box : new THREE.Vector3(box.x, floorY(gk), box.z)],
          this._shows(gk) || showBox);
    P.dirty = false;
  }

  _powerFrame(dt) {
    const P = this._power;
    if (!P || !this._powerOn) return false;
    const moved = Object.values(this._floors).some((f) => Math.abs(f.lift - f.liftTo) > 0.001);
    if (P.dirty || moved || [...P.flows, P.feed].some((f) => f.mesh.visible && Math.abs(f.w - f.built) > Math.max(5, 0.1 * f.built))) this._buildPower();
    const v = new THREE.Vector3();
    for (const f of [...P.flows, P.feed]) {
      if (!f.mesh.visible) continue;
      const speed = 0.35 + 2.2 * clamp01(Math.log10(1 + f.w) / 3.8);          // metres a second
      f.phase = (f.phase + dt * speed / f.len) % 1;
      const n = Math.min(f.n, Math.max(2, Math.ceil(f.len / 0.45))), pos = f.dots.geometry.attributes.position.array;
      for (let i = 0; i < n; i++) {
        f.curve.getPointAt((f.phase + i / n) % 1, v);
        pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      }
      f.dots.geometry.setDrawRange(0, n);
      f.dots.geometry.attributes.position.needsUpdate = true;
      f.dots.material.size = 0.14 + 0.16 * clamp01(Math.log10(1 + f.w) / 3.8);
    }
    return true;
  }

  // Low batteries: a marker on the device (or in its room) for every battery at the threshold or less
  _applyBatteries(hass) {
    const limit = Number(this._config.battery_threshold) || 15;
    const low = Object.entries(hass.states).filter(([eid, st]) => eid.startsWith('sensor.') && st.attributes
      && st.attributes.device_class === 'battery' && Number.isFinite(parseFloat(st.state)) && parseFloat(st.state) <= limit);
    const src = this._config.battery_count && hass.states[this._config.battery_count];
    const key = (src ? src.state : '') + '|' + low.map(([e, st]) => e + ':' + st.state).join();
    if (key === this._batKey) return;
    this._batKey = key;
    for (const b of this._batteries) { b.el.remove(); this._tags.splice(this._tags.indexOf(b), 1); }
    this._batteries = [];
    const ents = hass.entities || {}, devs = hass.devices || {};
    const byDevice = {};
    for (const [e, w] of Object.entries(this._where)) {
      const d = ents[e] && ents[e].device_id;
      if (d && !byDevice[d]) byDevice[d] = w;
    }
    let n = 0;
    for (const [eid, st] of low) {
      const v = parseFloat(st.state);
      const ent = ents[eid] || {}, dev = ent.device_id;
      let place = dev && byDevice[dev];
      if (!place) {
        const r = this._roomsByArea[ent.area_id || (devs[dev] && devs[dev].area_id)];
        if (r) place = { floor: r.floor, pos: b2t([r.center[0], r.center[1], r.center[2] + 0.5]) };
      }
      if (!place) continue;
      n++;
      const name = (st.attributes.friendly_name || '').replace(/\s*(Battery|Batteri)$/i, '');
      const t = this._addTag('bat', place.floor, place.pos.clone().add(new THREE.Vector3(0, 0.25, 0)));
      t.bat = true;
      this._setTag(t, `🪫 ${esc(name)} ${Math.round(v)} %`, true);
      this._batteries.push(t);
    }
    // a chip next to the people: how many batteries to change; a tap opens `battery_link`
    const count = src ? parseInt(src.state, 10) || 0 : low.length;
    this._batCount = count;
    if (!this._batChip) {
      this._batChip = document.createElement('div');
      this._batChip.className = 'chip';
      this._batChip.addEventListener('click', () => {
        if (!this._config.battery_link) return;
        this._request({ type: 'navigate', path: this._config.battery_link });
      });
    }
    this._batChip.textContent = `🪫 ${tr('Change batteries: {n}', { n: count })}`;
    this._batChip.style.display = count && this._showBat ? '' : 'none';
    this._invalidate();
  }

  // --------------------------------------------------------------- floors
  _setFloor(key, instant) {
    if (this._info && this._info.iso && key !== this._info.iso.el.floor) this._info.unisolate(true);
    if (this._game && !this._floors[this._vf(key)]) this._setGame(false, true);   // "Hela huset" ends the game
    if (!instant && key !== this._floor && this._ready) this._buzz();
    this._floor = key;
    const of = this._floors && this._floors[key] ? this._floors[key].of : this._stack;
    if (of !== this._stack) { this._stack = of; this._restack(); }
    for (const b of this._buttons) b.classList.toggle('on', b.dataset.floor === key);
    if (!this._ready) return;
    if (key === 'all') {                               // the exploded view starts with every floor shown
      this._gameWalls();
      this._setExplode(this._explodeOrder().length, true, instant);
    } else {
      for (const f of Object.values(this._floors)) {
        f.liftTo = f.base = f.peelTo = 0;
        if (instant) f.lift = 0;
      }
      this._gameWalls();
      const fk = this._vf(key);
      const focusY = this._floors[fk] ? this._floors[fk].z : 0;
      const c = key === 'outdoor' ? this._outdoorAt() : this._centerOf(fk);
      if (this._game) this._gameFloor(this._vf(key));     // the figure moves to that floor; the camera stays on it
      else {
        this._focusTo = { x: c.x, z: c.z, y: focusY + 0.2, dist: key === 'outdoor' ? this._outdoorDist() : this._viewDist(fk) };
        if (instant || !this._focus) this._focus = { ...this._focusTo };
        if (instant) this._placeCamera();
      }
    }
    this._xrail.classList.toggle('on', key === 'all' && !this._game && this._explodeOrder().length > 1);
    this._buildupApply();
    this._adventStars();
    this._wreath();
    this._eaveLights();
    this._applyStates();
    this._shadowDirty = true;
    this._invalidate();
  }

  // A floor's build-up lifted apart (#37): on the floor looked at, each layer of its build-up floats
  // above the cut walls, the top layer highest, BUILDUP_GAP apart, with the floor's surface hidden. Off in
  // the outside and whole-house views. A toggle in the view's corner while the floor has layers.
  _setBuildup(on) {
    this._buildupOn = !!on;
    this._buildupApply();
    this._shadowDirty = true;
    this._invalidate();
  }

  _buildupApply() {
    const layers = this._layers || [];
    const fk = this._floor !== 'all' && this._floor !== 'outdoor' ? this._floor : null;
    const has = !!fk && layers.some((l) => l.floor === fk);
    if (layers.length && this._wrap && !this._buildupBtn) {
      const b = (this._buildupBtn = document.createElement('button'));
      b.className = 'hv-buildup';
      b.type = 'button';
      b.style.cssText = 'position:absolute;right:10px;bottom:10px;z-index:3;padding:6px 12px;border-radius:16px;border:1px solid rgba(0,0,0,.15);' +
        'background:rgba(255,255,255,.92);color:#222;font:13px system-ui,sans-serif;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.2)';
      b.addEventListener('click', (ev) => { ev.stopPropagation(); this._setBuildup(!this._buildupOn); });
      this._wrap.appendChild(b);
    }
    if (this._buildupBtn) {
      this._buildupBtn.style.display = has ? '' : 'none';
      this._buildupBtn.textContent = this._buildupOn ? '▤ ' + tr('Hide build-up') : '▤ ' + tr('Show build-up');
      this._buildupBtn.setAttribute('aria-pressed', this._buildupOn ? 'true' : 'false');
    }
    const show = this._buildupOn && has;
    for (const l of layers) {
      const on = show && l.floor === fk;
      l.node.visible = on;
      l.node.position.y = on ? l.y + BUILDUP_BASE + BUILDUP_GAP * (l.n - 1 - l.i) : l.y;
    }
    for (const f of this._finishes || []) {             // only what this hid shows again
      if (show && f.floor === fk) { if (f.node.visible) { f.node.visible = false; f.hid = true; } }
      else if (f.hid) { f.node.visible = true; f.hid = false; }
    }
  }

  // Exploded view ("Sprängvy"): the floors pulled apart, with a rail on the left to step down through
  // them. Its position s runs from 0 (bottom floor) to n (every floor): at floor j the floors above
  // j lift away and hide, and the camera moves to j. Dragging the rail moves smoothly between them.
  _explodeOrder() {
    if (this._listing) return byHeight(this._floors);
    return stack(this._floors, this._stack || '');     // one building at a time: the one last looked at (#597)
  }

  // The card lists its buttons with _explodeOrder(): every building's floors get one, not just the house's
  _makeFloorButtons() {
    this._listing = true;
    try { this._floorButtons(); } finally { this._listing = false; }
  }

  // Another building is looked at: what was made for the former one's stack is made again
  _restack() {
    this._xstops = [];
    if (this._stackShadow) {
      this._stackShadow.removeFromParent();
      this._stackShadow.geometry.dispose();
      this._stackShadow.material.map.dispose();
      this._stackShadow.material.dispose();
      this._stackShadow = null;
    }
  }

  // A detached building's outline and box (three.js x/z), from its floors' outer walls; null without any.
  // With a place of its own (#603): F is the upright box round it on the site, `own` its outline and box in its own metres.
  _buildingPlace(name) {
    const walls = {};
    let frame;
    for (const [k, f] of Object.entries(this._floors)) if (f.of === name) { walls[k] = ((this._twin || {}).walls || {})[k] || []; frame = f.frame || frame; }
    const rs = Object.values(walls).flat().filter((w) => w.outer).map((w) => w.rect);
    if (!rs.length) return null;
    const x0 = Math.min(...rs.map((r) => r[0])), y0 = Math.min(...rs.map((r) => r[1])), x1 = Math.max(...rs.map((r) => r[2])), y1 = Math.max(...rs.map((r) => r[3]));
    const F3 = ([a, b, c, d]) => ({ x0: a, x1: c, z0: -d, z1: -b });
    const F = F3(boxOnSite(frame, [x0, y0, x1, y1]));
    const plan = houseOutline({ walls, floors: (this._twin || {}).floors }, this._site);
    return frame ? { F, plan, frame, own: { F: F3([x0, y0, x1, y1]), plan: houseOutline({ walls }, this._site) } } : { F, plan };
  }

  // The box of an object in a framed floor's own metres (three.js axes, z = -y); without a frame the world's.
  _ownBox(o, frame, box = new THREE.Box3()) {
    if (!frame) return box.setFromObject(o);
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    o.updateWorldMatrix(true, true);
    box.makeEmpty();
    o.traverse((c) => {
      const pos = c.geometry && c.geometry.attributes.position;
      if (!pos) return;
      m.copy(c.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        const [x, z] = this._ownXZ(frame, v);
        box.expandByPoint(v.set(x, v.y, z));
      }
    });
    return box;
  }

  // A world point's [x, z] in a framed floor's own metres (the same without a frame)
  _ownXZ(frame, p) { const q = toOwn(frame, [p.x, -p.z]); return [q[0], -q[1]]; }

  // The matrix that takes a framed floor's own three.js coordinates to the site's
  _frameMatrix(frame) {
    return new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(frame.rot)).setPosition(frame.at[0], 0, -frame.at[1]);
  }

  // Where a floor view looks, and how far off: its own building. The house's floors as always.
  _centerOf(k) {
    const of = this._floors[k] && this._floors[k].of, p = of && this._buildingPlace(of);
    if (!p) return this._site.center;
    const F = p.own ? p.own.F : p.F, c = toSite(p.frame, [(F.x0 + F.x1) / 2, -(F.z0 + F.z1) / 2]);
    return new THREE.Vector3(c[0], 0, -c[1]);
  }

  _viewDist(k) {
    const of = this._floors[k] && this._floors[k].of, p = of && this._buildingPlace(of), H = this._site.footprint;
    const F = p && (p.own ? p.own.F : p.F);
    // a small building comes closer (never under 0.6 of the house's distance, so the garden round it shows)
    const size = p ? THREE.MathUtils.clamp(Math.max(F.x1 - F.x0, F.z1 - F.z0) / Math.max(H.x1 - H.x0, H.z1 - H.z0), 0.6, 1.3) : 1;
    return 34 * size * this._floorFit(k);
  }

  // A building's base floor: the house's is this._base; a detached one's is its lowest that its ground doesn't bury
  _baseFor(k) {
    const f = this._floors[k];
    if (!f || !f.of) return this._base;
    const c = this._centerOf(k);
    return baseOf(this._floors, stackWith(this._floors, k), this._site.ground(c.x, c.z) - 1);
  }

  // The floor a view shows: Outside shows the base floor (the one at garden level) from further out
  _vf(key) { return key === 'outdoor' ? this._base : key; }

  // what an object is (glTF extras role, else its name); house-3d-info.js uses it too
  _roleOf(o) { return roleOf(o); }

  // A floor's name: the house file's, else the usual name for the usual keys
  _floorName(k) {
    const f = this._twin && this._twin.floors && this._twin.floors[k];
    return f && f.name ? tr(f.name) : floorLabel(k);     // tr: a name like "Ground floor" is translated too
  }

  // The floor right below the one looked at, when that one stands on it (it is shown whole under it,
  // with the garden round it; cut walls under a whole floor look broken). Not for the base floor.
  _under(key) {
    return floorUnder(this._floors, key, this._baseFor(key));
  }

  _setExplode(s, snap, instant) {
    const order = this._explodeOrder(), n = order.length;
    if (!n) return;
    s = THREE.MathUtils.clamp(s, 0, n);
    if (snap) s = Math.round(s);
    this._exS = s;
    const L = this._site.lift, gi = Math.max(0, order.indexOf(this._baseFor(order[0])));
    this._peelH = 2.5 * L;                             // how far a floor above the chosen one lifts before it hides
    order.forEach((k, i) => {
      const f = this._floors[k];
      f.base = (i - gi) * L;                           // the exploded spacing: floors above the ground floor up, below it down
      f.peelTo = THREE.MathUtils.clamp(i - s, 0, 1);
      f.liftTo = f.base + f.peelTo * this._peelH;
      if (instant) f.lift = f.liftTo;
    });
    for (const [k, f] of Object.entries(this._floors)) if (!order.includes(k)) {   // the other buildings: not in this view
      f.base = f.peelTo = f.liftTo = f.lift = 0;
      f.node.visible = false;
    }
    // the camera: between two floors, or from the top floor out to the whole stack
    const fy = (i) => this._floors[order[i]].z + this._floors[order[i]].base + 0.2;
    // the distances suit a wide card, where the stack's height is what has to fit; on a tall (phone) card
    // its width does, with room to spare up and down: closer, as far as width (and height) allow
    const tv = Math.tan(THREE.MathUtils.degToRad(this._camera.fov) / 2), th = tv * this._camera.aspect;
    const near = Math.min(1, Math.max(0.222 / tv, 0.6 * 0.344 / th));   // (1 at a 25 degree, 1.55:1 card)
    const ys = order.map((k, i) => fy(i)), all = { y: (Math.min(...ys) + Math.max(...ys)) / 2, dist: (30 + 9 * n) * near }, one = 36 * near;
    const lerp = THREE.MathUtils.lerp;
    let y, dist;
    if (s >= n - 1) { const t = s - (n - 1); y = lerp(fy(n - 1), all.y, t); dist = lerp(one, all.dist, t); }
    else { const j = Math.floor(s), t = s - j; y = lerp(fy(j), fy(j + 1), t); dist = one; }
    const c = this._centerOf(order[0]);
    const keep = !snap && this._focusTo;               // while dragging, keep where the user has panned to
    this._focusTo = { x: keep ? this._focusTo.x : c.x, z: keep ? this._focusTo.z : c.z, y, dist };
    if (instant || !this._focus) { this._focus = { ...this._focusTo }; this._placeCamera(); }
    // the rail
    if (!this._xstops || this._xstops.length !== n + 1) this._fillExplodeRail();
    this._xthumb.style.top = `${4 + (n - s) * 34 + 17}px`;
    for (const d of this._xstops) d.classList.toggle('on', Number(d.dataset.s) === Math.round(s));
    this._applyStates();
    this._shadowDirty = true;
    this._invalidate();
  }

  // façade meshes cut at a height (own material copies); in the exploded view also at their own floor
  // level, since the plinth (the basement's wall above the garden) belongs to the ground floor's façade
  _clipFacade(obj, top, bottom, floor) {
    this._clipped = this._clipped || [];
    this._renderer.localClippingEnabled = true;
    obj.traverse((m) => {
      if (!m.isMesh) return;
      if (!m.userData.ownMat) {
        // own copies, with the cutaway patch (clone() leaves onBeforeCompile behind)
        const own = (x) => { const c = x.clone(); c.onBeforeCompile = x.onBeforeCompile; c.customProgramCacheKey = x.customProgramCacheKey; return c; };
        m.material = Array.isArray(m.material) ? m.material.map(own) : own(m.material);
        m.userData.ownMat = true;
      }
      for (const mat of [].concat(m.material)) {
        const p = (mat.userData.cut = mat.userData.cut || new THREE.Plane(new THREE.Vector3(0, -1, 0), 0));
        const pb = (mat.userData.cutB = mat.userData.cutB || new THREE.Plane(new THREE.Vector3(0, 1, 0), 0));
        // world height: the floor node may be lifted (exploded view); the frame loop keeps it with the floor as it moves
        const fk = floor || obj.parent.userData.exterior;
        mat.userData.cutTop = top;
        mat.userData.cutBottom = bottom;
        mat.userData.cutFloor = fk;
        this._clipPlanes(mat);
        mat.clippingPlanes = [top != null && p, bottom != null && pb].filter(Boolean);
        if (!this._clipped.includes(mat)) this._clipped.push(mat);
      }
    });
  }

  // a floor's outer walls that reach down below it (the plinth): [{ obj, floor }]
  _hangers() {
    if (this._hang) return this._hang;
    const box = new THREE.Box3();
    this._hang = [];
    this._model.updateMatrixWorld(true);
    for (const [k, f] of Object.entries(this._floors)) for (const o of f.kids.children) {
      if (o.userData.exterior || !o.userData.shell || o.userData.role !== 'walls') continue;
      box.setFromObject(o);
      if (!box.isEmpty() && box.min.y - f.node.position.y < f.z - 0.3) this._hang.push({ obj: o, floor: k });
    }
    return this._hang;
  }

  _clipPlanes(mat) {
    const u = mat.userData, f = this._floors[u.cutFloor], lift = f ? (f.lift || 0) + (f.sl || 0) : 0;
    if (u.cutTop != null) u.cut.constant = u.cutTop + lift;
    if (u.cutBottom != null) u.cutB.constant = -(u.cutBottom + lift);
  }

  _setSmartWalls(on) {
    this._smartWalls = !!on;
    try { localStorage.setItem('house3d-smart', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
    if (this._smartBtn) this._smartBtn.classList.toggle('on', this._smartWalls);
    this._toast(on ? tr('Walls near the camera turn see-through') : tr('Walls are always whole'));
    this._invalidate();
  }

  _setFullWalls(on) {
    this._fullWalls = !!on;
    try { localStorage.setItem('house3d-walls', on ? 'full' : 'cut'); } catch (e) { /* private mode */ }
    if (this._wallsBtn) this._wallsBtn.classList.toggle('on', this._fullWalls);
    if (!this._ready) return;
    this._gameWalls();
    if (this._info && this._info.iso) this._info._isoBar();
    this._shadowDirty = true;
    this._invalidate();
  }

  // Smart walls each frame: near fade always; the cutaway only with full walls (cut walls are low
  // anyway) and not in the outside view (the façade stays whole there). Off in first person, where
  // the camera stands inside the rooms. Returns true while walls are still going up or down.
  _cutFrame(dt) {
    const u = this._cut;
    if (!u) return false;
    const g = this._game, first = !!g && g.cam === 'first';
    u.uCutOn.value = first || !this._smartWalls ? 0 : 1;
    u.uCutCam.value.copy(this._camera.position);
    u.uCutFull.value = this._fullWalls ? 1 : 0;
    // the outer walls of the floors shown, and whether the camera stands inside one of them
    // (within the outer walls' extent, between the floor and its ceiling; floors may be lifted)
    const c = this._camera.position;
    let n = 0, inside = false;
    for (const [k, ws] of Object.entries(this._wallRects || {})) {
      const f = this._floors[k];
      if (!f || !this._shows(k) && !g) continue;
      const y0 = f.z + (f.lift || 0), box = [Infinity, Infinity, -Infinity, -Infinity];
      const t = cutFrame(f.frame), own = toOwn(f.frame, [c.x, -c.z]);
      for (const w of ws) {
        if (!w.outer) continue;
        const [x0, by0, x1, by1] = w.rect;
        box[0] = Math.min(box[0], x0); box[1] = Math.min(box[1], by0); box[2] = Math.max(box[2], x1); box[3] = Math.max(box[3], by1);
        if (n >= CUT.outs) continue;
        // three.js: z = -y; 0.3 m out round each, so the façade's skin on it counts too
        u.uCutOut.value[n].set(x0 - 0.3 + t.dx, -by1 - 0.3 + t.dz, x1 + 0.3 + t.dx, -by0 + 0.3 + t.dz);
        u.uCutOutY.value[n++].set(y0 - 0.9, y0 + w.h + 0.6, t.c, t.s);
      }
      if (own[0] > box[0] && own[0] < box[2] && own[1] > box[1] && own[1] < box[3] && c.y > y0 && c.y < y0 + (ws[0] ? ws[0].h : 2.6) + 0.1) inside = true;
    }
    u.uCutOutN.value = n;
    u.uCutIn.value = inside ? 1 : 0;
    let m = 0;
    for (const p of this._pins || []) {
      const f = this._floors[p.floor];
      if (!f || m >= CUT.pins) continue;
      const [x0, by0, x1, by1] = p.rect, y0 = f.z + (f.lift || 0), horiz = x1 - x0 > by1 - by0;
      const ax = horiz ? 0.02 : 0.3, az = horiz ? 0.3 : 0.02;      // the skin outside it too, not the walls along it
      const t = cutFrame(f.frame);
      u.uCutPin.value[m].set(x0 - ax + t.dx, -by1 - az + t.dz, x1 + ax + t.dx, -by0 + az + t.dz);
      u.uCutPinY.value[m++].set(y0 - 0.9, y0 + p.h + 0.6, t.c, t.s);
    }
    u.uCutPinN.value = m;
    let g0 = 0;
    for (const w of this._wallGone || []) {            // walls edit mode moved or removed: not drawn at all
      const f = this._floors[w.floor];
      if (!f || g0 >= CUT.gone) continue;
      const [x0, y0, x1, y1] = w.rect, yb = f.z + (f.lift || 0), horiz = x1 - x0 > y1 - y0;
      const bases = stackWith(this._floors, w.floor).map((k) => this._floors[k].z + (this._floors[k].lift || 0)).filter((b) => b > yb + 0.5);
      const ceil = bases.length ? Math.min(...bases) + 0.002 : yb + (w.h || 2.6) + 0.8;
      const [p0, p1] = w.pad || [-0.005, -0.005];                   // along it: see _setWallEdits
      const ex0 = horiz ? p0 : 0.03, ex1 = horiz ? p1 : 0.03, ey0 = horiz ? 0.03 : p0, ey1 = horiz ? 0.03 : p1;   // across: its frames and skin
      u.uCutGone.value[g0].set(x0 - ex0, -y1 - ey1, x1 + ex1, -y0 + ey0);
      // the lowest floor's outer walls go on down to the garden (the plinth): all of it, there being no floor under it
      const under = stackWith(this._floors, w.floor).some((k) => this._floors[k].z + (this._floors[k].lift || 0) < yb - 0.5);
      u.uCutGoneY.value[g0++].set(under ? yb - 0.05 : yb - 4, ceil, 0, 0);
    }
    u.uCutGoneN.value = g0;
    let p0 = 0;
    for (const p of this._wallPaint || []) {             // wall faces painted in edit mode (only painted: the wall stays)
      const f = this._floors[p.floor];
      if (!f || p0 >= CUT.paint) continue;
      const [x0, y0, x1, y1] = p.rect, yb = f.z + (f.lift || 0);
      const bases = stackWith(this._floors, p.floor).map((k) => this._floors[k].z + (this._floors[k].lift || 0)).filter((b) => b > yb + 0.5);
      const ceil = bases.length ? Math.min(...bases) + 0.002 : yb + (p.h || 2.6) + 0.8;
      const ns = p.side === 'n' || p.side === 's';
      u.uPaint.value[p0].set(x0, -y1, x1, -y0);
      u.uPaintY.value[p0].set(yb - 0.05, ceil, ns ? 0 : 1, ns ? 1 : 0);
      const col = (this._paintCol ||= {})[p.hex] ||= new THREE.Color(p.hex);
      u.uPaintC.value[p0++].set(col.r, col.g, col.b);
    }
    u.uPaintN.value = p0;
    return this._cutaway(dt);
  }

  // Cutaway: which walls are lowered, eased up and down (t 0 = full, 1 = lowered)
  _cutaway(dt) {
    const u = this._cut, on = u.uCutOn.value && this._fullWalls && this._floor !== 'outdoor';
    const cam = this._camera.position, tgt = this._controls.target;
    let dx = cam.x - tgt.x, dz = cam.z - tgt.z;
    const dl = Math.hypot(dx, dz);
    dx /= dl || 1; dz /= dl || 1;
    const OUT = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0], o: [1, 0], v: [-1, 0] };   // outward, in three.js x/z (o/v: older Swedish east/west)
    const low = (this._low3 = this._low3 || {});
    // a lowered wall's box ends at the next floor up, which may stand right above it (exploded view): 2 mm
    // into it, since outer walls reach up to that floor's level (a strip under it stayed up)
    let n = 0, busy = false;
    for (const [k, ws] of Object.entries(this._wallRects || {})) {
      const f = this._floors[k], shown = f && this._shows(k);
      const bases = stackWith(this._floors, k).map((b) => this._floors[b].z + (this._floors[b].lift || 0));
      // the camera, what it looks at and the view's direction as this floor's walls see them (x, z; z = -y)
      const fr = f && f.frame, turn = cutFrame(fr);
      const [camX, camZ] = fr ? this._ownXZ(fr, cam) : [cam.x, cam.z], [tgtX, tgtZ] = fr ? this._ownXZ(fr, tgt) : [tgt.x, tgt.z];
      const [vx, vz] = fr ? [dx * (turn.c + 1) - dz * turn.s, dx * turn.s + dz * (turn.c + 1)] : [dx, dz];
      ws.forEach((w, i) => {
        const key = k + ':' + i;
        let want = 0;
        if (on && shown && dl > 0.5 && !this._pinnedWall(k, w.rect)) {
          const [x0, y0, x1, y1] = w.rect, cx = (x0 + x1) / 2, cz = -(y0 + y1) / 2;
          if (w.out) {                                  // an outer wall whose outside faces the camera, seen from outside
            const [nx, nz] = OUT[w.out];
            want = nx * vx + nz * vz > 0.25 && (camX - cx) * nx + (camZ - cz) * nz > 0 ? 1 : 0;
          } else {                                      // an inner wall across the view, on the camera's side of the target
            const [nx, nz] = w.horiz ? [0, 1] : [1, 0];
            want = Math.abs(nx * vx + nz * vz) > 0.3 && (cx - tgtX) * vx + (cz - tgtZ) * vz > 0.3 ? 1 : 0;
          }
        }
        const s = low[key] || (low[key] = { t: 0 });
        s.to = want;
        if (s.t !== s.to) {
          s.t += Math.sign(s.to - s.t) * Math.min(Math.abs(s.to - s.t), (dt || 0.016) * 5);
          busy = true;
        }
        if (s.t <= 0.001 || n >= CUT.low || !f) return;
        const [x0, y0, x1, y1] = w.rect, yb = f.z + (f.lift || 0), top = yb + w.h + 0.8;
        const next = Math.min(...bases.filter((b) => b > yb + 0.5)), ceil = Number.isFinite(next) ? next + 0.002 : top + 5;
        // the box above the cut: a little out on the outside (façade skin, frames), barely inside
        let a = [x0 - 0.02, -y1 - 0.03, x1 + 0.02, -y0 + 0.03];
        // at an end where no other wall goes on (a corner of the house), the next wall's façade covers this
        // wall's end too: take that piece along, or it hangs in the air. Found once per wall
        // (the façade layers are in the list too, 4 cm longer than their walls: they don't count as going on).
        if (w.out && !w.ends) {
          const past = (e, dir) => ws.some((o) => o !== w && o.kind !== 'skin' && (w.horiz
            ? o.rect[1] < y1 + 0.05 && o.rect[3] > y0 - 0.05 && o.rect[0] < e + 0.05 && o.rect[2] > e - 0.05 && (dir > 0 ? o.rect[2] > e + 0.06 : o.rect[0] < e - 0.06)
            : o.rect[0] < x1 + 0.05 && o.rect[2] > x0 - 0.05 && o.rect[1] < e + 0.05 && o.rect[3] > e - 0.05 && (dir > 0 ? o.rect[3] > e + 0.06 : o.rect[1] < e - 0.06)));
          w.ends = w.horiz ? [past(x0, -1) ? 0 : 0.06, past(x1, 1) ? 0 : 0.06] : [past(y0, -1) ? 0 : 0.06, past(y1, 1) ? 0 : 0.06];
        }
        if (w.out && w.horiz) { a[0] -= w.ends[0]; a[2] += w.ends[1]; } else if (w.out) { a[3] += w.ends[0]; a[1] -= w.ends[1]; }
        if (w.out === 'n') a[1] -= 0.35; else if (w.out === 's') a[3] += 0.35;
        else if (w.out === 'e' || w.out === 'o') a[2] += 0.35; else if (w.out === 'w' || w.out === 'v') a[0] -= 0.35;
        const ease = s.t * s.t * (3 - 2 * s.t);
        u.uCutLow.value[n].set(a[0] + turn.dx, a[1] + turn.dz, a[2] + turn.dx, a[3] + turn.dz);
        // from a hair above the cut: the cut faces at the cut itself stay, and no strip of the upper part is left on them
        u.uCutLowY.value[n++].set(yb + CUT.h + 0.0008 + (top - yb - CUT.h) * (1 - ease), ceil, turn.c, turn.s);
      });
    }
    u.uCutLowN.value = n;
    // doors standing in a lowered wall (stretched to full height there) shrink with it
    if (this._fullWalls && this._floor !== 'outdoor' && !(this._game && this._game.cam === 'first')) {
      for (const d of this._stretch) {
        if (d.userData.cutWallKey === undefined) {        // which wall the door stands in (found once)
          d.userData.cutWallKey = null;
          let fk = null;
          for (let q = d; q; q = q.parent) if (q.userData.floor) { fk = q.userData.floor; break; }
          const f = this._floors[fk], p = new THREE.Vector3();
          d.updateWorldMatrix(true, false);              // before the first render the matrices are not set yet
          d.getWorldPosition(p);
          if (f) p.y -= f.lift || 0;
          if (f && f.frame) [p.x, p.z] = this._ownXZ(f.frame, p);
          let bd = 0.3;                                   // the nearest wall within 0.3 m of its hinge
          (this._wallRects[fk] || []).forEach((w, i) => {
            const [x0, y0, x1, y1] = w.rect, dd = Math.hypot(Math.max(x0 - p.x, 0, p.x - x1), Math.max(y0 + p.z, 0, -p.z - y1));
            if (w.kind !== 'skin' && dd < bd) { bd = dd; d.userData.cutWallKey = fk + ':' + i; }
          });
        }
        const st = d.userData.cutWallKey && low[d.userData.cutWallKey];
        if (!st) continue;
        const e = st.t * st.t * (3 - 2 * st.t);
        d.scale.y = d.userData.stretch + (1 - d.userData.stretch) * e;
      }
    }
    return busy;
  }

  // Wall edits (house-3d-walls.js): the walls the model has, less the ones moved or removed (gone: [{floor,
  // src}]), plus the new and moved ones edit mode draws (added: [{floor, rect, h, horiz, line, src, edit}]).
  // The see-through walls, the cutaway and taps then treat them as walls like any other.
  _setWallEdits({ gone = [], added = [], paint = [] } = {}) {
    // not on a building with a place of its own (#603): an edit's rectangles are in the site's metres
    const turned = (x) => !!(this._floors[x.floor] || {}).frame;
    added = added.filter((x) => !turned(x));
    paint = paint.filter((x) => !turned(x));
    this._wallPaint = paint;
    const g = new Set(gone.map((x) => x.floor + '|' + x.src)), rects = {}, out = [];
    for (const [k, ws] of Object.entries(this._wallBase || {})) {
      rects[k] = ws.filter((w) => { const hit = w.src && g.has(k + '|' + w.src); if (hit) out.push({ floor: k, rect: w.rect, h: w.h, horiz: w.horiz }); return !hit; });
    }
    // how far past its ends a gone wall's box reaches: 3 cm past a free end (its end face, the skirting
    // and casings round it: the last 5 mm stayed as a sliver), 5 mm short where a wall that stays meets
    // it (a T-join or a corner: not into that wall's face)
    for (const o of out) {
      const [x0, y0, x1, y1] = o.rect, horiz = o.horiz != null ? o.horiz : x1 - x0 > y1 - y0, E = 0.02;
      const meets = (ex, ey) => (rects[o.floor] || []).some((w) => {
        if (w.kind === 'skin') return false;
        const [a0, b0, a1, b1] = w.rect;
        return horiz ? ex >= a0 - E && ex <= a1 + E && b1 >= y0 - E && b0 <= y1 + E
                     : ey >= b0 - E && ey <= b1 + E && a1 >= x0 - E && a0 <= x1 + E;
      });
      o.pad = horiz ? [meets(x0, 0) ? -0.005 : 0.03, meets(x1, 0) ? -0.005 : 0.03] : [meets(0, y0) ? -0.005 : 0.03, meets(0, y1) ? -0.005 : 0.03];
    }
    for (const a of added) (rects[a.floor] = rects[a.floor] || []).push({ ...a, outer: false, z: (this._floors[a.floor] || {}).z || 0 });
    this._wallRects = rects;
    this._wallGone = out;
    this._low3 = {};                                   // the walls' indices changed
    for (const d of this._stretch || []) delete d.userData.cutWallKey;
    this._shadowDirty = true;
    this._invalidate();
  }

  _pinnedWall(floor, rect) { return (this._pins || []).some((p) => p.floor === floor && p.rect.join() === rect.join()); }

  _loweredWall(w) {
    const i = (this._wallRects[w.floor] || []).findIndex((x) => x.rect.join() === w.rect.join());
    const s = this._low3 && this._low3[w.floor + ':' + i];
    return !!s && s.t > 0.5;
  }

  _cutAt(p, ext) { return this._cut ? cutAmount(this._cut, p, ext) * CUT.ghost : 0; }

  // The wall (its rectangle in twin.json) at a point on a wall mesh: the one it lies in, or the nearest
  // within 0.5 m (a façade skin outside the wall)
  _wallAt(floor, p) {
    const f = this._floors[floor];
    if (!f) return null;
    const [x, y] = toOwn(f.frame, [p.x, -p.z]);
    let best = null, bd = 0.5;
    for (const w of this._wallRects[floor] || []) {
      const [x0, y0, x1, y1] = w.rect, d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1));
      if (d < bd - 1e-6 || (d === 0 && best && bd === 0 && (x1 - x0) * (y1 - y0) < (best.rect[2] - best.rect[0]) * (best.rect[3] - best.rect[1]))) { best = w; bd = d; }
    }
    return best && { floor, rect: best.rect, h: best.h, out: best.out, wall: best };
  }

  // A tap on a faded wall keeps it whole; a tap on a kept wall lets it fade again
  _togglePin(w) {
    const i = this._pins.findIndex((p) => p.floor === w.floor && p.rect.join() === w.rect.join());
    if (i >= 0) this._pins.splice(i, 1);
    else { this._pins.push(w); if (this._pins.length > CUT.pins) this._pins.shift(); }
    this._toast(i >= 0 ? tr('The wall is lowered again when it is in the way') : tr('The wall stays up · tap again to let it go'));
    this._pinChip();
    this._invalidate();
  }

  // Lock mode: walls are picked and kept up by a tap; the kept ones are marked orange and the one
  // under the mouse blue, so you see what a tap will hit
  _setLock(on) {
    this._lock = !!on;
    this._lockBtn.classList.toggle('on', this._lock);
    this._toast(on ? tr('Tap a wall to keep it up · 📌 again to finish') : tr('Lock mode finished'));
    this._lockMarks(null);
  }

  _lockMarks(hover) {
    const g = this._lockGrp || (this._lockGrp = { meshes: [] });
    for (const m of g.meshes) { m.parent && m.parent.remove(m); m.geometry.dispose(); }
    g.meshes = [];
    if (this._lock) {
      const mark = (w, color, op) => {
        const f = this._floors[w.floor];
        if (!f) return;
        let [x0, y0, x1, y1] = w.rect;
        const h = w.h || 2.45;
        // an outer wall: out over the façade's cladding too, or the mark hides behind it
        if (w.out === 'n') y1 += 0.4; else if (w.out === 's') y0 -= 0.4; else if (w.out === 'e' || w.out === 'o') x1 += 0.4; else if (w.out === 'w' || w.out === 'v') x0 -= 0.4;
        const geo = new THREE.BoxGeometry(x1 - x0 + 0.04, h, y1 - y0 + 0.04);
        g.mat = g.mat || {};
        const mat = g.mat[color] || (g.mat[color] = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false }));
        const m = new THREE.Mesh(geo, mat);
        const mid = toSite(f.frame, [(x0 + x1) / 2, (y0 + y1) / 2]);
        m.position.set(mid[0], f.z + h / 2, -mid[1]);   // in the floor node's coordinates (it carries the lift)
        if (f.frame) m.rotation.y = THREE.MathUtils.degToRad(f.frame.rot);
        m.renderOrder = 3;
        const edge = new THREE.LineSegments(new THREE.EdgesGeometry(geo), g.mat['e' + color] || (g.mat['e' + color] = new THREE.LineBasicMaterial({ color })));
        edge.position.copy(m.position);
        edge.rotation.copy(m.rotation);
        f.node.add(m, edge);
        g.meshes.push(m, edge);
      };
      for (const p of this._pins) mark(p, 0xff9800, 0.5);
      if (hover && !this._pinnedWall(hover.floor, hover.rect)) mark(hover, 0x2196f3, 0.45);
    }
    this._invalidate();
  }

  _shows(floorKey) {                                  // is this floor visible in the current view?
    if (this._floor === 'all') { const f = this._floors[floorKey]; return !f || (f.of === this._stack && !(f.peelTo > 0.5)); }   // not when lifted away
    return (this._vf(this._floor)) === floorKey;
  }

  // Turn the view round its target so that north points up the screen (the camera to the south),
  // keeping its height and distance; a short glide.
  _northUp() {
    if (this._game) return;
    const t = this._controls.target, cam = this._camera, d = cam.position.clone().sub(t);
    const from = Math.atan2(d.x, d.z), r = Math.hypot(d.x, d.z);
    let turn = THREE.MathUtils.degToRad(this._site.north) - from;   // the camera due (true) south of the target
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(turn) < 0.01) return;
    const t0 = performance.now(), dur = 450;
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur), e = k * k * (3 - 2 * k), a = from + turn * e;
      cam.position.set(t.x + Math.sin(a) * r, cam.position.y, t.z + Math.cos(a) * r);
      cam.lookAt(t);
      this._controls.update();
      this._invalidate();
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // the usual direction to look from: VIEW_DIR, turned to `view_from` (as high up)
  _viewDir() {
    const v = this._config.view_from, b = typeof v === 'number' ? v : BEARING[String(v || '').toLowerCase().trim()];
    if (!Number.isFinite(b)) return VIEW_DIR.clone();
    const h = Math.hypot(VIEW_DIR.x, VIEW_DIR.z), r = THREE.MathUtils.degToRad(b);
    return new THREE.Vector3(Math.sin(r) * h, VIEW_DIR.y, -Math.cos(r) * h).normalize();   // +x east, -z north
  }

  _placeCamera() {
    // keep the user's current viewing direction, only move the target and distance
    const dir = this._camera.position.lengthSq() ? this._camera.position.clone().sub(this._controls.target).normalize() : this._viewDir();
    this._controls.target.set(this._focus.x ?? this._site.center.x, this._focus.y, this._focus.z ?? this._site.center.z);
    this._camera.position.copy(this._controls.target).addScaledVector(dir, this._focus.dist);
    this._camera.lookAt(this._controls.target);
    this._controls.update();
  }

  // --------------------------------------------------------------- states
  _applyStates(instant, given) {
    const hass = given || this._simHass();
    if (!hass || !this._ready) return;
    this._alarmHook(hass);
    if (typeof this._config.eave_lights === 'string') this._eaveLights();
    // the lighting layer (#242): each lamp as its state says (E3's light kind); dark while the layer is off
    const fresh = this._freshOpts();
    for (const [eid, lamp] of Object.entries(this._lamps)) {
      const r = lampReading(eid, hass.states[eid], this._lightLayer !== false, fresh);
      lamp.to.i = r.level;
      if (r.level > 0) lamp.to.c = r.color || lamp.def.color || WARM;
      if (instant) { lamp.cur.i = lamp.to.i; lamp.cur.c = [...lamp.to.c]; }
    }
    const isOn = (e) => hass.states[e] && hass.states[e].state === 'on';
    for (const d of this._doors) {
      if (!d.entity) continue;
      if (d.entity.startsWith('cover.')) {             // a garage door on a cover: as far open as it says, closed and grey without a state
        const v = coverDrawing(hass.states[d.entity], fresh), to = v.known ? v.open : 0;
        this._greyOut(d.node, !v.known);
        if (instant || to !== d.sensed) { d.to = d.sensed = to; }
        if (instant) d.cur = d.to;
        continue;
      }
      const on = isOn(d.entity);
      if (instant || on !== d.sensed) { d.to = on ? 1 : 0; d.sensed = on; }   // a tapped door keeps its way until the sensor changes
      if (instant) d.cur = d.to;
    }
    this._applyCovers(hass, fresh, instant);
    for (const r of Object.values(this._rooms)) {
      r.to = r.sensors.some(isOn) ? 1 : 0;
      if (instant) r.cur = r.to;
    }
    for (const l of this._leaks) l.on = isOn(l.entity);
    for (const d of this._devices) {
      const st = hass.states[d.entity];
      const v = st ? st.state : 'off';
      d.to = d.kind === 'screen' ? (v === 'playing' ? 1 : ['paused', 'idle', 'on'].includes(v) ? 0.35 : 0)
        : d.kind === 'speaker' ? (v === 'playing' ? 1 : 0)
        : d.kind === 'heat' ? (st && st.attributes.hvac_action === 'heating' ? 1 : 0)
        : d.kind === 'charger' ? (v === 'connected_charging' ? 1 : v.startsWith('connected') ? 0.6 : 0)
        : d.kind === 'turntable' ? (v === 'playing' && this._fromRecord(st) ? 1 : 0)
        : d.kind === 'heatpump' ? (v === 'on' ? 1 : isOn(d.u.tap) ? 2 : 0)
        : (v === 'on' ? 1 : 0);
      if (d.kind === 'heatpump') {
        const tap = isOn(d.u.tap), heat = v === 'on', boost = isOn(d.u.boost);
        const num = (e) => { const x = parseFloat(hass.states[e] && hass.states[e].state); return Number.isFinite(x) ? Math.round(x) + '°' : ''; };
        const what = tap ? `<b>${tr('hot water')}${boost ? ` (${tr('boost')})` : ''}</b> ${num(d.u.hot_water)}` : heat ? `<b>${tr('heating')}</b> ${num(d.u.supply)}` : tr('idle');
        const hw = num(d.u.hot_water);                     // the hot water's temperature, when its sensor has one
        this._setTag(d.tag, `${esc(d.u.label || tr('Heat pump'))} · ${what}${hw && !tap ? ` <small>${tr('HW')} ${hw}</small>` : ''}`, true);
        d.to = tap ? 2 : heat ? 1 : 0;
      }
      if (d.tag && (d.rem || d.status)) {                // '42 min' (or '1 h 05') while it runs; '✓ done' when it has finished
        const r = d.rem && hass.states[d.rem], u = r && r.attributes.unit_of_measurement;
        let m = r ? parseFloat(r.state) : NaN;
        if (u === 'h') m *= 60; else if (u === 's') m /= 60;
        if (r && !Number.isFinite(m) && /^\d{4}-/.test(r.state)) m = (Date.parse(r.state) - Date.now()) / 60000;   // an end time
        const ok = d.to > 0 && Number.isFinite(m) && m > 0.5;
        const done = !ok && !!d.status && ['finished', 'clean'].includes((hass.states[d.status] || {}).state);
        const left = ok ? (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`) : done ? '✓ ' + tr('done') : '';
        d.left = left;                                   // the screensaver lists it too
        this._setTag(d.tag, `${d.label.replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[ch])} · <b>${left}</b>`, ok || done);
      }
      if (instant && d.kind !== 'heatpump') d.on = d.to;
    }
    // now playing: a tag over a playing speaker with the song (or station) and artist, and over a playing TV
    // with the show (or the app); speakers playing together (a group) show it once on each floor
    const told = new Set();
    for (const d of this._devices) {
      if ((d.kind !== 'speaker' && d.kind !== 'screen') || !d.tag) continue;
      const st = hass.states[d.entity], a = (st && st.attributes) || {};
      const title = a.media_title || a.media_channel || (d.kind === 'screen' ? a.app_name : '');
      let text = '';
      if (this._config.now_playing !== false && st && st.state === 'playing' && title) {
        const key = (Array.isArray(a.group_members) && a.group_members.length > 1 ? [...a.group_members].sort().join() : d.entity) + '@' + d.floor;   // once per floor: a group's first speaker may be on another
        if (!told.has(key)) {
          told.add(key);
          const by = a.media_artist && a.media_artist !== title ? ` <small>${esc(a.media_artist)}</small>` : '';
          // the cover (or the show's picture) when the player has one; the note (or ▶) if it does not load
          const pic = a.entity_picture ? picSrc(hass.hassUrl ? hass.hassUrl(a.entity_picture) : a.entity_picture) : '';
          const sym = d.kind === 'screen' ? '▶ ' : '♪ ';
          const art = pic ? `<img class="hart" src="${pic}" alt="" onerror="this.replaceWith('${sym}')">` : sym;
          text = `${art}<b>${esc(title)}</b>${by}`;
        }
      }
      this._setTag(d.tag, text, !!text);
    }
    for (const al of this._alerts || []) {
      const on = [];
      const away = this._car && al.node === this._car.node && !(!this._car.presence || hass.states[this._car.presence]?.state === 'home');
      al.away = away;
      for (const [ent, txt] of away ? [] : al.list) {   // a car's warnings only while it stands here
        const e = hass.states[ent], s = e && String(e.state);
        if (s !== 'on' && s !== 'problem') continue;
        if (!on.length) al.entity = ent;
        // no text of its own: the tasks the entity lists as due (a maintenance sensor: 'Refill salt · Refill rinse aid')
        const due = Array.isArray(e.attributes.due_tasks) ? e.attributes.due_tasks.map((x) => x && x.name).filter(Boolean).join(' · ') : '';
        on.push(txt || due || tr('Needs attention'));
      }
      al.plain = on.length ? [...new Set(on)].join(' · ') : '';   // for the screensaver's list
      const txt = on.length ? `⚠ ${esc(al.plain)}` : '';
      if (this._car && al.node === this._car.node) { this._car.alert = txt; this._setTag(al.tag, '', false); }   // in the car's own label
      else this._setTag(al.tag, txt, on.length > 0);
    }
    if (this._mower) {
      const m = this._mower, st = (e) => (hass.states[e] && String(hass.states[e].state)) || '';
      const act = st(m.activity).toLowerCase(), loc = st(m.location).toLowerCase();
      m.mode = /mow|work|klipp|cut/.test(act) && !/return|back|dock|charg|åter/.test(act) ? 'mow' : 'dock';
      m.zone = m.zones && (Object.keys(m.zones).find((z) => loc.includes(z.slice(0, 4))) || Object.keys(m.zones)[0]);
    }
    this._applyBatteries(hass);
    if (this._attn) this._attn.hass(hass); else this._loadAttention();
    if (this._devs) this._devs.hass(hass);
    this._applyPower();
    this._applyTemps(hass);
    if (this._roomPop) this._roomPop.update();
    if (this._dash) this._dash.hass(hass);
    const fmt = (e, unit, dec) => {
      const st = e && hass.states[e];
      const v = st ? parseFloat(st.state) : NaN;
      return Number.isFinite(v) ? fnum(v, dec, dec) + unit : null;
    };
    this._applyTempLabels(hass, fmt);
    this._applyAvail(hass);
    this._layerClock();
    const persons = this._persons();
    const people = persons.map((e) => hass.states[e]).filter(Boolean)
      .map((st) => `${st.entity_id}|${st.state}|${st.attributes.entity_picture || ''}`).join(',');
    if (people !== this._peopleKey || (this._batChip && !this._batChip.isConnected)) {
      this._peopleKey = people;
      this._people.innerHTML = '';
      for (const e of persons) {
        const st = hass.states[e];
        if (!st) continue;
        const home = st.state === 'home';
        const chip = document.createElement('div');
        chip.className = 'person ' + (home ? 'home' : 'away');
        const pic = st.attributes.entity_picture ? picSrc(st.attributes.entity_picture) : '';
        const text = `${(st.attributes.friendly_name || e).split(' ')[0]} · ${home ? tr('home') : tr('away')}`;
        chip.title = text;
        chip.innerHTML = (pic ? `<img src="${pic}">` : '<span class="dot"></span>') + `<span class="pt">${esc(text)}</span>`;
        this._people.appendChild(chip);
      }
      if (this._batChip) this._people.appendChild(this._batChip);
    }
    if (this._car) {
      const c = this._car, st = (e) => hass.states[e] && hass.states[e].state;
      c.home = !c.presence || st(c.presence) === 'home';
      const mode = st(c.mode) || '';
      c.plugged = mode.startsWith('connected');
      c.charging = mode === 'connected_charging';
      const lvl = parseFloat(st(c.battery));
      const lock = st(c.lock);
      const text = c.home ? `${esc(c.name || tr('Car'))} ${Number.isFinite(lvl) ? Math.round(lvl) + ' %' : ''}` +
        (lock === 'unlocked' ? ` · <b>${tr('unlocked')}</b>` : '') +
        ((c.doors || []).some((w) => st(w) === 'on') ? ` · <b>${tr('door open')}</b>` : '') +
        ((c.windows || []).some((w) => st(w) === 'open') ? ` · <b>${tr('window open')}</b>` : '') +
        (c.alert ? ` · <b>${c.alert}</b>` : '') + (c.charging ? ` · ${tr('charging')}` : c.plugged ? ` · ${tr('plugged in')}` : '') : '';
      if (c.el && text !== c.text) { c.text = text; c.el.innerHTML = text; }
    }
    const sun = hass.states['sun.sun'];
    const el = sun ? Number(sun.attributes.elevation) : 35;
    const az = sun ? Number(sun.attributes.azimuth) : 200;
    if (el !== this._sunEl || az !== this._sunAz) {
      this._sunEl = el; this._sunAz = az;
      const day = smooth(-6, 12, el);                  // 0 at night, 1 in full daylight
      const e = THREE.MathUtils.degToRad(Math.max(el, 14)), a = THREE.MathUtils.degToRad(az - this._site.north);
      // sun.sun azimuth is clockwise from north; +x is the model's x and -z its y, which points `north` degrees east of north
      this._sunDir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
      this._day = day;
      for (const g of this._ground) {
        g.mesh.material = day > 0.35 ? g.lit : g.flat;
        g.flat.color.copy(g.base).multiplyScalar(0.10 + 0.5 * day).multiply(this._flatTint(day));
      }
      this._lightSky();
      this._shadowDirty = true;
    }
    this._applyWeather(hass);
    this._invalidate();
  }

  // The land beyond the plot: its ground goes on and melts into the sky, and so does a street that runs
  // right across it. Children of the meshes they continue, so they show and hide with them.
  _surround(model) {
    this._streets = [];                               // their lanes, for the passing traffic (_trafficFrame)
    const g = this._ground[0];
    if (!g || this._ground.length > 1 || Array.isArray(g.lit)) return;
    const gb = new THREE.Box3().setFromObject(g.mesh), E = 0.06, G = this._site.ground, T = this._site.terrain;
    const streets = [];
    model.traverse((o) => {
      if (!o.isMesh || Array.isArray(o.material) || !/^(Asphalt|Asfalt|Slabs|Gravel|Grus|Pavers|Marksten|Concrete|Betong)/.test(o.material.name)) return;
      const b = new THREE.Box3().setFromObject(o);
      const ax = b.min.x < gb.min.x + E && b.max.x > gb.max.x - E ? 'x' : b.min.z < gb.min.z + E && b.max.z > gb.max.z - E ? 'z' : null;
      if (!ax) return;
      if (!T) {
        if (Math.abs(b.max.y - gb.max.y) > 0.3 || b.max.y - b.min.y > 0.4) return;
        streets.push({ mesh: o, b, ax });
        return;
      }
      // on sloping ground (#159) not by flatness: a band no wider than 20 m whose top lies near the ground along
      // its length, flat or following it. Its top along it (`yAt`) is measured on it every metre; past its ends
      // it rises and falls with the land from where it ends
      const across = ax === 'x' ? 'z' : 'x', mid = (b.min[across] + b.max[across]) / 2;
      const gAt = (a) => (ax === 'x' ? G(a, mid) : G(mid, a));
      let lo = Infinity, hi = -Infinity;
      for (let a = b.min[ax]; a <= b.max[ax] + 1e-6; a += 0.5) { const y = gAt(a); lo = Math.min(lo, y); hi = Math.max(hi, y); }
      if (b.max.y < lo - 0.3 || b.min.y > hi + 0.4 || b.max[across] - b.min[across] > 20) return;
      const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), at = new THREE.Vector3(), hits = [];
      const e0 = b.min[ax] + 0.05, e1 = b.max[ax] - 0.05, n = Math.max(1, Math.ceil(e1 - e0)), tops = [];
      for (let i = 0; i <= n; i++) {
        const a = e0 + (e1 - e0) * i / n;
        ray.set(ax === 'x' ? at.set(a, b.max.y + 1, mid) : at.set(mid, b.max.y + 1, a), down);
        hits.length = 0;
        THREE.Mesh.prototype.raycast.call(o, ray, hits);
        tops.push(hits.length ? Math.max(...hits.map((h) => h.point.y)) : b.max.y);
      }
      const yAt = (a) => {
        if (a <= e0) return tops[0] + gAt(a) - gAt(e0);
        if (a >= e1) return tops[n] + gAt(a) - gAt(e1);
        const f = (a - e0) / (e1 - e0) * n, i = Math.min(n - 1, Math.floor(f));
        return tops[i] + (tops[i + 1] - tops[i]) * (f - i);
      };
      streets.push({ mesh: o, b, ax, yAt });
    });
    const all = gb.clone();
    for (const s of streets) all.union(s.b);
    const rect = new THREE.Vector4(all.min.x, all.min.z, all.max.x, all.max.z);
    // on sloping ground the rectangles are cut into a grid that follows the ground: every metre over the plot and
    // further apart out to FAR past it
    const steps = (lo, hi, a0, a1) => {
      const v = new Set([lo, hi, a0, a1]);
      for (let a = Math.ceil(2 * a0) / 2; a < a1; a += 0.5) v.add(a);
      for (const d of [0.5, 1, 2, 3, 4.5, 6, 8, 10.5, 13.5, 17, 21, FAR]) { v.add(a0 - d); v.add(a1 + d); }
      return [...v].filter((a) => a >= lo && a <= hi).sort((p, q) => p - q);
    };
    const XS = T && steps(rect.x - FAR, rect.z + FAR, gb.min.x, gb.max.x), ZS = T && steps(rect.y - FAR, rect.w + FAR, gb.min.z, gb.max.z);
    const within = (S, a, b) => [a, ...S.filter((s) => s > a + 1e-6 && s < b - 1e-6), b];
    // rectangles [x0, z0, x1, z1] at height y (a number, or a function of the world's x, z on sloping ground), in
    // the world, as a child of `of` with its pattern
    const add = (of, mat, rects, y, order) => {
      const pos = [], uv = [], idx = [], [mw, mh] = (mat.map && mat.map.userData.metres) || [1, 1], v = new THREE.Vector3();
      if (typeof y === 'function') {
        for (const [x0, z0, x1, z1] of rects) {
          const xs = within(XS, x0, x1), zs = within(ZS, z0, z1), n = pos.length / 3, w = xs.length;
          for (const z of zs) for (const x of xs) {
            of.worldToLocal(v.set(x, y(x, z), z));
            pos.push(v.x, v.y, v.z); uv.push(v.x / mw, v.z / mh);
          }
          for (let j = 0; j < zs.length - 1; j++) for (let i = 0; i < w - 1; i++) {
            const a = n + j * w + i;
            idx.push(a, a + w, a + w + 1, a, a + w + 1, a + 1);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        geo.setIndex(idx);
        geo.computeVertexNormals();
        const m = new THREE.Mesh(geo, mat);
        m.renderOrder = order;
        m.raycast = () => {};
        of.add(m);
        return m;
      }
      for (const [x0, z0, x1, z1] of rects) {
        const n = pos.length / 3;
        for (const [x, z] of [[x0, z0], [x0, z1], [x1, z1], [x1, z0]]) {
          of.worldToLocal(v.set(x, y, z));
          pos.push(v.x, v.y, v.z); uv.push(v.x / mw, v.z / mh);
        }
        idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.setIndex(idx);
      const m = new THREE.Mesh(geo, mat);
      m.renderOrder = order;                           // before the clouds and everything else see-through
      m.raycast = () => {};
      of.add(m);
      return m;
    };
    const far = (mat) => { const m = mat.clone(); patchFar(m, rect); return m; };
    const X0 = rect.x - FAR, Z0 = rect.y - FAR, X1 = rect.z + FAR, Z1 = rect.w + FAR, { min: a, max: b } = gb;
    const lit = far(g.lit), flat = far(g.flat);
    // on sloping ground the land carries the plot's slope on and levels out (site.ground)
    // where it meets the plot it takes the ground mesh's own edge (measured on it), so no seam opens
    const on = (x, z) => {
      const ex = Math.abs(x - a.x) < 1e-6 || Math.abs(x - b.x) < 1e-6, ez = Math.abs(z - a.z) < 1e-6 || Math.abs(z - b.z) < 1e-6;
      if (!(ex && z >= a.z - 1e-6 && z <= b.z + 1e-6) && !(ez && x >= a.x - 1e-6 && x <= b.x + 1e-6)) return null;
      const r = this._edgeRay || (this._edgeRay = new THREE.Raycaster()), hits = [];
      const ix = THREE.MathUtils.clamp(x, a.x + 0.002, b.x - 0.002), iz = THREE.MathUtils.clamp(z, a.z + 0.002, b.z - 0.002);
      r.set(new THREE.Vector3(ix, gb.max.y + 5, iz), new THREE.Vector3(0, -1, 0));
      THREE.Mesh.prototype.raycast.call(g.mesh, r, hits);
      return hits.length ? Math.max(...hits.map((h) => h.point.y)) : null;
    };
    const land = add(g.mesh, lit, [[X0, Z0, X1, a.z], [X0, b.z, X1, Z1], [X0, a.z, a.x, b.z], [b.x, a.z, X1, b.z]],
                     T ? (x, z) => { const e = on(x, z); return e ?? G(x, z); } : gb.max.y, -3);
    land.receiveShadow = true;
    this._ground.push({ mesh: land, lit, flat, base: lit.color.clone() });
    for (const s of streets) {
      const q = s.b;
      add(s.mesh, far(s.mesh.material), s.ax === 'x' ? [[X0, q.min.z, q.min.x, q.max.z], [q.max.x, q.min.z, X1, q.max.z]]
                                                     : [[q.min.x, Z0, q.max.x, q.min.z], [q.min.x, q.max.z, q.max.x, Z1]],
          s.yAt ? (x, z) => s.yAt(s.ax === 'x' ? x : z) : q.max.y, -2);
      this._streetLamps(s, gb);
    }
  }

  // ---------------------------------------------------------------- the map and the neighbours (#406)
  // Both need twin.json site.geo. The map (config `map: {tiles, radius, opacity, attribution}` or a tile URL; off unless
  // given, and only then is anything fetched: the tile provider sees which area is shown) lies on the ground round the
  // plot, out to `radius` metres (default 150), fading out at its edge; the model's own ground covers the plot. The
  // neighbours (site.context, outlines from OpenStreetMap or a survey) stand round it as plain grey blocks; context
  // only, `neighbours: false` hides them. Both are children of the ground plate, so they hide with it.
  _mapAndContext() {
    const geo = this._site.geo;
    if (!geo) return;
    const m = this._config.map, mc = typeof m === 'string' ? { tiles: m } : m && typeof m === 'object' && typeof m.tiles === 'string' ? m : null;
    if (mc && /\{z\}/.test(mc.tiles) && /^(https?:)?\/\//.test(mc.tiles)) this._buildMap(geo, mc);
    if (this._site.context && this._config.neighbours !== false) this._buildNeighbours(this._site.context);
  }

  // A group in world coordinates under the ground plate (or the scene)
  _worldGroup(name) {
    const grp = new THREE.Group();
    grp.name = name;
    const g = this._ground[0];
    if (g) {
      g.mesh.updateMatrixWorld(true);
      grp.matrixAutoUpdate = false;
      grp.matrix.copy(g.mesh.matrixWorld).invert();
      g.mesh.add(grp);
    } else this._scene.add(grp);
    return grp;
  }

  _buildMap(geo, mc) {
    const R = THREE.MathUtils.clamp(Number(mc.radius) || 150, 20, 1000), S = this._site;
    const z = Math.min(Number(mc.zoom) || 19, zoomFor(geo.lat, R, this._low ? 16 : 36));
    const tiles = tilesAround(geo, R, z);
    if (!tiles.length) return;
    const tx0 = Math.min(...tiles.map((t) => t.tile.x)), ty0 = Math.min(...tiles.map((t) => t.tile.y));
    const nx = Math.max(...tiles.map((t) => t.tile.x)) - tx0 + 1, ny = Math.max(...tiles.map((t) => t.tile.y)) - ty0 + 1;
    const cv = document.createElement('canvas');
    cv.width = nx * 256; cv.height = ny * 256;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#d8d6cf'; cx.fillRect(0, 0, cv.width, cv.height);      // plain until the tiles come
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this._renderer ? Math.min(8, this._renderer.capabilities.getMaxAnisotropy()) : 1;
    // a grid round the anchor (three.js x/z), its lines through the plot's edges, the plot cut out; on the ground
    const P = S.plot, ax = geo.anchor[0], az = -geo.anchor[1], STEP = 6;
    const lines = (a0, a1, e0, e1) => [...new Set([a0, a1, e0, e1].concat(Array.from({ length: Math.ceil((a1 - a0) / STEP) }, (_, i) => a0 + i * STEP)))]
      .filter((v) => v >= a0 && v <= a1).sort((p, q) => p - q);
    const XS = lines(ax - R, ax + R, P.x0, P.x1), ZS = lines(az - R, az + R, P.z0, P.z1), w = XS.length;
    const pos = [], uv = [], col = [], idx = [], fade = (Number(mc.opacity) || 1);
    for (const zz of ZS) for (const xx of XS) {
      pos.push(xx, S.ground(xx, zz) + 0.04, zz);
      const [la, lo] = modelToLatLon(geo, [xx, -zz]), t = latLonToTile(la, lo, z);
      uv.push((t.x - tx0) / nx, 1 - (t.y - ty0) / ny);
      const d = Math.hypot(xx - ax, zz - az) / R, k = THREE.MathUtils.clamp((1 - d) / 0.35, 0, 1);
      col.push(1, 1, 1, fade * k * k * (3 - 2 * k));
    }
    for (let j = 0; j < ZS.length - 1; j++) for (let i = 0; i < w - 1; i++) {
      const mx = (XS[i] + XS[i + 1]) / 2, mz = (ZS[j] + ZS[j + 1]) / 2;
      if (mx > P.x0 && mx < P.x1 && mz > P.z0 && mz < P.z1) continue;   // the plot: the model's own ground
      const a = j * w + i;
      idx.push(a, a + w, a + w + 1, a, a + w + 1, a + 1);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    geom.setIndex(idx);
    geom.computeVertexNormals();
    const mat = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = 'Map';
    mesh.renderOrder = -1;                              // over the land and the streets carried on past the plot
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    this._worldGroup('Map').add(mesh);
    this._map = { mesh, tiles: [] };
    for (const t of tiles) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (this._disposed) return;
        cx.drawImage(img, (t.tile.x - tx0) * 256, (t.tile.y - ty0) * 256, 256, 256);
        tex.needsUpdate = true;
        this._invalidate();
      };
      img.src = tileUrl(mc.tiles, t.tile);
      this._map.tiles.push(img);
    }
    const attr = typeof mc.attribution === 'string' ? mc.attribution : /openstreetmap/i.test(mc.tiles) ? '© OpenStreetMap contributors' : '';
    if (attr && this._labelLayer) {
      const el = document.createElement('div');
      el.className = 'map-attribution';
      el.textContent = attr;
      el.style.cssText = 'position:absolute;right:4px;bottom:2px;padding:1px 5px;border-radius:3px;font:10px/1.4 sans-serif;'
        + 'color:#333;background:rgba(255,255,255,0.7);pointer-events:none';
      this._labelLayer.appendChild(el);
      this._map.attr = el;
    }
  }

  _buildNeighbours(list) {
    const S = this._site, parts = [];
    for (const b of list) {
      const p = Array.isArray(b && b.p) ? b.p.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])) : [];
      if (p.length < 3) continue;
      const h = THREE.MathUtils.clamp(Number(b.h) || 6, 2, 200);
      const shape = new THREE.Shape(p.map((q) => new THREE.Vector2(q[0], q[1])));
      const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2);                          // shape x/y -> three.js x/-z, the extrusion up
      const base = Math.min(...p.map((q) => S.ground(q[0], -q[1]))) - 0.1;
      g.translate(0, base, 0);
      parts.push(g.index ? g.toNonIndexed() : g);
    }
    if (!parts.length) return;
    const geom = mergeGeometries(parts.map((g) => { g.deleteAttribute('uv'); return g; }));
    for (const g of parts) g.dispose();
    if (!geom) return;
    geom.computeVertexNormals();
    const mesh = new THREE.Mesh(geom, new THREE.MeshLambertMaterial({ color: 0xc4c3bf }));
    mesh.name = 'Neighbours';
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.raycast = () => {};
    this._worldGroup('Neighbours').add(mesh);
  }

  // Street lamps along a street that runs across the plot, on its far side, every 30 m out to 45 m
  // past the plot: a pole with an arm over the street and a head that glows after dark, and a soft
  // pool of warm light on the asphalt below it (no real light: a lamp outside costs nothing). Children
  // of the street, on the garden's layer; _lightSky turns them up by the dark.
  _streetLamps(s, gb) {
    const q = s.b, c = this._site.center, along = s.ax, across = along === 'x' ? 'z' : 'x';
    const mid = (q.min[across] + q.max[across]) / 2, out = mid > c[across] ? 1 : -1;
    const edge = out > 0 ? q.max[across] : q.min[across], y = q.max.y;
    if (!this._lampMats) {
      const dot = document.createElement('canvas');
      dot.width = dot.height = 64;
      const g = dot.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.35, 'rgba(255,255,255,0.55)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
      this._lampMats = {
        pole: new THREE.MeshStandardMaterial({ name: 'house3d street lamp pole', color: 0x3b4046, roughness: 0.6, metalness: 0.4 }),
        head: new THREE.MeshStandardMaterial({ name: 'house3d street lamp', color: 0x5a5e63, emissive: 0xffd49a, emissiveIntensity: 0, roughness: 0.5 }),
        pool: new THREE.MeshBasicMaterial({ name: 'house3d street lamp light', color: 0xffd9a8, map: new THREE.CanvasTexture(dot), transparent: true,
                                            opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
      };
      this._lampMats.pool.userData.ownMat = this._lampMats.head.userData.ownMat = true;
    }
    const M = this._lampMats, H = 5, arm = 1.4, grp = new THREE.Group();
    const lo = gb.min[along] - 45, hi = gb.max[along] + 45, at = c[along];
    const yAt = s.yAt || (() => y);                    // the street's top along it (on sloping ground it follows the land)
    this._streets.push({ along, across, mid, y, yAt, w: q.max[across] - q.min[across], lo: lo - 15, hi: hi + 15 });
    const v = (a, b, h) => (along === 'x' ? new THREE.Vector3(a, h, b) : new THREE.Vector3(b, h, a));
    for (let t = at - Math.floor((at - lo) / 30) * 30 + 15; t <= hi; t += 30) {
      const base = edge + out * 0.5, head = edge - out * (arm - 0.5);
      const mesh = (geo, mat, p) => { const m = new THREE.Mesh(geo, mat); m.position.copy(p); m.raycast = () => {}; m.layers.set(1); grp.add(m); return m; };
      const yt = yAt(t);
      mesh(new THREE.CylinderGeometry(0.06, 0.09, H, 8), M.pole, v(t, base, yt + H / 2)).castShadow = true;
      const armM = mesh(new THREE.BoxGeometry(0.06, 0.06, arm + 0.1), M.pole, v(t, (base + head) / 2 + out * 0.25, yt + H - 0.05));
      if (along === 'z') armM.rotation.y = Math.PI / 2;
      const hd = mesh(new THREE.BoxGeometry(0.24, 0.1, 0.55), M.head, v(t, head, yt + H - 0.1));
      if (along === 'z') hd.rotation.y = Math.PI / 2;
      const w = Math.min(5, q.max[across] - q.min[across] + 1.5);   // on the street, longer along it
      const pool = mesh(new THREE.PlaneGeometry(along === 'x' ? 9 : w, along === 'x' ? w : 9), M.pool, v(t, mid, yt + 0.03));
      pool.rotation.x = -Math.PI / 2;
      pool.renderOrder = -1;
    }
    s.mesh.updateWorldMatrix(true, false);
    s.mesh.attach(grp);
  }

  // -------------------------------------------------------------- weather
  _setupWeather() {
    if (this._config.weather !== false) this._sky = new NightSky(this._scene);
    const rnd = Math.random;
    this._wx = { cond: null, clouds: 0, rain: 0, snow: 0, fog: 0, thunder: false, wind: new THREE.Vector2(), ms: 0,
                 g: { snow: 0, frost: 0, wet: 0 }, gTo: { snow: 0, frost: 0, wet: 0 }, flashAt: -9, nextFlash: 0 };
    this._scene.fog = new THREE.Fog(0xc9ced2, 1, 1e6);  // always there (out of sight when clear): adding it later recompiles shaders
    // Drops and flakes keep their x/z and only fall. Over the house they stop at the roof in the
    // outside view and are hidden in the other views (the cut-away rooms have no roof).
    const n = this._low ? 600 : 2000;
    this._drops = [];
    this._freeDrops = null;
    if (this._snowmanNode) this._snowmanNode.removeFromParent();
    this._snowmanNode = null; this._snowmanNone = false;
    // where drops over the house stop: the roof from site.roof (a gable: ridge line, eave height, slope),
    // else the top of the model
    const R = this._site.roof, top = R ? 0 : new THREE.Box3().setFromObject(this._model).max.y;
    const roofAt = (x, by) => {
      if (!R) return top;
      const along = R.axis === 'y' ? x : by;              // across the ridge
      const [a0, a1] = R.axis === 'y' ? [this._site.footprint.x0, this._site.footprint.x1] : [-this._site.footprint.z1, -this._site.footprint.z0];
      if ((along < a0 || along > a1) && R.low != null) return R.low;
      return R.eave + Math.max(0, R.half - Math.abs(along - R.ridge)) * R.slope;
    };
    for (let i = 0; i < n; i++) {
      const P = this._site.plot, F = this._site.footprint;
      const x = P.x0 + rnd() * (P.x1 - P.x0), z = P.z0 + rnd() * (P.z1 - P.z0);
      const house = x > F.x0 - 0.5 && x < F.x1 + 0.5 && z > F.z0 - 0.5 && z < F.z1 + 1.25;   // eaves and porch
      const roof = roofAt(x, -z);
      // g: the ground under it (a drop stops there); lift: how much higher it falls from (0 on flat ground)
      const g = this._site.ground(x, z);
      this._drops.push({ x, z, phase: rnd(), house, roof, g, lift: g - this._site.grade });
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
    this._rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xb4cbe0, transparent: true, opacity: 0.6, depthWrite: false }));
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const dot = document.createElement('canvas');
    dot.width = dot.height = 32;
    const g = dot.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.8)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
    this._snow = new THREE.Points(snowGeo, new THREE.PointsMaterial({ size: 0.3, map: new THREE.CanvasTexture(dot), transparent: true,
                                                                     depthWrite: false, color: 0xffffff }));
    for (const o of [this._rain, this._snow]) { o.frustumCulled = false; o.visible = false; this._scene.add(o); }
    this._setupSmoke(this._snow.material.map);
    // falling leaves on a windy autumn day: small orange and brown flakes that flutter down and drift
    if (this._config.leaves !== false) {
      const N = this._low ? 48 : 96, lv = document.createElement('canvas');
      lv.width = lv.height = 32;
      const c = lv.getContext('2d');
      c.fillStyle = '#fff';
      c.beginPath(); c.ellipse(16, 16, 13, 6, 0.6, 0, Math.PI * 2); c.fill();
      const geo = new THREE.BufferGeometry(), col = [];
      const C = [[0.78, 0.36, 0.08], [0.85, 0.6, 0.12], [0.55, 0.25, 0.08], [0.7, 0.45, 0.1]];
      for (let i = 0; i < N; i++) col.push(...C[i % C.length]);
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      this._fallLeaves = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.55, map: new THREE.CanvasTexture(lv), vertexColors: true,
                                                                          transparent: true, alphaTest: 0.3, depthWrite: false }));
      this._fallLeaves.frustumCulled = false;
      this._fallLeaves.visible = false;
      this._fallLeaves.raycast = () => {};
      this._scene.add(this._fallLeaves);
    }
    this._setupFlies();
    this._setupBirds();
    this._traffic = this._config.traffic === false ? null : { seed: 4242 + Math.floor(Math.random() * 1e5), nextAt: null, drive: null, car: null };
    // Clouds: soft cartoon puffs drifting with the wind, kept round the edges of the view
    this._clouds = [];
    const geo = new THREE.IcosahedronGeometry(1, this._low ? 1 : 2);
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
      const grp = new THREE.Group();
      const puffs = 4 + Math.floor(rnd() * 3);
      for (let k = 0; k < puffs; k++) {
        const m = new THREE.Mesh(geo, mat);
        const sc = 1.3 + rnd() * 1.1;
        m.position.set((k - puffs / 2) * 1.5 + rnd() * 0.6, rnd() * 0.7 + (k % 2) * 0.5, (rnd() - 0.5) * 1.8);
        m.scale.set(sc, sc * 0.72, sc);
        grp.add(m);
      }
      grp.scale.setScalar(0.8);
      grp.userData = { mat, rank: ((i * 7) % 16 + rnd()) / 16, ang: (i / 16) * Math.PI * 2 + rnd() * 0.3, r: 34 + rnd() * 10, h: 3 + rnd() * 4 };
      grp.rotation.y = rnd() * Math.PI;
      grp.visible = false;
      this._clouds.push(grp);
      this._scene.add(grp);
    }
    // Cloud shadows: invisible puffs high over the plot that only cast shadows, drifting with the
    // wind, so the usual top-down view shows clouds passing (no shadows in low quality)
    this._cloudShadows = [];
    if (!this._low) {
      const inv = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
      for (let i = 0; i < 8; i++) {
        const grp = new THREE.Group();
        for (let k = 0; k < 5; k++) {
          const m = new THREE.Mesh(geo, inv);
          m.position.set((k - 2) * 2.2 + rnd(), 0, (rnd() - 0.5) * 2.5);
          m.scale.set(2.2 + rnd(), 0.6, 2.2 + rnd());
          m.castShadow = true;
          grp.add(m);
        }
        grp.userData = { rank: ((i * 3) % 8 + rnd()) / 8, bx: rnd() * 50, bz: rnd() * 50 };
        grp.visible = false;
        this._cloudShadows.push(grp);
        this._scene.add(grp);
      }
    }
    // Ground cover: snow and frost whiten the lawn, trees, roofs and paving; wet paving and
    // roofs go darker and shinier
    const KINDS = { 'Ground': 'grass', 'Grass': 'grass', 'Leaves': 'leaf', 'Leaves light': 'leaf', 'Hedge': 'leaf', 'Conifer': 'leaf', 'Roof tiles': 'roof', 'Roof metal': 'roof',
                    'Lawn': 'grass', 'Standing seam': 'roof', 'Slabs': 'paved', 'Stone': 'paved',
                    'Decking': 'paved', 'Decking grey': 'paved', 'Gravel': 'paved', 'Pavers': 'paved', 'Pavers herringbone': 'paved', 'Concrete': 'paved', 'Asphalt': 'paved', 'Concrete steps': 'paved', 'Steps': 'paved',
                    // older Swedish names
                    'Gräs': 'grass', 'Mark': 'grass', 'Löv': 'leaf', 'Löv ljus': 'leaf', 'Häck': 'leaf', 'Takpannor': 'roof', 'Plåt svart': 'roof',
                    'Trall': 'paved', 'Trall grå': 'paved', 'Grus': 'paved', 'Marksten': 'paved', 'Marksten fiskben': 'paved', 'Betong': 'paved', 'Asfalt': 'paved', 'Betongtrappa': 'paved', 'Trappsteg': 'paved' };
    this._groundMats = [];
    // snow settles on the car's bonnet and roof too: its body gets copies of its materials (they may be
    // shared with things indoors), marked as cover. Not the glass, tyres, lights or trim.
    if (this._car && this._car.node) {
      const copies = new Map();
      this._car.node.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material) || /(glass|ruta|tyre|däck|lamp|light|strålk|list|trim)/i.test(o.material.name)) return;
        if (!copies.has(o.material)) { const c = o.material.clone(); c.userData = { ...c.userData, cover: 'car' }; copies.set(o.material, c); }
        o.material = copies.get(o.material);
      });
    }
    // snow on what stands outside too (the deck, garden furniture, the pergola, a trampoline, fence tops):
    // anything whose middle is outside the house, by copies of its materials as for the car. The cover only
    // settles on what faces up. Not glass, water, lamps or anything that glows or is see-through.
    {
      const fp = this._site.footprint, copies = new Map(), box = new THREE.Box3(), c = new THREE.Vector3();
      const ground = new Set(this._ground.map((g) => g.mesh));
      const SKIP = /(glass|glas|ruta|water|vatten|lamp|light|glöd|glow|strålk|bulb|trunk|stam|bark)/i;   // (bark has a shader of its own)
      this._model.updateMatrixWorld(true);
      this._model.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material) || ground.has(o) || (this._car && this._car.node && o.parent && this._isUnder(o, this._car.node))) return;
        // not what belongs to an entity (a charger, the mower, a door) or fades with the walls above the cut:
        // their animations hold on to their materials
        for (let q = o; q; q = q.parent) if (q.userData && (q.userData.entity_id || q.userData.ownMat || q.userData.upper)) return;
        const m = o.material;
        if (!m || !m.isMeshStandardMaterial || m.transparent || (m.userData && m.userData.cover) || KINDS[m.name] || SKIP.test(m.name || '') || SKIP.test(o.name || '')) return;
        if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b) > 0.05) return;
        // already patched (glass, bark ...): a copy would lose the patch (clone() doesn't carry onBeforeCompile)
        if (m.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return;
        box.setFromObject(o).getCenter(c);
        if (c.x > fp.x0 - 0.3 && c.x < fp.x1 + 0.3 && c.z > fp.z0 - 0.3 && c.z < fp.z1 + 0.3) return;
        if (!copies.has(m)) { const k = m.clone(); k.userData = { ...k.userData, cover: 'out' }; copies.set(m, k); }
        o.material = copies.get(m);
      });
    }
    const barks = new Set();
    this._seasonU = { value: new THREE.Vector3() };   // x: autumn colours, y: winter, 0-1
    this._swayU = { value: new THREE.Vector4(0, 0, 0, this._site.grade) };   // wind x/z in m/s (0: still), time, the garden's height
    this._scene.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!this._low && this._config.leaves !== false && !m.userData.cutPatched && /^(Trunk|Stam|Birch bark|Björkstam)$/.test(m.name) && !barks.has(m)) {
          barks.add(m);
          patchBark(m, /^(Birch|Björk)/.test(m.name));
        }
        const kind = (m.userData && m.userData.cover) || KINDS[m.name];
        if (kind && !this._groundMats.some((x) => x.m === m)) {
          const u = { amt: { value: 0 }, color: { value: new THREE.Color(1, 1, 1) }, grain: { value: 0 } };
          if (kind === 'paved' && !/(Deck|Trall|Step|trapp)/i.test(m.name) && m.isMeshStandardMaterial && this._glassSky)   // no puddles on decks and steps
            Object.assign(u, { wet: { value: 0 }, sky: this._glassSky, rain: (this._rainU ||= { value: new THREE.Vector2() }) });
          const leaf = kind === 'leaf' && !this._low && this._config.leaves !== false;
          const sheds = /^(Leaves|Löv)/.test(m.name);
          if (leaf) u.season = sheds ? this._seasonU : { value: new THREE.Vector3() };   // hedges and conifers stay green
          if (leaf) u.sway = this._swayU;
          if (kind === 'grass' && this._config.leaves !== false) u.litter = this._seasonU;   // fallen leaves in autumn
          if (sheds) u.bare = this._seasonU;           // a simulated winter thins them (#326)
          patchCover(m, u, leaf);
          this._groundMats.push({ m, u, kind, base: m.color.clone(), rough: m.roughness ?? null, sheds: sheds && !leaf });
        }
        if (/^(Leaves|Löv)/.test(m.name) && !(this._leafMeshes ||= []).includes(o)) this._leafMeshes.push(o);
      }
    });
    for (const g of this._ground) {                   // the unlit night ground gets the same cover
      const s = this._groundMats.find((x) => x.m === g.lit);
      // with a colour of its own: it is unlit, so its cover is darkened by hand like the ground under it
      if (s) { g.flatU = { ...s.u, color: { value: new THREE.Color() }, yard: true }; g.cover = s.u; patchCover(g.flat, g.flatU); }
    }
  }

  // Sun position for the simulated month and hour at the home's location (NOAA approximation)
  _simSun() {
    const S = this._sim, now = new Date();
    return this._sunAt(this._simDate = new Date(now.getFullYear(), S.month, 15, Math.floor(S.hour), Math.round((S.hour % 1) * 60)));
  }

  // The sun's elevation and azimuth (degrees) at a moment, at the home's location
  _sunAt(d) {
    const cfg = (this._hass && this._hass.config) || {};
    const lat = THREE.MathUtils.degToRad(Number(cfg.latitude ?? this._site.latitude) || 52), lon = Number(cfg.longitude ?? this._site.longitude) || 0;
    const doy = Math.floor((d - new Date(d.getFullYear(), 0, 0)) / 864e5);
    const g = 2 * Math.PI / 365 * (doy - 1 + (d.getUTCHours() - 12) / 24);
    const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
      + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
    const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
    const solar = d.getUTCHours() * 60 + d.getUTCMinutes() + eot + 4 * lon;     // true solar time, minutes
    const ha = THREE.MathUtils.degToRad(solar / 4 - 180);
    const el = Math.asin(Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha));
    const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat));
    return { elevation: THREE.MathUtils.radToDeg(el), azimuth: (THREE.MathUtils.radToDeg(az) + 180 + 360) % 360 };
  }

  // The states the card shows: the live ones, or the replayed moment's, or the simulation's; while
  // Replay collects the entities the card reads, every lookup is noted
  _simHass() {
    if (this._seasonSim) return this._seasonStates();   // simulated season (#326): no observed state at all
    let hass = this._hass;
    if (!hass) return hass;
    if (this._replay && this._replay.ready) hass = this._replay.hass(hass);
    else if (this._sim) hass = this._simStates();
    if (this._recordIds) {
      const rec = this._recordIds;
      hass = { ...hass, states: new Proxy(hass.states, { get: (o, k) => { if (typeof k === 'string') rec.add(k); return o[k]; } }) };
    }
    return hass;
  }

  // What time the house shows: the replayed moment, the simulated one, or now
  _now() { return (this._seasonSim && this._seasonSim.date) || (this._replay && this._replay.date) || (this._sim && this._simDate) || this._clock(); }

  // ------------------------------------------------------------ simulated seasons (#326)
  // setSeason({season, date}) shows the house as a season would: foliage, snow and frost, garden growth, exterior
  // lights by the sun, and the sun itself, for that date at the house's place (season.ts). Simulated, never observed:
  // while it is on, no live or replayed state is shown (the weather entity's included), the picture is labelled
  // "Simulated: …" and nothing is added to the house (snow is a layer on its materials; the date's extras, the
  // snowman, the sleigh, fireworks, birds and the like, stay away). null turns it off and restores everything.
  _seasonPlace() {
    const cfg = (this._hass && this._hass.config) || {}, p = this._place || {};
    const lat = Number(cfg.latitude ?? p.latitude ?? this._site.latitude), lon = Number(cfg.longitude ?? p.longitude ?? this._site.longitude);
    return { latitude: Number.isFinite(lat) ? lat : 52, longitude: Number.isFinite(lon) ? lon : 0 };
  }

  setSeason(spec) {
    if (!this._ready) { this._seasonWant = spec || null; return; }
    const EXTRAS = ['snowman', 'sleigh', 'fireworks', 'fireflies', 'aurora', 'meteors', 'rainbow', 'birds'];
    if (!spec) {
      if (!this._seasonSim) return;
      const S = this._seasonSim;
      this._seasonSim = null;
      for (const [k, v] of Object.entries(S.config)) { if (v === undefined) delete this._config[k]; else this._config[k] = v; }
      for (const g of S.grown) g.node.scale.copy(g.base);
      if (this._seasonEl) { this._seasonEl.remove(); this._seasonEl = null; }
      this._wxKey = null; this._sunEl = undefined;
      this._season();
      this._applyStates(true, this._simHass() ? undefined : { states: {}, config: {} });   // no source: the default sun, no cover
      this._settleCover();
      return;
    }
    const place = this._seasonPlace(), { season, date } = resolveSeason(spec, this._clock(), place);
    const prev = this._seasonSim;
    const config = prev ? prev.config : Object.fromEntries(EXTRAS.map((k) => [k, this._config[k]]));
    for (const k of EXTRAS) this._config[k] = false;
    if (this._snowmanNode) { this._snowmanNode.removeFromParent(); this._snowmanNode = null; }
    const state = seasonState(date, place, season);
    this._seasonSim = { season, date, place, state, label: seasonLabel(season, date, undefined, date.getFullYear() !== this._clock().getFullYear()), badge: spec.badge !== false, config, grown: prev ? prev.grown : this._plants() };
    this._growPlants();
    this._seasonBadge();
    this._wxKey = null; this._sunEl = undefined;     // apply the simulated sun and cover even when they look unchanged
    this._applyStates(true);
    this._season();
    this._settleCover();
  }

  getSeason() {
    const S = this._seasonSim;
    if (!S) return null;
    return { simulated: true, season: S.season, date: S.date.toISOString(), label: S.label, place: { ...S.place }, ...S.state,
      sun: { ...S.state.sun }, grown: S.grown.filter((g) => g.k !== 1).length };
  }

  // the snow and frost lie at once (no fade-in), and the shadows follow
  _settleCover() {
    if (this._wx) { this._wx.g = { ...this._wx.gTo }; this._paintGround(); }
    this._shadowDirty = true;
    this._invalidate();
  }

  // the garden things with a planting date (twin extras `planted`, `mature`), at their size now
  _plants() {
    const out = [];
    if (this._model) this._model.traverse((o) => { if (o.userData && o.userData.planted != null) out.push({ node: o, base: o.scale.clone(), planted: o.userData.planted, mature: Number(o.userData.mature) || 15, k: 1 }); });
    return out;
  }

  _growPlants() {
    const S = this._seasonSim, now = this._clock();
    for (const g of S.grown) { g.k = growthScale(g.planted, S.date, now, g.mature); g.node.scale.copy(g.base).multiplyScalar(g.k); }
    if (S.grown.length) this._model.updateMatrixWorld(true);
  }

  _seasonBadge() {
    const S = this._seasonSim;
    if (!S.badge) { if (this._seasonEl) { this._seasonEl.remove(); this._seasonEl = null; } return; }
    if (!this._seasonEl && this._wrap) {
      const d = (this._seasonEl = document.createElement('div'));
      d.className = 'hv-season';
      d.style.cssText = 'position:absolute;left:10px;top:10px;padding:3px 10px;border-radius:999px;background:rgba(40,40,90,0.85);' +
        'color:#fff;font:500 12px sans-serif;pointer-events:none;z-index:4';
      this._wrap.appendChild(d);
    }
    if (this._seasonEl) this._seasonEl.textContent = '🧪 ' + S.label;
  }

  // An exterior lamp: the twin says so (lamps[].outdoor), or every light of it stands outside the house's walls
  _outdoorLamp(lamp) {
    if (lamp.def.outdoor !== undefined) return !!lamp.def.outdoor;
    const fp = this._site.footprint, E = 0.05;
    return lamp.parts.every((p) => (p.def.points || []).every(([x, y]) => x < fp.x0 - E || x > fp.x1 + E || -y < fp.z0 - E || -y > fp.z1 + E));
  }

  // The states a simulated season shows: the sun, a clear sky, the ground cover and the exterior lamps, nothing observed
  _seasonStates() {
    const S = this._seasonSim, st = S.state, base = this._hass || {}, iso = S.date.toISOString(), states = {};
    const put = (entity_id, state, attributes) => { states[entity_id] = { entity_id, state, attributes, last_changed: iso, last_updated: iso }; };
    put('sun.sun', st.sun.elevation > 0 ? 'above_horizon' : 'below_horizon', { elevation: st.sun.elevation, azimuth: st.sun.azimuth });
    const cfg = this._config.weather;
    if (cfg !== false) put(cfg && cfg !== 'auto' ? cfg : 'weather.forecast_home', st.sun.elevation > -2 ? 'sunny' : 'clear-night',
      { cloud_coverage: 0, wind_speed: 0, wind_speed_unit: 'm/s', wind_bearing: 0, temperature: st.temperature, simulated: true });
    put(this._config.ground || SIM_GROUND, st.snow > 0.2 ? 'snow' : st.frost > 0.3 ? 'frost' : 'dry', { snow: st.snow, frost: st.frost, wet: 0 });
    for (const [eid, lamp] of Object.entries(this._lamps || {})) if (this._outdoorLamp(lamp)) put(eid, st.lightsOn ? 'on' : 'off', st.lightsOn ? { brightness: 255 } : {});
    return { ...base, states, config: { ...(base.config || {}), latitude: S.place.latitude, longitude: S.place.longitude } };
  }

  _simStates() {
    const hass = this._hass;
    if (!this._sim || !hass) return hass;
    const S = this._sim, states = { ...hass.states };
    const sun = this._simSun();
    states['sun.sun'] = { entity_id: 'sun.sun', state: sun.elevation > 0 ? 'above_horizon' : 'below_horizon', attributes: sun };
    const cfg = this._config.weather;
    const wid = cfg && cfg !== 'auto' ? cfg : hass.states['weather.forecast_home'] ? 'weather.forecast_home'
      : Object.keys(hass.states).find((e) => e.startsWith('weather.')) || 'weather.forecast_home';
    const cond = S.cond === 'sunny' && sun.elevation < -2 ? 'clear-night' : S.cond === 'clear-night' && sun.elevation > 2 ? 'sunny' : S.cond;
    states[wid] = { entity_id: wid, state: cond, attributes: { cloud_coverage: S.clouds, wind_speed: S.wind, wind_speed_unit: 'm/s',
      wind_bearing: S.bearing, temperature: S.temp } };
    const gid = this._config.ground || SIM_GROUND;
    {
      const row = WX[cond] || [0, 0, 0, 0];
      const auto = { snow: row[2] > 0 ? 0.85 : 0, frost: S.temp <= 0 && !row[1] && !row[2] ? 0.7 : 0, wet: row[1] > 0 ? 1 : 0 };
      const g = { auto, dry: { snow: 0, frost: 0, wet: 0 }, wet: { snow: 0, frost: 0, wet: 1 }, frost: { snow: 0, frost: 1, wet: 0 },
        snow1: { snow: 0.4, frost: 0.3, wet: 0 }, snow2: { snow: 1, frost: 0, wet: 0 } }[S.ground] || auto;
      states[gid] = { entity_id: gid, state: g.snow > 0.2 ? 'snow' : g.frost > 0.3 ? 'frost' : g.wet ? 'wet' : 'dry', attributes: g };
    }
    return { ...hass, states };
  }

  _applyWeather(hass) {
    if (!this._wx) return;
    const cfg = this._config.weather;
    let eid = null;
    if (cfg && cfg !== 'auto') eid = cfg;
    else if (cfg === 'auto') eid = hass.states['weather.forecast_home'] ? 'weather.forecast_home'
      : Object.keys(hass.states).find((e) => e.startsWith('weather.')) || null;
    this._wxEntity = eid;
    const raw = eid && hass.states[eid];
    const st = raw && !['unavailable', 'unknown'].includes(raw.state) ? raw : null;
    const a = (st && st.attributes) || {};
    const cond = st ? st.state : '';
    const ms = Number(a.wind_speed) * (TO_MS[a.wind_speed_unit] ?? 1 / 3.6) || 0;
    const gid = this._config.ground || (this._sim || this._seasonSim ? SIM_GROUND : null);
    const gs = gid && hass.states[gid];
    const ga = gs && !['unavailable', 'unknown'].includes(gs.state) ? gs.attributes : null;
    const key = [cond, a.cloud_coverage, ms.toFixed(1), a.wind_bearing, a.temperature, gs && gs.state,
                 ga && [ga.snow, ga.frost, ga.wet].join()].join('|');
    if (key === this._wxKey) return;
    this._wxKey = key;
    const w = this._wx, row = WX[cond] || [0, 0, 0, 0];
    w.cond = cond;
    w.clouds = a.cloud_coverage != null && !(row[1] || row[2]) ? Number(a.cloud_coverage) / 100 : row[0];
    const wasRain = w.rain;
    [, w.rain, w.snow, w.fog] = row;
    w.cov = a.cloud_coverage != null ? Number(a.cloud_coverage) / 100 : null;     // the weather's own cover (a shower can be sunny)
    if (wasRain > 0 && !w.rain) w.rainEnd = Date.now();                          // a rainbow can follow the rain
    w.thunder = !!row[4];
    w.ms = ms;
    w.temp = Number(a.temperature);
    const b = THREE.MathUtils.degToRad((Number(a.wind_bearing) || 0) - this._site.north);   // where the wind comes from, clockwise from north
    w.wind.set(-Math.sin(b), Math.cos(b)).multiplyScalar(ms);         // where it blows to, in three.js x/z
    // ground cover: from the sensor (it remembers snow that has fallen); without it, only while it snows or rains
    w.gTo = ga ? { snow: Number(ga.snow) || 0, frost: Number(ga.frost) || 0, wet: Number(ga.wet) || 0 }
      : { snow: w.snow > 0 ? 0.85 : 0, frost: 0, wet: w.rain > 0 ? 1 : 0 };
    // a poster draws only a frame or two, so the cover's fade-in (a background animation) would
    // never show: the snow lies there at once
    if (this._poster) { w.g = { ...w.gTo }; this._paintGround(); }
    this._lightSky();
    // the chip: icon, condition, temperature and wind
    if (!st) { this._wxChip.style.display = 'none'; return; }
    const temp = Number(a.temperature);
    const dir = compass(Math.round((Number(a.wind_bearing) || 0) / 45));
    const icon = cond === 'exceptional' ? 'mdi:alert-circle-outline' : cond === 'partlycloudy' ? 'mdi:weather-partly-cloudy'
      : cond === 'clear-night' ? (this._sky && this._sky.moonDir.y > 0 ? 'mdi:moon-' + this._sky.phase : 'mdi:weather-night') : 'mdi:weather-' + cond;
    if (this._seasonSim) { this._wxChip.textContent = '🧪 ' + this._seasonSim.label; this._wxChip.style.display = 'flex'; return; }
    this._wxChip.innerHTML = `<ha-icon icon="${esc(icon)}"></ha-icon>${this._sim ? '🧪 ' : ''}${esc(weatherName(cond))}` +
      (Number.isFinite(temp) ? ` · ${fnum(temp, 1)}°` : '') +
      (ms >= 0.5 ? ` · ${Math.round(ms)} m/s ${dir}` : '') +
      (ga && Number(ga.snow) > 0.2 && !w.snow ? ` · ${tr('snow on the ground')}` : ga && Number(ga.frost) > 0.3 ? ` · ${tr('frost')}` : '');
    this._wxChip.style.display = 'flex';
  }

  // The lamps that make the windows glow from outside after dark (addGlow): the indoor ones that are lit
  _windowGlow() {
    const u = this._glow3, night = this._floor === 'outdoor' && !(this._game && this._game.cam === 'first') ? 1 - (this._day ?? 1) : 0;
    if (!u) return;
    u.uGlowK.value = night;
    if (night <= 0.01) return;
    const lit = this._lampsInside().filter((g) => g.lamp.cur.i > 0.01).sort((a, b) => b.lamp.cur.i - a.lamp.cur.i).slice(0, GLOW.n);
    lit.forEach(({ lamp, part, p }, i) => {
      const f = this._floors[part.floor];
      u.uGlowP.value[i].set(p.x, p.y, p.z, f.z);
      u.uGlowC.value[i].set(...lamp.cur.c).multiplyScalar(0.35 + 0.65 * Math.min(1, lamp.cur.i));
    });
    u.uGlowN.value = lit.length;
  }

  _lampsInside() {                                   // each lamp's middle, if it hangs in the house
    if (!this._glowAt) {
      const fp = this._site.footprint;
      this._glowAt = Object.values(this._lamps).flatMap((lamp) => lamp.parts.map((part) => {
        const p = part.def.points.map(b2t).reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / part.def.points.length);
        return { lamp, part, p };
      })).filter(({ part, p }) => !part.halo && p.x > fp.x0 && p.x < fp.x1 && p.z > fp.z0 && p.z < fp.z1);
    }
    return this._glowAt;
  }

  _isUnder(o, root) { for (let p = o; p; p = p.parent) if (p === root) return true; return false; }

  // The unlit night ground gives way to the lit one at a daylight of 0.35. Just before, the lit ground is
  // brighter and warmer under a clear sky (the golden hour), a little darker under a grey one: the unlit one
  // is brought towards it, by how overcast it is (measured at the switch), so the lawn doesn't jump.
  _flatTint(day) {
    const k = smooth(0.15, 0.35, day), t = smooth(0.05, 0.9, this._overcast ?? 0.05);
    return (this._flatTintC || (this._flatTintC = new THREE.Color()))
      .setRGB(1 + k * (0.17 + (-0.08 - 0.17) * t), 1 + k * (0.035 + (-0.09 - 0.035) * t), 1 + k * (0.1 + (-0.02 - 0.1) * t));
  }

  // The lamps out in the garden light the night lawn round them (see YARD). The brightest 12 that are on.
  _yardGlow() {
    if (!this._yardAt) {
      const fp = this._site.footprint;
      this._yardAt = Object.values(this._lamps).flatMap((lamp) => lamp.parts.map((part) => {
        const p = part.def.points.map(b2t).reduce((a, v) => a.add(v), new THREE.Vector3()).multiplyScalar(1 / part.def.points.length);
        return { lamp, part, p };
      })).filter(({ p }) => !(p.x > fp.x0 - 0.2 && p.x < fp.x1 + 0.2 && p.z > fp.z0 - 0.2 && p.z < fp.z1 + 0.2));
    }
    const k = 1 - (this._day ?? 1);
    const lit = k < 0.05 ? [] : this._yardAt.filter((g) => g.lamp.cur.i > 0.01).sort((a, b) => b.lamp.cur.i - a.lamp.cur.i).slice(0, 12);
    lit.forEach(({ lamp, part, p }, i) => {
      const f = this._floors[part.floor], y = p.y + (f ? f.node.position.y : 0);
      YARD.uYardP.value[i].set(p.x, y, p.z, 2.4 + 1.4 * Math.min(1, Math.max(0, y - this._site.ground(p.x, p.z))));
      YARD.uYardC.value[i].set(...lamp.cur.c).multiplyScalar(4.5 * k * Math.min(1, lamp.cur.i));
    });
    // the slots left go to lit windows: a warm patch on the ground outside, in the colour of the lamp behind
    const spill = k < 0.05 ? [] : this._windowSpill().map((wd) => {
      let best = null, bi = 0;
      for (const g of this._lampsInside()) {
        if (g.part.floor !== wd.floor || g.lamp.cur.i <= 0.01) continue;
        const d = Math.hypot(g.p.x - wd.cx, g.p.z - wd.cz);
        if (d > GLOW.reach) continue;
        const i = Math.min(1, g.lamp.cur.i) * (1 - 0.5 * d / GLOW.reach);
        if (i > bi) { bi = i; best = g; }
      }
      return best && { wd, c: best.lamp.cur.c, i: bi * wd.k };
    }).filter(Boolean).sort((a, b) => b.i - a.i).slice(0, 12 - lit.length);
    spill.forEach(({ wd, c, i }, j) => {
      YARD.uYardP.value[lit.length + j].copy(wd.at);
      YARD.uYardC.value[lit.length + j].set(...c).multiplyScalar(2.8 * k * i);
    });
    YARD.uYardN.value = lit.length + spill.length;
  }

  // The house's windows for the light they let out onto the ground (_yardGlow): each pane's middle, the
  // point on the ground a metre out from it (away from the house's middle) with the patch's reach, and
  // how much reaches the ground (less from higher up). Lamps inside are found the way _windowGlow finds them.
  _windowSpill() {
    if (this._spillAt) return this._spillAt;
    if (!this._info || !this._info.els) return [];
    const fp = this._site.footprint, mx = (fp.x0 + fp.x1) / 2, mz = (fp.z0 + fp.z1) / 2;
    this._spillAt = [...this._info.els.values()].filter((e) => e.kind === 'window' && e.box && !(this._floors[e.floor] || {}).frame).map((e) => {
      const [x0, y0, z0, x1, y1, z1] = e.box, cx = (x0 + x1) / 2, cz = -(y0 + y1) / 2, w = Math.max(x1 - x0, y1 - y0);
      const alongX = x1 - x0 > y1 - y0;
      const nx = alongX ? 0 : Math.sign(cx - mx) || 1, nz = alongX ? Math.sign(cz - mz) || 1 : 0;
      const g = this._site.ground(cx + nx * 1.1, cz + nz * 1.1) || 0, h = z0 - g;   // the ground under the patch
      return { floor: e.floor, cx, cz, k: THREE.MathUtils.clamp(1 - h / 5, 0.2, 1),
               at: new THREE.Vector4(cx + nx * 1.1, g + 0.2, cz + nz * 1.1, 1.3 + 0.5 * w + 0.25 * Math.max(0, h)) };
    }).filter((wd) => wd.k > 0 && wd.cx > fp.x0 - 0.5 && wd.cx < fp.x1 + 0.5 && wd.cz > fp.z0 - 0.5 && wd.cz < fp.z1 + 0.5);
    return this._spillAt;
  }

  // How far into autumn and winter the leaves are, for the date (the simulator's too) and the hemisphere
  _season() {
    if (!this._seasonU) return;
    const S = this._seasonSim;
    if (S) this._seasonU.value.set(S.state.autumn, S.state.winter, S.state.bare);   // a simulated season (#326): bare in winter
    else if (this._config.seasons === false) this._seasonU.value.set(0, 0, 0);
    else {
      const cfg = (this._hass && this._hass.config) || {}, { autumn, winter } = leafSeason(this._now(), Number(cfg.latitude ?? this._site.latitude) || 0);
      this._seasonU.value.set(autumn, winter, 0);
    }
    // bare crowns (the shader drops their leaves) cast no leafy shadow either
    const gone = this._seasonU.value.z > 0.9;
    for (const o of this._leafMeshes || []) {
      if (o.userData.leafShadow === undefined) o.userData.leafShadow = o.castShadow;
      o.castShadow = gone ? false : o.userData.leafShadow;
    }
  }

  _lightSky() {
    this._season();
    const day = this._day ?? 1, w = this._wx || { clouds: 0, rain: 0, snow: 0, fog: 0 };
    const c = w.clouds;
    this._sun.intensity = 3.0 * day * (1 - 0.8 * c);
    // after dark the sun's light follows the moon instead, faint and cool: roof slopes and walls keep
    // their shape (they were one black silhouette) and the moon casts soft shadows
    this._keyDir = null;
    if (this._sky) this._sky.place(this._now(), Number(((this._hass && this._hass.config) || {}).latitude ?? this._site.latitude) || 52,
                                   Number(((this._hass && this._hass.config) || {}).longitude ?? this._site.longitude) || 0, this._sunEl ?? 35, this._sunAz ?? 200,
                                   Math.max(c, w.fog, w.rain, w.snow));
    this._rainbow();
    if (this._ceilMat) this._ceilMat.emissiveIntensity = this._ceilGlow();
    this._adventStars();
    this._wreath();
    this._eaveLights();
    if (this._lampMats) {                             // street lamps: on from dusk (_streetLamps)
      const n = 1 - THREE.MathUtils.smoothstep(day, 0.15, 0.55);
      this._lampMats.head.emissiveIntensity = 3 * n;
      this._lampMats.pool.opacity = 0.32 * n;
    }
    const moon = this._sky ? this._sky.moonlight * (1 - day) : 0;
    if (day < 0.05 && moon > 0.01) {
      const m = this._sky.moonDir, e = Math.max(Math.asin(THREE.MathUtils.clamp(m.y, -1, 1)), THREE.MathUtils.degToRad(14)), h = Math.hypot(m.x, m.z) || 1;
      this._keyDir = new THREE.Vector3(m.x / h * Math.cos(e), Math.sin(e), m.z / h * Math.cos(e));
      this._sun.intensity = Math.max(0.9 * moon, 0.3);
      this._sun.color.setRGB(0.68, 0.78, 1.0);
    } else if (day < 0.05) {
      // no moon up: a faint cool light from high in the sky (its glow), or a dark roof was one black hole
      this._keyDir = new THREE.Vector3(0.3, 0.9, 0.3).normalize();
      this._sun.intensity = 0.3;
      this._sun.color.setRGB(0.68, 0.78, 1.0);
    } else {
      this._sun.color.setRGB(1, 0.9 + 0.08 * day, 0.75 + 0.2 * day);
    }
    // golden hour: round sunrise and sunset the sunlight turns orange and the sky glows warm at the horizon
    const el = this._sunEl ?? 35, gold = smooth(-6, -1, el) * (1 - smooth(4, 14, el)) * (1 - 0.85 * Math.min(1, c + w.fog + w.rain));
    this._gold = gold;
    this._overcast = Math.min(1, c + w.fog + w.rain);
    if (!this._keyDir) {
      this._sun.color.lerp(new THREE.Color(1, 0.6, 0.36), 0.85 * gold);
      this._sun.intensity = Math.max(this._sun.intensity, 1.8 * gold);   // a low sun still shines: a warm raking light
    }
    this._fill.intensity = 0.9 * day * (1 - 0.4 * c);
    this._hemiBase = (0.3 + 0.7 * day + 0.25 * (this._sky ? this._sky.moonlight : 0)) * (1 + 0.35 * c) * (this._scene.environment ? 0.85 : 1);
    if (this._scene.environment) this._scene.environmentIntensity = 0.01 + 0.17 * day * day;   // next to nothing at night
    this._hemi.intensity = this._hemiBase;
    const clear = new THREE.Color().setRGB(0.45 + 0.45 * day, 0.55 + 0.38 * day, 0.9 + 0.1 * day);
    this._hemi.color.copy(clear).lerp(new THREE.Color().setScalar(0.5 + 0.4 * day), 0.7 * c).lerp(new THREE.Color(1, 0.78, 0.7), 0.35 * gold);
    // the sky behind the model: blue on a clear day, grey when overcast, dark blue at night
    const mix = (dayClear, dayGrey, night) => new THREE.Color(night).lerp(new THREE.Color(dayClear).lerp(new THREE.Color(dayGrey), c), day);
    const top = mix('#8fbfe6', '#8d969e', '#0d1524'), bottom = mix('#d9e9f5', '#c4c9cd', '#1b2536');
    top.lerp(new THREE.Color('#6f7fae'), 0.45 * gold);
    bottom.lerp(new THREE.Color('#f3b07a'), 0.75 * gold);
    if (this._glassSky) this._glassSky.value.copy(top).lerp(bottom, 0.4);   // what the windows reflect
    if (this._config.weather !== false && this._wrap) {
      this._wrap.style.background = `linear-gradient(${top.getStyle()}, ${bottom.getStyle()})`;
    }
    if (this._scene.fog) {
      this._scene.fog.color.copy(bottom);
      w.haze = w.fog + 0.25 * Math.max(w.rain, w.snow);
    }
    const pink = new THREE.Color(1, 0.72, 0.62);    // clouds lit from below by a low sun
    for (const cl of this._clouds || []) cl.userData.mat.color.setScalar(1 - 0.25 * c).multiplyScalar(0.35 + 0.65 * day).lerp(pink, 0.7 * gold);
    // rain and snowflakes are lit like everything else: faint after dark (they were as bright as by day)
    if (this._rain) this._rain.material.color.setHex(0xb4cbe0).multiplyScalar(0.22 + 0.78 * day);
    if (this._snow && this._snow.material.color) this._snow.material.color.setHex(this._snowHex ?? (this._snowHex = this._snow.material.color.getHex())).multiplyScalar(0.35 + 0.65 * day);
    w.gDirty = true;                                  // the snow's glow follows daylight
    this._shadowDirty = true;
  }

  _paintGround() {
    const { snow, frost, wet } = this._wx.g, day = this._day ?? 1;
    this._snowman(snow);
    // snow: white patches that close up as it deepens; frost: a fine pale grain
    const SNOW = new THREE.Color(0.94, 0.96, 0.98), RIME = new THREE.Color(0.86, 0.9, 0.92);
    // after dark the snow is moonlit, not glaring: the night light is set so that dark grass still shows,
    // and snow, three times as light, stood out white as by day
    const dusk = 1 - day;
    COVER_GLOW.value = 0.25 * dusk;                   // as light as the snow on the unlit night lawn (below)
    for (const c of [SNOW, RIME]) c.multiplyScalar(1 - 0.55 * dusk).lerp(new THREE.Color(0.3, 0.36, 0.5), 0.25 * dusk);
    const AMOUNT = { grass: [1, 0.85], leaf: [0.7, 0.5], roof: [0.95, 0.5], paved: [0.85, 0.55], car: [0.8, 0.7], out: [0.8, 0.55] };
    // ponds freeze: below freezing, or under snow, the water turns to pale, matt ice, and snow settles on it
    if (!this._water) {
      this._water = [];
      const seen = new Set();
      this._model.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m && /^((pond|damm|pool) )?(water|vatten)$/i.test(m.name || '') && !seen.has(m)) {
        seen.add(m); this._water.push({ m, base: m.color.clone(), rough: m.roughness ?? null, metal: m.metalness ?? null });
      } });
    }
    if (this._water.length) {
      const h = this._hass, f = h && h.config && h.config.unit_system && h.config.unit_system.temperature === '°F', t = this._wx.temp;
      const c = Number.isFinite(t) ? (f ? (t - 32) / 1.8 : t) : 10;
      const ice = Math.max(smooth(1.5, -2.5, c), Math.min(1, snow * 1.5)), onIce = ice * Math.min(1, snow * 1.2);
      const ICE = new THREE.Color(0.52, 0.64, 0.72).multiplyScalar(1 - 0.5 * dusk);
      for (const w of this._water) {
        w.m.color.copy(w.base).lerp(ICE, ice * 0.85).lerp(SNOW, onIce * 0.9);
        if (w.rough != null) w.m.roughness = w.rough + (0.3 - w.rough) * ice + 0.55 * onIce;   // ice still shines; snow on it does not
        if (w.metal != null) w.m.metalness = w.metal * (1 - ice);
      }
    }
    for (const s of this._groundMats) {
      const [ks, kf] = AMOUNT[s.kind], sn = snow * ks, fr = frost * kf;
      const snowy = sn >= fr * 0.8;
      s.u.amt.value = Math.max(sn, fr);
      s.u.color.value.copy(snowy ? SNOW : RIME);
      s.u.grain.value = snowy ? 0 : 1;
      const wetHere = s.kind === 'paved' || s.kind === 'roof' ? wet * (1 - s.u.amt.value) : 0;
      s.m.color.copy(s.base).multiplyScalar(1 - 0.35 * wetHere);
      if (s.u.wet) s.u.wet.value = wetHere;
      if (s.sheds) {                                  // plain leaves (low quality) turn in one shade per material
        const { x: autumn, y: winter } = this._seasonU.value, b = s.base, lum = 0.3 * b.r + 0.6 * b.g + 0.1 * b.b;
        s.m.color.lerp(/(light|ljus)$/.test(s.m.name) ? AUTUMN[0] : AUTUMN[1], autumn * 0.8).lerp(WINTER.setRGB(lum * 0.8, lum * 0.64, lum * 0.4), winter * 0.7);
      }
      if (this._outTint && s.kind === 'grass') s.m.color.lerp(this._outTint, 0.75);   // temperature overlay: the lawn shows the outdoor temperature
      if (s.rough != null && 'roughness' in s.m) s.m.roughness = s.rough + (0.25 - s.rough) * wetHere;
    }
    for (const g of this._ground) {                   // the unlit night version of the ground follows
      g.base.copy(g.lit.color);
      g.flat.color.copy(g.base).multiplyScalar(0.10 + 0.5 * day).multiply(this._flatTint(day));
      for (const sm of Object.values(this._soil || {})) if (sm) sm.material.emissiveIntensity = 0.12 * (1 - day);
      if (g.flatU) g.flatU.color.value.copy(g.cover.color.value).multiplyScalar(Math.min(1, 0.25 + 0.9 * day));   // snow about 2.5 times as light as grass
    }
  }

  // Chimney smoke (chimney_smoke): soft puffs rise from the chimney's top, grow, drift with the wind and
  // fade. Found by the chimney's mesh or material name (Chimney/Skorsten*): its top is the highest point
  // and what lies level with it close by (the material may be used elsewhere too). Returns whether it is shown.
  _setupSmoke(map) {
    const opt = this._config.chimney_smoke;
    if (opt === false || this._config.weather === false) return;
    const pts = [], v = new THREE.Vector3(), CH = /^(Chimney|Skorsten)/;
    this._model.updateMatrixWorld(true);
    this._model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = [].concat(o.material), pos = o.geometry.attributes.position;
      const groups = Array.isArray(o.material) ? o.geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
      const whole = CH.test(o.name) || (o.parent && CH.test(o.parent.name));
      for (const g of groups) {
        if (!whole && !CH.test((mats[g.materialIndex] || {}).name || '')) continue;
        const ix = o.geometry.index, end = Math.min(g.start + g.count, ix ? ix.count : pos.count);
        for (let i = g.start; i < end; i++) pts.push(v.fromBufferAttribute(pos, ix ? ix.getX(i) : i).applyMatrix4(o.matrixWorld).clone());
      }
    });
    if (!pts.length) return;
    const hi = pts.reduce((a, b) => (b.y > a.y ? b : a)), top = new THREE.Box3();
    for (const q of pts) if (hi.y - q.y < 0.08 && Math.hypot(q.x - hi.x, q.z - hi.z) < 1.2) top.expandByPoint(q);
    const at = new THREE.Vector3((top.min.x + top.max.x) / 2, top.max.y + 0.1, (top.min.z + top.max.z) / 2);
    const puffs = [];
    for (let i = 0; i < (this._low ? 8 : 14); i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: 0xdadde0, transparent: true, depthWrite: false, opacity: 0 }));
      sp.userData.k = Math.random();
      sp.raycast = () => {};
      sp.visible = false;
      this._scene.add(sp);
      puffs.push(sp);
    }
    this._smoke = { at, puffs, w: THREE.MathUtils.clamp(Math.min(top.max.x - top.min.x, top.max.z - top.min.z), 0.25, 0.9), opt };
  }

  // Fireflies (fireflies): points over the lawn round the house that drift and blink, all in the shader.
  // Scattered over the plot in a band from 1 to 9 m outside the walls, 0.3-1.6 m above the ground.
  _setupFlies() {
    if (this._config.fireflies === false || this._config.weather === false) return;
    const { footprint: fp, plot: pl, ground } = this._site, N = this._low ? 24 : 48, pos = [], ph = [];
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let tries = 0; pos.length < N * 3 && tries < 4000; tries++) {
      const x = pl.x0 + rnd() * (pl.x1 - pl.x0), z = pl.z0 + rnd() * (pl.z1 - pl.z0);
      const dx = Math.max(fp.x0 - x, 0, x - fp.x1), dz = Math.max(fp.z0 - z, 0, z - fp.z1), d = Math.hypot(dx, dz);
      if (d < 1 || d > 9) continue;
      pos.push(x, ground(x, z) + 0.3 + rnd() * 1.3, z);
      ph.push(rnd());
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('ph', new THREE.Float32BufferAttribute(ph, 1));
    const u = { uT: { value: 0 }, uK: { value: 0 }, uScale: { value: 400 } };
    const m = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float ph;
uniform float uT, uScale;
varying float vB;
void main() {
  float a = ph * 6.2832, t = uT;
  vec3 p = position + vec3(sin(t * 0.23 + a * 3.0) * 0.9 + sin(t * 0.61 + a) * 0.25,
                           sin(t * 0.37 + a * 5.0) * 0.3,
                           cos(t * 0.19 + a * 7.0) * 0.9 + cos(t * 0.53 + a * 2.0) * 0.25);
  // a slow blink: dark most of the time, a soft flash every few seconds, each on its own beat
  float b = sin(t * (0.7 + 0.5 * ph) + a * 4.0);
  vB = 0.08 + 0.92 * pow(max(b, 0.0), 6.0);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(0.24 * uScale / -mv.z, 4.0, 28.0);        // at least a few pixels: from above they are far away
}`,
      fragmentShader: `uniform float uK;
varying float vB;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float g = pow(max(0.0, 1.0 - d), 2.2) + 0.6 * smoothstep(0.25, 0.0, d);
  gl_FragColor = vec4(vec3(0.78, 1.0, 0.36) * g * vB * uK, 1.0);
}`,
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.raycast = () => {};
    pts.visible = false;
    pts.renderOrder = 5;
    this._scene.add(pts);
    this._flies = { pts, u };
  }

  // Summer: late May to August (six months on south of the equator), by the date or the simulator's
  // Birds: now and then a flock (5-9, in a loose V) crosses the sky over the house, by day in dry weather,
  // in the outside view. Each bird is two slim dark triangles, its wings, that beat. (No shadow: it didn't show
  // at that size, and would redraw the shadow map every frame of a flight.)
  _setupBirds() {
    if (this._config.birds === false || this._poster) return;
    const N = 9, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6 * 3), 3));
    const lines = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x2a2d33, side: THREE.DoubleSide }));
    lines.frustumCulled = false;
    lines.visible = false;
    lines.raycast = () => {};
    lines.layers.set(1);
    this._scene.add(lines);
    this._birds = { lines, N, flight: null, nextAt: null, seed: 3 };
  }

  // ms until the birds need the next frame (0: not now)
  _birdsFrame(now, w) {
    const B = this._birds, day = this._day ?? 1;
    const ok = this._floor === 'outdoor' && !this._game && day > 0.5 && w.rain + w.snow < 0.05 && w.fog < 0.5;
    const rnd = () => (B.seed = (B.seed * 16807) % 2147483647) / 2147483647;
    if (!B.flight) {
      B.lines.visible = false;
      if (!ok) { B.nextAt = null; return 0; }
      if (B.nextAt == null) B.nextAt = now + 20 + rnd() * 40;
      if (now < B.nextAt) return Math.min(30000, (B.nextAt - now) * 1000 + 20);
      if (B.top == null) {                            // clear of the roofs and the treetops
        B.top = -Infinity;
        const bb = new THREE.Box3();
        this._model.updateMatrixWorld(true);
        this._model.traverse((o) => { if (o.isMesh && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); B.top = Math.max(B.top, bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).max.y); } });
      }
      const c = this._site.outdoor || this._site.center, a = rnd() * Math.PI * 2, side = (rnd() - 0.5) * 30;
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), across = new THREE.Vector3(dir.z, 0, -dir.x);
      B.flight = { t0: now, n: 5 + Math.floor(rnd() * (B.N - 4)), dir, across, h: Math.max(this._site.high + 9, B.top + 1.5) + rnd() * 5,   // low enough to cross the outside view, which looks down at 52 degrees
                  
                   from: new THREE.Vector3(c.x, 0, c.z).addScaledVector(dir, -70).addScaledVector(across, side), v: 10, ph: rnd() * 10 };
    }
    const F = B.flight, t = now - F.t0, pos = B.lines.geometry.attributes.position.array;
    if (!ok || t * F.v > 140) { B.flight = null; B.nextAt = now + 90 + rnd() * 150; B.lines.visible = false; this._invalidate(); return ok ? 1000 : 0; }
    const p = new THREE.Vector3(), tip = new THREE.Vector3();
    for (let i = 0; i < F.n; i++) {
      // the V: the leader in front, the others behind on alternate sides
      const row = Math.ceil(i / 2), s = i % 2 ? 1 : -1;
      p.copy(F.from).addScaledVector(F.dir, t * F.v - row * 1.6).addScaledVector(F.across, s * row * 1.3);
      p.y = F.h + Math.sin(t * 0.7 + i) * 0.3;
      const flap = Math.sin(t * 9 + i * 1.7 + F.ph) * 0.35, j = i * 18;
      for (const [k, sd] of [[0, -1], [9, 1]]) {           // a wing: its tip, and the body's front and back
        tip.copy(p).addScaledVector(F.across, sd * 0.55).addScaledVector(F.dir, -0.22);
        tip.y += flap;
        pos[j + k] = tip.x; pos[j + k + 1] = tip.y; pos[j + k + 2] = tip.z;
        pos[j + k + 3] = p.x + F.dir.x * 0.18; pos[j + k + 4] = p.y; pos[j + k + 5] = p.z + F.dir.z * 0.18;
        pos[j + k + 6] = p.x - F.dir.x * 0.12; pos[j + k + 7] = p.y; pos[j + k + 8] = p.z - F.dir.z * 0.12;
      }
    }
    B.lines.geometry.setDrawRange(0, F.n * 6);
    B.lines.geometry.attributes.position.needsUpdate = true;
    B.lines.geometry.computeBoundingSphere();
    B.lines.visible = true;
    this._invalidate();
    return this._low ? 80 : 40;
  }

  // Christmas Eve (sleigh: false turns it off): from dusk on 24 December until six the next morning, in the
  // outside view, now and then a sleigh pulled by six reindeer flies over the garden, the leader's red nose
  // aglow and a trail of gold sparkles behind. Built when first needed; _sleighForce = true shows it any night.
  _sleighFrame(now, w) {
    const d = this._now(), day = this._day ?? 1;
    const eve = this._sleighForce || (d.getMonth() === 11 && ((d.getDate() === 24 && d.getHours() >= 14) || (d.getDate() === 25 && d.getHours() < 6)));
    const ok = eve && this._floor === 'outdoor' && !this._game && day < 0.3 && w.fog < 0.6;
    const S = this._sleigh || (this._sleigh = { flight: null, nextAt: null, seed: 11 });
    const rnd = () => (S.seed = (S.seed * 16807) % 2147483647) / 2147483647;
    if (!S.flight) {
      if (S.group) { S.group.visible = false; S.trail.visible = false; }
      if (!ok) { S.nextAt = null; return 0; }
      if (S.nextAt == null) S.nextAt = now + 8 + rnd() * 12;
      if (now < S.nextAt) return Math.min(30000, (S.nextAt - now) * 1000 + 20);
      if (!S.group) this._buildSleigh(S);
      if (S.top == null) {                              // clear of the roofs and the treetops
        S.top = -Infinity;
        const bb = new THREE.Box3();
        this._model.updateMatrixWorld(true);
        this._model.traverse((o) => { if (o.isMesh && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); S.top = Math.max(S.top, bb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).max.y); } });
      }
      const c = this._site.outdoor || this._site.center, a = rnd() * Math.PI * 2, side = (rnd() - 0.5) * 16;
      const dir = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)), across = new THREE.Vector3(dir.z, 0, -dir.x);
      S.flight = { t0: now, dir, h: Math.max(this._site.high + 10, S.top + 3) + rnd() * 3, v: 9,
                   from: new THREE.Vector3(c.x, 0, c.z).addScaledVector(dir, -70).addScaledVector(across, side) };
      S.group.rotation.y = Math.atan2(dir.x, dir.z);
      S.sparks.fill(-1);
    }
    const F = S.flight, t = now - F.t0;
    if (!ok || t * F.v > 140) { S.flight = null; S.nextAt = now + 60 + rnd() * 120; S.group.visible = false; S.trail.visible = false; this._invalidate(); return ok ? 1000 : 0; }
    const g = S.group;
    g.position.copy(F.from).addScaledVector(F.dir, t * F.v);
    g.position.y = F.h + Math.sin(t * 1.3) * 0.4;
    g.rotation.z = Math.sin(t * 1.3 + 0.6) * 0.05;
    S.deer.forEach((r, i) => { const k = Math.sin(t * 11 + i * 0.9); r.legs.forEach((l, j) => { l.rotation.x = (j % 2 ? 1 : -1) * k * 0.6; }); r.body.position.y = 0.05 * Math.abs(k); });
    S.glow.material.opacity = 0.75 + 0.25 * Math.sin(t * 6);
    // the trail: a spark left behind the sleigh every frame, fading over two seconds
    const n = S.sparks.length / 4, pos = S.trail.geometry.attributes.position.array, col = S.trail.geometry.attributes.color.array;
    const back = g.localToWorld(new THREE.Vector3((rnd() - 0.5) * 0.6, 0.3 + rnd() * 0.3, -1.4));
    const k0 = S.next = ((S.next ?? 0) + 1) % n;
    S.sparks.set([back.x, back.y, back.z, t], k0 * 4);
    for (let i = 0; i < n; i++) {
      const age = S.sparks[i * 4 + 3] < 0 ? 9 : t - S.sparks[i * 4 + 3], f = Math.max(0, 1 - age / 2);
      pos[i * 3] = S.sparks[i * 4]; pos[i * 3 + 1] = S.sparks[i * 4 + 1] - age * 0.4; pos[i * 3 + 2] = S.sparks[i * 4 + 2];
      const tw = 0.6 + 0.4 * Math.sin(i * 7.1 + t * 20);
      col[i * 3] = f * tw; col[i * 3 + 1] = f * tw * 0.8; col[i * 3 + 2] = f * tw * 0.4;
    }
    S.trail.geometry.attributes.position.needsUpdate = true;
    S.trail.geometry.attributes.color.needsUpdate = true;
    g.visible = true; S.trail.visible = true;
    this._invalidate();
    return this._low ? 80 : 40;
  }

  _buildSleigh(S) {
    const g = new THREE.Group(), M = (c, e = 0) => new THREE.MeshStandardMaterial({ name: 'house3d sleigh', color: c, roughness: 0.6, emissive: c, emissiveIntensity: e });
    const red = M(0xb3121d, 0.35), gold = M(0xd9a441, 0.4), brown = M(0x6b4528, 0.25), white = M(0xf2f2f2, 0.35), dark = M(0x2a1a10, 0.1);
    const add = (geo, mat, x, y, z, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.raycast = () => {}; m.layers.set(1); parent.add(m); return m; };
    // the sleigh (front +z): a body with a high back, gold runners curling up at the front, Santa and his sack
    add(new THREE.BoxGeometry(1.0, 0.45, 1.6), red, 0, 0.45, 0);
    add(new THREE.BoxGeometry(1.0, 0.55, 0.18), red, 0, 0.85, -0.72);
    for (const s of [-1, 1]) {
      add(new THREE.BoxGeometry(0.06, 0.06, 2.0), gold, 0.42 * s, 0.08, 0.1);
      add(new THREE.TorusGeometry(0.18, 0.03, 6, 12, Math.PI), gold, 0.42 * s, 0.26, 1.1).rotation.y = Math.PI / 2;
    }
    add(new THREE.SphereGeometry(0.32, 12, 10), red, 0, 0.98, -0.25);                 // Santa
    add(new THREE.SphereGeometry(0.17, 12, 10), M(0xf1c7a1, 0.3), 0, 1.38, -0.18);
    add(new THREE.SphereGeometry(0.15, 10, 8), white, 0, 1.3, -0.07).scale.set(1, 0.8, 0.6);   // the beard
    add(new THREE.ConeGeometry(0.15, 0.3, 10), red, 0, 1.6, -0.2);
    add(new THREE.SphereGeometry(0.06, 8, 6), white, 0, 1.76, -0.22);
    add(new THREE.SphereGeometry(0.36, 10, 8), M(0x7a5230, 0.25), 0, 0.92, -0.75).scale.set(1, 1.1, 0.8);   // the sack
    // six reindeer in pairs ahead, the leader's nose glowing
    S.deer = [];
    for (let i = 0; i < 6; i++) {
      const r = new THREE.Group(), row = Math.floor(i / 2), sd = i % 2 ? 1 : -1;
      r.position.set(sd * 0.42, 0.25, 2.2 + row * 1.35);
      g.add(r);
      const body = add(new THREE.BoxGeometry(0.28, 0.3, 0.75), brown, 0, 0.55, 0, r);
      add(new THREE.BoxGeometry(0.16, 0.38, 0.16), brown, 0, 0.42, 0.38, body).rotation.x = -0.5;   // the neck
      add(new THREE.BoxGeometry(0.18, 0.18, 0.3), brown, 0, 0.62, 0.52, body);                        // the head
      for (const a of [-1, 1]) add(new THREE.ConeGeometry(0.03, 0.32, 5), dark, a * 0.08, 0.86, 0.48, body).rotation.z = -a * 0.4;   // antlers
      const legs = [];
      for (const [lx, lz] of [[-0.09, 0.28], [0.09, 0.28], [-0.09, -0.28], [0.09, -0.28]]) {
        const pivot = new THREE.Group(); pivot.position.set(lx, -0.15, lz); body.add(pivot);
        add(new THREE.BoxGeometry(0.06, 0.4, 0.06), dark, 0, -0.2, 0, pivot);
        legs.push(pivot);
      }
      S.deer.push({ body, legs });
      if (i === 5) {                                       // the front pair's right one leads, with the red nose
        add(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2a20 }), 0, 0.62, 0.69, body);
        const dot = document.createElement('canvas'); dot.width = dot.height = 64;
        const c = dot.getContext('2d'), grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
        grd.addColorStop(0, 'rgba(255,60,40,1)'); grd.addColorStop(0.35, 'rgba(255,40,30,0.4)'); grd.addColorStop(1, 'rgba(255,30,20,0)');
        c.fillStyle = grd; c.fillRect(0, 0, 64, 64);
        S.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(dot), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
        S.glow.scale.set(1.1, 1.1, 1); S.glow.position.set(0, 0.62, 0.72); S.glow.layers.set(1); body.add(S.glow);
      }
    }
    // the reins: from the sleigh's front to the leading pair
    const reins = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.3, 0.7, 0.8), new THREE.Vector3(-0.42, 1.0, 5.3), new THREE.Vector3(0.3, 0.7, 0.8), new THREE.Vector3(0.42, 1.0, 5.3)]);
    const rl = new THREE.LineSegments(reins, new THREE.LineBasicMaterial({ color: 0xd9a441 })); rl.layers.set(1); rl.raycast = () => {}; g.add(rl);
    g.scale.setScalar(1.4);                               // a little larger than life, to be seen from the outside view's height
    g.visible = false;
    this._scene.add(g);
    const N = 60, tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    tg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    const sp = document.createElement('canvas'); sp.width = sp.height = 32;            // a soft round spark, not a square
    const sc = sp.getContext('2d'), sg = sc.createRadialGradient(16, 16, 0, 16, 16, 16);
    sg.addColorStop(0, 'rgba(255,255,255,1)'); sg.addColorStop(0.3, 'rgba(255,255,255,0.6)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
    sc.fillStyle = sg; sc.fillRect(0, 0, 32, 32);
    const trail = new THREE.Points(tg, new THREE.PointsMaterial({ size: 0.5, map: new THREE.CanvasTexture(sp), vertexColors: true, blending: THREE.AdditiveBlending,
                                                                  depthWrite: false, transparent: true, fog: false }));
    trail.frustumCulled = false; trail.visible = false; trail.layers.set(1); trail.raycast = () => {};
    this._scene.add(trail);
    Object.assign(S, { group: g, trail, sparks: new Float32Array(N * 4).fill(-1) });
  }

  // Passing traffic (traffic: false turns it off): every minute or two in the outside view a car drives
  // along the street beyond the plot (_surround) in its right-hand lane at 40 km/h, with its headlights,
  // tail lights and a soft beam on the road after dark. One car, built when first needed.
  _trafficCar() {
    const T = this._traffic, car = new THREE.Group();
    const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.raycast = () => {}; m.layers.set(1); car.add(m); return m; };
    T.paint = new THREE.MeshStandardMaterial({ name: 'house3d traffic paint', color: 0x8a1c1c, roughness: 0.35, metalness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ name: 'house3d traffic glass', color: 0x1b2026, roughness: 0.2, metalness: 0.3 });
    T.front = new THREE.MeshStandardMaterial({ name: 'house3d traffic headlight', color: 0xdddddd, emissive: 0xfff1d6, emissiveIntensity: 0.3 });
    T.back = new THREE.MeshStandardMaterial({ name: 'house3d traffic tail light', color: 0x661111, emissive: 0xff2a14, emissiveIntensity: 0.3 });
    add(new THREE.BoxGeometry(4.2, 0.56, 1.78), T.paint, 0, 0.64, 0).castShadow = true;
    // the cabin: glass all round with a sloping windscreen and rear window, under a roof in the paint
    const cab = new THREE.Shape([[-1.45, 0], [0.75, 0], [0.2, 0.52], [-1.1, 0.52]].map(([x, y]) => new THREE.Vector2(x, y)));
    const cabGeo = new THREE.ExtrudeGeometry(cab, { depth: 1.58, bevelEnabled: false });
    cabGeo.translate(0, 0, -0.79);
    add(cabGeo, dark, 0, 0.92, 0).castShadow = true;
    add(new THREE.BoxGeometry(1.36, 0.05, 1.62), T.paint, -0.45, 1.46, 0);
    for (const [x, y] of [[0.47, 1.18], [-1.27, 1.18]]) {                                  // pillars between the windows
      for (const z of [-0.8, 0.8]) add(new THREE.BoxGeometry(0.09, 0.5, 0.03), T.paint, x - (x > 0 ? 0.27 : -0.17), y, z).rotation.z = x > 0 ? 0.81 : -0.81;
    }
    add(new THREE.BoxGeometry(3.6, 0.2, 1.6), dark, 0, 0.3, 0);                          // the sills
    const wheel = new THREE.CylinderGeometry(0.33, 0.33, 0.22, 16);
    for (const x of [-1.3, 1.3]) for (const z of [-0.79, 0.79]) add(wheel, dark, x, 0.33, z).rotation.x = Math.PI / 2;
    for (const z of [-0.62, 0.62]) { add(new THREE.BoxGeometry(0.04, 0.13, 0.36), T.front, 2.11, 0.66, z); add(new THREE.BoxGeometry(0.04, 0.12, 0.3), T.back, -2.11, 0.7, z); }
    const beam = this._lampMats.pool.clone();
    beam.color.set(0xfff0d0);
    T.beam = beam;
    const b = add(new THREE.PlaneGeometry(9, 3.2), beam, 6.5, 0.04, 0);
    b.rotation.x = -Math.PI / 2;
    b.renderOrder = -1;
    for (const m of [T.paint, dark, T.front, T.back, beam]) m.userData.ownMat = true;   // the outdoor snow leaves it alone
    car.visible = false;
    this._scene.add(car);
    T.car = car;
  }

  _trafficFrame(now) {
    const T = this._traffic, S = this._streets || [];
    const ok = S.length && this._floor === 'outdoor' && !(this._game && this._game.cam === 'first');
    const rnd = () => (T.seed = (T.seed * 16807) % 2147483647) / 2147483647;
    if (!T.drive) {
      if (T.car) T.car.visible = false;
      if (!ok) { T.nextAt = null; return 0; }
      if (T.nextAt == null) T.nextAt = now + 10 + rnd() * 30;
      if (now < T.nextAt) return Math.min(30000, (T.nextAt - now) * 1000 + 20);
      if (!T.car) this._trafficCar();
      const st = S[Math.floor(rnd() * S.length)], dir = rnd() < 0.5 ? 1 : -1;
      const d = st.along === 'x' ? new THREE.Vector3(dir, 0, 0) : new THREE.Vector3(0, 0, dir);
      const right = new THREE.Vector3(-d.z, 0, d.x), lane = Math.min(1.6, st.w / 4);
      const from = new THREE.Vector3().setComponent(st.along === 'x' ? 0 : 2, dir > 0 ? st.lo : st.hi).setComponent(st.along === 'x' ? 2 : 0, st.mid);
      from.addScaledVector(right, lane).setY(st.y);
      T.drive = { t0: now, d, from, len: st.hi - st.lo, v: 11, st, ax: st.along === 'x' ? 'x' : 'z' };
      T.paint.color.setHSL(rnd(), 0.15 + rnd() * 0.5, 0.18 + rnd() * 0.45);
      T.car.rotation.set(0, Math.atan2(-d.z, d.x), 0);
    }
    const D = T.drive, t = now - D.t0;
    if (!ok || t * D.v > D.len) { T.drive = null; T.nextAt = now + 40 + rnd() * 110; T.car.visible = false; this._invalidate(); return ok ? 1000 : 0; }
    const n = 1 - THREE.MathUtils.smoothstep(this._day ?? 1, 0.15, 0.55);
    T.front.emissiveIntensity = 0.3 + 2.7 * n;
    T.back.emissiveIntensity = 0.3 + 1.7 * n;
    T.beam.opacity = 0.35 * n;
    T.car.children[T.car.children.length - 1].visible = n > 0.02;
    T.car.position.copy(D.from).addScaledVector(D.d, t * D.v);
    if (D.st.yAt) {                                   // up and down the street with the land, nose along its slope
      const a = T.car.position[D.ax], sgn = D.d[D.ax];
      T.car.position.y = D.st.yAt(a);
      T.car.rotation.z = Math.atan((D.st.yAt(a + sgn) - D.st.yAt(a - sgn)) / 2);
    }
    T.car.visible = true;
    this._invalidate();
    return this._low ? 80 : 40;
  }

  // New Year's fireworks (fireworks: false turns them off): from 23:40 on New Year's Eve to 00:40,
  // after dark in the outside view, rockets go up round the house and burst in coloured spheres that
  // sag and fade, most often round midnight. Up to five at once; drawn only while it lasts.
  // _fireworks = true forces them (for tests).
  _fireworksFrame(now, w) {
    const d = this._now(), m = d.getMonth(), mins = d.getHours() * 60 + d.getMinutes();
    const tonight = this._fireworks || (m === 11 && d.getDate() === 31 && mins >= 23 * 60 + 40) || (m === 0 && d.getDate() === 1 && mins < 40);
    const ok = tonight && this._floor === 'outdoor' && !(this._game && this._game.cam === 'first') && (this._day ?? 1) < 0.3 && w.fog < 0.6;
    let F = this._fw;
    if (!ok) {
      if (F && F.live) { for (const b of F.pool) b.pts.visible = false; F.live = false; this._invalidate(); }
      return 0;
    }
    if (!F) {
      const dot = document.createElement('canvas');
      dot.width = dot.height = 32;
      const g = dot.getContext('2d'), grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
      grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.3, 'rgba(255,255,255,0.8)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
      const map = new THREE.CanvasTexture(dot), N = this._low ? 70 : 140;
      F = this._fw = { pool: [], nextAt: 0, N, seed: 777 + Math.floor(Math.random() * 1e5) };
      for (let i = 0; i < 5; i++) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
        geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.5, map, vertexColors: true, transparent: true, depthWrite: false, fog: false }));
        pts.frustumCulled = false; pts.visible = false; pts.raycast = () => {}; pts.layers.set(1);
        this._scene.add(pts);
        F.pool.push({ pts, t0: -1 });
      }
    }
    F.live = true;
    const rnd = () => (F.seed = (F.seed * 16807) % 2147483647) / 2147483647, RISE = 1.1, LIFE = 2.8;
    if (now >= F.nextAt) {                            // a new rocket, from behind the house as seen from here
      const b = F.pool.find((x) => x.t0 < 0 || now - x.t0 > RISE + LIFE);
      if (b) {
        // the view looks steeply down, so there is no sky behind the house to fill: a spot in the upper half
        // of the picture, as high above the ground (13-22 m) as the line of sight there allows
        const cam = this._camera.position, c0 = this._site.center, G = this._site.ground(c0.x, c0.z);
        const ray = new THREE.Vector3(rnd() * 1.6 - 0.8, 0.4 + rnd() * 0.45, 0.5).unproject(this._camera).sub(cam).normalize();
        const want = G + 13 + rnd() * 9, t = ray.y < -0.05 && cam.y > want + 3 ? (want - cam.y) / ray.y : 45;   // (a low view, into the sky)
        const p = cam.clone().addScaledVector(ray, t);
        const gp = this._site.ground(p.x, p.z);        // launched from the ground under it
        b.at = new THREE.Vector3(p.x, gp, p.z);
        b.h = Math.max(8, p.y - gp);
        b.size = 0.5 * Math.max(1, cam.distanceTo(p) / 28);   // far ones (in the sky of a low view) as bold as near ones
        b.t0 = now;
        b.v = [];
        for (let i = 0; i < F.N; i++) {                // evenly round a sphere, a little ragged
          const y = 1 - 2 * (i + 0.5) / F.N, r = Math.sqrt(1 - y * y), a = i * 2.39996, sp = 6.5 + rnd() * 1.5;
          b.v.push(new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a)).multiplyScalar(sp));
        }
        const col = b.pts.geometry.attributes.color.array, h1 = rnd(), h2 = rnd() < 0.4 ? (h1 + 0.3 + rnd() * 0.4) % 1 : h1, cc = new THREE.Color();
        for (let i = 0; i < F.N; i++) { cc.setHSL(i % 3 ? h1 : h2, 1, 0.58); col.set([cc.r, cc.g, cc.b], i * 3); }
        b.pts.geometry.attributes.color.needsUpdate = true;
      }
      const near = Math.abs(d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 - (d.getHours() ? 24 * 60 : 0)) < 8;   // within minutes of midnight
      F.nextAt = now + (near ? 0.35 + rnd() * 0.9 : 1.2 + rnd() * 3.5);
    }
    for (const b of F.pool) {
      const t = now - b.t0, pos = b.pts.geometry.attributes.position.array, g = b.pts.geometry;
      if (b.t0 < 0 || t > RISE + LIFE) { b.pts.visible = false; continue; }
      b.pts.visible = true;
      if (t < RISE) {                                 // the rocket: one spark climbing, slowing
        const k = t / RISE, y = b.at.y + b.h * (1 - (1 - k) * (1 - k));
        pos[0] = b.at.x; pos[1] = y; pos[2] = b.at.z;
        g.setDrawRange(0, 1);
        b.pts.material.size = b.size * 0.35;           // a small spark, not a ball
        b.pts.material.opacity = 0.9;
      } else {
        const te = t - RISE, sp = (1 - Math.exp(-2.2 * te)) / 2.2, fall = 1.4 * te * te;
        for (let i = 0; i < F.N; i++) {
          const v = b.v[i];
          pos[i * 3] = b.at.x + v.x * sp; pos[i * 3 + 1] = b.at.y + b.h + v.y * sp - fall; pos[i * 3 + 2] = b.at.z + v.z * sp;
        }
        g.setDrawRange(0, F.N);
        b.pts.material.size = b.size;
        const k = te / LIFE;
        b.pts.material.opacity = (1 - k * k) * (0.75 + 0.25 * Math.sin(te * 40 + b.h));   // they twinkle as they fade
      }
      g.attributes.position.needsUpdate = true;
    }
    this._invalidate();
    return this._low ? 60 : 33;
  }

  _fliesFrame(now, w) {
    const F = this._flies, h = this._hass, d = this._now(), cfg = (h && h.config) || {};
    const m = (d.getMonth() + d.getDate() / 31 + (Number(cfg.latitude ?? this._site.latitude) < 0 ? 6 : 0)) % 12;
    const f = cfg.unit_system && cfg.unit_system.temperature === '°F', c = Number.isFinite(w.temp) ? (f ? (w.temp - 32) / 1.8 : w.temp) : 20;
    const k = (1 - smooth(0.05, 0.3, this._day ?? 1)) * smooth(4.6, 5.0, m) * (1 - smooth(7.8, 8.2, m)) * smooth(11, 13, c)
            * (1 - Math.min(1, (w.rain + w.snow) * 4));
    const on = this._floor === 'outdoor' && !(this._game && this._game.cam === 'first') && k > 0.01;
    F.pts.visible = on;
    if (!on) return false;
    F.u.uT.value = now;
    F.u.uK.value = k;
    F.u.uScale.value = this._renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this._camera.fov) / 2));
    return true;
  }

  _smokeFrame(now, w) {
    const S = this._smoke, h = this._hass;
    let on = this._floor === 'outdoor';
    if (on && typeof S.opt === 'string') {
      const st = h && h.states[S.opt];
      on = !!st && !['off', 'unavailable', 'unknown', 'idle', 'standby', '0'].includes(st.state);
    } else if (on) {
      const f = h && h.config && h.config.unit_system && h.config.unit_system.temperature === '°F';
      on = Number.isFinite(w.temp) && (f ? (w.temp - 32) / 1.8 : w.temp) < 5;
    }
    const day = this._day ?? 1, N = S.puffs.length, life = 7;
    const drift = Math.min(w.ms, 9) * 0.22 + 0.15, dir = w.ms > 0.3 ? w.wind.clone().normalize() : new THREE.Vector2(0.5, 0.3);
    S.puffs.forEach((sp, i) => {
      sp.visible = on;
      if (!on) return;
      const t = THREE.MathUtils.euclideanModulo(now / life + i / N, 1), m = sp.material, k = sp.userData.k;
      const rise = 2.6 * Math.sqrt(t) * (1 - Math.min(0.6, w.ms / 15)), side = drift * t * life * 0.35;
      const wob = 0.12 * Math.sin(now * 0.9 + k * 20) * t;
      sp.position.set(S.at.x + dir.x * side + wob, S.at.y + rise + 0.2 * t, S.at.z + dir.y * side - wob);
      const sc = S.w * (0.7 + 3.0 * t) * (0.85 + 0.3 * k);
      sp.scale.set(sc, sc, 1);
      m.opacity = 0.45 * Math.min(1, t * 16) * (1 - t) * (1 - t) * (0.55 + 0.45 * day);
      m.color.setRGB(0.86, 0.87, 0.88).multiplyScalar(0.25 + 0.75 * day);
    });
    return on;
  }

  // A rainbow: sun and rain at once (a shower, by the weather's own cloud cover), or just after the rain,
  // with the sun low enough that the bow (42 degrees round the point opposite it) is above the horizon.
  // Returns whether it is fading after the rain (and so needs another look in a while).
  // A snowman on the lawn once the snow lies deep: built where the camera sees it, on a clear patch of grass
  // 2.5-7 m from the walls; it grows with the snow and goes when it melts.
  _snowman(snow) {
    if (this._config.snowman === false || this._poster || !this._model) return;
    const k = smooth(0.5, 0.8, snow);
    if (!this._snowmanNode) {
      if (k <= 0 || this._snowmanNone) return;
      const at = this._snowmanSpot();
      if (!at) { this._snowmanNone = true; return; }
      const g = new THREE.Group(), white = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.95 });
      const coal = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.7 });
      const wood = new THREE.MeshStandardMaterial({ color: 0x5a3c22, roughness: 0.9 });
      let y = 0;
      for (const r of [0.34, 0.25, 0.18]) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), white);
        b.position.y = y + r * 0.92; y += r * 1.75; g.add(b);
      }
      const head = g.children[2].position.y;
      const nose = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.17, 10), new THREE.MeshStandardMaterial({ color: 0xe8741c, roughness: 0.6 }));
      nose.rotation.x = Math.PI / 2; nose.position.set(0, head, 0.24); g.add(nose);
      for (const sx of [-1, 1]) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 6), coal);
        e.position.set(sx * 0.065, head + 0.06, 0.155); g.add(e);
        const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.018, 0.5, 6), wood);
        arm.position.set(sx * 0.42, g.children[1].position.y + 0.08, 0); arm.rotation.z = sx * -1.05; g.add(arm);
      }
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), coal);
        b.position.set(0, g.children[1].position.y + 0.12 - i * 0.11, 0.245 - Math.abs(i - 1) * 0.008); g.add(b);
      }
      const hat = new THREE.Group();
      hat.add(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.02, 20), coal));
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.18, 20), coal); top.position.y = 0.09; hat.add(top);
      hat.position.y = head + 0.14; hat.rotation.z = 0.12; g.add(hat);
      // on the garden's layer: the exploded view, which floats the floors in the sky, leaves it out
      g.traverse((m) => { m.layers.set(1); if (m.isMesh) { m.castShadow = m.receiveShadow = true; m.raycast = () => {}; } });
      g.position.copy(at.p); g.rotation.y = at.face;
      this._scene.add(g);
      this._snowmanNode = g;
    }
    const g = this._snowmanNode;
    g.visible = k > 0.02;
    g.scale.setScalar(0.4 + 0.6 * k);
    this._invalidate();
  }

  _snowmanSpot() {
    const fp = this._site.footprint, G = this._site.ground;
    // seen from the usual outside view (not wherever the camera is now: a close-up, the game ...)
    const vc = this._camera.clone(), o0 = this._site.outdoor || this._site.center;
    const tgt = new THREE.Vector3(o0.x, G(o0.x, o0.z) + 0.2, o0.z);
    vc.position.copy(tgt).addScaledVector(this._viewDir(), 52);
    vc.lookAt(tgt);
    vc.updateMatrixWorld(true);
    const cam = vc.position;
    const cx = (fp.x0 + fp.x1) / 2, cz = (fp.z0 + fp.z1) / 2, hx = (fp.x1 - fp.x0) / 2, hz = (fp.z1 - fp.z0) / 2;
    const kindOf = (mat) => {
      const gr = this._ground.find((x) => x.flat === mat);
      const m = gr ? gr.lit : mat, s = this._groundMats.find((x) => x.m === m);
      return s ? s.kind : null;
    };
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), o = new THREE.Vector3();
    const targets = [this._model, ...this._ground.map((g) => g.mesh).filter((m) => !this._isUnder(m, this._model))];
    const grassAt = (x, z) => {
      const gy = G(x, z);
      ray.set(o.set(x, gy + 30, z), down);
      const hits = [];
      // (the mesh's own test: picking is switched off on many of them)
      for (const t of targets) t.traverse((m) => { if (m.isMesh && m !== this._snowmanNode) THREE.Mesh.prototype.raycast.call(m, ray, hits); });
      hits.sort((p, q) => p.distance - q.distance);
      const h = hits[0];
      return !!h && Math.abs(h.point.y - gy) < 0.25 && kindOf(h.object.material) === 'grass';
    };
    let best = null;
    for (let a = 0; a < 32; a++) {
      const t = (a / 32) * Math.PI * 2, dx = Math.sin(t), dz = Math.cos(t);
      for (const d of [2.5, 3.5, 4.5, 5.5, 7]) {
        // out from the walls along this direction (the footprint treated as an ellipse round its box)
        const x = cx + dx * (hx + d), z = cz + dz * (hz + d);
        if (!grassAt(x, z)) continue;
        let ok = true, lo = Infinity, hi = -Infinity;   // grass all round, and level enough to stand on (under about 15 %)
        for (let i = 0; i < 8 && ok; i++) {
          const qx = x + Math.sin(i * 0.785) * 0.8, qz = z + Math.cos(i * 0.785) * 0.8, qy = G(qx, qz);
          lo = Math.min(lo, qy); hi = Math.max(hi, qy);
          ok = grassAt(qx, qz) && hi - lo < 0.25;
        }
        if (!ok) continue;
        // well inside the picture (else the nearest spot is often at the bottom edge, cut off), then the nearest
        const gy = G(x, z), sp = new THREE.Vector3(x, gy + 0.6, z).project(vc), inside = Math.abs(sp.x) < 0.7 && sp.y > -0.6 && sp.y < 0.6 && sp.z < 1;
        const dist = Math.hypot(x - cam.x, z - cam.z) + (inside ? 0 : 1000);
        if (!best || dist < best.dist) best = { p: new THREE.Vector3(x, gy, z), dist, face: Math.atan2(cam.x - x, cam.z - z) };
        break;
      }
    }
    return best;
  }

  // The northern lights: far enough north (or south), on a clear night in the dark half of the year,
  // and only some nights (picked by the date, the same all night), stronger on some than others
  _aurora(now) {
    const sky = this._sky;
    if (!sky || this._config.aurora === false) return false;
    const conf = (this._hass && this._hass.config) || {}, lat = Number(conf.latitude ?? this._site.latitude) || 52;
    const date = this._now(), south = lat < 0;
    const night = Math.floor((date.getTime() / 3600000 + 12) / 24);   // a night keeps one number past midnight
    const hash = (n) => { const x = Math.sin(n * 12.9898) * 43758.5453; return x - Math.floor(x); };
    const m = (date.getMonth() + (south ? 6 : 0)) % 12, dark = m >= 8 || m <= 2;
    const odds = smooth(55, 62, Math.abs(lat)) * 0.35;
    const lucky = this._auroraNight ?? hash(night) < odds;   // (_auroraNight: for tests, true or false whatever the date)
    const k = dark && lucky ? smooth(0.6, 0.95, sky.night || 0) * (1 - smooth(0.15, 0.45, sky.cover || 0)) * (0.55 + 0.45 * hash(night + 0.5)) : 0;
    const was = sky.auroraMat.uniforms.uK.value;
    sky.setAurora(k, now, south);
    if (k > 0.01 || Math.abs(k - was) > 0.002) this._invalidate();
    return k > 0.01;
  }

  _rainbow() {
    const w = this._wx;
    if (!this._sky || !w) return false;
    const el = this._sunEl ?? 35, sunUp = smooth(2, 6, el) * (1 - smooth(36, 42, el));
    const shower = w.rain > 0 && w.cov != null && w.cov < 0.8 ? Math.min(1, w.rain * 2) * (1 - 0.6 * w.cov) : 0;
    const since = w.rainEnd ? (Date.now() - w.rainEnd) / 60000 : 99;
    const after = !w.rain && since < 15 && w.clouds < 0.7 ? 1 - since / 15 : 0;
    const k = this._config.rainbow === false ? 0 : sunUp * Math.max(shower, after) * (1 - w.fog);
    const was = this._sky.bowMat.uniforms.uK.value;
    this._sky.rainbow(k);
    if (Math.abs(k - was) > 0.002) this._invalidate();
    return !w.rain && since < 15.5 && (k > 0 || was > 0);
  }

  // Moves clouds, rain and snow; returns how many ms until the weather needs the next frame (0: never)
  _weatherFrame(t) {
    const w = this._wx;
    if (!w || this._config.weather === false) return 0;
    const now = t / 1000, target = this._controls.target;
    let next = 0;
    // clouds: how many show follows the cloud cover. Only those beyond the house, seen from the
    // camera, are shown, so they sit above the horizon instead of between the camera and the house.
    const k = 0.35;                                           // cartoon drift: a fraction of the real wind
    const fx = target.x - this._camera.position.x, fz = target.z - this._camera.position.z, fl = Math.hypot(fx, fz) || 1;
    for (const cl of this._clouds) {
      const u = cl.userData, on = u.rank < w.clouds;
      cl.visible = on;
      if (!on) continue;
      // a ring round the view that turns slowly, faster in a stronger wind
      const ang = u.ang + now * (0.006 + 0.004 * Math.min(w.ms, 10) * k) * (w.wind.x < 0 ? -1 : 1);
      const ox = Math.cos(ang), oz = Math.sin(ang);
      cl.position.set(target.x + ox * u.r, u.h, target.z + oz * u.r);
      u.mat.opacity = 0.85 * smooth(0.2, 0.6, (ox * fx + oz * fz) / fl);
      cl.visible = u.mat.opacity > 0.01;
      next = 250;
    }
    for (const cs of this._cloudShadows) {
      const u = cs.userData, on = u.rank < w.clouds - 0.1 && (this._day ?? 1) > 0.3;
      if (cs.visible !== on) { cs.visible = on; this._shadowDirty = true; }
      if (!on) continue;
      cs.position.set(THREE.MathUtils.euclideanModulo(u.bx + (w.wind.x * k + (w.ms < 0.5 ? 0.15 : 0)) * now, 50) - 25 + target.x, 16,
                      THREE.MathUtils.euclideanModulo(u.bz + w.wind.y * k * now, 50) - 25 + target.z);
      this._shadowDirty = true;
      next = next || 250;
    }
    if (this._smoke && this._smokeFrame(now, w)) next = next || (this._low ? 80 : 50);
    if (this._rainbow()) next = Math.min(next || 5000, 5000);   // fading away after the rain
    if (this._aurora(now)) next = Math.min(next || 120, this._low ? 240 : 120);   // the curtains drift slowly
    // shooting stars on dark clear nights in the outside view, more on the peak nights of the big showers
    if (this._sky && this._config.meteors !== false) {
      const d = this._now(), m = d.getMonth(), day = d.getDate();
      const peak = (m === 0 && day >= 2 && day <= 4) || (m === 7 && day >= 11 && day <= 13) || (m === 11 && day >= 13 && day <= 15);
      const b2 = this._sky.meteor(now, this._floor === 'outdoor' && !this._game ? (this._meteorRate ?? (peak ? 6 : 1)) : 0, this._camera);
      if (b2) next = Math.min(next || b2, b2);
    }
    if (this._flies && this._fliesFrame(now, w)) next = Math.min(next || 50, this._low ? 80 : 50);
    if (this._birds) { const b = this._birdsFrame(now, w); if (b) next = Math.min(next || b, b); }
    if (this._config.sleigh !== false && !this._poster) { const b = this._sleighFrame(now, w); if (b) next = Math.min(next || b, b); }
    if (this._traffic) { const b = this._trafficFrame(now); if (b) next = Math.min(next || b, b); }
    if (this._config.fireworks !== false) { const b = this._fireworksFrame(now, w); if (b) next = Math.min(next || b, b); }
    // trees sway: only in the outside view (where they are what you look at) and in a real wind
    const sw = this._swayU && this._swayU.value, sway = !!sw && !this._low && this._config.leaves !== false && this._floor === 'outdoor' && w.ms > 1.5;
    if (sw && (sway || sw.x || sw.y)) {
      const k = sway ? Math.min(w.ms, 14) / Math.max(w.ms, 1e-3) : 0;
      sw.set(w.wind.x * k, w.wind.y * k, now, this._site.grade);
      if (sway) { next = Math.min(next || 50, 50); this._shadowDirty = true; }
    }
    // rain and snow only outdoors and on the ground floor views, where the ground is shown
    const outside = this._floor === 'outdoor', ground = outside || this._floor === this._base || this._floor === 'all';
    const drops = this._drops, n = drops.length;
    const rainN = ground ? Math.round(n * w.rain) : 0, snowN = ground ? Math.round(n * w.snow) : 0;
    this._rain.visible = rainN > 0;
    this._snow.visible = snowN > 0;
    const hide = -500;
    if (rainN) {
      const pos = this._rain.geometry.attributes.position.array, v = 8;
      const sx = THREE.MathUtils.clamp(w.wind.x / v, -0.8, 0.8), sz = THREE.MathUtils.clamp(w.wind.y / v, -0.8, 0.8);
      for (let i = 0; i < rainN; i++) {
        const d = drops[i], y = d.lift + DROP_TOP - THREE.MathUtils.euclideanModulo(d.phase * DROP_TOP + v * now, DROP_TOP);
        const bottom = d.house ? (outside ? d.roof : Infinity) : d.g;
        const fall = d.lift + DROP_TOP - y, j = i * 6;
        if (y < bottom) { pos[j + 1] = pos[j + 4] = hide; continue; }
        pos[j] = d.x + sx * fall; pos[j + 1] = y; pos[j + 2] = d.z + sz * fall;
        pos[j + 3] = pos[j] - sx * 0.55; pos[j + 4] = y - 0.55; pos[j + 5] = pos[j + 2] - sz * 0.55;
      }
      this._rain.geometry.setDrawRange(0, rainN * 2);
      this._rain.geometry.attributes.position.needsUpdate = true;
      next = this._low ? 80 : 33;
    }
    if (snowN) {
      const pos = this._snow.geometry.attributes.position.array, v = 1.1;
      const sx = THREE.MathUtils.clamp(w.wind.x * 0.25, -1.5, 1.5), sz = THREE.MathUtils.clamp(w.wind.y * 0.25, -1.5, 1.5);
      for (let i = 0; i < snowN; i++) {
        const d = drops[n - 1 - i], y = d.lift + DROP_TOP - THREE.MathUtils.euclideanModulo(d.phase * DROP_TOP + v * now, DROP_TOP);
        const bottom = d.house ? (outside ? d.roof : Infinity) : d.g;
        const fall = d.lift + DROP_TOP - y, j = i * 3, sway = 0.35 * Math.sin(now * 1.3 + d.phase * 40);
        if (y < bottom) { pos[j + 1] = hide; continue; }
        pos[j] = d.x + sx * fall * 0.3 + sway; pos[j + 1] = y; pos[j + 2] = d.z + sz * fall * 0.3 + sway * 0.6;
      }
      this._snow.geometry.setDrawRange(0, snowN);
      this._snow.geometry.attributes.position.needsUpdate = true;
      next = this._low ? 80 : 33;
    }
    // the puddles' rain rings (their clock wraps so the shader's float keeps its precision)
    if (this._rainU) this._rainU.value.set(rainN ? w.rain : 0, now % 600);
    // falling leaves: outside, by day, in autumn, in a wind; more the stronger it blows
    if (this._fallLeaves) {
      const L = this._fallLeaves, autumn = this._seasonU ? this._seasonU.value.x : 0;
      const k = outside && !w.rain && !w.snow ? autumn * smooth(1.5, 6, w.ms) * smooth(0.15, 0.4, this._day ?? 1) : 0;
      const free = k > 0 ? (this._freeDrops ||= drops.filter((d) => !d.house)) : [];
      const pos = L.geometry.attributes.position.array, N = pos.length / 3, shown = free.length ? Math.round(N * k) : 0;
      L.visible = shown > 0;
      if (shown) {
        const v = 0.7;
        const sx = THREE.MathUtils.clamp(w.wind.x * 0.35, -3, 3), sz = THREE.MathUtils.clamp(w.wind.y * 0.35, -3, 3);
        for (let i = 0; i < shown; i++) {
          const d = free[(i * 7) % free.length], top = 9, y = top - THREE.MathUtils.euclideanModulo(d.phase * top + v * now, top);
          const fall = top - y, j = i * 3, fl = Math.sin(now * 2.1 + d.phase * 30), fz = Math.cos(now * 1.7 + d.phase * 21);
          pos[j] = d.x + sx * fall * 0.45 + 0.5 * fl; pos[j + 1] = Math.max(d.g + 0.05, y + d.g); pos[j + 2] = d.z + sz * fall * 0.45 + 0.4 * fz;
        }
        L.geometry.setDrawRange(0, shown);
        L.geometry.attributes.position.needsUpdate = true;
        next = Math.min(next || 50, this._low ? 80 : 50);
      }
    }
    // ground cover (snow, frost, wet) fades in and out over a few seconds
    const dts = Math.min(1, now - (w.lastT ?? now));
    w.lastT = now;
    let changed = w.gDirty;
    for (const key of ['snow', 'frost', 'wet']) {
      const d = w.gTo[key] - w.g[key], st = Math.max(dts, 0.05) / 4;
      if (d) { w.g[key] = Math.abs(d) <= st ? w.gTo[key] : w.g[key] + Math.sign(d) * st; changed = true; }
    }
    if (changed) { w.gDirty = false; this._paintGround(); next = next || 80; }
    // lightning: a short double flash every few seconds
    if (w.thunder) {
      if (now > w.nextFlash) { w.flashAt = now; w.nextFlash = now + 3 + Math.random() * 9; if (this._floor === 'outdoor' && this._config.lightning !== false) this._newBolt(); }
      const e = now - w.flashAt;
      const f = e < 0.08 ? 1 : e < 0.16 ? 0.2 : e < 0.26 ? 0.8 : Math.max(0, 1 - (e - 0.26) / 0.3) * 0.5;
      this._hemi.intensity = this._hemiBase + 5 * f;
      if (this._bolt) { this._bolt.visible = this._floor === 'outdoor' && e < 0.3 && f > 0.1; this._bolt.material.opacity = Math.min(1, f * 1.2); }
      next = Math.min(next || 80, e < 0.6 ? 33 : 120);
    } else if (this._hemi.intensity !== this._hemiBase && this._hemiBase != null) this._hemi.intensity = this._hemiBase;
    if (!w.thunder && this._bolt && this._bolt.visible) this._bolt.visible = false;
    return next;
  }

  // A lightning bolt for a flash (lightning: false: the flashes only): a jagged glowing ribbon with a branch, from the
  // clouds to the ground in the upper part of the view, turned to face the camera. A new one each flash.
  _newBolt() {
    const cam = this._camera, t = this._controls.target, rnd = (a, b) => a + Math.random() * (b - a);
    const fwd = new THREE.Vector3().subVectors(t, cam.position).setY(0).normalize(), side = new THREE.Vector3(-fwd.z, 0, fwd.x);
    // its foot: where a point of the view meets the ground, on the lawn (within 40 m of the house: further off there is
    // no ground, and a foot out there seemed to stop in mid-air at the horizon); its top: where the line through the top of the view is
    // 25 m up, so it strikes from above the view (a low view looking up: straight above); and a branch to one side.
    // Up to 24 tries for one that stays off the house on the screen (from above, a bolt in front of it seemed to
    // strike the roof), else the last.
    const ray = this._boltRay || (this._boltRay = new THREE.Raycaster()), q = new THREE.Vector3(), tt = new THREE.Vector3(), sp = new THREE.Vector3();
    const c0 = this._site.center, gy = this._site.ground(c0.x, c0.z), fp = this._site.footprint;   // (the foot then drops onto the ground)
    const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), -gy), sky = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(gy + 25));
    const roof = this._boltRoof ?? (this._boltRoof = new THREE.Box3().setFromObject(this._model).max.y);
    const scr = new THREE.Box2();                       // the house's box on the screen, a little larger
    for (const x of [fp.x0 - 0.5, fp.x1 + 0.5]) for (const z of [fp.z0 - 0.5, fp.z1 + 0.5]) for (const y of [gy, roof + 0.5]) {
      sp.set(x, y, z).project(cam); scr.expandByPoint(new THREE.Vector2(sp.x, sp.y));
    }
    const onHouse = (a, b) => { for (let i = 0; i <= 16; i++) { sp.lerpVectors(a, b, i / 16).project(cam); if (sp.z < 1 && scr.containsPoint(new THREE.Vector2(sp.x, sp.y))) return true; } return false; };
    const strand = (a, b, n, jit) => { const pts = []; for (let i = 0; i <= n; i++) { const p = a.clone().lerp(b, i / n); if (i && i < n) p.add(new THREE.Vector3(rnd(-jit, jit), rnd(-jit, jit) * 0.4, rnd(-jit, jit))); pts.push(p); } return pts; };
    let strands = null, front = null;
    const c = this._site.center, cd = cam.position.distanceTo(new THREE.Vector3(c.x, gy, c.z));
    for (let i = 0; i < 24; i++) {
      let x = rnd(-0.85, 0.85);
      ray.setFromCamera(new THREE.Vector2(x, rnd(-0.3, 0.6)), cam);
      if (!ray.ray.intersectPlane(ground, q) || Math.hypot(q.x - c.x, q.z - c.z) > 40) {
        // that point of the view is beyond the lawn (a low view): a spot on the lawn round the house instead
        const a = rnd(0, Math.PI * 2), r = rnd(12, 38);
        q.set(c.x + Math.cos(a) * r, gy, c.z + Math.sin(a) * r);
        sp.copy(q).project(cam);
        if (sp.z > 1 || Math.abs(sp.x) > 0.9 || sp.y < -0.9 || sp.y > 0.7) continue;
        x = sp.x;
      }
      q.y = this._site.ground(q.x, q.z);
      ray.setFromCamera(new THREE.Vector2(x + rnd(-0.2, 0.2), 1.1), cam);
      if (!ray.ray.intersectPlane(sky, tt) || tt.distanceTo(q) > 60) tt.copy(q).addScaledVector(side, rnd(-6, 6)).setY(gy + 28);
      const main = strand(tt, q, 14, 1.4), from = main[4 + Math.floor(rnd(0, 4))];
      const end = from.clone().addScaledVector(side, rnd(-1, 1) > 0 ? 6 : -6).setY(from.y - rnd(6, 10));
      strands = [[main, 0.0018], [strand(from, end, 6, 1.0), 0.001]];   // width per metre away: as thin on the screen near the eye as far off
      if (!onHouse(tt, q) && !onHouse(from, end)) { front = null; break; }
      if (!front && cam.position.distanceTo(q) < cd) front = strands;   // none clear yet: one in front of the house beats one behind it
    }
    if (front) strands = front;
    if (!strands) {                                     // no spot of the lawn in view: straight down beyond the house
      q.copy(t).addScaledVector(fwd, 25); q.y = this._site.ground(q.x, q.z); tt.copy(q).setY(q.y + 28);
      strands = [[strand(tt, q, 14, 1.4), 0.0018]];
    }
    const pos = [], idx = [], v = new THREE.Vector3(), d = new THREE.Vector3(), sd = new THREE.Vector3();
    for (const [pts, wdt] of strands) {
      const base = pos.length / 3;
      pts.forEach((p, i) => {
        d.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
        sd.crossVectors(d, v.subVectors(cam.position, p)).normalize().multiplyScalar(wdt * p.distanceTo(cam.position) * (1 - 0.5 * i / pts.length));
        pos.push(p.x - sd.x, p.y - sd.y, p.z - sd.z, p.x + sd.x, p.y + sd.y, p.z + sd.z);
        if (i) { const q = base + i * 2; idx.push(q - 2, q - 1, q, q - 1, q + 1, q); }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    if (!this._bolt) {
      this._bolt = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ name: 'house3d lightning', color: 0xe8eeff, transparent: true, depthWrite: false,
                                                                    blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
      this._bolt.frustumCulled = false; this._bolt.raycast = () => {}; this._bolt.layers.set(1);
      this._scene.add(this._bolt);
    } else { this._bolt.geometry.dispose(); this._bolt.geometry = g; }
  }

  // ------------------------------------------------------------ rendering
  // How close a floor view comes on a tall (phone) card. There the view is widened to fit the ground
  // floor with its terraces and garden; a floor underground shows only the earth round it, so the house
  // filled half the width: that one is framed by its own walls (and 2.5 m), fully on a phone, half on an
  // upright tablet, not on wide cards.
  _floorFit(fk) {
    const k = THREE.MathUtils.clamp((1 - this._camera.aspect) / 0.5, 0, 1), f = this._floors[fk];
    if (!k || !f || !this._soilFor(fk)) return 1;
    const c = this._centerOf(fk), rs = (((this._twin || {}).walls || {})[fk] || []).map((w) => w.rect).filter(Boolean);
    if (!rs.length) return 1;                         // rects are plan x, y; the scene's z is -y
    const reach = Math.max(...rs.map((r) => boxOnSite(f.frame, r)).map((r) => Math.max(c.x - r[0], r[2] - c.x, c.z + r[3], -r[1] - c.z)));
    const th = Math.tan(THREE.MathUtils.degToRad(this._camera.fov) / 2) * this._camera.aspect;
    return THREE.MathUtils.lerp(1, THREE.MathUtils.clamp((reach + 2.5) / th / 34, 0.6, 1), k);
  }

  // The outside view's distance: 52 m, which on a wide card shows the house and its garden. A phone shows the
  // same width (the field of view keeps it) but is tall, so the house sat small in a lot of lawn and sky:
  // there it comes a quarter closer, half that on an upright tablet.
  _outdoorDist() {
    const k = THREE.MathUtils.clamp((1 - this._camera.aspect) / 0.5, 0, 1);
    return 52 * (1 - 0.25 * k);
  }

  // and where it looks: the plot's middle (garage and all), on a tall card half-way to the house's, which
  // the closer view would otherwise cut off at the side
  _outdoorAt() {
    const k = THREE.MathUtils.clamp((1 - this._camera.aspect) / 0.5, 0, 1), o = this._site.outdoor, h = this._site.center;
    return { x: o.x + (h.x - o.x) * 0.5 * k, z: o.z + (h.z - o.z) * 0.5 * k };
  }

  // The pixel ratio wanted (quality, resolution choice, the frame-rate watch), within a pixel budget: the
  // drawing buffer stays under about 4 megapixels at high quality and 2 at low, so a 4K desktop screen or a
  // retina tablet doesn't draw more than the eye gets. A poster (rendered rarely) may go over it.
  _setPR(pr) {
    if (pr) this._prWant = pr;
    const w = this._wrap.clientWidth, h = this._wrap.clientHeight, want = this._prWant || 1;
    const cap = this._poster || !w || !h ? want : Math.max(0.75, Math.sqrt(this._prof.pixelBudget / (w * h)));
    const p = Math.min(want, cap);
    if (Math.abs(this._renderer.getPixelRatio() - p) > 1e-3) this._renderer.setPixelRatio(p);
  }

  _resize() {
    const w = this._wrap.clientWidth, h = this._wrap.clientHeight;
    if (!w || !h) return;
    this._setPR();
    this._renderer.setSize(w, h, false);
    this._camera.aspect = w / h;
    // keep the whole house in view on narrow (phone) screens
    this._camera.fov = cameraFov(w / h);                // shared camera semantics (profiles.ts)
    if (this._game && this._game.cam === 'first') this._camera.fov = Math.max(72, this._camera.fov);   // a wide view in first person
    this._camera.updateProjectionMatrix();
    // turned (a phone or tablet rotated) or resized a lot: frame the view again for the new shape, as
    // choosing it would (the distances depend on the shape: _floorFit, _setExplode)
    const asp = this._camera.aspect;
    if (this._ready && !this._game && this._focusTo && this._fitAspect != null && Math.abs(asp - this._fitAspect) > 0.05) {
      if (this._floor === 'all') { if (this._exS != null) this._setExplode(this._exS); }
      else if (this._floor === 'outdoor') {
        const c = this._outdoorAt();
        Object.assign(this._focusTo, { x: c.x, z: c.z, dist: this._outdoorDist() });
      }
      else if (this._floors[this._vf(this._floor)]) this._focusTo.dist = this._viewDist(this._vf(this._floor));
    }
    this._fitAspect = asp;
    if (this._ao) {
      const pr = this._renderer.getPixelRatio(), W = Math.round(w * pr), H = Math.round(h * pr);
      this._ao.rt.setSize(W, H);
      this._ao.rt2.setSize(W, H);
      this._ao.gtao.setSize(Math.ceil(W / 2), Math.ceil(H / 2));   // the occlusion is soft: half its pixels are enough
    }
    this._invalidate();
  }

  // Ambient occlusion: the scene is drawn into a texture with its depth, GTAO darkens creases
  // and contact areas from that depth (so walls the cutaway hides don't cast any), and the
  // output pass tone-maps it to the screen. The modules load only when it's used.
  async _setupAO() {
    if (!this._prof.ssao || this._config.ao === false) return;
    // not on a poster unless asked for (ao: true): it forces high quality and renders at up to 2x,
    // and the extra multisampled half-float targets were too much for a wall tablet's GPU
    if (this._poster && this._config.ao !== true) return;
    try {
      this._ao = await createAO(this._scene, this._camera, this._config.ao === 'debug');
    } catch (err) {
      console.warn('house-3d-card: no ambient occlusion', err);
      this._ao = null;
    }
  }

  _draw() {
    const r = this._renderer, a = this._ao;
    // fog starts at the near side of what the camera looks at and thickens behind it, from any distance:
    // the house stays readable and the land beyond it disappears
    const fog = this._scene.fog;
    if (fog && this._wx) {
      fog.near = Math.max(0, this._camera.position.distanceTo(this._controls.target) - 12);
      fog.far = fog.near + (this._wx.haze > 0.01 ? 45 / this._wx.haze : 1e6);
    }
    // No ambient occlusion in first person: from inside a room its 0.6 m reach turns into grainy dark
    // halos round everything close to the camera, which crawl as you walk
    if (!a || (this._game && this._game.cam === 'first')) return r.render(this._scene, this._camera);
    r.setRenderTarget(a.rt);
    r.render(this._scene, this._camera);
    a.gtao.render(r, a.rt2, a.rt);
    a.out.render(r, null, a.rt2);
  }

  _dropAO() {
    const a = this._ao;
    if (!a) return;
    this._ao = null;
    a.rt.dispose(); a.rt2.dispose(); a.gtao.dispose(); a.out.dispose();
    this._renderer.setRenderTarget(null);
  }

  _invalidate() {
    if (this._raf || !this._ready || !this.isConnected || this._paused) return;
    if (this._poster && !this._posterOpen) return;              // a poster renders only when it's due
    // at most 60 frames a second, also on 120 and 144 Hz screens: a frame that comes too soon waits for the next
    const go = (t) => {
      const step = 1000 / ((this._prof && this._prof.maxFps) || 60);   // the profile's frame-rate target
      if (t < (this._nextT || 0) - 1) { this._raf = requestAnimationFrame(go); return; }
      this._nextT = t - (this._nextT || 0) > step ? t + step : this._nextT + step;
      this._raf = 0;
      this._frame(t);
    };
    this._raf = requestAnimationFrame(go);
  }

  _frame(t) {
    this._adapt(t);
    if (this._probe !== null && this._profWatch) this._probeFrame(t);
    const dt = Math.min(0.1, this._last ? (t - this._last) / 1000 : this._lastAny ? (t - this._lastAny) / 1000 : 0.016);
    this._lastAny = t;
    this._last = t;
    let moving = false, ambient = false;
    const ease = (cur, to, rate) => {
      const next = cur + (to - cur) * Math.min(1, dt * rate);
      if (Math.abs(to - next) < 0.002) return to;
      moving = true;
      return next;
    };

    for (const f of Object.values(this._floors)) {
      f.lift = ease(f.lift, f.liftTo, 5);
      if (f.slTo !== undefined) f.sl = ease(f.sl || 0, f.slTo, 5);   // the style's own exploded offset
      f.node.position.y = f.lift + (f.sl || 0);
      if (this._floor === 'all' && !this._game && this._peelH) {   // exploded view: a floor lifted away hides on its way up
        const vis = f.of === this._stack && f.lift - (f.base || 0) < 0.45 * this._peelH;
        if (f.node.visible !== vis) { f.node.visible = vis; this._shadowDirty = true; }
      }
    }
    for (const m of this._clipped || []) if (m.clippingPlanes) this._clipPlanes(m);   // façade cuts follow their floor while it moves
    if (this._focus && this._focusTo && ['x', 'y', 'z', 'dist'].some((k) => this._focus[k] !== this._focusTo[k])) {
      for (const k of ['x', 'y', 'z', 'dist']) this._focus[k] = ease(this._focus[k], this._focusTo[k], 5);
      this._placeCamera();
    }

    for (const [eid, lamp] of Object.entries(this._lamps)) {
      lamp.cur.i = ease(lamp.cur.i, lamp.to.i, 6);
      lamp.cur.c = lamp.cur.c.map((v, k) => ease(v, lamp.to.c[k], 6));
      const lit = lamp.cur.i > 0.001;
      for (const part of lamp.parts) {
        const shown = this._shows(part.floor);
        for (const light of part.lights) {
        // lights stay "visible" (an off lamp just has no intensity): changing the number of
        // visible lights makes three.js rebuild its shaders, which stutters on slow devices
          light.intensity = lit && shown ? part.each * lamp.cur.i : 0;
          light.color.setRGB(...lamp.cur.c);
        }
        if (!part.halo) continue;
        const u = part.halo.material.uniforms;
        part.halo.visible = lit;
        u.uColor.value.setRGB(...lamp.cur.c);
        u.uK.value = 0.5 * Math.min(1, lamp.cur.i * 1.5) * (0.2 + 0.8 * (1 - (this._day ?? 1)));
        u.uH.value = this._renderer.domElement.height;
      }
      for (const g of this._glow[eid] || []) {
        g.emissive.setRGB(...lamp.cur.c);
        g.emissiveIntensity = (lamp.bulbs ? 1.3 : 2.2) * Math.min(1, lamp.cur.i * 1.5);
      }
    }
    this._windowGlow();
    this._yardGlow();

    for (const d of this._doors) {
      d.cur = ease(d.cur, d.to, 4);
      if (d.kind === 'door') {
        d.node.quaternion.copy(d.baseQ).premultiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP,
          THREE.MathUtils.degToRad(d.amount * d.cur)));
      } else if (d.kind === 'lift' && d.node.userData.tilt === true) {   // (a device's old tilt: swings in under the ceiling)
        d.node.position.copy(d.baseP).add(new THREE.Vector3(0, 0.15 * d.cur, 0.3 * d.cur));
        d.node.quaternion.copy(d.baseQ).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2 * d.cur));
      } else if (d.kind === 'lift' && typeof d.node.userData.tilt === 'number') {   // up-and-over door (#537): tilts up to lie under the ceiling, toward its tilt's side
        d.node.position.copy(d.baseP).add(new THREE.Vector3(0, d.amount * d.cur, 0));
        d.node.quaternion.copy(d.baseQ).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2 * Math.sign(d.node.userData.tilt) * d.cur));
      } else if (d.kind === 'lift') {                  // a door that rises out of the opening
        d.node.position.copy(d.baseP).add(new THREE.Vector3(0, d.amount * d.cur, 0));
      } else {
        d.node.position.copy(d.baseP).add(new THREE.Vector3(d.amount * d.cur, 0, 0));
      }
    }
    for (const c of this._covers) {
      const open = ease(c.cur.open, c.to.open, 3), tilt = ease(c.cur.tilt, c.to.tilt, 3);
      if (open === c.cur.open && tilt === c.cur.tilt) continue;
      c.cur = { open, tilt };
      this._poseCover(c);
    }
    if (this._wr) this._wr.group.visible = this._wr.on && this._wr.door.cur < 0.05;
    if (this._eave) this._eave.pts.visible = this._eave.on && (this._day ?? 1) < 0.5;   // the eave lights come on at dusk   // the wreath goes while the front door is open
    for (const r of Object.values(this._rooms)) {
      r.cur = ease(r.cur, r.to, r.to > r.cur ? 5 : 1.2);   // quick to light up, slow to fade
      r.mat.opacity = 0.5 * r.cur;
      r.node.visible = r.cur > 0.003;
    }
    for (const s of this._shells || []) {               // the shells' stand-ins where their originals are (doors move)
      if (!s.group.visible) continue;
      for (const p of s.group.children) { p.userData.src.updateWorldMatrix(true, false); p.matrixWorld.copy(p.userData.src.matrixWorld); }
    }
    for (const l of this._leaks) {
      const shown = this._shows(l.mesh.userData.floorKey);
      l.mesh.visible = l.on && shown;
      if (l.mesh.visible) {
        const p = 0.5 + 0.5 * Math.sin(t / 260);
        l.mesh.scale.setScalar(0.85 + 0.3 * p);
        l.mesh.material.opacity = 0.45 + 0.4 * p;
        ambient = true;                                 // keep pulsing while a leak is active
      }
    }
    for (const d of this._devices) {
      d.on = ease(d.on, d.to, 4);
      const on = d.on;
      if (d.kind === 'screen') {
        const hue = (t / 9000) % 1;                     // slowly drifting colours, like a picture playing
        for (const m of d.glowMats) {
          m.emissive.setHSL(hue, 0.55, 0.55);
          m.emissiveIntensity = 1.6 * on;
        }
        d.light.color.setHSL(hue, 0.6, 0.6);
        d.light.intensity = 6 * on;
        if (d.to >= 1) ambient = true;
      } else if (d.kind === 'speaker') {               // rings of sound spreading out from the top
        for (const m of d.mats) { m.emissive.setRGB(0.25, 0.55, 1); m.emissiveIntensity = 0.35 * on; }
        d.waves.forEach((w, i) => {
          const ph = (t / 1600 + i / 3) % 1;
          w.visible = on > 0.02;
          w.scale.setScalar(0.12 + 0.75 * ph);
          w.material.opacity = 0.55 * (1 - ph) * on;
        });
        if (d.to || on > 0.02) ambient = true;
      } else if (d.kind === 'running') {
        d.dot.visible = on > 0.01;
        d.dot.material.opacity = on * (0.6 + 0.4 * Math.sin(t / 300));
        d.node.position.copy(d.baseP);
        if (d.to) { d.node.position.x += 0.004 * Math.sin(t / 37); ambient = true; }   // a gentle hum
        if (d.steam) {
          const N = d.steam.puffs.length, at = d.steam.top;
          d.steam.puffs.forEach((sp, i) => {
            sp.visible = on > 0.02;
            if (!sp.visible) return;
            const u = THREE.MathUtils.euclideanModulo(t / 2600 + i / N, 1), k = sp.userData.k;
            sp.position.set(at.x + 0.05 * Math.sin(t / 700 + k * 9) * u, at.y + 0.03 + 0.45 * u, at.z + 0.05 * Math.cos(t / 800 + k * 7) * u);
            const sc = 0.05 + 0.22 * u;
            sp.scale.set(sc, sc, 1);
            sp.material.opacity = 0.55 * on * Math.min(1, u * 8) * (1 - u);
          });
        }
      } else if (d.kind === 'charger') {               // green while charging, blue while only plugged in
        d.dot.visible = on > 0.01;
        d.dot.material.color.set(d.to >= 1 ? 0x5dff8a : 0x4aa8ff);
        d.dot.material.opacity = d.to >= 1 ? on * (0.6 + 0.4 * Math.sin(t / 300)) : on;
        if (d.to >= 1) ambient = true;
      } else if (d.kind === 'turntable') {             // 33 rpm while it plays, easing in and out
        d.angle = ((d.angle || 0) + dt * 3.5 * on) % (Math.PI * 2);
        d.node.quaternion.copy(d.baseQ).premultiply(new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, d.angle));
        if (d.to || on > 0.01) ambient = true;
      } else if (d.kind === 'water') {
        d.spray.visible = on > 0.02 && this._shows(d.floor);
        if (d.spray.visible) {
          const pos = d.spray.geometry.attributes.position.array, now = t / 1000;
          d.drops.forEach(([ph, side], i) => {
            const tt = ((now * 0.9 + ph) % 1) * 0.55, out = 2.2 * tt * on, up = 1.6 * tt - 4.9 * tt * tt;
            pos[i * 3] = d.origin.x + d.dir.x * out + d.dir.z * side * tt * 2;
            pos[i * 3 + 1] = Math.max(d.gy ??= this._site.ground(d.origin.x, d.origin.z), d.origin.y + up);
            pos[i * 3 + 2] = d.origin.z + d.dir.z * out + d.dir.x * side * tt * 2;
          });
          d.spray.geometry.attributes.position.needsUpdate = true;
          ambient = true;
        }
      } else if (d.kind === 'heatpump') {              // warm orange while it heats, red-pink while it makes hot water
        d.on = d.to;
        const pulse = 0.75 + 0.25 * Math.sin(t / 400);
        for (const m of d.mats) {
          if (d.to === 2) m.emissive.setRGB(1, 0.2, 0.35); else m.emissive.setRGB(1, 0.45, 0.1);
          m.emissiveIntensity = d.to ? 0.9 * pulse : 0;
        }
        if (d.to) ambient = true;
      } else if (d.kind === 'heat') {
        for (const m of d.mats) { m.emissive.setRGB(1, 0.35, 0.1); m.emissiveIntensity = 0.55 * on; }
      }
    }

    if (this._car) {
      const c = this._car;
      c.node.visible = c.home;
      if (c.cable) {                                   // the charging cable (twin.json car.cable)
        c.cable.visible = c.home && c.plugged;
        c.cableMat.emissiveIntensity = c.charging ? 0.6 + 0.6 * Math.sin(t / 250) : 0;
        if (c.charging && c.cable.visible) ambient = true;
      }
    }

    if (this._mower) {                                 // drives back and forth over its zone while it mows
      const m = this._mower, z = m.mode === 'mow' && m.zones && m.zones[m.zone];
      if (z) {
        m.s = (m.s + dt * 0.45) % z.len;
        const u = m.s / z.len, p = z.curve.getPointAt(u), q = z.curve.getPointAt(Math.min(1, u + 0.001));
        m.node.position.set(p.x, m.baseP.y, p.z);
        m.node.rotation.set(0, Math.atan2(q.x - p.x, q.z - p.z) + Math.PI, 0);
        ambient = true;
      } else if (m.node.position.distanceToSquared(m.baseP) > 1e-6) {
        m.node.position.copy(m.baseP); m.node.quaternion.copy(m.baseQ);
      }
    }
    if (this._powerFrame(dt)) ambient = true;
    if (this._alarm && this._alarm.frame(t)) ambient = true;   // the alarm's outlines blink or pulse
    if (this._game && this._gameFrame(dt, t)) moving = true;

    if (this._sunDir) {
      const target = this._controls.target;
      this._sun.target.position.copy(target);
      this._sun.position.copy(target).addScaledVector(this._keyDir || this._sunDir, 40);
      this._fill.target.position.copy(target);
      this._fill.position.set(target.x - this._sunDir.x * 40, target.y + 22, target.z - this._sunDir.z * 40);
    }
    const wxNext = this._weatherFrame(t);
    if (this._sky) this._sky.frame(this._camera, this._renderer.getPixelRatio());
    if (this._renderer.shadowMap.enabled && (this._shadowDirty || moving)) { this._renderer.shadowMap.needsUpdate = true; this._shadowDirty = false; }
    if (this._info) this._info.frame();
    if (this._cutFrame(dt)) moving = true;
    this._draw();
    if (this._ttff == null) this._ttff = Math.round(performance.now() - this._t0);   // time to first frame (#272)
    this._placeLabels();
    this._last = moving ? t : 0;
    if (this._poster) { if (this._poster.frame(moving)) this._invalidate(); return; }   // no background animation
    if (moving) this._invalidate();
    else if (ambient || wxNext) {
      // slow background animations (TV, speakers, machines, leaks) run at about 12 frames a
      // second; rain and snow a bit faster, drifting clouds alone only 4 times a second
      clearTimeout(this._ambientTimer);
      this._ambientTimer = setTimeout(() => { this._timerFrame = true; this._invalidate(); }, Math.min(ambient ? 80 : 1e9, wxNext || 1e9));
    }
  }

  // The first frames after the house shows (#272), only while the watch is on (auto, or MountOptions.profileFallback):
  // frames drawn back to back; the first WARM gaps are warm-up (shaders compile, textures upload) and not counted, the
  // average of the next PROBE is. Over the profile's budget (firstFramesVerdict) steps down one profile.
  _probeFrame(t) {
    const WARM = 3, PROBE = 10;
    const p = this._probe || (this._probe = { n: 0, t: 0, gaps: [] });
    if (p.n) p.gaps.push(t - p.t);
    p.t = t;
    if (++p.n <= WARM + PROBE) { this._invalidate(); return; }
    this._probe = null;
    const g = p.gaps.slice(WARM);
    this._firstFramesMs = Math.round((g.reduce((a, b) => a + b, 0) / g.length) * 10) / 10;
    this._probeGaps = p.gaps.map((x) => Math.round(x));
    const why = this._profWatch && firstFramesVerdict(this._prof.name, this._firstFramesMs);
    if (why) this._stepProfile(stepDown(this._prof.name), why, false);
  }

  // Switch to a lower profile: before the scene exists (caps) only the settings change; while running, the
  // costly parts are dropped as _adapt does (SSAO, then shadows, environment and pixels). Materials stay as they
  // are until the next start. Reported as a `profile` event and a console note.
  _stepProfile(name, reason, early) {
    const from = this._prof.name;
    if (name === from) return;
    this._prof = PROFILES[name];
    this._profWhy = reason;
    if (early) this._low = name === 'draft';
    else {
      const r = this._renderer, p = this._prof;
      if (!p.ssao) this._dropAO();
      if (p.shadows === 'off' && r.shadowMap.enabled) {
        r.shadowMap.enabled = false;
        this._sun.castShadow = false;
        this._scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
      } else if (p.shadowMapSize && this._sun.shadow.mapSize.x !== p.shadowMapSize) {
        this._sun.shadow.mapSize.set(p.shadowMapSize, p.shadowMapSize);
        if (this._sun.shadow.map) { this._sun.shadow.map.dispose(); this._sun.shadow.map = null; }
        this._shadowDirty = true;
      }
      if (!p.environment && this._scene.environment) { this._scene.environment = null; if (this._envRT) { this._envRT.dispose(); this._envRT = null; } }
      if (!this._res && !this._poster) this._setPR(pixelRatioFor(p, window.devicePixelRatio || 1, 0, 0));
      if (this._auto && name === 'draft') try { localStorage.setItem(QUALITY_KEY, 'low'); } catch (e) { /* no storage */ }
      this._resize();
    }
    console.info(`house viewer: rendering profile ${from} -> ${name}: ${reason}`);
    this._emit('profile', this.profileInfo());
  }

  /** The rendering profile in use (#272): name, what was asked for, why it differs, and the first frames' timings. */
  profileInfo() {
    return { profile: this._prof ? this._prof.name : this._profReq || 'studio', requested: this._profReq || 'studio', reason: this._profWhy || null,
      firstFrameMs: this._ttff ?? null, firstFramesMs: this._firstFramesMs ?? null };
  }

  // With quality: auto, watch the frame rate while the view moves (dragging, fades): if it
  // stays under about 20 frames a second, lower the resolution step by step, then drop the
  // shadows and remember the device as slow (it starts in low quality next time).
  _adapt(t) {
    if (!this._auto) return;
    const gap = this._lastFrameT ? t - this._lastFrameT : 0;
    const paced = this._timerFrame || this._prevTimer;   // slow on purpose (background animations)
    this._prevTimer = this._timerFrame;
    this._timerFrame = false;
    this._lastFrameT = t;
    if (!gap || gap > 250 || paced) return;           // not a run of frames
    this._frameMs = this._frameMs ? this._frameMs * 0.9 + gap * 0.1 : gap;
    this._frameN = (this._frameN || 0) + 1;
    if (this._frameN < 30 || this._frameMs < 50) return;
    this._frameN = 0;
    this._frameMs = 0;
    const r = this._renderer, pr = r.getPixelRatio();
    if (this._ao) {
      this._dropAO();
    } else if (pr > 1.01 && !this._res) {             // a resolution the viewer picked stays
      this._setPR(Math.max(1, pr * 0.75));
    } else if (r.shadowMap.enabled) {
      r.shadowMap.enabled = false;
      this._sun.castShadow = false;
      this._scene.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
      try { localStorage.setItem(QUALITY_KEY, 'low'); } catch (e) { /* no storage */ }
    } else if (pr > 0.76 && !this._res) {
      this._setPR(0.75);                              // last resort on a very slow screen
    } else return;
    this._resize();
  }

  _placeLabels() {
    const w = this._wrap.clientWidth, h = this._wrap.clientHeight, v = new THREE.Vector3();
    const fp = !!this._game && this._game.cam === 'first';       // no floating labels in first person (they would show through walls)
    const temps = this._showTemps && !this._powerOn && !fp;
    for (const r of Object.values(this._rooms || {})) {
      if (!r.temp) continue;
      r.temp.node.visible = temps && Number.isFinite(r.temp.v) && this._shows(r.def.floor) && this._floor !== 'outdoor' &&
                            (!this._info || !this._info.iso || this._info.isoContains(b2t(r.def.center)));
    }
    if (this._tLegend) this._tLegend.style.display = temps && this._tLegendHtml ? 'block' : 'none';
    for (const lab of this._labels) {
      const f = this._floors[lab.floor];
      // one floor at a time: in "Hela huset" the floors overlap on screen and the labels would collide
      const shown = !fp && this._showTemps && !this._powerOn && lab.text && this._floor === lab.floor &&    // not outside: the roof is on
                    (!this._info || this._info.isoContains(lab.pos));                                   // room mode: only that room's
      if (!shown) { lab.el.style.display = 'none'; continue; }
      v.copy(lab.pos);
      f.node.localToWorld(v).project(this._camera);
      lab.el.style.display = v.z < 1 ? '' : 'none';
      lab.el.style.left = ((v.x + 1) / 2 * w).toFixed(1) + 'px';
      lab.el.style.top = ((1 - v.y) / 2 * h).toFixed(1) + 'px';
    }
    if (this._attn) this._attn.place(fp);
    const shownTags = [];
    for (const tg of this._tags) {
      // power labels show in any view (with the overlay); the others only on their own floor
      const shown = !fp && tg.show && (!tg.bat || this._showBat) && (!tg.avail || this._showAvail) && (tg.any ? this._powerOn && this._shows(tg.floor) : tg.view ? !this._powerOn && this._shows(tg.floor) : !this._powerOn && this._floor === tg.floor) &&
                    (!this._info || this._info.isoContains(tg.pos));
      if (!shown) { tg.el.style.display = 'none'; continue; }
      v.copy(tg.pos);
      this._floors[tg.floor].node.localToWorld(v).project(this._camera);
      tg.el.style.display = v.z < 1 ? '' : 'none';
      tg.x = (v.x + 1) / 2 * w;
      tg.y = (1 - v.y) / 2 * h;
      tg.el.style.left = tg.x.toFixed(1) + 'px';
      tg.el.style.top = tg.y.toFixed(1) + 'px';
      if (v.z < 1) shownTags.push(tg);
    }
    // Sizes are read after all are placed and kept until the text changes. A tag whose spot is on the
    // screen in part, running over its edge (the car on a phone), is pulled in whole.
    for (const tg of shownTags) {
      if (!tg.w) { tg.w = tg.el.offsetWidth; tg.h = tg.el.offsetHeight; }   // only when the text changed
      if (tg.x + tg.w / 2 > 0 && tg.x - tg.w / 2 < w && tg.w < w - 12) {
        const x = Math.min(w - 6 - tg.w / 2, Math.max(6 + tg.w / 2, tg.x));
        if (x !== tg.x) { tg.x = x; tg.el.style.left = x.toFixed(1) + 'px'; }
      }
    }
    // two tags on one spot (the kettle and the dishwasher in one kitchen): the lower one steps down
    // below the other
    if (shownTags.length > 1) {
      shownTags.sort((a, b) => a.y - b.y);
      const put = [];
      for (const tg of shownTags) {
        let y = tg.y;
        for (let n = 0; n < 6; n++) {
          const hit = put.find((o) => Math.abs(o.x - tg.x) < (o.w + tg.w) / 2 + 2 && y > o.y - o.h - 2 && y - tg.h < o.y + 2);
          if (!hit) break;
          y = hit.y + tg.h + 3;
        }
        if (y !== tg.y) tg.el.style.top = y.toFixed(1) + 'px';
        put.push({ x: tg.x, y, w: tg.w, h: tg.h });
        tg.fy = y;
      }
    } else for (const tg of shownTags) tg.fy = tg.y;
    // a tag under an open legend (the power list, the temperature scales) moves out to its right
    for (const L of [this._legend, this._tLegend, this._attn && this._attn.el]) {
      if (!L || L.style.display !== 'block' || !shownTags.length) continue;
      const x0 = L.offsetLeft, x1 = x0 + L.offsetWidth, y0 = L.offsetTop, y1 = y0 + L.offsetHeight;
      for (const tg of shownTags) {
        if (tg.x - tg.w / 2 < x1 + 4 && tg.x + tg.w / 2 > x0 && tg.fy - tg.h < y1 && tg.fy > y0) {
          tg.x = x1 + 6 + tg.w / 2;
          tg.el.style.left = tg.x.toFixed(1) + 'px';
        }
      }
    }
    if (this._editor) this._editor.place(w, h);
    if (this._devs) this._devs.place(w, h, v, fp);
    if (this._compassEl) {                              // the compass: the camera's heading (from its turn, which is up to date
      // before the frame is drawn, unlike its matrices), clockwise from north (-z); north on screen is that much anticlockwise
      const f = v.set(0, 0, -1).applyQuaternion(this._camera.quaternion);
      const deg = Math.hypot(f.x, f.z) < 1e-4 ? (this._compassDeg ?? 0) : -THREE.MathUtils.radToDeg(Math.atan2(f.x, -f.z)) - this._site.north;
      if (this._compassDeg == null || Math.abs(deg - this._compassDeg) > 0.5) {
        this._compassDeg = deg;
        this._compassEl.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
    }
    const c = this._car;
    if (c) {
      let shown = !fp && c.text && c.home && (this._floor === 'outdoor' || this._floor === this._base);
      if (shown) {
        v.copy(c.labelPos);
        this._floors[c.floor].node.localToWorld(v);
        if (this._floor === 'outdoor') shown = !this._carHidden(c, v);
      }
      c.el.style.display = shown ? '' : 'none';
      if (shown) {
        v.project(this._camera);
        let x = (v.x + 1) / 2 * w;
        if (c.wText !== c.text) { c.wText = c.text; c.w = c.el.offsetWidth; }   // its width, read when the text changes
        if (x + c.w / 2 > 0 && x - c.w / 2 < w && c.w < w - 12) x = Math.min(w - 6 - c.w / 2, Math.max(6 + c.w / 2, x));   // whole on the screen
        c.el.style.left = x.toFixed(1) + 'px';
        c.el.style.top = ((1 - v.y) / 2 * h).toFixed(1) + 'px';
      }
    }
  }

  // Whether the house (or a tree, the garage) stands between the camera and the car's tag in the outside
  // view, where it floated over the roof when the car was parked behind the house. Looked at again when the
  // camera has moved, at most every 150 ms (one more frame is asked for, so it is right once the camera
  // stops); glass doesn't hide it. Many meshes don't take taps, so each one's own raycast is used.
  _carHidden(c, at) {
    // (by its position and turn, which the controls set: its matrixWorld is only brought up to date when it draws)
    const cam = this._camera, key = [...cam.position.toArray(), ...cam.quaternion.toArray()].map((e) => e.toFixed(3)).join();
    if (key === c.occKey) return c.occ;
    const now = performance.now(), wait = 150 - (now - (c.occAt || 0));
    if (wait > 0) {
      if (!c.occTimer) c.occTimer = setTimeout(() => { c.occTimer = null; this._invalidate(); }, wait + 5);
      return c.occ;
    }
    c.occKey = key; c.occAt = now;
    const from = cam.position, d = at.distanceTo(from), ray = this._occRay || (this._occRay = new THREE.Raycaster());
    ray.set(from, at.clone().sub(from).normalize());
    ray.far = d - 0.3;
    const hits = [], seen = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const test = (o) => {
      if (!o.isMesh || !seen(o)) return;
      for (let p = o; p; p = p.parent) if (p === c.node) return;
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      if (m && m.transparent && m.opacity < 0.9) return;
      THREE.Mesh.prototype.raycast.call(o, ray, hits);
    };
    this._model.traverse(test);
    // and the floors' shells: outside, the storeys above the base floor are drawn by these stand-ins
    // (outside the model), so a car behind a two-storey house showed its tag on the upper façade
    for (const sh of this._shells || []) if (sh.group.visible) sh.group.traverse(test);
    c.occ = hits.some((h) => h.distance < d - 0.3);
    return c.occ;
  }

  // ------------------------------------------------------------ keyboard
  // Arrow keys (or WASD) move over the ground in the direction you look; Shift + arrows (or Q/E)
  // turn and tilt; + and - zoom. The view takes the keys once it has been clicked or tabbed to.
  _bindKeys() {
    const el = this._renderer.domElement;
    el.tabIndex = 0;
    el.title = tr('Arrow keys: move · Shift + arrows: turn · + / −: zoom');
    el.addEventListener('pointerdown', () => el.focus({ preventScroll: true }));
    const KEYS = { ArrowUp: 'f', KeyW: 'f', ArrowDown: 'b', KeyS: 'b', ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
                   KeyQ: 'tl', KeyE: 'tr', Equal: 'in', NumpadAdd: 'in', Minus: 'out', NumpadSubtract: 'out', Slash: 'out',
                   PageUp: 'up', PageDown: 'down' };
    const held = new Map();
    let last = 0, raf = 0;
    const sph = new THREE.Spherical(), off = new THREE.Vector3(), fwd = new THREE.Vector3(), side = new THREE.Vector3();
    const tick = (t) => {
      raf = 0;
      if (!held.size) return;
      const dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016);
      last = t;
      const c = this._controls, cam = this._camera, tgt = c.target;
      off.copy(cam.position).sub(tgt);
      sph.setFromVector3(off);
      const has = (k) => [...held.values()].includes(k);
      const shift = [...held.keys()].some((k) => k.startsWith('shift:'));
      let mx = 0, mz = 0, turn = 0, tilt = 0, zoom = 0;
      if (has('f')) shift ? tilt -= 1 : mz += 1;
      if (has('b')) shift ? tilt += 1 : mz -= 1;
      if (has('l')) shift ? turn -= 1 : mx -= 1;
      if (has('r')) shift ? turn += 1 : mx += 1;
      if (has('tl')) turn -= 1;
      if (has('tr')) turn += 1;
      if (has('up')) tilt -= 1;
      if (has('down')) tilt += 1;
      if (has('in')) zoom -= 1;
      if (has('out')) zoom += 1;
      if (mx || mz) {                                   // slide over the ground, faster when far out
        fwd.set(-off.x, 0, -off.z).normalize();
        side.set(-fwd.z, 0, fwd.x);
        const v = Math.max(1.5, sph.radius * 0.5) * dt;
        const d = fwd.multiplyScalar(mz * v).addScaledVector(side, mx * v);
        tgt.add(d);
        cam.position.add(d);
      }
      if (turn || tilt || zoom) {
        sph.theta -= turn * 1.4 * dt;
        sph.phi = THREE.MathUtils.clamp(sph.phi + tilt * 0.9 * dt, c.minPolarAngle, c.maxPolarAngle);
        sph.radius = THREE.MathUtils.clamp(sph.radius * Math.exp(zoom * 1.3 * dt), c.minDistance, c.maxDistance);
        off.setFromSpherical(sph);
        cam.position.copy(tgt).add(off);
      }
      cam.lookAt(tgt);
      c.update();
      raf = requestAnimationFrame(tick);
    };
    el.addEventListener('keydown', (ev) => {
      if (this._game) { if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && this._gameKey(ev, true)) { ev.preventDefault(); ev.stopPropagation(); } return; }
      if ((ev.code === 'PageUp' || ev.code === 'PageDown') && this._stepExplode(ev.code === 'PageUp' ? 1 : -1)) {
        ev.preventDefault(); ev.stopPropagation(); return;
      }
      const k = KEYS[ev.code];
      if (!k || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      ev.preventDefault();                              // no page scrolling, and no dashboard shortcuts
      ev.stopPropagation();
      held.set((ev.shiftKey ? 'shift:' : '') + ev.code, k);
      if (!raf) { last = 0; raf = requestAnimationFrame(tick); }
    });
    const up = (ev) => {
      for (const key of [...held.keys()]) if (key.endsWith(':' + ev.code) || key === ev.code) held.delete(key);
      if (ev.key === 'Shift') for (const key of [...held.keys()]) if (key.startsWith('shift:')) held.delete(key);
    };
    el.addEventListener('keyup', (ev) => { if (this._game) this._gameKey(ev, false); if (KEYS[ev.code] || ev.key === 'Shift') { ev.stopPropagation(); up(ev); } });
    el.addEventListener('blur', () => { held.clear(); if (this._game) this._game.keys.clear(); });
    el.addEventListener('wheel', () => { if (this._game) this._game.zoomTo = 0; }, { passive: true });
    // first person: drag to look around (the view moves with the finger)
    let look = null;
    el.addEventListener('pointerdown', (ev) => { if (this._game && this._game.cam === 'first') look = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; });
    el.addEventListener('pointermove', (ev) => {
      const g = this._game;
      if (!look || look.id !== ev.pointerId || !g || g.cam !== 'first') return;
      g.face += (ev.clientX - look.x) * 0.005;
      g.pitch = THREE.MathUtils.clamp(g.pitch + (ev.clientY - look.y) * 0.004, -1.1, 1.1);
      look.x = ev.clientX; look.y = ev.clientY;
      this._invalidate();
    });
    for (const n of ['pointerup', 'pointercancel']) el.addEventListener(n, () => { look = null; });
  }

  // ---------------------------------------------------------------- game
  // Game mode ("Spelläge"): a small figure walks around the house and garden. The walkable map
  // is worked out from the model itself, per floor: a 10 cm grid with the height of the floor
  // (or deck, step, ground) in each cell, and whether something stands in the way there.
  _buildNav(key) {
    this._nav = this._nav || {};
    if (this._nav[key]) return this._nav[key];
    const f = this._floors[key], C = 0.1, TOL = 0.071;
    f.node.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(f.node.matrixWorld).invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    const tris = [];
    // the stairs up from the floor below end on this floor, so they are walked on here too (#586)
    const below = Object.keys(this._floors).filter((k) => this._floors[k].of === f.of && this._floors[k].z < f.z - 1)
      .sort((a, b) => this._floors[b].z - this._floors[a].z)[0];
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const src of this._navSrc) {
      const up = src.floor === below && src.stairs;
      if (src.floor !== key && !up) continue;
      const own = up ? new THREE.Matrix4().copy(this._floors[below].node.matrixWorld).invert() : inv;
      const pos = src.mesh.geometry.attributes.position, idx = src.mesh.geometry.index, n = idx ? idx.count : pos.count;
      const a = new Float32Array(n * 3);
      m.multiplyMatrices(own, src.mesh.matrixWorld);
      for (let i = 0; i < n; i++) {
        v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(m);
        a[i * 3] = v.x; a[i * 3 + 1] = v.y; a[i * 3 + 2] = v.z;
        if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.z < z0) z0 = v.z; if (v.z > z1) z1 = v.z;
      }
      tris.push({ a, stairs: src.stairs, wall: src.wall, cap: src.above ? Infinity : src.stairs ? f.z + 1.3 : f.z + 0.12 });
    }
    const P = this._site.plot;
    x0 = Math.max(x0, P.x0); x1 = Math.min(x1, P.x1); z0 = Math.max(z0, P.z0); z1 = Math.min(z1, P.z1);
    const w = Math.ceil((x1 - x0) / C), h = Math.ceil((z1 - z0) / C), cap = f.z + 0.12;
    const H = new Float32Array(w * h).fill(-1e9), hit = new Uint8Array(w * h);
    // every cell a triangle covers (seen from above), with the triangle's height there
    const each = (a, o, fn) => {
      const ax = a[o], ay = a[o + 1], az = a[o + 2], bx = a[o + 3], by = a[o + 4], bz = a[o + 5], cx = a[o + 6], cy = a[o + 7], cz = a[o + 8];
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - TOL - x0) / C)), i1 = Math.min(w - 1, Math.floor((Math.max(ax, bx, cx) + TOL - x0) / C));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - TOL - z0) / C)), j1 = Math.min(h - 1, Math.floor((Math.max(az, bz, cz) + TOL - z0) / C));
      if (i1 < i0 || j1 < j0) return;
      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const up = ny > 0.5 * Math.hypot(nx, ny, nz) && ny > 1e-9;         // a surface to stand on
      const lo = Math.min(ay, by, cy), hi = Math.max(ay, by, cy);
      const seg = (px, pz, ux, uz, wx, wz) => {            // squared distance from a point to a segment
        const dx = wx - ux, dz = wz - uz, l = dx * dx + dz * dz, t = l ? Math.max(0, Math.min(1, ((px - ux) * dx + (pz - uz) * dz) / l)) : 0;
        return (px - ux - t * dx) ** 2 + (pz - uz - t * dz) ** 2;
      };
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const px = x0 + (i + 0.5) * C, pz = z0 + (j + 0.5) * C;
        const d1 = (bx - ax) * (pz - az) - (bz - az) * (px - ax), d2 = (cx - bx) * (pz - bz) - (cz - bz) * (px - bx), d3 = (ax - cx) * (pz - cz) - (az - cz) * (px - cx);
        const inside = (d1 >= 0 && d2 >= 0 && d3 >= 0) || (d1 <= 0 && d2 <= 0 && d3 <= 0);
        if (!inside && Math.min(seg(px, pz, ax, az, bx, bz), seg(px, pz, bx, bz, cx, cz), seg(px, pz, cx, cz, ax, az)) > TOL * TOL) continue;
        if (up) { const y = Math.max(lo, Math.min(hi, ay - (nx * (px - ax) + nz * (pz - az)) / ny)); fn(j * w + i, y, y, true); }
        else fn(j * w + i, lo, hi, false);
      }
    };
    // Stairs win over whatever floor or ground lies above or below them (they pass through it)
    const onStairs = new Uint8Array(w * h);
    for (const { a, cap: c, stairs } of tris) if (stairs) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => { if (up && lo <= c && lo > H[k]) { H[k] = lo; onStairs[k] = 1; } });
    for (const { a, cap: c, stairs } of tris) if (!stairs) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => { if (up && !onStairs[k] && lo <= c && lo > H[k]) H[k] = lo; });
    const solid = new Uint8Array(w * h);                  // where a wall stands, floor under it or not (#586)
    for (const { a, wall } of tris) if (wall) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo) => { if (lo < f.z + 1.0) solid[k] = 1; });
    for (const { a, stairs } of tris) for (let o = 0; o < a.length; o += 9) each(a, o, (k, lo, hi, up) => {
      if (up && !stairs && onStairs[k]) return;
      if (hi > H[k] + 0.3 && lo < H[k] + 1.0) hit[k] = 1;
    });
    // keep the figure's body (radius 0.2 m) clear of everything
    const block = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (H[k] < -1e8) { block[k] = 1; continue; }
      if (!hit[k]) continue;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
        const ii = i + di, jj = j + dj;
        if (di * di + dj * dj <= 5 && ii >= 0 && jj >= 0 && ii < w && jj < h) block[jj * w + ii] = 1;
      }
    }
    return (this._nav[key] = { x0, z0, w, h, C, H, block, solid, cap, inv });
  }

  // The height to stand at in (x, z), or null where the figure can't go from height `from`
  _navAt(nav, x, z, from, step = 0.3) {
    const i = Math.floor((x - nav.x0) / nav.C), j = Math.floor((z - nav.z0) / nav.C);
    if (i < 0 || j < 0 || i >= nav.w || j >= nav.h) return null;
    const k = j * nav.w + i;
    if (nav.block[k]) return null;
    // the snowman, built after the map: a round obstacle on the ground where it stands
    const sm = this._snowmanNode;
    if (sm && sm.visible) {
      if (nav.smAt !== sm) { nav.smAt = sm; nav.sm = sm.position.clone().applyMatrix4(nav.inv); }
      if (Math.hypot(x - nav.sm.x, z - nav.sm.z) < 0.55 && Math.abs(nav.H[k] - nav.sm.y) < 0.5) return null;
    }
    return from != null && Math.abs(nav.H[k] - from) > step ? null : nav.H[k];
  }

  // The free cell nearest to a point (three.js x/z) at about the floor's own level
  _navSpawn(nav, x, z, level) {
    for (let r = 0; r < 60; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
      if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
      const px = x + di * nav.C, pz = z + dj * nav.C, y = this._navAt(nav, px, pz, level);
      if (y != null) return { x: px, z: pz, y };
    }
    return { x, z, y: level };
  }

  _navDebug(key) {                                     // preview: the walkable map as an overlay
    const nav = this._buildNav(key), data = new Uint8Array(nav.w * nav.h * 4);
    // green: reachable on foot from the floor's starting point; yellow: free but cut off; red: blocked
    const room = this._hallOn(key);
    const c = room ? b2t(room.center) : this._site.center, s = this._navSpawn(nav, c.x, c.z, this._floors[key].z);
    const seen = new Uint8Array(nav.w * nav.h), start = Math.floor((s.z - nav.z0) / nav.C) * nav.w + Math.floor((s.x - nav.x0) / nav.C), queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const k = queue.pop(), i = k % nav.w;
      for (const n of [k - 1, k + 1, k - nav.w, k + nav.w]) {
        if (n < 0 || n >= seen.length || seen[n] || nav.block[n] || Math.abs((n % nav.w) - i) > 1 || Math.abs(nav.H[n] - nav.H[k]) > 0.3) continue;
        seen[n] = 1; queue.push(n);
      }
    }
    for (let k = 0; k < nav.w * nav.h; k++) data.set(nav.block[k] ? [255, 40, 40, 150] : seen[k] ? [40, 255, 90, 110] : [255, 230, 40, 170], k * 4);
    const tex = new THREE.DataTexture(data, nav.w, nav.h);
    tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
    const g = new THREE.BufferGeometry(), y = nav.cap + 0.05, X1 = nav.x0 + nav.w * nav.C, Z1 = nav.z0 + nav.h * nav.C;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([nav.x0, y, nav.z0, X1, y, nav.z0, X1, y, Z1, nav.x0, y, Z1]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, side: THREE.DoubleSide }));
    mesh.renderOrder = 9;
    this._floors[key].node.add(mesh);
    this._invalidate();
  }

  _makeFigure(shirt, ghost) {
    const M = (c) => this._low ? new THREE.MeshLambertMaterial({ color: c }) : new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 });
    const g = new THREE.Group(), part = (geo, mat, x, y, z) => { const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
    const skin = M(0xf1c7a1), dark = M(0x2b2d33);
    part(new THREE.CapsuleGeometry(0.17, 0.3, 6, 16), M(shirt), 0, 0.47, 0);
    part(new THREE.SphereGeometry(0.2, 20, 14), skin, 0, 0.95, 0);
    part(new THREE.SphereGeometry(0.21, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), M(0x5a3b24), 0, 0.97, -0.02).rotation.x = -0.25;   // hair
    for (const s of [-1, 1]) part(new THREE.SphereGeometry(0.028, 8, 6), dark, 0.075 * s, 0.97, 0.185);                            // eyes
    g.userData.feet = [-1, 1].map((s) => { const o = part(new THREE.SphereGeometry(0.085, 12, 8), dark, 0.09 * s, 0.07, 0.03); o.scale.set(1, 0.7, 1.5); return o; });
    g.userData.arms = [-1, 1].map((s) => part(new THREE.SphereGeometry(0.065, 10, 8), skin, 0.2 * s, 0.5, 0));
    const blob = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }));
    blob.position.y = 0.015; blob.renderOrder = 2;
    if (ghost) {                                        // the figure you steer shows faintly through whatever hides it
      const see = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.24, depthTest: false, depthWrite: false });
      for (const o of [...g.children]) {
        const c = new THREE.Mesh(o.geometry, see);
        c.renderOrder = 8;
        o.add(c);
      }
    }
    g.add(blob);
    return g;
  }

  _setGame(on, keepView) {
    on = !!on;
    if (on === !!this._game || !this._ready) return;
    this._gameBtn.classList.toggle('on', on);
    this._gameEl.classList.toggle('open', on);
    this._wrap.classList.toggle('gaming', on);        // the game bar takes the bottom edge: people and weather step aside
    if (on) this._xrail.classList.remove('on');
    this._controls.enablePan = !on;
    if (!on) {
      this._scene.remove(this._game.fig);
      this._game = null;                                 // first: the walls and the view's width go back to normal (#586)
      this._actEl.style.display = 'none';
      this._actRing.visible = false;
      for (const n of this._npcs) n.fig.visible = false;
      this._controls.enabled = true;
      this._gameWalls();
      this._wrap.classList.remove('touch', 'fp');
      this._resize();
      if (!keepView) this._setFloor(this._floor);       // back to the usual view of this floor
      this._shadowDirty = true;
      return this._invalidate();
    }
    if (this._sim) this._setSim(false);
    const fig = this._fig || (this._fig = this._makeFigure(0xd9534a, true));
    this._scene.add(fig);
    this._game = { fig, keys: new Set(), floor: null, pos: new THREE.Vector3(), y: 0, face: Math.PI, step: 0, zoomTo: 16, cam: 'follow' };
    if (matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 || this._config.touch) this._wrap.classList.add('touch');
    this._focusTo = { ...this._focus };                 // stop any camera glide in progress
    if (!this._acts) {                                  // what the figure can use: lamps (by their light points) and tagged objects
      this._acts = [];
      for (const [e, l] of Object.entries(this._lamps).flatMap(([id, lamp]) => lamp.parts.map((p) => [id, p]))) {
        const pts = l.def.points.map(b2t), box = new THREE.Box3().setFromPoints(pts);
        this._acts.push({ entity: e, floor: l.floor, box, reach: 1.3, lamp: true });
      }
      for (const [e, b] of Object.entries(this._boxes)) if (!this._lamps[e] && !this._doors.some((d) => d.entity === e && d.kind === 'door')) this._acts.push({ entity: e, floor: b.floor, box: b.box, reach: 0.75 });
      for (const d of this._doors) if (d.kind === 'door' && d.floor) this._acts.push(this._doorAct(d));   // doors open and close
      // The family: whoever is home stands in a room (Home Assistant doesn't know where indoors,
      // so the spots are made up). The person logged in is the figure you steer.
      this._npcs = [];
      // the base floor's biggest rooms (the living room, the kitchen ...), one person in each
      const base = this._base;
      const area = (k) => (((this._twin.elements || []).find((el) => el.id === 'floor:' + base + ':' + k) || {}).size || {}).area || 0;
      const spots = Object.entries(this._rooms).filter(([, r]) => r.def && r.def.floor === base).map(([k]) => k).sort((a, b) => area(b) - area(a));
      const shirts = [0x3f7fd9, 0x3fa66b, 0xb565c9, 0xe0a030];
      const me = this._hass && this._hass.user && this._hass.user.id;
      this._persons().forEach((e, i) => {
        const st = this._hass && this._hass.states[e], room = spots.length && this._rooms[spots[i % spots.length]];
        if ((st && me && st.attributes.user_id === me) || !room || !room.def || !this._floors[room.def.floor]) return;
        const c = b2t(room.def.center), nav = this._buildNav(room.def.floor), sp = this._navSpawn(nav, c.x + 0.6, c.z + 0.5, this._floors[room.def.floor].z);
        const nf = this._makeFigure(shirts[i % shirts.length]);
        nf.position.set(sp.x, sp.y, sp.z);
        nf.rotation.y = i * 2.1 + 0.6;
        nf.visible = false;
        this._floors[room.def.floor].node.add(nf);
        nf.traverse((m) => { if (m.isMesh) { m.userData.entity_id = e; m.userData.floorKey = room.def.floor; } });
        this._npcs.push({ entity: e, fig: nf, floor: room.def.floor });
        this._acts.push({ entity: e, floor: room.def.floor, reach: 0.9, person: true,
                          box: new THREE.Box3(new THREE.Vector3(sp.x - 0.2, sp.y, sp.z - 0.2), new THREE.Vector3(sp.x + 0.2, sp.y + 1.15, sp.z + 0.2)) });
      });
      this._aimEl = this._wrap.querySelector('.aim');
      this._actEl = document.createElement('div');
      this._actEl.className = 'label act';
      this._labelLayer.appendChild(this._actEl);
      this._actRing = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
      this._actRing.renderOrder = 5;
      this._actRing.visible = false;
      this._scene.add(this._actRing);
    }
    const key = this._floors[this._vf(this._floor)] ? this._floor : this._base;
    if (key !== this._floor) this._setFloor(key); else this._gameFloor(this._vf(key));
    this._renderer.domElement.focus({ preventScroll: true });
    this._invalidate();
  }

  // Put the figure on a floor: by the front door on the ground floor, in the hall on the others
  _gameFloor(key, at) {
    const g = this._game;
    if (g.floor === key && !at) return;
    const nav = this._buildNav(key), f = this._floors[key];
    const room = this._hallOn(key);
    const c = at || (room ? b2t(room.center) : new THREE.Vector3(this._site.center.x, 0, this._site.center.z));
    const s = this._navSpawn(nav, c.x, c.z, at ? null : f.z);
    g.floor = key;
    g.pos.set(s.x, 0, s.z);
    g.y = s.y;
    // face the longest free way (not a wall half a metre off): unless it came up the stairs, when it keeps its heading
    if (!at) {
      const fp = this._site.footprint;
      let best = -1;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
        let d = 0.1, y = s.y;
        for (; d < 7; d += 0.1) {
          const x = s.x + dx * d, z = s.z + dz * d, ny = this._navAt(nav, x, z, y);
          if (ny == null || x < fp.x0 || x > fp.x1 || z < fp.z0 || z > fp.z1) break;   // indoors: not out through the front door
          y = ny;
        }
        if (d > best + 0.05) { best = d; g.face = a; }
      }
    }
    g.snap = true;
  }

  _gameKey(ev, down) {
    const g = this._game;
    const dir = { ArrowUp: 'au', KeyW: 'f', ArrowDown: 'ad', KeyS: 'b', ArrowLeft: 'al', KeyA: 'l', ArrowRight: 'ar', KeyD: 'r' }[ev.code];
    if (dir) {
      const k = ev.shiftKey && (dir === 'al' || dir === 'ar') ? 't' + dir[1] : dir;   // Shift + left/right turns the camera
      if (down) g.keys.add(k); else { g.keys.delete(dir); if (dir[0] === 'a') g.keys.delete('t' + dir[1]); }
      this._invalidate();
      return true;
    }
    if (ev.key === 'Shift' && !down) { for (const k of ['tl', 'tr']) g.keys.delete(k); return false; }
    if (down && ev.code === 'Escape') { this._setGame(false); return true; }
    if (ev.code === 'KeyC') { if (down && !ev.repeat) this._gameCam(); return true; }
    if (['KeyE', 'Space', 'Enter'].includes(ev.code)) {
      if (down && !ev.repeat) this._gameUse();
      return true;
    }
    return false;
  }

  _gameFrame(dt, t) {
    const g = this._game, nav = this._buildNav(g.floor), f = this._floors[g.floor], cam = this._camera, tgt = this._controls.target;
    let busy = false;
    const first = g.cam === 'first';
    const off = cam.position.clone().sub(tgt);
    const K = g.keys, S = g.stick || { x: 0, y: 0 }, key = (k) => (K.has(k) ? 1 : 0);
    // WASD walk and step sideways. The arrows do the same from above; in first person they look
    // around instead (left/right turn, up/down tilt), and the joystick's sideways turns.
    // With arrowsWalk (walk.ts, #586) up and down walk in first person too.
    const tilts = first && !g.arrowsWalk, mz = key('f') - key('b') - S.y + (tilts ? 0 : key('au') - key('ad')), mx = key('r') - key('l') + (first ? 0 : key('ar') - key('al') + S.x);
    const tilt = tilts ? key('au') - key('ad') : 0;
    if (tilt) { g.pitch = THREE.MathUtils.clamp(g.pitch + tilt * 1.2 * dt, -1.1, 1.1); busy = true; }
    const turn = key('tr') - key('tl') + (first ? key('ar') - key('al') + 0.8 * S.x : 0);
    if (first && turn) { g.face -= turn * 2.2 * dt; busy = true; }
    if (mx || mz) {                                     // walk, relative to where the camera looks
      const fx = first ? Math.sin(g.face) : -off.x, fz = first ? Math.cos(g.face) : -off.z, fl = Math.hypot(fx, fz) || 1, l = Math.hypot(mx, mz);
      const dx = ((fx / fl) * mz - (fz / fl) * mx) / l, dz = ((fz / fl) * mz + (fx / fl) * mx) / l;
      this._gameMove(dx, dz, 2.6 * dt * Math.min(1, l));
      if (!first) {
        let da = Math.atan2(dx, dz) - g.face;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        g.face += da * Math.min(1, dt * 12);
      }
      g.step += dt * 11;
      busy = true;
      this._shadowDirty = true;
    } else if (g.step) { g.step = 0; this._shadowDirty = true; }
    // the figure: on its floor, bobbing and swinging feet and arms while it walks
    const fig = g.fig, wantY = g.y + f.lift;
    g.figY = g.snap || g.figY == null ? wantY : g.figY + (wantY - g.figY) * Math.min(1, dt * 14);
    if (Math.abs(wantY - g.figY) > 0.003) busy = true;
    fig.visible = !first && this._shows(g.floor);
    fig.position.set(g.pos.x, g.figY + Math.abs(Math.sin(g.step)) * 0.035, g.pos.z);
    fig.rotation.y = g.face;
    const sw = Math.sin(g.step);
    fig.userData.feet.forEach((o, i) => { o.position.z = 0.03 + (i ? -1 : 1) * sw * 0.11; o.position.y = 0.07 + Math.max(0, (i ? -1 : 1) * Math.cos(g.step)) * 0.05; });
    fig.userData.arms.forEach((o, i) => { o.position.z = (i ? 1 : -1) * sw * 0.1; });
    if (first) {                                        // first person: the camera is the figure's eyes
      const eye = g.eye ?? 1.5;
      cam.position.set(g.pos.x, g.figY + eye + Math.abs(Math.sin(g.step)) * 0.02, g.pos.z);
      cam.rotation.order = 'YXZ';
      cam.rotation.set(g.pitch, g.face + Math.PI, 0);
      tgt.set(g.pos.x + Math.sin(g.face) * 2, g.figY + eye, g.pos.z + Math.cos(g.face) * 2);
      g.snap = false;
    } else {                                            // the camera follows from above; Shift + left/right turns it around the figure
      const sph = new THREE.Spherical().setFromVector3(off);
      if (turn) { sph.theta -= turn * 1.6 * dt; busy = true; }
      if (g.zoomTo) {                                   // gliding to the camera's distance and tilt (until the user zooms)
        const k = Math.min(1, dt * 4), phiTo = g.phiTo;
        sph.radius += (g.zoomTo - sph.radius) * k;
        if (phiTo) sph.phi += (phiTo - sph.phi) * k;
        if (Math.abs(g.zoomTo - sph.radius) < 0.02 && (!phiTo || Math.abs(phiTo - sph.phi) < 0.01)) { g.zoomTo = 0; g.phiTo = 0; } else busy = true;
      }
      off.setFromSpherical(sph);
      const want = new THREE.Vector3(g.pos.x, g.figY + 0.6, g.pos.z), d = want.sub(tgt);
      if (g.snap) g.snap = false; else if (d.lengthSq() > 4e-6) { d.multiplyScalar(Math.min(1, dt * 7)); busy = true; }
      tgt.add(d);
      cam.position.copy(tgt).add(off);
      cam.lookAt(tgt);
    }
    // What "use" would act on. In first person: what the cross in the middle points at.
    // From above: the nearest thing within reach, preferring what the figure faces.
    let act = null, best = 1e9;
    this._wrap.classList.toggle('fp', first);
    if (first) {
      if (!g.aimT || t - g.aimT > 110 || t < g.aimT) { g.aimT = t; g.aim = this._gameAim(); }
      act = g.aim;
    }
    const fxd = Math.sin(g.face), fzd = Math.cos(g.face);
    for (const a of first ? [] : this._acts) {
      if (a.floor !== g.floor || (this._car && a.entity === this._car.battery && !this._car.home)) continue;
      if (a.person && !(this._hass && this._hass.states[a.entity] && this._hass.states[a.entity].state === 'home')) continue;
      const b = a.box, cx = Math.max(b.min.x, Math.min(b.max.x, g.pos.x)), cz = Math.max(b.min.z, Math.min(b.max.z, g.pos.z));
      const dx = cx - g.pos.x, dz = cz - g.pos.z, d = Math.hypot(dx, dz);
      if (d > a.reach || Math.abs((a.lamp ? g.y : b.min.y) - g.y) > 2.6) continue;
      const score = d - (d > 0.05 ? 0.35 * (dx * fxd + dz * fzd) / d : 0.35) + (a.lamp ? 0 : -0.2);
      if (score < best) { best = score; act = a; }
    }
    if (act !== g.act) { g.act = act; g.actText = null; this._useBtn.classList.toggle('can', !!act); this._aimEl.classList.toggle('can', !!act && first); }
    for (const n of this._npcs) { const st = this._hass && this._hass.states[n.entity]; n.fig.visible = !!st && st.state === 'home'; }
    const ring = this._actRing, lab = this._actEl;
    ring.visible = !!act && fig.visible;
    if (!act || (!first && !fig.visible)) lab.style.display = 'none';
    else {
      const b = act.box, st = act.entity && this._hass && this._hass.states[act.entity], dom = act.entity ? act.entity.split('.')[0] : '';
      const name = act.door ? act.door.name : (st && st.attributes.friendly_name) || (act.entity || '').split('.').pop().replace(/_/g, ' ');   // no name in Home Assistant: the id, readable
      const verb = act.door ? (act.door.to > 0.5 ? 'Close {name}' : 'Open {name}')
        : dom === 'light' || dom === 'switch' ? (st && st.state === 'on' ? 'Turn off {name}' : 'Turn on {name}') : 'Show {name}';
      const text = (this._wrap.classList.contains('touch') ? '' : '<kbd>E</kbd>') + esc(tr(verb, { name }));
      if (text !== g.actText) { g.actText = text; lab.innerHTML = text; }
      const r = Math.min(1.3, Math.max(0.3, 0.5 * Math.hypot(b.max.x - b.min.x, b.max.z - b.min.z) + 0.12));
      ring.scale.setScalar(r * (1 + 0.04 * Math.sin(t / 220)));
      ring.position.set((b.min.x + b.max.x) / 2, g.figY + 0.03, (b.min.z + b.max.z) / 2);
      const v = new THREE.Vector3((b.min.x + b.max.x) / 2, (act.lamp ? b.max.y : b.max.y + f.lift) + 0.25, (b.min.z + b.max.z) / 2).project(cam);
      const w = this._wrap.clientWidth, h = this._wrap.clientHeight;
      lab.style.display = first || v.z < 1 ? 'block' : 'none';
      lab.style.left = first ? '50%' : Math.max(70, Math.min(w - 70, (v.x + 1) / 2 * w)).toFixed(1) + 'px';
      lab.style.top = first ? (h / 2 + 58).toFixed(0) + 'px' : Math.max(60, (1 - v.y) / 2 * h).toFixed(1) + 'px';   // just under the cross
      if (!first) busy = true;                          // the ring pulses
    }
    // which room it is in
    const el = this._gameEl.querySelector('[data-k=room]'), name = this._gameRoom();
    if (el.textContent !== name) el.textContent = name;
    return busy;
  }

  // Walk `dist` metres in a direction, in short steps, sliding along walls. Where this floor
  // ends but another floor carries on at the same height (stairs, the basement garage's door),
  // the figure changes floor.
  _gameMove(dx, dz, dist) {
    const g = this._game, p = g.pos;
    const tryTo = (x, z) => { const y = this._navAt(this._nav[g.floor], x, z, g.y); if (y == null) return false; p.x = x; p.z = z; g.y = y; return true; };
    const walled = (nav, x, z) => {                      // is a wall in the way there, on this floor's map?
      const i = Math.floor((x - nav.x0) / nav.C), j = Math.floor((z - nav.z0) / nav.C);
      return i >= 0 && j >= 0 && i < nav.w && j < nav.h && !!nav.solid[j * nav.w + i];
    };
    const cross = (x, z) => {
      for (const key of Object.keys(this._floors)) {
        if (key === g.floor) continue;
        // (up to half a metre apart: each floor's half of a staircase is cut off at the wall height)
        // and up to 0.6 m ahead: a door's frame and the wall around it take up some cells on both floors
        const nav = this._buildNav(key);
        let y = null, a = 0;
        for (; a < 0.61 && y == null; a += 0.1) y = this._navAt(nav, x + dx * a, z + dz * a, g.y, 0.5);
        if (y == null) continue;
        a -= 0.1;
        // never through a wall of either floor (a building beside the house has walls only on its own map)
        let through = false;
        for (let d = 0; d <= a + 0.06 && !through; d += 0.05) through = walled(this._nav[g.floor], p.x + dx * d, p.z + dz * d) || walled(nav, p.x + dx * d, p.z + dz * d);
        if (through) continue;
        p.x = x + dx * a; p.z = z + dz * a; g.y = y; g.floor = key;
        this._setFloor(key);
        return true;
      }
      return false;
    };
    // On a stair both floors have the same steps: the figure belongs to the floor it is nearest in height (#586)
    const level = () => {
      const here = this._floors[g.floor];
      for (const [key, f] of Object.entries(this._floors)) {
        if (key === g.floor || f.of !== here.of || Math.abs(g.y - f.z) > Math.abs(g.y - here.z) - 0.2) continue;
        if (this._navAt(this._buildNav(key), p.x, p.z, g.y, 0.05) == null) continue;
        g.floor = key;
        this._setFloor(key);
        return;
      }
    };
    for (let left = dist; left > 1e-6;) {
      const s = Math.min(0.06, left), x = p.x + dx * s, z = p.z + dz * s;
      left -= s;
      if (!tryTo(x, z) && !cross(x, z) && !tryTo(x, p.z) && !tryTo(p.x, z)) break;
      level();
    }
  }

  // A blurred dark ellipse under the lowest floor (its child, so it moves down with it as the view opens)
  _makeStackShadow() {
    const ks = this._explodeOrder(), low = this._floors[ks[0]];
    if (!low) return;
    const place = (low.of && this._buildingPlace(low.of)) || {};
    const F = (place.own || place).F || this._site.footprint, w = (F.x1 - F.x0) * 1.7, d = (F.z1 - F.z0) * 1.7;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const cx = cv.getContext('2d'), g = cx.createRadialGradient(64, 64, 8, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(0.55, 'rgba(0,0,0,0.28)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = g;
    cx.fillRect(0, 0, 128, 128);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    const mid = toSite(place.frame, [(F.x0 + F.x1) / 2, -(F.z0 + F.z1) / 2]);
    m.position.set(mid[0], low.z - 0.9, -mid[1]);
    if (place.frame) m.rotation.y = THREE.MathUtils.degToRad(place.frame.rot);
    m.renderOrder = -1;
    m.raycast = () => {};
    m.visible = false;
    low.node.add(m);
    this._stackShadow = m;
  }

  // The soil round a floor whose cut lies below the ground (a basement), cut at the same height as its
  // walls: a block 3 m wider than the floor with a hole of the floor's own shape (from its outer walls),
  // so the basement is seen in the earth rather than hanging in the sky. Made the first time it is needed.
  _soilFor(k) {
    this._soil = this._soil || {};
    if (k in this._soil) return this._soil[k];
    const f = this._floors[k], ws = ((this._twin || {}).walls || {})[k] || [];
    const rs = ws.filter((w) => w.outer).map((w) => w.rect);
    if (!f || !rs.length) return (this._soil[k] = null);
    const S = 0.1, M = 3;
    const x0 = Math.min(...rs.map((r) => r[0])) - M, y0 = Math.min(...rs.map((r) => r[1])) - M;
    const x1 = Math.max(...rs.map((r) => r[2])) + M, y1 = Math.max(...rs.map((r) => r[3])) + M;
    // on sloping ground (#159) the floor is underground if the ground round it rises above its cut anywhere
    // (in the building's own metres; a building with a place of its own is turned onto the site at the end, #603)
    const at = this._site.ground, T = this._site.terrain;
    const G = !f.frame ? at : (x, z) => { const q = toSite(f.frame, [x, -z]); return at(q[0], -q[1]); };
    let hi = this._site.grade;
    if (T) { hi = -Infinity; for (let y = y0; y <= y1 + 1e-6; y += 0.5) for (let x = x0; x <= x1 + 1e-6; x += 0.5) hi = Math.max(hi, G(x, -y)); }
    if (f.z + CUT.h > hi - 0.1) return (this._soil[k] = null);
    const plan = houseOutline({ walls: { [k]: ws } }, this._site, 0, k);
    const nx = Math.round((x1 - x0) / S), ny = Math.round((y1 - y0) / S);
    const hole = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && plan.inside(x0 + (i + 0.5) * S, y0 + (j + 0.5) * S);
    // soil: outside the walls, and one cell into them, so no gap opens at their outer face (the cap hides it)
    const soil = (i, j) => !hole(i, j) || !hole(i - 1, j) || !hole(i + 1, j) || !hole(i, j - 1) || !hole(i, j + 1);
    const top = f.z + CUT.h - 0.012, bot = f.z - 0.4, pos = [], nor = [], col = [];
    const quad = (a, b, c, d, n, k2) => {
      for (const v of [a, b, c, a, c, d]) { pos.push(...v); nor.push(...n); col.push(k2, k2, k2); }
    };
    // on sloping ground the top follows the ground where it lies below the cut (a walk-out side), down to the floor
    const hAt = !T ? null : (x, z) => Math.min(top, Math.max(f.z + 0.02, G(x, z) - 0.012));
    if (T) {
      const H = [];                                     // the corners' heights
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) H.push(hAt(x0 + i * S, -(y0 + j * S)));
      const h = (i, j) => H[j * (nx + 1) + i];
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        if (!soil(i, j)) continue;
        const xa = x0 + i * S, xb = xa + S, za = -(y0 + j * S), zb = za - S;
        // (a sloping cell's normal is near enough straight up for soil seen from above)
        quad([xa, h(i, j), za], [xb, h(i + 1, j), za], [xb, h(i + 1, j + 1), zb], [xa, h(i, j + 1), zb], [0, 1, 0], 1);
      }
      const X0 = x0, Z1 = -y0;                          // the sides, darker, up to the top along each edge
      for (let i = 0; i < nx; i++) {
        const xa = X0 + i * S, xb = xa + S;
        quad([xa, bot, Z1], [xb, bot, Z1], [xb, h(i + 1, 0), Z1], [xa, h(i, 0), Z1], [0, 0, 1], 0.7);
        const Z0 = -(y0 + ny * S);
        quad([xb, bot, Z0], [xa, bot, Z0], [xa, h(i, ny), Z0], [xb, h(i + 1, ny), Z0], [0, 0, -1], 0.7);
      }
      for (let j = 0; j < ny; j++) {
        const za = -(y0 + j * S), zb = za - S, X1 = x0 + nx * S;
        quad([X1, bot, za], [X1, bot, zb], [X1, h(nx, j + 1), zb], [X1, h(nx, j), za], [1, 0, 0], 0.7);
        quad([X0, bot, zb], [X0, bot, za], [X0, h(0, j), za], [X0, h(0, j + 1), zb], [-1, 0, 0], 0.7);
      }
    }
    for (let j = 0; j < ny && !T; j++) {                 // the top, in runs along each row
      for (let i = 0; i < nx;) {
        if (!soil(i, j)) { i++; continue; }
        let e = i;
        while (e < nx && soil(e, j)) e++;
        const xa = x0 + i * S, xb = x0 + e * S, za = -(y0 + j * S), zb = -(y0 + (j + 1) * S);
        quad([xa, top, za], [xb, top, za], [xb, top, zb], [xa, top, zb], [0, 1, 0], 1);
        i = e;
      }
    }
    const X0 = x0, X1 = x0 + nx * S, Z0 = -(y0 + ny * S), Z1 = -y0;   // the block's sides, darker
    if (!T) {
      quad([X0, bot, Z1], [X1, bot, Z1], [X1, top, Z1], [X0, top, Z1], [0, 0, 1], 0.7);
      quad([X1, bot, Z0], [X0, bot, Z0], [X0, top, Z0], [X1, top, Z0], [0, 0, -1], 0.7);
      quad([X1, bot, Z1], [X1, bot, Z0], [X1, top, Z0], [X1, top, Z1], [1, 0, 0], 0.7);
      quad([X0, bot, Z0], [X0, bot, Z1], [X0, top, Z1], [X0, top, Z0], [-1, 0, 0], 0.7);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const uv = [];
    for (let i = 0; i < pos.length; i += 3) uv.push(pos[i] / 1.5 + pos[i + 1] / 1.5, pos[i + 2] / 1.5 + pos[i + 1] / 1.5);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    // speckled earth: a small canvas of grains, repeated
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#6a5542';
    cx.fillRect(0, 0, 256, 256);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let n = 0; n < 4000; n++) {
      const l = 30 + rnd() * 70;
      cx.fillStyle = `hsl(${24 + rnd() * 14}, ${18 + rnd() * 20}%, ${l * 0.45}%)`;
      cx.fillRect(rnd() * 256, rnd() * 256, 1 + rnd() * 2.5, 1 + rnd() * 2);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 1,
      // at night it glows faintly in its own colour, like the unlit night lawn, or the basement sits in a black hole
      emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 * (1 - (this._day ?? 1)) }));
    if (f.frame) m.applyMatrix4(this._frameMatrix(f.frame));
    m.material.name = 'house3d soil';
    m.receiveShadow = true;
    m.raycast = () => {};
    m.visible = false;
    this._scene.add(m);
    return (this._soil[k] = m);
  }

  // What shows of the walls: cut at 1.25 m in the floor views, everything in the outside
  // view, and full-height walls with a ceiling (no roofs) in the game's first-person view
  _gameWalls() {
    const out = this._floor === 'outdoor', g = this._game, full = !!g && g.cam === 'first';
    // First person shows the real house: every floor, the roofs and façades, the walls' and
    // furniture's parts above the cut, and ceilings. The other views show one floor, cut.
    // Övervåning stands on the ground floor (shown whole below it, with the garden round it)
    const under = this._under(this._floor);
    for (const [k, f] of Object.entries(this._floors)) f.node.visible = full || (this._floor === 'all' ? f.of === this._stack : this._vf(this._floor) === k || k === under
      || standsBeside(this._floors, k, this._vf(this._floor), this._base));   // a detached building stands in the garden in every view (its footprint is cut out of the lawn)
    // The walls' cut faces (the top of each part below the cut) lie inside the wall while the part above
    // stands on them. In first person they are seen edge on from eye height and their dark edge shows
    // through the wall as a dotted line, so there they are hidden (by material: taps and walking still see them).
    // Likewise from outside, where every wall is whole: they drew a thin dark seam across the façade.
    if (!this._caps) {
      this._caps = [];
      this._model.traverse((o) => { if (o.isMesh && !Array.isArray(o.material) && CAP.test(o.material.name)) this._caps.push(o); });
    }
    for (const m of this._caps) m.material.visible = !full && !out;
    // a floor underground, seen on its own, sits in a cut through the soil round it
    const vk = this._vf(this._floor);
    if (!full && !out && this._floor !== 'all' && this._floors[vk]) this._soilFor(vk);
    for (const [k, m] of Object.entries(this._soil || {})) if (m) m.visible = !full && !out && this._floor !== 'all' && k === vk;
    // the exploded view: a soft shadow on the ground under the stack, so it doesn't float in the sky
    if (this._floor === 'all' && !this._stackShadow) this._makeStackShadow();
    if (this._stackShadow) this._stackShadow.visible = this._floor === 'all' && !full;
    // "Hela huset" is the house alone (see _splitOutside)
    this._camera.layers.mask = this._floor === 'all' && !full ? 1 : 3;
    for (const e of this._exterior) {
      e.visible = out || full;
      for (const c of e.children) c.visible = true;
    }
    // the shells of the floors not drawn: those below the floor looked at, and all of them from outside
    const vf0 = this._floors[this._vf(this._floor)];
    for (const s of this._shells || []) {
      const f = this._floors[s.floor];
      s.group.visible = !full && this._floor !== 'all' && !f.node.visible && (out || (!!vf0 && f.of === vf0.of && f.z < vf0.z));
    }
    for (const u of this._uppers) {
      if (!u.ext) u.node.visible = full || (out && u.shell);      // outside: the outer walls at full height
      if (u.cur !== 1) { u.cur = u.to = 1; for (const m of u.mats) { m.opacity = 1; m.transparent = false; m.needsUpdate = true; } }
    }
    for (const d of this._stretch) d.scale.y = out || full ? d.userData.stretch : 1;
    for (const m of this._clipped || []) m.clippingPlanes = null;   // the façade whole again (outside view)
    // the exploded view: an outer wall's plinth (its own, below its floor) would hang in the gap under
    // the floor; it is cut off at the floor's level there (the outside views show it whole)
    if (this._floor === 'all' && !full) for (const { obj, floor } of this._hangers()) this._clipFacade(obj, null, this._floors[floor].z - 0.02, floor);
    // Whole floors: with full walls the floors shown, and in Övervåning always the ground floor below
    // it (cut walls under a whole floor look broken; the house should hang together)
    const whole = (k) => !out && !full && ((this._fullWalls && this._shows(k)) || k === under);
    if (!out && !full && (this._fullWalls || under)) {
      // the floors shown get their walls' upper parts, the windows' full height (from the façade model)
      // and doors at full height; ceilings stay off so the view from above stays open
      const floorOf = (o) => { for (let p = o; p; p = p.parent) if (p.userData.floor) return p.userData.floor; return null; };
      for (const u of this._uppers) if (!u.ext && !u.ceiling && whole(u.floor)) u.node.visible = true;
      for (const e of this._exterior) {
        if (!whole(e.userData.exterior)) continue;
        e.visible = true;
        // the façade's outer skin too, cut at the level of the next floor above the one looked at (its
        // gables run up to the roof): seen from Övervåning, the façade reaches up round that floor too
        const vf = this._floors[this._vf(this._floor)];
        const ef = this._floors[e.userData.exterior];
        const fz = Math.max(ef.z, vf && vf.of === ef.of ? vf.z : -Infinity);
        const above = stackWith(this._floors, e.userData.exterior).map((k) => this._floors[k].z).filter((z) => z > fz + 0.5);
        const top = above.length ? Math.min(...above) : null;
        const bottom = this._floor === 'all' ? this._floors[e.userData.exterior].z - 0.02 : null;   // no plinth hanging below
        for (const c of e.children) {
          c.visible = ['window', 'facade'].includes(roleOf(c));
          if (c.visible && (top != null || bottom != null)) this._clipFacade(c, top, bottom);     // and the windows of the floors above with it
        }
      }
      for (const d of this._stretch) if (whole(floorOf(d))) d.scale.y = d.userData.stretch;
    }
    // the garden's ground is a thick slab that also runs under the house, through the basement's rooms
    for (const gm of this._ground) gm.mesh.visible = !(full && this._floors[g.floor].z < this._floors[this._baseFor(g.floor)].z - 0.1);
    // A white ceiling under the floor above, for the floors whose model has none of its own,
    // with a hole where stairs come down through it. It casts no shadow.
    if (full && !this._ceil) {
      this._ceil = {};
      const own = new Set(this._uppers.filter((u) => u.ceiling).map((u) => u.floor));
      for (const u of this._uppers) {
        if (u.ext || u.node.userData.cover || own.has(u.floor)) continue;
        const c = this._ceil[u.floor] || (this._ceil[u.floor] = { box: new THREE.Box3() });
        const frame = this._floors[u.floor] && this._floors[u.floor].frame;
        c.box.union(frame ? this._ownBox(u.node, frame).expandByScalar(0.12) : u.box);
      }
      for (const [k, c] of Object.entries(this._ceil)) {
        const order = stackWith(this._floors, k), b = c.box, above = order[order.indexOf(k) + 1];
        // under the floor above, 1 cm below the underside of its floor (its slab's top would lie in the same
        // plane as the ceiling and the two flicker through each other where nothing covers the slab)
        let under = Infinity;
        if (above) this._floors[above].node.traverse((o) => {
          for (let p = o; o.isMesh && p && p !== this._floors[above].node; p = p.parent) {
            if (p.userData.role === 'floor' || /^(Golv|Floor)/.test(p.name)) { under = Math.min(under, new THREE.Box3().setFromObject(o).min.y); break; }
          }
        });
        const y = Math.min(b.max.y - 0.12, under - 0.01);
        const shape = new THREE.Shape([[b.min.x, b.min.z], [b.max.x, b.min.z], [b.max.x, b.max.z], [b.min.x, b.max.z]].map(([x, z]) => new THREE.Vector2(x, z)));
        const hole = new THREE.Box3();                  // the stairs of the floor above that reach down below it
        for (const src of this._navSrc) {
          if (src.floor !== above || !src.stairs) continue;
          const sb = this._ownBox(src.mesh, this._floors[k].frame);
          if (sb.min.y < this._floors[above].z - 0.3) hole.union(sb);
        }
        if (!hole.isEmpty()) {
          const x0 = Math.max(b.min.x + 0.05, hole.min.x), x1 = Math.min(b.max.x - 0.05, hole.max.x);
          const z0 = Math.max(b.min.z + 0.05, hole.min.z), z1 = Math.min(b.max.z - 0.05, hole.max.z);
          if (x1 > x0 && z1 > z0) shape.holes.push(new THREE.Path([[x0, z0], [x0, z1], [x1, z1], [x1, z0]].map(([x, z]) => new THREE.Vector2(x, z))));
        }
        // a standard material, like the walls: it gets the room's soft light (Lambert looked brown). Facing
        // down it gets no daylight at all and still looked taupe next to the white walls; a real ceiling is
        // lit by light bounced off the floor, so it glows a little by day (_lightSky)
        this._ceilMat = this._ceilMat || new THREE.MeshStandardMaterial({ color: 0xf3f1ec, roughness: 0.95, side: THREE.DoubleSide, emissive: 0xf3f1ec, emissiveIntensity: this._ceilGlow() });
        c.mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), this._ceilMat);
        c.mesh.position.y = y;
        const frame = this._floors[k].frame;
        if (frame) c.mesh.applyMatrix4(this._frameMatrix(frame));
        this._floors[k].node.add(c.mesh);
      }
    }
    for (const c of Object.values(this._ceil || {})) c.mesh.visible = full;
    this._shadowDirty = true;
  }

  // A Christmas wreath on the front door (wreath: true; off by default: a twin shows only what the house has): from the first Sunday of Advent until
  // 6 January, in the outside view, while the door is shut. The front door: an outer door on the base floor
  // whose id or name says so (front, entrance, hall); none such, no wreath.
  _wreath() {
    if (this._config.wreath !== true || !this._ready || !this._doors) return;
    const d = this._now(), y = d.getFullYear(), m = d.getMonth();
    const xmas = new Date(y, 11, 25), advent = new Date(y, 11, 25 - (xmas.getDay() || 7) - 21);
    const season = (m === 11 || m === 10) ? d >= advent : m === 0 && d.getDate() <= 6;
    const on = season && this._floor === 'outdoor' && !(this._game && this._game.cam === 'first');
    if (!on && !this._wr) return;
    if (!this._wr) {
      const els = (this._twin && this._twin.elements) || [];
      const door = this._doors.find((dd) => {
        const el = dd.node.userData.element && els.find((e) => e.id === dd.node.userData.element);
        return dd.kind === 'door' && el && el.outer && dd.floor === this._base && /front|entr|farstu|hall|ytterd|main/i.test(el.id + ' ' + (el.name || ''));
      });
      if (!door || door.cur > 0.05) return;            // measured shut
      const box = new THREE.Box3().setFromObject(door.node), size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3());
      const alongX = size.x > size.z, plan = houseOutline(this._twin || {}, this._site, 0);
      const n = alongX ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
      if (plan.inside(mid.x + n.x * 0.5, -(mid.z + n.z * 0.5))) n.negate();   // outwards: away from the house
      const face = alongX ? (n.z > 0 ? box.max.z : box.min.z) : (n.x > 0 ? box.max.x : box.min.x);
      const at = new THREE.Vector3(alongX ? mid.x : face + n.x * 0.045, box.min.y + 1.45, alongX ? face + n.z * 0.045 : mid.z);
      const g = new THREE.Group(), M = (c, r = 0.8) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
      const green = M(0x24452c, 0.9), dark = M(0x18311f, 0.9), red = M(0xb3202a, 0.55);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.055, 8, 28), green);
      g.add(ring);
      for (let i = 0; i < 14; i++) {                      // tufts of fir round the ring, and berries
        const a = i / 14 * Math.PI * 2, tuft = new THREE.Mesh(new THREE.IcosahedronGeometry(0.05, 0), i % 2 ? green : dark);
        tuft.position.set(Math.cos(a) * 0.19, Math.sin(a) * 0.19, 0.02);
        tuft.scale.set(1.1, 0.8, 0.7);
        tuft.rotation.z = a;
        g.add(tuft);
        if (i % 3 === 1) { const b = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), red); b.position.set(Math.cos(a + 0.2) * 0.2, Math.sin(a + 0.2) * 0.2, 0.06); g.add(b); }
      }
      const bow = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.03), red);   // the bow at the bottom, its ribbons hanging
      bow.position.set(0, -0.2, 0.06);
      g.add(bow);
      for (const s of [-1, 1]) { const t = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.12, 0.012), red); t.position.set(0.035 * s, -0.28, 0.05); t.rotation.z = 0.25 * s; g.add(t); }
      // one mesh per material (26 parts were 26 draw calls)
      const byMat = new Map();
      for (const o of g.children) { o.updateMatrix(); const gg = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); byMat.set(o.material, [...(byMat.get(o.material) || []), gg.applyMatrix4(o.matrix)]); }
      g.clear();
      for (const [mat, geos] of byMat) { const m = new THREE.Mesh(mergeGeometries(geos), mat); m.castShadow = true; m.raycast = () => {}; g.add(m); }
      const node = this._floors[door.floor].node;
      g.position.copy(node.worldToLocal(at.clone()));
      g.rotation.y = Math.atan2(n.x, n.z);              // its front (+z) outwards
      node.add(g);
      this._wr = { group: g, door, on: false };
    }
    this._wr.on = on;
    this._wr.group.visible = on && this._wr.door.cur < 0.05;
    this._invalidate();
  }

  // Christmas lights along the eaves (eave_lights: true, or an entity to follow a real light; off by default:
  // a twin shows only what the house has): with true in the wreath's season, in the outside view after dusk, warm white bulbs every third of a metre along the lowest edges of each roof. One draw call.
  _eaveLights() {
    if (!this._config.eave_lights || !this._ready || !this._model) return;
    const d = this._now(), y = d.getFullYear(), m = d.getMonth();
    const xmas = new Date(y, 11, 25), advent = new Date(y, 11, 25 - (xmas.getDay() || 7) - 21);
    // eave_lights: <entity>: shown whenever that light or switch is on, whatever the date
    const ent = typeof this._config.eave_lights === 'string' ? this._config.eave_lights : null, hass = ent && this._simHass();
    const time = ent ? !!(hass && hass.states[ent] && hass.states[ent].state === 'on') : ((m === 11 || m === 10) ? d >= advent : m === 0 && d.getDate() <= 6);
    const on = time && this._floor === 'outdoor';
    if (!on && !this._eave) return;
    if (!this._eave) {
      const ROOF = /^(roof tiles|roof metal|standing seam|takpannor|plåt svart)$/i, pts = [], seen = new Set();
      const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), p = new THREE.Vector3();
      this._model.updateMatrixWorld(true);
      this._model.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material) || !ROOF.test(o.material.name || '')) return;
        const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
        let low = Infinity;
        for (let i = 0; i < pos.count; i++) low = Math.min(low, a.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).y);
        const mid = new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3());   // bulbs go out past the edge, away from it
        const at = (i) => (idx ? idx.getX(i) : i);
        for (let t = 0; t + 2 < n; t += 3) {
          const v = [a, b, c].map((w, k) => w.fromBufferAttribute(pos, at(t + k)).applyMatrix4(o.matrixWorld));
          for (const [u, w] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]) {
            if (u.y > low + 0.03 || w.y > low + 0.03) continue;      // an eave: both ends at the roof's lowest
            const len = u.distanceTo(w), k = Math.max(1, Math.round(len / 0.33));
            if (len < 0.3) continue;
            for (let j = 0; j <= k; j++) {
              p.lerpVectors(u, w, j / k);
              const key = Math.round(p.x / 0.15) + ',' + Math.round(p.z / 0.15);
              if (seen.has(key)) continue;
              seen.add(key);
              // out from the edge, square to it (from above the overhang hid bulbs under it)
              let ox = -(w.z - u.z), oz = w.x - u.x;
              const ol = Math.hypot(ox, oz) || 1;
              if (ox * (p.x - mid.x) + oz * (p.z - mid.z) < 0) { ox = -ox; oz = -oz; }
              pts.push(p.x + ox / ol * 0.08, low + 0.01, p.z + oz / ol * 0.08);
            }
          }
        }
      });
      if (!pts.length) { this._eave = { pts: new THREE.Object3D(), on: false }; return; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const dot = document.createElement('canvas'); dot.width = dot.height = 32;
      const cx = dot.getContext('2d'), grd = cx.createRadialGradient(16, 16, 0, 16, 16, 16);
      grd.addColorStop(0, 'rgba(255,250,235,1)'); grd.addColorStop(0.18, 'rgba(255,225,160,0.9)'); grd.addColorStop(0.45, 'rgba(255,190,100,0.25)'); grd.addColorStop(1, 'rgba(255,170,80,0)');
      cx.fillStyle = grd; cx.fillRect(0, 0, 32, 32);
      const P = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.45, map: new THREE.CanvasTexture(dot), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      // drawn 30 cm towards the eye: the gutter or fascia right next to a bulb mustn't hide it (the roof in
      // front of the far eaves still does)
      P.material.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  mvPosition.xyz += normalize(-mvPosition.xyz) * 0.3;\n  gl_Position = projectionMatrix * mvPosition;'); };
      P.layers.set(1); P.raycast = () => {}; P.visible = false;
      this._scene.add(P);
      this._eave = { pts: P, on: false };
    }
    this._eave.on = on;
    this._eave.pts.visible = on && (this._day ?? 1) < 0.5;
    this._invalidate();
  }

  // Advent stars and candle bridges (advent_stars: true, advent_candles: true; off by default): from the first Sunday of Advent until 13 January,
  // a glowing paper star hangs in the upper middle of each window on the floors above ground, lit from dusk in the outside view (the floor views cut the walls below them).
  _adventStars() {
    if ((this._config.advent_stars !== true && this._config.advent_candles !== true) || !this._info || !this._ready) return;
    const d = this._now(), y = d.getFullYear(), m = d.getMonth();
    const xmas = new Date(y, 11, 25), advent = new Date(y, 11, 25 - (xmas.getDay() || 7) - 21);   // the fourth Sunday before Christmas
    const season = (m === 11 || m === 10) ? d >= advent : m === 0 && d.getDate() <= 13;
    const k = (1 - THREE.MathUtils.smoothstep(this._day ?? 1, 0.2, 0.6)) * (season ? 1 : 0);
    const on = k > 0.01 && this._floor === 'outdoor' && !(this._game && this._game.cam === 'first');
    if (!on && !this._stars) return;
    if (!this._stars) {
      const pts = [];
      for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8 + Math.PI / 2, r = i % 2 ? 0.075 : 0.17; pts.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
      const geo = new THREE.ShapeGeometry(new THREE.Shape(pts));
      const mat = new THREE.MeshBasicMaterial({ name: 'house3d advent star', color: 0xffc46b, transparent: true, side: THREE.DoubleSide, fog: false });
      const dot = document.createElement('canvas');
      dot.width = dot.height = 64;
      const g = dot.getContext('2d'), grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,200,120,0.9)'); grad.addColorStop(0.4, 'rgba(255,170,80,0.35)'); grad.addColorStop(1, 'rgba(255,160,60,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
      const halo = new THREE.MeshBasicMaterial({ name: 'house3d advent star glow', map: new THREE.CanvasTexture(dot), transparent: true, depthWrite: false,
                                                 blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
      const haloGeo = new THREE.PlaneGeometry(0.9, 0.9);
      this._stars = { group: new THREE.Group(), mat, halo };
      const c = this._site.center, G = this._site.ground, cand = { wood: [], wax: [], flames: [], stars: [], halos: [] };
      for (const e of this._info.els.values()) {
        // (not on a building with a place of its own: its boxes are not square to the site, #603)
        if (e.kind !== 'window' || !e.box || !this._floors[e.floor] || this._floors[e.floor].frame) continue;
        const [x0, y0, z0, x1, y1, z1] = e.box;           // plan x, y and the height in the house (not on its floor)
        if (z1 < G((x0 + x1) / 2, -(y0 + y1) / 2) + 0.5 || z1 - z0 < 0.6 || Math.max(x1 - x0, y1 - y0) < 0.45) continue;   // basement and small windows: none
        const alongX = x1 - x0 > y1 - y0;                // the wall runs along x: the window faces -z or +z (north/south)
        const mx = (x0 + x1) / 2, mz = -(y0 + y1) / 2, top = z1 - 0.32;
        const n = alongX ? new THREE.Vector3(0, 0, mz > c.z ? 1 : -1) : new THREE.Vector3(mx > c.x ? 1 : -1, 0, 0);
        // in the opening, in front of the glass: the outside view tints its windows for the rooms behind
        // them, which it doesn't draw, so a star hung behind the glass would not show
        const half = (alongX ? y1 - y0 : x1 - x0) / 2;
        const p = new THREE.Vector3(mx, top, mz).addScaledVector(n, Math.min(0.06, half * 0.5));
        if (this._config.advent_stars === true) for (const [gm, list, off] of [[geo, cand.stars, 0], [haloGeo, cand.halos, 0.01]]) {   // merged below: two draw calls for all
          const o = new THREE.Object3D();
          o.position.copy(p).addScaledVector(n, off);
          o.lookAt(o.position.clone().add(n));
          o.updateMatrix();
          list.push(gm.clone().applyMatrix4(o.matrix));
        }
        // an Advent candle bridge on the sill of the base floor's taller windows (advent_candles: true):
        // seven candles stepped up to the middle one, on a dark wooden arch, seen from outside like the star
        if (this._config.advent_candles === true && e.floor === this._base && z1 - z0 >= 1.0) {
          const W = Math.min(0.55, (alongX ? x1 - x0 : y1 - y0) * 0.6), sx = W / 7.5, base = [], arch = [new THREE.Vector2(-W / 2, 0)];
          for (let i = 0; i < 7; i++) {
            const x = (i - 3) * W / 7, b = 0.05 + (3 - Math.abs(i - 3)) * 0.035;
            base.push([x, b]);
            arch.push(new THREE.Vector2(x - sx / 2, b), new THREE.Vector2(x + sx / 2, b));
          }
          arch.push(new THREE.Vector2(W / 2, 0));
          const place = new THREE.Object3D();
          place.position.set(mx, z0 + 0.03, mz).addScaledVector(n, Math.min(0.06, half * 0.5));
          place.lookAt(place.position.clone().add(n));
          place.updateMatrix();
          cand.wood.push(new THREE.ShapeGeometry(new THREE.Shape(arch)).applyMatrix4(place.matrix));
          for (const [x, b] of base) {
            const g2 = new THREE.PlaneGeometry(0.02, 0.07); g2.translate(x, b + 0.035, 0.002);
            cand.wax.push(g2.applyMatrix4(place.matrix));
            cand.flames.push(new THREE.Vector3(x, b + 0.085, 0.004).applyMatrix4(place.matrix));
          }
        }
      }
      for (const [list, mm] of [[cand.stars, mat], [cand.halos, halo]]) if (list.length) {
        const o = new THREE.Mesh(mergeGeometries(list), mm);
        o.raycast = () => {}; o.layers.set(1); o.renderOrder = 2;
        this._stars.group.add(o);
      }
      if (cand.wood.length) {
        const wood = new THREE.Mesh(mergeGeometries(cand.wood), new THREE.MeshBasicMaterial({ name: 'house3d advent candles', color: 0x2a1a12, side: THREE.DoubleSide, fog: false }));
        const wax = new THREE.Mesh(mergeGeometries(cand.wax), new THREE.MeshBasicMaterial({ name: 'house3d advent candle', color: 0xf3ead8, transparent: true, side: THREE.DoubleSide, fog: false }));
        const fl = new THREE.Points(new THREE.BufferGeometry().setFromPoints(cand.flames),
                                    new THREE.PointsMaterial({ size: 0.12, map: halo.map, color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
        for (const o of [wood, wax, fl]) { o.raycast = () => {}; o.layers.set(1); o.renderOrder = 2; this._stars.group.add(o); }
        Object.assign(this._stars, { wax: wax.material, flames: fl.material });
      }
      this._scene.add(this._stars.group);
    }
    this._stars.group.visible = on;
    this._stars.mat.opacity = Math.min(1, k * 1.2);
    this._stars.halo.opacity = k * 0.8;
    if (this._stars.wax) { this._stars.wax.opacity = Math.min(1, k * 1.2); this._stars.flames.opacity = k; }
    this._invalidate();
  }

  _ceilGlow() { return 0.35 * (this._day ?? 1); }   // daylight bounced off the floor; none in a dark house

  // Switch between the camera that follows from above and first person
  _gameCam(mode) {
    const g = this._game;
    if (!g) return;
    g.cam = mode || (g.cam === 'first' ? 'follow' : 'first');
    this._controls.enabled = g.cam !== 'first';         // in first person, dragging looks around instead
    g.pitch = -0.06;
    if (g.cam === 'follow') {                           // start close behind the figure and glide out
      const t = this._controls.target.set(g.pos.x, (g.figY ?? g.y) + 0.6, g.pos.z);
      this._camera.position.copy(t).add(new THREE.Vector3().setFromSphericalCoords(4, 0.66, g.face + Math.PI));
      g.zoomTo = 16;
      g.phiTo = 0.66;
    }
    this._gameWalls();
    this._resize();
    this._invalidate();
  }

  // First person: the lamp, device or person the cross points at (walls block the aim).
  // Lamps can be reached from across a room, other things from closer.
  _gameAim() {
    const g = this._game;
    if (!this._aimRay) {
      this._aimRay = new THREE.Raycaster();
      this._aimWalls = {};
      for (const src of this._navSrc) if (src.wall) (this._aimWalls[src.floor] = this._aimWalls[src.floor] || []).push(src.mesh);
    }
    const ray = this._aimRay;
    ray.setFromCamera(new THREE.Vector2(0, 0), this._camera); ray.layers.mask = this._camera.layers.mask;   // Hela huset: the outside (layer 1) is hidden
    ray.far = 7;
    const things = this._hits.filter((o) => o.userData.floorKey === g.floor && o.visible);
    for (const n of this._npcs) if (n.floor === g.floor && n.fig.visible) n.fig.traverse((m) => { if (m.userData.entity_id) things.push(m); });
    const hit = ray.intersectObjects([...things, ...(this._aimWalls[g.floor] || []).filter((m) => m.visible && m.parent.visible)], false)[0];
    const door = hit && hit.object.userData.doorIdx !== undefined && this._doors[hit.object.userData.doorIdx];
    if (door && door.kind === 'door') return hit.distance < 3 ? this._doorAct(door) : null;
    const e = hit && hit.object.userData.entity_id;
    if (!e || (this._car && e === this._car.battery && !this._car.home)) return null;
    const a = this._acts.find((x) => x.entity === e) || (this._acts[this._acts.push({ entity: e, floor: g.floor, reach: 0.75,
      box: new THREE.Box3().setFromCenterAndSize(hit.point, new THREE.Vector3(0.4, 0.4, 0.4)) }) - 1]);
    return a.lamp || hit.distance < 4 ? a : null;
  }

  _gameUse() {
    const g = this._game, now = performance.now();
    if (!g.act || now - (g.used || 0) < 350) return;
    g.used = now;
    g.actText = null;
    if (g.act.door) this._toggleDoor(g.act.door);
    else this._activate(g.act.entity);
    this._invalidate();
  }

  // What game mode's "use" acts on for a door: around the leaf as it stands at the start
  _doorAct(d) {
    return d.act || (d.act = { door: d, floor: d.floor, reach: 0.8, box: new THREE.Box3().setFromObject(d.node) });
  }

  _gameRoom() {
    const g = this._game, nav = this._nav[g.floor], p = new THREE.Vector3(g.pos.x, 0, g.pos.z);
    let best = null, bd = 1e9;
    for (const r of Object.values(this._rooms)) {
      if (!r.def || r.def.floor !== g.floor) continue;
      const frame = this._floors[g.floor].frame;
      r.box = r.box || this._ownBox(r.node, frame);
      const b = r.box, [px, pz] = frame ? this._ownXZ(frame, p) : [p.x, p.z];
      if (px >= b.min.x && px <= b.max.x && pz >= b.min.z && pz <= b.max.z) {
        const d = (b.max.x - b.min.x) * (b.max.z - b.min.z);   // the smallest room that holds the point
        if (d < bd) { bd = d; best = r.def.label; }
      }
    }
    const F = this._site.footprint, inside = p.x > F.x0 && p.x < F.x1 && p.z > F.z0 && p.z < F.z1;
    return best || (g.floor === this._base && nav && !inside ? floorLabel('outdoor') : this._floorName(g.floor));
  }

  // a short buzz on a phone (where the browser can): a toggle, a long press, a floor change
  _buzz() { try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) { /* not allowed */ } }

  // ---------------------------------------------- hooks for panels round the house (house-3d-dash.js)
  // Where a thing is: an entity the house places (lamp, device, door, sensor) or that Home Assistant puts
  // in a room's area, a room key, or a floor key. { floor, pos (in the floor's own coordinates), room }
  placeOf(target) {
    if (!this._ready || !target) return null;
    if (target === 'outdoor' || target === 'all' || this._floors[target]) return { floor: target };
    const room = (r) => (r && this._floors[r.floor] ? { floor: r.floor, pos: b2t([r.center[0], r.center[1], r.center[2] + 0.5]), room: r.key } : null);
    const rooms = (this._twin && this._twin.rooms) || [];
    if (!String(target).includes('.')) return room(rooms.find((r) => r.key === target));
    const w = this._where && this._where[target];
    if (w) return { floor: w.floor, pos: w.pos.clone() };
    const d = [...(this._doors || []), ...(this._devices || [])].find((x) => x.entity === target && x.node && this._floors[x.floor]);
    if (d) {
      const v = d.node.getWorldPosition(new THREE.Vector3());
      this._floors[d.floor].node.worldToLocal(v);
      return { floor: d.floor, pos: v };
    }
    const h = this._hass || {}, e = h.entities && h.entities[target], dev = e && e.device_id && h.devices && h.devices[e.device_id];
    const area = (e && e.area_id) || (dev && dev.area_id);
    const key = area && (this._config.device_areas || {})[area];
    return room((key && rooms.find((r) => r.key === key)) || (this._roomsByArea || {})[area]);
  }

  // Move the camera to a thing, a room or a floor (see placeOf); its floor first. False when it has no place.
  focus(target) {
    const p = typeof target === 'object' && target ? target : this.placeOf(target);
    if (!p || !p.floor) return false;
    if (this._game) this._setGame(false);
    if (!p.pos) { this._setFloor(p.floor); return true; }
    const f = this._floors[p.floor];
    if (!f) return false;
    if (this._info && this._info.iso && !this._info.isoContains(p.pos)) this._info.unisolate(true);
    if (this._floor !== p.floor) this._setFloor(p.floor);
    const v = f.node.localToWorld(p.pos.clone());
    v.y -= f.lift || 0;                                 // where it will be once the floor has settled
    this._focusTo = { x: v.x, y: v.y - 0.3, z: v.z, dist: Math.min(18, (this._focusTo && this._focusTo.dist) || 18) };
    if (!this._focus) this._focus = { ...this._focusTo };
    this._invalidate();
    return true;
  }

  // The overlay shown: null, 'temperature', 'power', 'attention' or 'devices', one at a time. Unlike the
  // Layers menu it is not remembered in the browser. overlay() says which is on.
  overlay() {
    return this._powerOn ? 'power' : this._showTemps ? 'temperature' : this._showBat ? 'attention' : this._showDev ? 'devices' : null;
  }

  setOverlay(name) {
    if (!this._saveOverlays) return;
    if (!!this._powerOn !== (name === 'power')) this._setPower(name === 'power');
    this._showTemps = name === 'temperature';
    this._showBat = name === 'attention';
    this._showDev = name === 'devices';
    this._batKey = null;
    this._saveOverlays(false);
    this._loadDevices();
    if (this._hass && this._ready) { this._applyBatteries(this._simHass()); this._applyTemps(this._simHass()); }
    this._emitLayers();
    this._invalidate();
  }

  // A tab's 3D state in one call: { floor: a floor key, outdoor, all or 'start'; overlay (as setOverlay);
  // cam: { x, y, z, dist } to glide to, or a target for focus() }. Keys left out stay as they are.
  setScene({ floor, overlay, cam } = {}) {
    if (overlay !== undefined) this.setOverlay(overlay);
    if (!this._ready) { if (floor && floor !== 'start') this._floor = floor; return; }
    if (floor === 'start') floor = this._view ? this._view.startFloor() : this._config.floor;
    if (floor && (floor === 'outdoor' || floor === 'all' || this._floors[floor]) && floor !== this._floor) this._setFloor(floor);
    if (cam && typeof cam === 'object' && ['x', 'y', 'z', 'dist'].every((k) => Number.isFinite(cam[k]))) { this._focusTo = { ...cam }; this._invalidate(); }
    else if (cam) this.focus(cam);
  }

  // No frames while the view is out of sight (a panel over it, scrolled away); the next change draws again
  pause(on) {
    this._paused = !!on;
    if (on && this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    if (!on) this._invalidate();
  }

  // Window coverings on cover entities (#479): their moving parts, posed as Home Assistant reports them
  _setupCovers(model, floorOf) {
    this._covers = [];
    model.traverse((o) => {
      const u = o.userData;
      if (!u.cover || !u.entity_id) return;
      const c = { node: o, entity: u.entity_id, floor: floorOf(o), size: { type: u.cover, h: u.cover_h, n: u.cover_n }, top: u.cover_top, parts: [] };
      o.traverse((p) => { if (p.userData.cover_part) c.parts.push({ node: p, part: p.userData.cover_part, i: p.userData.cover_i || 0 }); });
      const rest = restPose(u.cover);
      c.cur = { ...rest };
      c.to = { ...rest };
      this._ownMats(o);
      this._covers.push(c);
    });
  }

  // own material copies, so one thing can be greyed without the others that share its material
  _ownMats(root) {
    root.traverse((m) => { if (m.isMesh) m.material = Array.isArray(m.material) ? m.material.map((x) => x.clone()) : m.material.clone(); });
  }

  // no usable state: the colour fades to grey, so the resting pose doesn't read as a measurement
  _greyOut(root, grey) {
    root.traverse((m) => {
      if (!m.isMesh) return;
      for (const x of [].concat(m.material)) {
        if (!x.color) continue;
        if (x.userData.ownColour === undefined) x.userData.ownColour = x.color.getHex();
        x.color.setHex(x.userData.ownColour);
        if (grey) x.color.lerp(new THREE.Color(0x77797c), 0.8);
      }
    });
  }

  _applyCovers(hass, fresh, instant) {
    for (const c of this._covers) {
      const v = coverDrawing(hass.states[c.entity], fresh), rest = restPose(c.size.type);
      c.to = v.known ? { open: v.open, tilt: v.tilt ?? rest.tilt } : rest;
      this._greyOut(c.node, !v.known);
      if (instant) { c.cur = { ...c.to }; this._poseCover(c); }
    }
  }

  _poseCover(c) {
    for (const p of c.parts) {
      const q = posePart(c.size, p.part, p.i, c.cur.open, c.cur.tilt), n = p.node;
      if (q.z !== undefined) n.position.y = c.top + q.z;
      if (q.hide) n.scale.setScalar(0.0001);
      else n.scale.set(q.sx ?? 1, q.sz ?? 1, 1);
      if (q.tilt !== undefined) n.rotation.x = q.tilt;
    }
    this._shadowDirty = true;                          // a closed one keeps the sun out
  }

  // A tap on a covering: stop while it moves, else run it to the other end, through the host's actions only.
  // Without a usable state, or where this action isn't allowed, its details instead.
  _tapCover(entity) {
    const service = coverTap(this._hass.states[entity]);
    const act = { domain: 'cover', service, data: { entity_id: entity } };
    if (!service || (!this._dry.on && !(this._actions && actionAllowed(this._actions.allowed, act)))) return this._request({ type: 'more-info', entityId: entity });
    this._buzz();
    this._perform('cover', service, { entity_id: entity });
  }

  // Use a thing: lamps and switches toggle, the car opens its `navigate` path, the rest show their details
  _activate(entity) {
    if (!this._hass) return;
    const domain = entity.split('.')[0], nav = this._navigate && this._navigate[entity];
    if (nav) {
      this._request({ type: 'navigate', path: nav });
    } else if (domain === 'light' || domain === 'switch') { this._buzz(); this._perform(domain, 'toggle', { entity_id: entity }); }
    else if (this._covers.some((c) => c.entity === entity)) this._tapCover(entity);
    else this._request({ type: 'more-info', entityId: entity });
  }

  // A door without a sensor, standing as the house file says (`open`: degrees ajar). The model only
  // has that angle; closed, the leaf lies in its wall: of the four square angles, the nearest one that
  // puts the middle of the leaf inside a wall. It swings to the side it stands open to; a closed one
  // swings into its room.
  _freeDoor(o, twin, floor) {
    const q = o.quaternion;
    if (Math.abs(q.x) > 1e-3 || Math.abs(q.z) > 1e-3) return null;     // only leaves turned about the upright
    const deg = THREE.MathUtils.radToDeg(2 * Math.atan2(q.y, q.w));
    const norm = (a) => ((a % 360) + 540) % 360 - 180;
    const hp = new THREE.Vector3();
    o.getWorldPosition(hp);
    const frame = frameOfFloor(twin, floor), [hx, hy] = toOwn(frame, [hp.x, -hp.z]);   // plan coordinates, the floor's own (#603)
    const el = (twin.elements || []).find((e) => e.id === o.userData.element);
    const w = (el && el.size && el.size.width) || 0.8, walls = (twin.walls || {})[floor] || [];
    const at = (c, s) => { const a = THREE.MathUtils.degToRad(c); return [hx + s * Math.cos(a), hy + s * Math.sin(a)]; };
    const inWall = ([x, y]) => walls.some(({ rect: [x0, y0, x1, y1] }) => x >= x0 - 0.03 && x <= x1 + 0.03 && y >= y0 - 0.03 && y <= y1 + 0.03);
    const square = [0, 90, 180, -90].sort((a, b) => Math.abs(norm(deg - a)) - Math.abs(norm(deg - b)));
    const closed = square.find((c) => inWall(at(c, w / 2))) ?? square[0];
    let off = norm(deg - closed);
    if (Math.abs(off) < 2) {
      const room = el && (twin.rooms || []).find((r) => r.key === el.room);
      const end = (s) => at(closed + s * 80, w);
      const mid = room && toOwn(frame, room.center);
      const far = (s) => (room ? Math.hypot(end(s)[0] - mid[0], end(s)[1] - mid[1]) : -s);
      return this._doorAt(o, closed, far(1) <= far(-1) ? 80 : -80, 0);
    }
    const amount = Math.sign(off) * Math.max(Math.abs(off), 75);
    return this._doorAt(o, closed, amount, off / amount);
  }

  _doorAt(o, closed, amount, open) {
    return { node: o, entity: null, kind: 'door', amount, cur: open, to: open,
             baseQ: new THREE.Quaternion().setFromAxisAngle(THREE.Object3D.DEFAULT_UP, THREE.MathUtils.degToRad(closed)), baseP: o.position.clone() };
  }

  // Open a closed door, close an open one (a door with a sensor follows it again when it next changes)
  _toggleDoor(d) {
    d.to = d.to > 0.5 ? 0 : 1;
    this._invalidate();
  }

  // ------------------------------------------------------------- pointer
  _bindPointer() {
    const el = this._renderer.domElement;
    const ray = new THREE.Raycaster();
    let down = null, holdTimer = 0;
    // what is under the pointer: { entity, element } (a lamp, a device, a door, a window, a floor ...)
    const pick = (ev) => {
      for (const d of this._tapTags || []) {            // a now-playing or alert tag under the pointer
        if (!d.tag.show || d.tag.el.style.display === 'none') continue;
        const b = d.tag.el.getBoundingClientRect();
        if (ev.clientX >= b.left && ev.clientX <= b.right && ev.clientY >= b.top && ev.clientY <= b.bottom) return { entity: d.entity, tag: true };
      }
      const r = el.getBoundingClientRect();
      const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(p, this._camera); ray.layers.mask = this._camera.layers.mask;   // Hela huset: the outside (layer 1) is hidden
      const targets = this._hits.filter((o) => this._shows(o.userData.floorKey) && !o.userData.editRemoved);   // removed by an edit: not there
      if (this._powerOn && this._power) {
        const tubes = [...this._power.flows, this._power.feed].filter((f) => f.mesh.visible).map((f) => f.mesh);
        const ph = ray.intersectObjects(tubes, false)[0];
        if (ph) return { entity: ph.object.userData.entity_id };
      }
      if (this._floor === 'outdoor') targets.push(...this._occluders);
      const iso = this._info && this._info.iso;
      const shown = (o) => { for (let q = o; q; q = q.parent) if (q.visible === false) return false; return true; };
      const hit = ray.intersectObjects(targets, false).find((h) => h.object.visible !== false && (h.object.parent ? h.object.parent.visible !== false : true) &&
                                                                   (!iso || this._info.isoContains(h.point)) &&
                                                                   !(h.object.userData.cutWall && this._cutAt(h.point, h.object.userData.cutExt) > 0.5));
      // Lock mode (📌): only walls answer, the first one that is actually drawn where the ray meets it
      // (a lowered wall's low part counts; the parts that are lowered or faded away do not)
      if (this._lock) {
        const wh = ray.intersectObjects(this._cutMeshes.filter(shown), false)
          .find((h) => (!iso || this._info.isoContains(h.point)) && this._cutAt(h.point, h.object.userData.cutExt) <= 0.5);
        const w = wh && this._wallAt(wh.object.userData.cutPinnable, wh.point);
        return w ? { wall: w } : null;
      }
      if (!hit || hit.object.userData.occluder) return null;
      const u = hit.object.userData, door = u.doorIdx !== undefined && this._doors[u.doorIdx];
      if (door && door.kind === 'door') return { door, entity: u.entity_id || null, element: u.element || null };
      return u.entity_id || u.element ? { entity: u.entity_id || null, element: u.element || null } : null;
    };
    // a door, window or floor: the card's information panel (house-3d-info.js); other hosts get a request
    const info = (h, hold) => {
      if (this._info && h.element) { if (hold) this._info.hold(h.element); else this._info.open(h.element); return true; }
      return !!h.element && !!this._elementRequests && this._request({ type: 'element', elementId: h.element });
    };
    const sk = (type, ev) => !!(this._info && this._info.sketch && this._info.sketch.pointer(type, ev));   // drawing in room mode
    el.addEventListener('pointerdown', (ev) => {
      if (sk('down', ev)) { down = null; return; }
      if (this._edit) { down = null; return this._editor.pointer('down', ev); }
      down = { x: ev.clientX, y: ev.clientY, hit: pick(ev), held: false };
      clearTimeout(holdTimer);
      if (down.hit) {
        holdTimer = setTimeout(() => {
          if (!down) return;
          down.held = true;                            // the tap on release is off
          if (down.hit.wall) return;
          this._buzz();
          if (this._roomPop && down.hit.element) this._roomPop.close(true);
          // a lamp or a device: Home Assistant's dialog (not a toggle); a floor: room mode; a door: its panel
          if (down.hit.entity && !down.hit.door) {
            this._request({ type: 'more-info', entityId: down.hit.entity });
          } else if (!info(down.hit, true) && down.hit.entity) {
            this._request({ type: 'more-info', entityId: down.hit.entity });
          }
        }, 500);
      }
    });
    el.addEventListener('pointermove', (ev) => {
      if (sk('move', ev)) return;
      if (this._edit) return this._editor.pointer('move', ev);
      if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 8) { clearTimeout(holdTimer); down = null; }
      if (!down && ev.pointerType === 'mouse') {
        const h = pick(ev);
        el.style.cursor = h ? 'pointer' : 'grab';
        if (this._lock) this._lockMarks(h && h.wall);
      }
    });
    el.addEventListener('pointerup', (ev) => {
      if (sk('up', ev)) return;
      if (this._edit) return this._editor.pointer('up', ev);
      clearTimeout(holdTimer);
      const still = down && !down.held, h = still && down.hit;
      down = null;
      if (!h) {                                          // a tap on nothing closes the room sheet; a double tap goes home
        if (still) { if (this._roomPop) this._roomPop.close(); if (this._view && !this._lock) this._view.emptyTap(ev); }
        return;
      }
      this._emit('select', { entityId: h.entity || null, elementId: h.element || null, floor: this._floor || null });
      if (h.tag) return this._request({ type: 'more-info', entityId: h.entity });
      if (h.wall) { this._togglePin(h.wall); return this._lockMarks(h.wall); }
      if (h.door) { if (!this._noLocalTaps) this._toggleDoor(h.door); return; }   // a door opens or closes (hold for information); not in Studio: a tap changes nothing it shows
      // lamps and switches toggle on a tap (hold for information); a window or floor opens its panel
      const toggles = h.entity && /^(light|switch)\./.test(h.entity);
      if (h.element && !toggles) { if (!this._roomTap(h.element)) { if (this._roomPop) this._roomPop.close(true); info(h); } }
      else if (h.entity) this._activate(h.entity);
    });
    el.addEventListener('pointercancel', (ev) => { clearTimeout(holdTimer); down = null; sk('cancel', ev); if (this._edit) this._editor.pointer('cancel', ev); });
  }
}

// what the card (its DOM and settings code, which stay in ha-house3d) uses from here
export const internals = { THREE, ICONS, icon, FLOOR_LABELS, floorLabel, WX, TO_MS, siteFrom, b2t, OVERLAY_KEY, QUALITY_KEY, GFX_KEY, GFX_RES, gfxPrefs, autoQuality, recolor, differsFromPattern };
