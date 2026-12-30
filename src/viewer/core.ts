// @ts-nocheck — the card's renderer, ported from ha-home-studio's card (now home-studio-card.js; at 95213fb) by moving its scene
// methods here unchanged (#78). Typed edges are in index.ts and host.ts; this file stays the card's code so
// the look and behaviour stay exactly the card's. Names the host owns (its DOM, panels, config: HOST_NAMES in
// host-names.ts) read and write through to the host; see docs/viewer-contract.md section 6.
//
// Live 3D house card for Home Assistant (type: custom:home-studio-card).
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
// floors open an information panel (home-studio-info.js): sizes from the model, plus properties, links,
// notes and floor build-ups from the house register, shared with the stand-alone viewer (index.html).
// A long press on a floor shows that room on its own (room mode).
// Also: the record player spins while it plays, the garden tap sprays while the hose
// valve is open, the robot mower drives its zone while it mows, the heat pump's pipes
// glow and its label says what it does, devices with a low battery get a marker, and
// the ⚡ button shows how power flows from the main fuse box to the big consumers (in
// whichever view is open).
//
// Config:
//   model:   URL of house.glb        (default /home_studio_house/house.glb with the integration, else /local/house3d/house.glb)
//   twin:    URL of twin.json        (default /home_studio_house/twin.json with the integration, else /local/house3d/twin.json)
//   language: UI language (default: Home Assistant's; see i18n.js)
//   floor:   a floor's key from twin.json (basement, ground, upper ...) | outdoor | all
//            (view when the card opens; default the floor at garden level)
//   start:   per device type, e.g. {phone: ground, tablet: outdoor, desktop: all} (also `saved`); see home-studio-view.js
//   quality: auto | low | high       (low: no shadows, one light per lamp, 1x resolution; for slow
//                                     tablets. auto: high on iPhone/iPad and Apple GPUs, low on
//                                     Android and old GPUs, and it steps down by itself if the frame
//                                     rate drops while moving; a device found slow is remembered in
//                                     its browser storage, key home-studio-quality). ⚙ → Graphics shows
//                                     what is rendered (pixels, shadows, AO, GPU) and lets the viewer
//                                     pick quality and resolution for that browser (key home-studio-graphics)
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
//   neighbours: false: the neighbouring buildings start hidden (twin.json site.context; shown when there). Plain
//            massing (gable or flat roofs), whole near the plot and fading out with distance; the Layers menu
//            switches them (core _setNeighbours, viewer setNeighbours)
//   neighbour_fade: metres from the plot's edge at which the neighbours have faded out (default 150)
//   around: metres from the plot's edge to which the land, the streets, the map and the neighbours all reach (20 to
//            1000; default: each its own). map.radius and neighbour_fade, when given, win for theirs
//   building: how the building an apartment is in is shown (twin.json site.within, #917): whole (default), through
//            (see-through), cut (without what is above the home) or off. A floor's own view always ends under it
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
//   notes:   a to-do entity for edit mode's notes to agents (the card's edit mode; default: none, and
//            then the ✏️ button is hidden)
//   temperatures: true to show the temperature overlay from the start (default off; 📊 → 🌡️ toggles it)
//   ground:  sensor with snow, frost and wet (0-1) attributes for the ground and roofs
//            (default: none; without it the ground is only white while it snows)
//   info:    false turns the information panel off
//   room_popup: false: a tap on a room's floor opens its information panel instead of the room sheet
//            (home-studio-room.js: lamps, doors, media, machines, motion of that room; default on)
//   fallback: URL of a picture shown when the browser has no WebGL (default: a message)
//   outdoor_temperature: sensor for the temperature overlay's lawn tint (default: the temperature
//            sensor of the area `outdoor` in Home Assistant, else the weather entity's temperature)
//   smart_walls: false starts with see-through walls off (the 👻 button under ⚙ toggles them;
//            the choice is remembered per browser, key home-studio-smart)
//   api:     URL of the stand-alone register server (serve_house.py: ./api/register). In Home
//            Assistant the register comes from the home_studio integration instead.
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
import { loadPair } from './model-load.ts';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { NightSky, makeHalo } from './sky.ts';
import { growthScale, leafSeason, resolveSeason, seasonLabel, seasonState } from './season.ts';
import { t as tr, num as fnum, weatherName, compass } from './i18n.ts';
import { animateTech, applyTech, setupTech, lightScale } from './tech.ts';
import { View } from './view.ts';
import { coverDrawing, coverTap } from '../core/capabilities.ts';
import { isSimId } from '../core/sim-ids.ts';
import { posePart, restPose } from '../geom/coverings.ts';
import { actionAllowed, ViewerError } from './contract.ts';
import { forwardNames, disposeTree, disposeAny } from './host.ts';
import { HOST_NAMES } from './host-names.ts';
import { grassFor } from '../geom/grass-colour.ts';
import { differsFromPattern } from '../geom/grass-colour.ts';   // #400, shared with the editor (#437)
import { categoryOf, explodedOffsets, overrideFor, isTransparent } from './styles.ts';
import { boxOnSite, frameOfFloor, siteTwin, toOwn, toSite } from './frames.ts';
import { baseOf, byHeight, floorUnder, stack, stackWith, standsBeside } from './floor-groups.ts';
import { PROFILES, profileName, fitCaps, firstFramesVerdict, pixelRatioFor, stepDown, cameraFov, CAMERA, LENS, lensDistance, lensFov } from './profiles.ts';
import { readStored, removeStored } from './stored.ts';
import { DRY_RUN_KEY, dryRunNote, dryRunState, guardAction } from './dry-run.ts';
import { ProblemLayer } from './problem-layer.ts';
import { lampFrame, lampLight, lampState, lessMotion, SEGMENT_GREY, segmentReading } from './lamp-light.ts';
import { PeopleLayer, peopleAtStart } from './people-layer.ts';
import { RobotLayer } from './robots.ts';
import { NetworkLayer } from './network-layer.ts';
import { LiveLayers } from './live-layers.ts';
import { CameraLayer } from './camera-layer.ts';
import { age, availabilityMarks, DEFAULT_LAYERS, lampReading, layerList, oneTint, TINT_LAYERS, roomTemperatures, STALE_AFTER_MS } from './layers.ts';
import { b2t, smooth } from './maths.ts';
import { esc, picSrc } from './html.ts';
import { FLOOR_LABELS, floorLabel, icon, ICONS } from './icons.ts';
import { CUT_ROLES, isGlass, isScreen, roleOf, setNamesSayRole, showsWithFloor, WALL_ROLES } from './roles.ts';
import { FLOOR_PATTERNS, patternName, patternTexture, recolor } from './floor-patterns.ts';
import { autoQuality, GFX_KEY, GFX_RES, gfxPrefs, QUALITY_KEY } from './graphics-prefs.ts';
import './light-chunks.ts';
import { floorOutline, houseOutline, houseRects, siteFrom } from './site.ts';
import { ceilingRects } from './plain-ceiling.ts';
import { addGlow, COVER_GLOW, FAR as LAND, GLOW, glowUniforms, patchBark, patchCover, patchFar, patchGlass, YARD } from './surface-shaders.ts';
import { COVER_KINDS, coverColours, coversOutdoors, coverUniforms, freezeWater, isWater, paintCover, sheds, waterOf } from './cover.ts';
import { fallRain, fallSnow, precipObjects, RAIN_COLOUR } from './precip.ts';
import { CAP, CUT, cutAmount, cutFrame, cutUniforms, patchCutaway } from './cutaway.ts';
import { dropInnerFloorFaces } from './floor-faces.ts';
import { hangCeilings, lightCeilings, ownCeilings } from './own-ceilings.ts';
import { buildingPlace, frameMatrix, ownBox, ownXZ } from './building-place.ts';
import { buildNav, navAt, navOverlay, navSpawn } from './nav-map.ts';
import { makeFigure } from './figure.ts';
import { soilBlock, stackShadow } from './soil.ts';
import { SHADOW_STEP, onShadowGrid } from './steady-shadow.ts';
import { groundInside } from './ground-inside.ts';
import { groundMap, neighbourBlocks } from './ground-map.ts';
import { aroundDistance, WHOLE } from './around.ts';
import { fadeDistance, plotRing } from './neighbours.ts';
import { isWithin, withinObject } from './within.ts';
import { WITHIN_MODES } from '../core/within.ts';
import { allFlows, buildPower, flowMaker, powerFrame } from './power-flow.ts';
import { EnergyFlow } from './energy-flow.ts';
import { chimneySmoke, fireflies, firefliesFrame, smokeFrame } from './garden-life.ts';
import { birdFlock, birdsFrame, buildSleigh, sleighFrame } from './flights.ts';
import { lampMaterials, streetLamps, trafficCar, trafficFrame } from './traffic.ts';
import { fireworksFrame, rocketPool } from './fireworks.ts';
import { snowmanFigure, snowmanSpot } from './snowman.ts';
import { WX, SKY_GREY, cloudLight } from './weather.ts';
import { boltGeometry } from './lightning.ts';
import { adventWindows, eaveBulbs, wreathOn } from './christmas.ts';

export { esc, picSrc };

const VIEW_DIR = new THREE.Vector3(-0.353, 0.788, 0.504).normalize();   // from the south-west, 52° up
const BEARING = { n: 0, ne: 45, e: 90, se: 135, s: 180, sw: 225, w: 270, nw: 315 };
const WARM = [1.0, 0.78, 0.52];

const BUILDUP_GAP = 0.35;      // how far apart a build-up's layers float when lifted apart (#37), metres
const BUILDUP_BASE = 1.5;      // and how high the lowest floats over the floor: above the cut walls

const TO_MS = { 'km/h': 1 / 3.6, 'm/s': 1, 'mph': 0.447, 'kn': 0.514, 'ft/s': 0.305 };
const SIM_GROUND = 'sensor.home_studio_simulated_ground';  // stands in for the ground-cover sensor while simulating without one

// Temperature overlay: a diverging scale, blue (cold) - grey (the comfortable middle) - red (warm),
// from the dataviz reference palette. Indoors centred on 21 °C (18.5 full blue, 23.5 full red);
// outdoors its own range, centred on 10 °C (-5 full blue, 25 full red).
const TEMP = { cold: new THREE.Color('#2a78d6'), mid: new THREE.Color('#f0efec'), warm: new THREE.Color('#e34948'),
               inside: [21, 2.5], outside: [10, 15] };
function tempColor(v, [mid, span]) {
  const t = THREE.MathUtils.clamp((v - mid) / span, -1, 1);
  return TEMP.mid.clone().lerp(t < 0 ? TEMP.cold : TEMP.warm, Math.abs(t));
}
const OVERLAY_KEY = 'home-studio-overlays2';     // v2: all overlays off by default (the first key saved temperature on)

export class HouseCore {
  // ------------------------------------------------------------------ the viewer's own (#78)
  // `host` is the card (ha-home-studio) or, for any other host, a BareHost (host.ts). Every name the host owns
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
    this._gables = true;
    this._lens = {};
    this._viewLens = null;
    if (this._opts.walls) this._takeWalls(this._opts.walls);
    if (this._opts.lens) this._takeLens(this._opts.lens);
    this._showTemps = this._config.temperatures === true;
    this._showBat = this._config.batteries === true;
    this._showDev = false;
    // twin layers (#242): lighting and availability here, temperature is _showTemps (the host may replace them)
    const startLayers = oneTint(layerList(this._opts.layers ?? this._config.layers ?? DEFAULT_LAYERS));
    this._lightLayer = startLayers.includes('lighting');
    this._showAvail = startLayers.includes('availability');
    if (startLayers.includes('temperature')) this._showTemps = true;
    else if (startLayers.includes('air_quality') || startLayers.includes('occupancy')) this._showTemps = false;     // both colour the rooms: the layer asked for
    this._availTags = [];
    this._showProblems = startLayers.includes('problems');
    this._problemLayer = new ProblemLayer(this);
    this._energyFlow = new EnergyFlow(this);            // panels, battery and export, when the host tells of them (#960)
    this._energyFlow.picture = this._opts.energy ?? null;
    this._wantPower = startLayers.includes('energy');
    this._robots = new RobotLayer(this);                // mowers and vacuums that say where they are (#949)
    this._robots.on = startLayers.includes('robots');
    this._network = new NetworkLayer(this);              // the radio map the host gives (#968)
    this._network.on = startLayers.includes('network');
    this._peopleLayer = new PeopleLayer(this);           // people a radar sees, and who is in which room (#967)
    this._peopleLayer.on = peopleAtStart(!!this._config.guest, startLayers, !!(this._opts.layers ?? this._config.layers));
    this._live = new LiveLayers(this);                   // air quality and what else the house says (#970)
    this._live.set(startLayers);
    this._cameraLayer = new CameraLayer(this);              // cameras' boxes and what they see (#969)
    this._showNeighbours = this._config.neighbours !== false;   // the neighbours' houses (#691; the host may replace it)
    const bw = this._config.building;
    this._withinMode = bw === false ? 'off' : WITHIN_MODES.includes(bw) ? bw : 'whole';   // the building round the home (#917)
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
    this._cameraLayer.close();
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
    if (!this._hass) this._peopleLayer.apply();       // no source: nobody is shown
    if (!this._hass || this._hassDue) return;
    this._hassDue = true;
    const go = () => {
      if (!this._hassDue || this._disposed) return;
      this._hassDue = false;
      cancelAnimationFrame(raf); clearTimeout(to);
      if (this._ready) this._applyStates();
      else { this._alarmHook(this._simHass()); if (this._dash) this._dash.hass(this._simHass()); }   // the alarm chip and view-only lock (home-studio-alarm.js)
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
    if (r.type === 'more-info' && this._cameraLayer.guards(r.entityId)) { this._cameraLayer.open(r.entityId); return true; }   // a guest sees no camera (#969)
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
    try { stored = readStored(DRY_RUN_KEY); } catch (e) { /* no storage */ }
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
    if (this._dry.on && !(a && a.simulated)) {       // dry run (#407): the single guard; nothing is sent, nothing faked (simulated states send nothing)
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

  // the pair: the one reload() already fetched and checked, else fetched now (model-load.ts says why one fails)
  async _load() {
    const pre = this._preloaded;
    this._preloaded = null;
    const { gltf, twin, pair } = pre || await loadPair(this._modelSrc || {}, String(this._config.version || '1'), this._strict);
    for (const w of pair.warnings) console.warn('house viewer:', w);
    this._pair = pair;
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
    this._emit('error', { code: e.code, message: e.message, ...(e.detail && { detail: e.detail }) });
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
    if (this._config.poster && await this._posterStart()) return;   // the card's poster: stills first (home-studio-poster.js)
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
      console.error('home-studio-card', err);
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
    this._energyFlow.ready();
    if (this._wantPower) this._setPower(true);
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
    this._cameraLayer.close();                       // another view: no more pictures (#969)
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
    this._problemLayer.clear();
    this._robots.clear();
    this._network.clear();
    this._peopleLayer.clear();
    this._live.clear();
    this._cameraLayer.dispose();
    for (const el of this._tags || []) if (el && el.el && el.el.remove) el.el.remove();
    // what the core put into the host's DOM (a reload keeps the host, so none of it may stay behind)
    for (const el of [this._dryEl, this._buildupBtn, this._seasonEl, this._actEl, this._view && this._view.saveBtn,
      this._view && this._view.forgetBtn, this._view && this._view.homeBtn]) if (el && el.remove) el.remove();
    this._events.clear();
    if (!this._keepHost) this._detach();                // the host lets go (the bare host removes its wrap); not on a reload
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
    setNamesSayRole(!roles);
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
    if (dropped) console.debug('home-studio-card: dropped ' + dropped + ' hidden faces in the floors');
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
    this._buildWithin();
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
      if (l.glow_only) sources = [];                   // one of a strip's many parts: its bar only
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
        ball.userData = { entity_id: l.main || l.entity, floorKey: l.floor };   // a strip's part is tapped as the strip
        floor.node.add(ball);
        this._hits.push(ball);
      }
      // one entity can have lamps in several places (three light strings on one plug), each with its own lights
      const lamp = this._lamps[l.entity] || (this._lamps[l.entity] = { def: l, parts: [], ...lampLight(l.entity, WARM) });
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
        this._doors.push({ node: o, entity: o.userData.entity_id, kind: k, slides: k === 'slide' && roleOf(o) === 'door',   // a sliding door opening (#357) taps like a door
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
    try { removeStored('home-studio-pins'); } catch (e) { /* private mode */ }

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
      for (const e of [r.temperature, r.humidity, r.co2, r.pm25, r.voc]) at(e, r.floor, c);
    }
    for (const m of twin.motion || []) {
      const r = (twin.rooms || []).find((x) => x.key === m.room && x.floor === m.floor);
      if (r) at(m.entity, m.floor, b2t([r.center[0], r.center[1], r.center[2] + 0.6]));
    }
    for (const l of [...(twin.locks || []), ...(twin.contacts || [])]) at(l.entity, l.floor, b2t(l.point));
    for (const l of twin.leaks || []) at(l.entity, l.floor, b2t([l.point[0], l.point[1], l.point[2] + 0.5]));
    for (const l of twin.lamps || []) for (const e of l.main ? [l.entity, l.main] : [l.entity]) at(e, l.floor, b2t(l.points[0]).add(new THREE.Vector3(0, 0.3, 0)));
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
      let k = o.userData.kind;
      if (k === 'car') {
        this._car = { node: o, battery: o.userData.entity_id, presence: o.userData.presence, lock: o.userData.lock };
        if (o.userData.navigate) (this._navigate = this._navigate || {})[o.userData.entity_id] = o.userData.navigate;
        return;
      }
      if (k === 'mower') { this._mower = { node: o, baseP: o.position.clone(), baseQ: o.quaternion.clone(), entity: o.userData.entity_id,
                                            activity: o.userData.activity, charging: o.userData.charging, location: o.userData.location,
                                            floor: floorOf(o), mode: 'dock', s: 0 }; return; }
      if (k === 'vacuum') k = 'running';               // a robot vacuum shows that it runs as a machine does (#948)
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
        const small = lightScale(box.getSize(new THREE.Vector3()));      // #981: a smaller light over a small thing
        dot.scale.setScalar(small);
        dot.position.copy(o.worldToLocal(new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y + 0.15 * small, (box.min.z + box.max.z) / 2)));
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
    this._tech = setupTech(this, model);                // batteries, inverters, printers, sensor tags (#961, #971: tech.ts)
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

    this._cameraLayer.setup(twin);                      // #969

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
    const group = new THREE.Group();
    group.visible = false;
    this._scene.add(group);
    const mk = flowMaker(group);
    const flows = twin.power.filter((p) => this._floors[p.floor]).map((p) => mk(p, COL[p.kind] || '#cccccc'));
    flows.forEach((f, i) => { f.off = (i - (flows.length - 1) / 2) * 0.06; });
    const feed = mk({ sensor: g.sensor, label: tr('Grid') }, COL.grid);
    feed.feed = true;
    this._power = { g, flows, feed, group, total: 0, dirty: true, mk };
    feed.tag = this._addTag('pw grid', g.floor, b2t(g.box));
    feed.tag.any = true;
    for (const f of flows) { f.tag = this._addTag('pw', f.def.floor, b2t(f.def.point)); f.tag.any = true; }
  }

  _setTemps(on) {
    this._showTemps = !!on;
    if (on && this._powerOn) this._setPower(false);
    if (on) this._live.drop(TINT_LAYERS);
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
    if (this._showProblems) for (const e of this._problemLayer.entities()) told.add(e);
    const marks = this._showAvail ? availabilityMarks(Object.keys(this._where).filter((e) => !told.has(e) && !isSimId(e)), hass.states, this._freshOpts()) : [];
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

  // the problems layer (#395, problem-layer.ts). Not while the card's replay is collecting which entities it reads:
  // this looks at all of them.
  _applyProblems(hass) {
    if (!this._recordIds && hass) this._problemLayer.apply(hass);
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
    if (this._showProblems) on.push('problems');
    if (this._ready ? this._powerOn : this._wantPower) on.push('energy');
    if (this._robots.on && this._robots.any) on.push('robots');
    if (this._network.on && this._network.any) on.push('network');
    if (this._peopleLayer.on && this._peopleLayer.any) on.push('people');
    return on.concat(this._live.shown());
  }

  // Exactly these layers on (unknown ids ignored); the host's buttons follow through _saveOverlays.
  setLayers(ids) {
    const want = oneTint(layerList(ids), this.layers());
    this._live.set(want);
    this._lightLayer = want.includes('lighting');
    this._showAvail = want.includes('availability');
    this._showProblems = want.includes('problems');
    if (!this._showProblems) this._problemLayer.clear();
    if (this._robots.any) { this._robots.on = want.includes('robots'); this._robots.apply(); }
    this._network.show(want.includes('network'));
    if (this._peopleLayer.any) this._peopleLayer.show(want.includes('people'));
    const power = want.includes('energy');
    this._wantPower = power;
    this._showTemps = want.includes('temperature');
    if (!!this._powerOn !== power && (this._ready || !power)) this._setPower(power);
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
    const want = !!(this._showTemps || this._showAvail || this._showProblems || this._live.any) && !this._disposed;
    if (want === !!this._layerTimer) return;
    clearInterval(this._layerTimer);
    this._layerTimer = want ? setInterval(() => {
      if (this._disposed || !this._hass || !this._ready) return;
      const h = this._simHass();
      this._applyTemps(h);
      this._applyTempLabels(h, (e, unit, dec) => { const st = e && h.states[e]; const v = st ? parseFloat(st.state) : NaN; return Number.isFinite(v) ? fnum(v, dec, dec) + unit : null; });
      this._applyProblems(h);
      this._applyAvail(h);
      this._live.apply(h);
      this._invalidate();
    }, 30000) : null;
  }

  _emitLayers() {
    const now = this.layers();
    if (now.join() !== this._layersKey) { this._layersKey = now.join(); this._emit('layers', { layers: now }); }
  }

  _setPower(on) {
    this._powerOn = on;
    if (on) this._live.drop(TINT_LAYERS);
    this._powerBtn.classList.toggle('on', on);
    if (this._saveOverlays) this._saveOverlays(this._ready);
    if (this._events) this._emitLayers();
    this._energyFlow.shown(on);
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
    if (!P || !this._powerOn || this._energyFlow.apply() || !P.g) return;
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
    if (this._power.g) buildPower(this._power, { floors: this._floors, base: this._base, site: this._site, shows: (k) => this._shows(k) });
    this._energyFlow.build();
  }

  _powerFrame(dt) {
    if (!this._power || !this._powerOn) return false;
    return powerFrame(this._power, dt, this._floors, () => this._buildPower(), this._energyFlow.still);
  }

  // A lamp that runs an effect whose look is not known is drawn steady, with the effect's name on a tag (#964)
  _effectTags() {
    const tags = this._fxTags || (this._fxTags = new Map());
    for (const [e, { named }] of Object.entries(this._lamps)) {
      let t = tags.get(e);
      if (!named) { if (t) { t.el.remove(); this._tags.splice(this._tags.indexOf(t), 1); tags.delete(e); } continue; }
      const w = this._where[e];
      if (!w) continue;
      if (!t) { t = this._addTag('fx', w.floor, w.pos.clone().add(new THREE.Vector3(0, 0.15, 0))); t.el.dataset.effect = e; tags.set(e, t); }
      this._setTag(t, `✨ ${esc(named)}`, true);
    }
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
    this._cameraLayer.close();
    this._floor = key;
    if (this._viewLens != null) { this._viewLens = null; this._relens(); }     // a saved view's lens ends with it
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
      const c = key === 'outdoor' ? this._outdoorAt() : this._centerOf(fk), W = key === 'outdoor' ? this._withinSize() : null;
      if (this._game) this._gameFloor(this._vf(key));     // the figure moves to that floor; the camera stays on it
      else {
        this._focusTo = { x: c.x, z: c.z, y: W ? W.y : focusY + 0.2, dist: key === 'outdoor' ? this._outdoorDist() : this._viewDist(fk) };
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

  // A detached building's place on the site and boxes in its own metres: building-place.ts
  _buildingPlace(name) { return buildingPlace(name, this._floors, this._twin, this._site); }
  _ownBox(o, frame, box) { return ownBox(o, frame, box); }
  _ownXZ(frame, p) { return ownXZ(frame, p); }
  _frameMatrix(frame) { return frameMatrix(frame); }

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
    return 34 * size * this._floorFit(k) * this._lensDist();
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

  // what an object is (glTF extras role, else its name); home-studio-info.js uses it too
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
    const tv = Math.tan(THREE.MathUtils.degToRad(cameraFov(this._camera.aspect)) / 2), th = tv * this._camera.aspect;
    const near = this._lensDist() * Math.min(1, Math.max(0.222 / tv, 0.6 * 0.344 / th));   // (1 at a 25 degree, 1.55:1 card)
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
    try { localStorage.setItem('home-studio-smart', on ? 'on' : 'off'); } catch (e) { /* private mode */ }
    if (this._smartBtn) this._smartBtn.classList.toggle('on', this._smartWalls);
    this._toast(on ? tr('Walls near the camera turn see-through') : tr('Walls are always whole'));
    this._invalidate();
  }

  _setFullWalls(on) {
    this._fullWalls = !!on;
    try { localStorage.setItem('home-studio-walls', on ? 'full' : 'cut'); } catch (e) { /* private mode */ }
    if (this._wallsBtn) this._wallsBtn.classList.toggle('on', this._fullWalls);
    if (!this._ready) return;
    this._gameWalls();
    if (this._info && this._info.iso) this._info._isoBar();
    this._shadowDirty = true;
    this._invalidate();
  }

  // The walls as the host asks (MountOptions.walls, HouseViewer.setWalls; #831): whole or cut, lowered in front of
  // the camera or not, and the roof's gables with a floor or not. Nothing is remembered in the browser here:
  // the card's own choice (home-studio-walls, home-studio-smart) is another view's.
  _takeWalls(w) {
    if (typeof w.whole === 'boolean') this._fullWalls = w.whole;
    if (typeof w.lower === 'boolean') this._smartWalls = w.lower;
    if (typeof w.gables === 'boolean') this._gables = w.gables;
  }

  _setWalls(w) {
    const is = () => `${this._fullWalls}|${this._smartWalls}|${this._gables}`, was = is();
    this._takeWalls(w);
    if (!this._ready || is() === was) return;
    this._gameWalls();
    this._shadowDirty = true;
    this._invalidate();
  }

  // What stands on a floor's ceiling, in the roof or on it (a chimney or an aerial drawn as a thing of its own), goes
  // with the roof: it hung in the air over a floor view. That is: over the top of everything the floor's walls
  // reach up to (in a room open to the ridge, its gable walls). Found the first time it is asked for.
  _hideAloft(hide) {
    if (!this._aloft) {
      if (!hide) return;
      this._aloft = [];
      this._model.updateMatrixWorld(true);
      const tops = {}, box = new THREE.Box3();
      for (const u of this._uppers) if (!u.ext && !u.ceiling && u.floor && roleOf(u.node) === 'wall_upper') tops[u.floor] = Math.max(tops[u.floor] ?? -Infinity, box.setFromObject(u.node).max.y);
      this._model.traverse((o) => {
        if (roleOf(o) !== 'furniture') return;
        let floor = null;
        for (let p = o.parent; p; p = p.parent) {
          if (p.userData.exterior || roleOf(p) === 'furniture') return;
          floor ??= p.userData.floor || null;
        }
        if (tops[floor] !== undefined && box.setFromObject(o).min.y >= tops[floor] - 0.02) this._aloft.push(o);
      });
    }
    for (const o of this._aloft) o.visible = !hide;
  }

  // --- the lens (#832): the camera's angle, degrees up and down as on a landscape screen. orbit: round the house
  // (absent: 25, wider on a narrow screen, cameraFov); walk: at eye height (absent: 72).
  // The camera moves in or out with it, so what it looks at keeps its size.
  _takeLens(l) {
    for (const k of ['orbit', 'walk']) {
      if (l[k] === null) delete this._lens[k];
      else if (Number.isFinite(l[k])) this._lens[k] = THREE.MathUtils.clamp(l[k], LENS.min, LENS.max);
    }
  }

  _setLens(l) {
    this._takeLens(l);
    if (l.orbit !== undefined) this._viewLens = null;
    this._relens();
  }

  // the camera round the house with the lens now, at the distance that keeps the size of what it looks at
  _relens() {
    if (!this._controls) return;
    const now = this._lensDist(), was = this._lensAway ?? now, k = now / was;
    this._lensAway = now;
    this._controls.maxDistance = Math.max(80, this._within ? this._withinReach() : 0) * Math.max(1, now);
    this._controls.minDistance = 2.5 * Math.min(1, now);
    if (Math.abs(k - 1) > 1e-9 && !(this._game && this._game.cam === 'first')) {
      for (const f of new Set([this._focus, this._focusTo])) if (f) f.dist *= k;
      const t = this._controls.target;
      this._camera.position.sub(t).multiplyScalar(k).add(t);
      this._controls.update();
    }
    this._aimLens();
    this._invalidate();
  }

  // a saved view's own lens (ViewCamera.fov), with its camera placed as it was saved; null: the person's own again
  _setViewLens(fov) {
    this._viewLens = fov ?? null;
    this._lensAway = this._lensDist();
    this._relens();
  }

  // the angle and the reach of the camera for its canvas and lens
  _aimLens() {
    const c = this._camera, walk = this._game && this._game.cam === 'first';
    c.fov = walk ? this._lens.walk ?? Math.max(72, cameraFov(c.aspect)) : lensFov(c.aspect, this._viewLens ?? this._lens.orbit);
    c.far = Math.max(CAMERA.far, (this._around() ?? 0) + CAMERA.far, this._within ? this._withinReach() * 2 : 0) * Math.max(1, this._lensDist());
    c.updateProjectionMatrix();
  }

  // how much further away (or closer) than with the normal lens
  _lensDist() { return lensDistance(this._camera.aspect, this._viewLens ?? this._lens?.orbit); }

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

  // Wall edits (the card's edit mode): the walls the model has, less the ones moved or removed (gone: [{floor,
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
      const r = segmentReading(lampReading(eid, hass.states[eid], this._lightLayer !== false, fresh), lamp.def.main && hass.states[lamp.def.main]);
      lamp.grey = lamp.def.main !== undefined && r.freshness !== 'ok' && r.freshness !== 'stale';
      lampState(lamp, r, lamp.def.color || WARM, !!instant, performance.now());
    }
    this._effectTags();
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
      r.to = !this._live.colours && r.sensors.some(isOn) ? 1 : 0;      // (its glow would change what the live layer's colour says)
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
        : (v === 'on' || (v === 'cleaning' && d.node.userData.kind === 'vacuum') ? 1 : 0);
      if (d.kind === 'heatpump') {
        const tap = isOn(d.u.tap), heat = v === 'on', boost = isOn(d.u.boost);
        const num = (e) => { const x = parseFloat(hass.states[e] && hass.states[e].state); return Number.isFinite(x) ? Math.round(x) + '°' : ''; };
        const what = tap ? `<b>${tr('hot water')}${boost ? ` (${tr('boost')})` : ''}</b> ${num(d.u.hot_water)}` : heat ? `<b>${tr('heating')}</b> ${num(d.u.supply)}` : tr('idle');
        const hw = num(d.u.hot_water);                     // the hot water's temperature, when its sensor has one
        this._setTag(d.tag, `${esc(d.u.label || tr('Heat pump'))} · ${what}${hw && !tap ? ` <small>${tr('HW')} ${hw}</small>` : ''}`, true);
        d.to = tap ? 2 : heat ? 1 : 0;
      }
      if (d.tag && (d.rem || d.status) && !d.node.userData.progress) {   // (with progress: tech.ts)                // '42 min' (or '1 h 05') while it runs; '✓ done' when it has finished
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
    applyTech(this, hass);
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
    this._cameraLayer.apply(hass);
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
    this._applyProblems(hass);
    this._robots.apply();
    this._peopleLayer.apply();
    this._applyAvail(hass);
    this._live.apply(hass);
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
    const chosen = this._around(), FAR = chosen ?? LAND;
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
      for (const d of [0.5, 1, 2, 3, 4.5, 6, 8, 10.5, 13.5, 17, 21, 40, 70, 120, 200, 320, 500, FAR]) { if (d > FAR) continue; v.add(a0 - d); v.add(a1 + d); }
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
    const far = (mat) => { const m = mat.clone(); chosen === null ? patchFar(m, rect) : patchFar(m, rect, FAR, FAR * WHOLE); return m; };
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
  // neighbours (site.context, outlines from OpenStreetMap or a survey) stand round it as plain massing that fades out
  // with distance from the plot (#691); context only. They are built whenever the twin has them and shown while
  // _showNeighbours (`neighbours: false` starts hidden; _setNeighbours switches). Both are children of the ground plate,
  // so they hide with it.
  // the distance chosen for all that is round the plot (#894), or null: each its usual one
  _around() { return aroundDistance(this._opts.around ?? this._config.around); }

  _mapAndContext() {
    const geo = this._site.geo;
    if (this._saveOverlays) this._saveOverlays(false);     // the host's menu: whether this house has neighbours (after a reload too)
    if (!geo) return;
    const m = this._config.map, mc = typeof m === 'string' ? { tiles: m } : m && typeof m === 'object' && typeof m.tiles === 'string' ? m : null;
    // http(s), or relative to the page (a proxy of the page's own server, #692); no other scheme
    if (mc && /\{z\}/.test(mc.tiles) && (/^(https?:)?\/\//.test(mc.tiles) || !/^[a-z][\w+.-]*:/i.test(mc.tiles))) this._buildMap(geo, mc);
    if (this._site.context) this._buildNeighbours(this._site.context);
  }

  // the neighbours shown or hidden, at once (no new scene); the host's menu follows through _saveOverlays
  _setNeighbours(on) {
    this._showNeighbours = !!on;
    if (this._neighbours) this._neighbours.visible = this._showNeighbours;
    if (this._saveOverlays) this._saveOverlays(false);
    this._shadowDirty = true;
    this._invalidate();
  }

  // The building the home is in (#917, twin.json site.within): context round the model, of its own in the scene (the
  // ground may be hidden while it is not). How much of it is drawn follows the mode and the floor shown (_showWithin).
  _buildWithin() {
    const w = this._site.within;
    if (!w) return;
    const b = (this._within = withinObject(w));
    this._scene.add(b.group);
    // the view may be moved over all of it, and shadows are cast from all of it
    const P = this._pan, { min, max } = b.box;
    this._pan = { x0: Math.min(P.x0, min.x), x1: Math.max(P.x1, max.x), z0: Math.min(P.z0, min.z), z1: Math.max(P.z1, max.z) };
    this._showWithin();
  }

  _showWithin() {
    if (!this._within) return;
    const g = this._game, full = !!g && g.cam === 'first', outside = full || this._floor === 'outdoor';
    const changed = this._within.show({ mode: this._withinMode, floor: outside ? null : this._floor === 'all' ? this._base : this._vf(this._floor) });
    // the sun's shadows reach round the whole building from outside, round the home else
    const { min, max } = this._within.box, wide = outside && this._withinMode !== 'off';
    const R = wide ? Math.min(70, Math.max(16, Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2 + 4)) : 16, cam = this._sun.shadow.camera;
    this._sunAway = wide ? 40 + R : 40;
    if (cam.right !== R) { Object.assign(cam, { left: -R, right: R, top: R, bottom: -R, far: this._sunAway + Math.max(40, R) }); cam.updateProjectionMatrix(); this._shadowDirty = true; }
    if (changed) { this._shadowDirty = true; this._invalidate(); }
  }

  // how the building is shown, at once (no new scene); outside, the view follows what is to be seen
  _setWithin(mode) {
    if (!WITHIN_MODES.includes(mode) || mode === this._withinMode) return;
    const was = this._withinSize();
    this._withinMode = mode;
    if (!this._within) return;
    this._showWithin();
    const now = this._withinSize();
    if (this._ready && this._floor === 'outdoor' && !this._game && !!was !== !!now) this._setFloor('outdoor');
    if (this._saveOverlays) this._saveOverlays(false);
  }

  // how far off the camera may go round it
  _withinReach() { const { min, max } = this._within.box; return Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) * 4; }

  // the building's middle and reach (m) for the outside view, or null when it is not shown
  _withinSize() {
    if (!this._within || this._withinMode === 'off') return null;
    const { min, max } = this._within.box;
    return { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2, r: Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2 };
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
    const map = groundMap(geo, mc.radius === undefined ? { ...mc, around: this._around() } : mc, { site: this._site, low: this._low, renderer: this._renderer, labels: this._labelLayer,
      add: (mesh) => this._worldGroup('Map').add(mesh), gone: () => this._disposed, redraw: () => this._invalidate() });
    if (map) this._map = map;
  }

  _buildNeighbours(list) {
    const t = this._twin && this._twin.site || {};
    const own = this._opts.neighbourFade ?? this._config.neighbour_fade;
    const meshes = neighbourBlocks(list, this._site, { fade: fadeDistance(own), ring: plotRing(t), around: own === undefined ? this._around() : null });
    if (!meshes) return;
    const grp = (this._neighbours = this._worldGroup('Neighbours'));
    for (const m of meshes) grp.add(m);
    grp.visible = this._showNeighbours !== false;
    if (this._saveOverlays) this._saveOverlays(false);
  }

  _streetLamps(s, gb) { streetLamps(s, gb, this._site, (this._lampMats ||= lampMaterials()), this._streets); }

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
    ({ rain: this._rain, snow: this._snow } = precipObjects(n));
    this._scene.add(this._rain, this._snow);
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
    // roofs go darker and shinier (which surfaces, and how: cover.ts)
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
      this._model.updateMatrixWorld(true);
      this._model.traverse((o) => {
        if (!o.isMesh || Array.isArray(o.material) || ground.has(o) || (this._car && this._car.node && o.parent && this._isUnder(o, this._car.node))) return;
        // not what belongs to an entity (a charger, the mower, a door) or fades with the walls above the cut:
        // their animations hold on to their materials
        for (let q = o; q; q = q.parent) if (q.userData && (q.userData.entity_id || q.userData.ownMat || q.userData.upper)) return;
        const m = o.material;
        if (!m || !coversOutdoors(m, o.name)) return;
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
        if (!this._low && this._config.leaves !== false && !m.userData.cutPatched && /^(Trunk|Stam|Pine bark|Pine bark grey|Birch bark|Björkstam)$/.test(m.name) && !barks.has(m)) {
          barks.add(m);
          patchBark(m, /^(Birch|Björk)/.test(m.name));
        }
        const kind = (m.userData && m.userData.cover) || COVER_KINDS[m.name];
        if (kind && !this._groundMats.some((x) => x.m === m)) {
          const { u, leaf } = coverUniforms(m, kind, { sky: this._glassSky, rain: () => (this._rainU ||= { value: new THREE.Vector2() }),
            season: this._seasonU, sway: this._swayU, leaves: this._config.leaves !== false, detail: !this._low });
          patchCover(m, u, leaf);
          this._groundMats.push({ m, u, kind, base: m.color.clone(), rough: m.roughness ?? null, sheds: sheds(m.name) && !leaf });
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
    // the card's windows are those of its information panel, once it has loaded; BareHost has the twin's (as _adventStars, #648)
    const els = this._info ? this._info.els : this._elementRequests ? this._twin.elements : null;
    if (!els) return [];
    const fp = this._site.footprint, mx = (fp.x0 + fp.x1) / 2, mz = (fp.z0 + fp.z1) / 2;
    this._spillAt = [...els.values()].filter((e) => e.kind === 'window' && e.box && !(this._floors[e.floor] || {}).frame).map((e) => {
      const [x0, y0, z0, x1, y1] = e.box, cx = (x0 + x1) / 2, cz = -(y0 + y1) / 2, w = Math.max(x1 - x0, y1 - y0);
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
    this._sun.intensity = 3.0 * day * cloudLight(c).sun;
    // after dark the sun's light follows the moon instead, faint and cool: roof slopes and walls keep
    // their shape (they were one black silhouette) and the moon casts soft shadows
    this._keyDir = null;
    if (this._sky) this._sky.place(this._now(), Number(((this._hass && this._hass.config) || {}).latitude ?? this._site.latitude) || 52,
                                   Number(((this._hass && this._hass.config) || {}).longitude ?? this._site.longitude) || 0, this._sunEl ?? 35, this._sunAz ?? 200,
                                   Math.max(c, w.fog, w.rain, w.snow));
    this._rainbow();
    if (this._ceilMat) this._ceilMat.emissiveIntensity = this._ceilGlow();
    if (this._ownCeil) lightCeilings(this._ownCeil, this._ceilGlow());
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
    this._fill.intensity = 0.9 * day * cloudLight(c).fill;
    this._hemiBase = (0.3 + 0.7 * day + 0.25 * (this._sky ? this._sky.moonlight : 0)) * cloudLight(c).hemi * (this._scene.environment ? 0.85 : 1);
    if (this._scene.environment) this._scene.environmentIntensity = 0.01 + 0.17 * day * day;   // next to nothing at night
    this._hemi.intensity = this._hemiBase;
    const clear = new THREE.Color().setRGB(0.45 + 0.45 * day, 0.55 + 0.38 * day, 0.9 + 0.1 * day);
    this._hemi.color.copy(clear).lerp(new THREE.Color().setScalar(0.5 + 0.4 * day), cloudLight(c).grey).lerp(new THREE.Color(1, 0.78, 0.7), 0.35 * gold);
    // the sky behind the model: blue on a clear day, grey when overcast, dark blue at night
    const mix = (dayClear, dayGrey, night) => new THREE.Color(night).lerp(new THREE.Color(dayClear).lerp(new THREE.Color(dayGrey), c), day);
    const top = mix('#8fbfe6', SKY_GREY.top, '#0d1524'), bottom = mix('#d9e9f5', SKY_GREY.bottom, '#1b2536');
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
    if (this._rain) this._rain.material.color.setHex(RAIN_COLOUR).multiplyScalar(0.22 + 0.78 * day);
    if (this._snow && this._snow.material.color) this._snow.material.color.setHex(this._snowHex ?? (this._snowHex = this._snow.material.color.getHex())).multiplyScalar(0.35 + 0.65 * day);
    w.gDirty = true;                                  // the snow's glow follows daylight
    this._shadowDirty = true;
  }

  _paintGround() {
    const { snow, frost, wet } = this._wx.g, day = this._day ?? 1;
    this._snowman(snow);
    // snow: white patches that close up as it deepens; frost: a fine pale grain
    // after dark the snow is moonlit, not glaring: the night light is set so that dark grass still shows,
    // and snow, three times as light, stood out white as by day
    const dusk = 1 - day, colours = coverColours(day);
    COVER_GLOW.value = 0.25 * dusk;                   // as light as the snow on the unlit night lawn (below)
    if (!this._water) {
      this._water = [];
      const seen = new Set();
      this._model.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (isWater(m) && !seen.has(m)) {
        seen.add(m); this._water.push(waterOf(m));
      } });
    }
    if (this._water.length) {
      const h = this._hass, f = h && h.config && h.config.unit_system && h.config.unit_system.temperature === '°F', t = this._wx.temp;
      const c = Number.isFinite(t) ? (f ? (t - 32) / 1.8 : t) : 10;
      freezeWater(this._water, c, snow, colours.snow, day);
    }
    for (const s of this._groundMats) {
      paintCover(s, this._wx.g, colours, this._seasonU.value);
      if (this._outTint && s.kind === 'grass') s.m.color.lerp(this._outTint, 0.75);   // temperature overlay: the lawn shows the outdoor temperature
    }
    for (const g of this._ground) {                   // the unlit night version of the ground follows
      g.base.copy(g.lit.color);
      g.flat.color.copy(g.base).multiplyScalar(0.10 + 0.5 * day).multiply(this._flatTint(day));
      for (const sm of Object.values(this._soil || {})) if (sm) sm.material.emissiveIntensity = 0.12 * (1 - day);
      if (g.flatU) g.flatU.color.value.copy(g.cover.color.value).multiplyScalar(Math.min(1, 0.25 + 0.9 * day));   // snow about 2.5 times as light as grass
    }
  }

  // What moves in the garden and over it (garden-life.ts, flights.ts, traffic.ts, fireworks.ts): the records are kept here,
  // the frame functions take what they need to know of the view from this
  _outsideView() {
    return { day: this._day ?? 1, floor: this._floor, game: this._game, model: this._model, site: this._site, low: this._low, invalidate: () => this._invalidate() };
  }

  _setupSmoke(map) {
    const opt = this._config.chimney_smoke;
    if (opt === false || this._config.weather === false) return;
    const smoke = chimneySmoke(this._model, map, this._low, opt, this._scene);
    if (smoke) this._smoke = smoke;
  }

  _setupFlies() {
    if (this._config.fireflies === false || this._config.weather === false) return;
    this._flies = fireflies(this._site, this._low);
    this._scene.add(this._flies.pts);
  }

  _setupBirds() {
    if (this._config.birds === false || this._poster) return;
    this._birds = birdFlock(this._scene);
  }

  _birdsFrame(now, w) { return birdsFrame(this._birds, now, w, this._outsideView()); }

  // (_sleighForce = true shows it any night)
  _sleighFrame(now, w) {
    this._sleigh ||= { flight: null, nextAt: null, seed: 11 };
    return sleighFrame(this._sleigh, now, w, this._now(), { ...this._outsideView(), force: this._sleighForce, build: (S) => this._buildSleigh(S) });
  }

  _buildSleigh(S) { buildSleigh(S, this._scene); }

  _trafficCar() { trafficCar(this._traffic, this._lampMats, this._scene); }

  _trafficFrame(now) { return trafficFrame(this._traffic, this._streets || [], now, { ...this._outsideView(), build: () => this._trafficCar() }); }

  // (_fireworks = true forces them, for tests)
  _fireworksFrame(now, w) {
    return fireworksFrame(this._fw, now, w, this._now(), { ...this._outsideView(), force: this._fireworks, camera: this._camera, build: () => (this._fw = rocketPool(this._low, this._scene)) });
  }

  _fliesFrame(now, w) { return firefliesFrame(this._flies, now, w, { ...this._outsideView(), h: this._hass, d: this._now(), renderer: this._renderer, camera: this._camera }); }

  _smokeFrame(now, w) { return smokeFrame(this._smoke, now, w, { ...this._outsideView(), h: this._hass }); }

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
      const g = snowmanFigure();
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
    return snowmanSpot({ site: this._site, camera: this._camera, viewDir: this._viewDir(), ground: this._ground, groundMats: this._groundMats, model: this._model,
      isUnder: (o, root) => this._isUnder(o, root), snowman: this._snowmanNode });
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
    const outside = this._floor === 'outdoor', ground = outside || (!this._within && (this._floor === this._base || this._floor === 'all'));   // (not on a flat up in its house, #917)
    const drops = this._drops, n = drops.length;
    const rainN = ground ? Math.round(n * w.rain) : 0, snowN = ground ? Math.round(n * w.snow) : 0;
    this._rain.visible = rainN > 0;
    this._snow.visible = snowN > 0;
    if (rainN) {
      fallRain(this._rain, drops, rainN, now, w.wind, outside);
      next = this._low ? 80 : 33;
    }
    if (snowN) {
      fallSnow(this._snow, drops, snowN, now, w.wind, outside);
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

  // A new bolt for a flash (lightning.ts)
  _newBolt() {
    const ray = this._boltRay || (this._boltRay = new THREE.Raycaster());
    const roof = this._boltRoof ?? (this._boltRoof = new THREE.Box3().setFromObject(this._model).max.y);
    const g = boltGeometry(this._camera, this._controls.target, this._site, roof, ray);
    if (!this._bolt) {
      this._bolt = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ name: 'home-studio lightning', color: 0xe8eeff, transparent: true, depthWrite: false,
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
    const th = Math.tan(THREE.MathUtils.degToRad(cameraFov(this._camera.aspect)) / 2) * this._camera.aspect;
    return THREE.MathUtils.lerp(1, THREE.MathUtils.clamp((reach + 2.5) / th / 34, 0.6, 1), k);
  }

  // The outside view's distance: 52 m, which on a wide card shows the house and its garden. A phone shows the
  // same width (the field of view keeps it) but is tall, so the house sat small in a lot of lawn and sky:
  // there it comes a quarter closer, half that on an upright tablet.
  _outdoorDist() {
    const k = THREE.MathUtils.clamp((1 - this._camera.aspect) / 0.5, 0, 1);
    const W = this._withinSize();                       // an apartment house is seen whole (#917)
    if (W) { const v = THREE.MathUtils.degToRad(this._camera.fov / 2); return Math.max(30, W.r / Math.sin(Math.min(v, Math.atan(Math.tan(v) * this._camera.aspect)))); }
    return 52 * (1 - 0.25 * k) * this._lensDist();
  }

  // and where it looks: the plot's middle (garage and all), on a tall card half-way to the house's, which
  // the closer view would otherwise cut off at the side
  _outdoorAt() {
    const W = this._withinSize();
    if (W) return { x: W.x, z: W.z };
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
    // (shared camera semantics, profiles.ts; a wide view in first person)
    this._relens();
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
      console.warn('home-studio-card: no ambient occlusion', err);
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
    this._live.frame();
    this._network.frame();                               // its lines follow the floors
    for (const m of this._clipped || []) if (m.clippingPlanes) this._clipPlanes(m);   // façade cuts follow their floor while it moves
    if (this._focus && this._focusTo && ['x', 'y', 'z', 'dist'].some((k) => this._focus[k] !== this._focusTo[k])) {
      for (const k of ['x', 'y', 'z', 'dist']) this._focus[k] = ease(this._focus[k], this._focusTo[k], 5);
      this._placeCamera();
    }

    const still = !!this._poster || lessMotion();
    for (const [eid, lamp] of Object.entries(this._lamps)) {
      if (lampFrame(lamp, t, ease, still) && lamp.parts.some((p) => this._shows(p.floor))) ambient = true;   // an effect moves (#964)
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
        if (lamp.grey) { g.emissive.setRGB(...SEGMENT_GREY); g.emissiveIntensity = 1; }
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
    ambient = animateTech(this, t) || ambient;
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
        const driven = this._robots.drives(d.node);     // (its place is the robot layer's)
        if (!driven) d.node.position.copy(d.baseP);
        if (d.to && !driven) { d.node.position.x += 0.004 * Math.sin(t / 37); ambient = true; }   // a gentle hum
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

    if (this._robots.frame(dt)) moving = true;
    if (this._peopleLayer.frame()) ambient = true;
    if (this._mower && !this._robots.drives(this._mower.node)) {   // drives back and forth over its zone while it mows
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
    const stirs = moving, first = !!this._game && this._game.cam === 'first';   // what moves so far, before the walker
    if (this._game && this._gameFrame(dt, t)) moving = true;

    if (this._sunDir) {
      let target = this._controls.target;
      if (first) {                                      // round the walker, by whole pixels of the map (steady-shadow.ts)
        const s = this._sun.shadow, was = this._sun.target.position;
        target = onShadowGrid(this._camera.position, this._keyDir || this._sunDir, (s.camera.right - s.camera.left) / s.mapSize.x * SHADOW_STEP, new THREE.Vector3());
        if (was.distanceToSquared(target) > 1e-8) this._shadowDirty = true;
      }
      this._sun.target.position.copy(target);
      this._sun.position.copy(target).addScaledVector(this._keyDir || this._sunDir, this._sunAway ?? 40);
      this._fill.target.position.copy(target);
      this._fill.position.set(target.x - this._sunDir.x * 40, target.y + 22, target.z - this._sunDir.z * 40);
    }
    const wxNext = this._weatherFrame(t);
    if (this._sky) this._sky.frame(this._camera, this._renderer.getPixelRatio());
    if (this._renderer.shadowMap.enabled && (this._shadowDirty || (first ? stirs : moving))) { this._renderer.shadowMap.needsUpdate = true; this._shadowDirty = false; }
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
      const shown = !fp && tg.show && (!tg.bat || this._showBat) && (!tg.avail || this._showAvail) && (tg.any ? this._powerOn && (tg.seen ? tg.seen() : this._shows(tg.floor)) : tg.view ? (tg.over || !this._powerOn) && this._shows(tg.floor) : !this._powerOn && this._floor === tg.floor) &&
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
    this._cameraLayer.place(w, h);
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
  // The walkable map (nav-map.ts), made once per floor
  _buildNav(key) {
    this._nav = this._nav || {};
    return (this._nav[key] ||= buildNav(key, this._floors, this._navSrc, this._site));
  }

  _navAt(nav, x, z, from, step = 0.3) { return navAt(nav, x, z, from, step, this._snowmanNode); }
  _navSpawn(nav, x, z, level) { return navSpawn(nav, x, z, level, this._snowmanNode); }

  _navDebug(key) {                                     // preview: the walkable map as an overlay
    const nav = this._buildNav(key), room = this._hallOn(key);
    const c = room ? b2t(room.center) : this._site.center, s = this._navSpawn(nav, c.x, c.z, this._floors[key].z);
    this._floors[key].node.add(navOverlay(nav, s));
    this._invalidate();
  }

  _makeFigure(shirt, ghost) { return makeFigure(shirt, ghost, this._low); }

  _setGame(on, keepView) {
    on = !!on;
    if (on === !!this._game || !this._ready) return;
    this._cameraLayer.close();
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
      for (const [e, b] of Object.entries(this._boxes)) if (!this._lamps[e] && !this._doors.some((d) => d.entity === e && (d.kind === 'door' || d.slides))) this._acts.push({ entity: e, floor: b.floor, box: b.box, reach: 0.75 });
      for (const d of this._doors) if ((d.kind === 'door' || d.slides) && d.floor) this._acts.push(this._doorAct(d));   // doors open and close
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
    const g = this._game, f = this._floors[g.floor], cam = this._camera, tgt = this._controls.target;
    this._buildNav(g.floor);                            // the floor's walkable map is there before the first step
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
      if (!first) this._shadowDirty = true;             // the figure's own; one sees nothing of oneself
    } else if (g.step) { g.step = 0; if (!first) this._shadowDirty = true; }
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

  _makeStackShadow() {
    const ks = this._explodeOrder(), low = this._floors[ks[0]];
    if (!low) return;
    const place = (low.of && this._buildingPlace(low.of)) || {};
    this._stackShadow = stackShadow(low, place, this._site.footprint);
    low.node.add(this._stackShadow);
  }

  // Does the garden's ground run through this floor's rooms (ground-inside.ts)? Looked up once per floor.
  _groundThrough(k) {
    const f = this._floors[k], known = (this._groundIn = this._groundIn || {});
    if (k in known) return known[k];
    if (f.z >= this._floors[this._baseFor(k)].z - 0.1) return (known[k] = false);
    const rooms = Object.values(this._rooms).filter((r) => r.def && r.def.floor === k).map((r) => b2t(r.def.center));
    const above = Object.values(this._floors).filter((o) => o.of === f.of && o.z > f.z + 0.5).map((o) => o.z);
    return (known[k] = groundInside(this._ground.map((g) => g.mesh), rooms.length ? rooms : [this._centerOf(k)], f.z + 0.05, Math.min(f.z + 2.4, ...above.map((z) => z - 0.4))));
  }

  // The soil round a floor whose cut lies below the ground (soil.ts). Made the first time it is needed.
  _soilFor(k) {
    this._soil = this._soil || {};
    if (k in this._soil) return this._soil[k];
    const m = soilBlock(this._floors[k], k, ((this._twin || {}).walls || {})[k] || [], this._site, this._day ?? 1);
    if (m) this._scene.add(m);
    return (this._soil[k] = m);
  }

  // What shows of the walls: cut at 1.25 m in the floor views, everything in the outside
  // view, and full-height walls with a ceiling (no roofs) in the game's first-person view
  _gameWalls() {
    const out = this._floor === 'outdoor', g = this._game, full = !!g && g.cam === 'first';
    // First person shows the real house: every floor, the roofs and façades, the walls' and
    // furniture's parts above the cut, and ceilings. The other views show one floor, cut.
    // Övervåning stands on the ground floor (shown whole below it, with the garden round it)
    this._showWithin();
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
    this._hideAloft(this._gables === false && !out && !full);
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
          c.visible = showsWithFloor(c, this._gables);
          if (c.visible && (top != null || bottom != null)) this._clipFacade(c, top, bottom);     // and the windows of the floors above with it
        }
      }
      for (const d of this._stretch) if (whole(floorOf(d))) d.scale.y = d.userData.stretch;
    }
    // an older model's ground is one slab that also runs under the house, through the basement's rooms; every other
    // stays: it is seen from a walk-out floor, its terrace and its windows (#993)
    const through = full && this._groundThrough(g.floor);
    for (const gm of this._ground) gm.mesh.visible = !through;
    // A white ceiling under the floor above, for the floors whose model has none of its own,
    // with a hole where stairs come down through it. It casts no shadow.
    this._ownCeil = this._ownCeil || ownCeilings(this._floors);        // the rooms' own (#892): the same light and height
    if (full && !this._ceil) {
      this._ceil = {};
      lightCeilings(this._ownCeil, this._ceilGlow());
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
        const hole = new THREE.Box3();                  // the stairs of the floor above that reach down below it
        for (const src of this._navSrc) {
          if (src.floor !== above || !src.stairs) continue;
          const sb = this._ownBox(src.mesh, this._floors[k].frame);
          if (sb.min.y < this._floors[above].z - 0.3) hole.union(sb);
        }
        const own = new THREE.Box3();                   // the floor's own stairs that climb to the floor above (#923)
        if (above) for (const src of this._navSrc) {
          if (src.floor !== k || !src.stairs) continue;
          const sb = this._ownBox(src.mesh, this._floors[k].frame);
          if (sb.max.y > this._floors[above].z - 0.3) own.union(sb);
        }
        const cut: { x0: number; z0: number; x1: number; z1: number }[] = [];
        for (const h of [hole, own]) {
          if (h.isEmpty()) continue;
          const x0 = Math.max(b.min.x + 0.05, h.min.x), x1 = Math.min(b.max.x - 0.05, h.max.x);
          const z0 = Math.max(b.min.z + 0.05, h.min.z), z1 = Math.min(b.max.z - 0.05, h.max.z);
          if (x1 > x0 && z1 > z0) cut.push({ x0, z0, x1, z1 });
        }
        cut.push(...(this._ceilVoids?.[k] ?? []));      // openings in the floor above, where the host knows them (cli/card-stand.ts, #931)
        // the floor's own shape inside its outer walls, not the box round them: that hung over the garden
        // beside a wing, a veranda or an extension (#922)
        const outline = floorOutline(this._twin || {}, k);
        const shapes = ceilingRects(outline && outline.inside, { x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z }, cut.length ? cut : null)
          .map((r) => new THREE.Shape([[r.x0, r.z0], [r.x1, r.z0], [r.x1, r.z1], [r.x0, r.z1]].map(([x, z]) => new THREE.Vector2(x, z))));
        // a standard material, like the walls: it gets the room's soft light (Lambert looked brown). Facing
        // down it gets no daylight at all and still looked taupe next to the white walls; a real ceiling is
        // lit by light bounced off the floor, so it glows a little by day (_lightSky)
        this._ceilMat = this._ceilMat || new THREE.MeshStandardMaterial({ color: 0xf3f1ec, roughness: 0.95, side: THREE.DoubleSide, emissive: 0xf3f1ec, emissiveIntensity: this._ceilGlow() });
        c.mesh = new THREE.Mesh(new THREE.ShapeGeometry(shapes).rotateX(Math.PI / 2), this._ceilMat);
        c.mesh.position.y = y;
        hangCeilings(this._ownCeil, k, y);
        const frame = this._floors[k].frame;
        if (frame) c.mesh.applyMatrix4(this._frameMatrix(frame));
        this._floors[k].node.add(c.mesh);
      }
    }
    for (const c of Object.values(this._ceil || {})) c.mesh.visible = full;
    for (const c of this._ownCeil) c.node.visible = full;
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
      const g = wreathOn(door, this._twin, this._site, this._floors[door.floor].node);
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
      const P = eaveBulbs(this._model);
      if (!P) { this._eave = { pts: new THREE.Object3D(), on: false }; return; }
      this._scene.add(P);
      this._eave = { pts: P, on: false };
    }
    this._eave.on = on;
    this._eave.pts.visible = on && (this._day ?? 1) < 0.5;
    this._invalidate();
  }

  // Advent stars and candle bridges (advent_stars: true, advent_candles: true; off by default): from the first Sunday of Advent until 13 January,
  // a glowing paper star hangs in the upper middle of each window on the floors above ground, lit from dusk in the outside view (the floor views cut the walls below them).
  // The windows are the card's information panel's (none until it has loaded, or with `info: false`); a host without that panel
  // (_elementRequests: BareHost) gets the twin's (#636).
  _adventStars() {
    if ((this._config.advent_stars !== true && this._config.advent_candles !== true) || !this._ready) return;
    const els = this._info ? this._info.els : this._elementRequests ? this._twin.elements : null;
    if (!els) return;
    const d = this._now(), y = d.getFullYear(), m = d.getMonth();
    const xmas = new Date(y, 11, 25), advent = new Date(y, 11, 25 - (xmas.getDay() || 7) - 21);   // the fourth Sunday before Christmas
    const season = (m === 11 || m === 10) ? d >= advent : m === 0 && d.getDate() <= 13;
    const k = (1 - THREE.MathUtils.smoothstep(this._day ?? 1, 0.2, 0.6)) * (season ? 1 : 0);
    const on = k > 0.01 && this._floor === 'outdoor' && !(this._game && this._game.cam === 'first');
    if (!on && !this._stars) return;
    if (!this._stars) {
      this._stars = adventWindows(els, { c: this._site.center, G: this._site.ground, floors: this._floors, baseFloor: this._base,
        withStars: this._config.advent_stars === true, withCandles: this._config.advent_candles === true });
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
    if (door && (door.kind === 'door' || door.slides)) return hit.distance < 3 ? this._doorAct(door) : null;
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

  // ---------------------------------------------- hooks for panels round the house (home-studio-dash.js)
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
    this._focusTo = { x: v.x, y: v.y - 0.3, z: v.z, dist: Math.min(18 * this._lensDist(), (this._focusTo && this._focusTo.dist) || Infinity) };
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
    if (this._showTemps) this._live.drop(TINT_LAYERS);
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
    } else if (this._cameraLayer.owns(entity)) this._cameraLayer.open(entity);      // its picture, in a box beside it (#969)
    else if (domain === 'light' || domain === 'switch') { this._buzz(); this._perform(domain, 'toggle', { entity_id: entity }); }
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
    const el = d.node.userData.element;   // a double door's two leaves go together (#357)
    if (el) for (const o of this._doors) if (o.node.userData.element === el) o.to = d.to;
    this._invalidate();
  }

  // ------------------------------------------------------------- pointer
  _bindPointer() {
    const el = this._renderer.domElement;
    const ray = new THREE.Raycaster();
    let down = null, holdTimer = 0;
    // what is under the pointer: { entity, element } (a lamp, a device, a door, a window, a floor ...)
    const pick = (ev) => {
      const problem = this._problemLayer.pick(ev);      // a problem's mark (#395)
      if (problem) return problem;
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
        const tubes = allFlows(this._power).filter((f) => f.mesh.visible).map((f) => f.mesh);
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
      if (door && (door.kind === 'door' || door.slides)) return { door, entity: u.entity_id || null, element: u.element || null };
      return u.entity_id || u.element ? { entity: u.entity_id || null, element: u.element || null } : null;
    };
    // a finger is wider than a lamp seen from above (#836): a tap on nothing switchable takes one close by
    const near = (ev) => {
      const h = pick(ev);
      if (ev.pointerType !== 'touch' || (h && (h.entity || h.door || h.problem))) return h;
      for (let i = 0; i < 8; i++) {
        const a = pick({ clientX: ev.clientX + 16 * Math.cos(i * Math.PI / 4), clientY: ev.clientY + 16 * Math.sin(i * Math.PI / 4), pointerType: 'touch' });
        if (a && a.entity && !a.door && !this._doors.some((d) => d.entity === a.entity)) return a;
      }
      return h;
    };
    // a door, window or floor: the card's information panel (home-studio-info.js); other hosts get a request
    const info = (h, hold) => {
      if (this._info && h.element) { if (hold) this._info.hold(h.element); else this._info.open(h.element); return true; }
      return !!h.element && !!this._elementRequests && this._request({ type: 'element', elementId: h.element });
    };
    const sk = (type, ev) => !!(this._info && this._info.sketch && this._info.sketch.pointer(type, ev));   // drawing in room mode
    el.addEventListener('pointerdown', (ev) => {
      if (sk('down', ev)) { down = null; return; }
      if (this._edit) { down = null; return this._editor.pointer('down', ev); }
      down = { x: ev.clientX, y: ev.clientY, hit: near(ev), held: false };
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
        if (still) { this._cameraLayer.close(); if (this._roomPop) this._roomPop.close(); if (this._view && !this._lock) this._view.emptyTap(ev); }
        return;
      }
      if (h.problem) return this._problemLayer.select(h.problem);   // what is wrong with it; no toggle
      this._problemLayer.deselect();
      const cam = this._cameraLayer.owns(h.entity);
      if (!cam) this._cameraLayer.close();
      this._emit('select', { entityId: h.entity || null, elementId: h.element || null, floor: this._floor || null, ...(cam && { camera: true }) });
      if (h.tag && !cam) return this._request({ type: 'more-info', entityId: h.entity });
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

// what the card (its DOM and settings code, which stay in ha-home-studio) uses from here
export const internals = { THREE, ICONS, icon, FLOOR_LABELS, floorLabel, WX, TO_MS, siteFrom, b2t, OVERLAY_KEY, QUALITY_KEY, GFX_KEY, GFX_RES, gfxPrefs, autoQuality, recolor, differsFromPattern };
