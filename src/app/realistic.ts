// The Realistic switch (#415): the editor's own 3D view, with Render's light. Same camera, floors, cutaway,
// selection and tools; the sun from a date and a time of day at the house's place, a matching sky, contact
// shading (viewer/ao.ts) and the lamps lit after dark, each in its own room, with the windows of lit rooms
// glowing from outside. Cloud, rain and snow are the viewer's weather, a season is Render's, and the map and the
// neighbouring buildings are Render's surroundings (all in realistic-outside.ts). The panel lists
// each window's direct sun (realistic-sun.ts). The lamps can also be switched by hand: view state, never the house. The selection, handles, snap marks and ghosts are drawn
// last, outside tone mapping and AO. It is a preview: nothing is written to the house file.
// While something moves the frame is drawn without AO and shadows are drawn again only when they change.
// Off (and in the plan, and while filming) the editor draws exactly as without it.

import * as THREE from 'three';
import { sunPosition, zonedTime } from '../core/solar.ts';
import { createAO } from '../viewer/ao.ts';
import { frameKey, toOwn, toSite } from '../core/frame.ts';
import type { House } from '../core/spec.ts';
import type { Editor } from './editor.ts';
import { composeAO, type Realistic, type Viewport } from './viewport.ts';
import { daylight, houseLamps, lampLevel, lampSources, plainReason, LAMP_MODES, MAX_LIGHTS, SKIES, type Sky, type Daylight, type Lamp, type LampMode } from './realistic-light.ts';
import { sunList, type SunList } from './realistic-sun.ts';
import { areaAt, areas, insideBoxes, litRects, panes, type Area, type Bound, type ZBox } from './realistic-rooms.ts';
import { reachOf, setBounds, withRoomShaders } from './realistic-shader.ts';
import { hhmm, sunPlace, sunText } from './render-sun.ts';
import { Outside } from './realistic-outside.ts';
import { mapCredit, surroundingsKey, surroundingsOptions, surroundingsSection } from './render-map.ts';
import { choiceForDate, NAMES as SEASON_LABELS, seasonDate, SEASON_CHOICES, type SeasonChoice } from './render-season.ts';
import { resolveSeason, seasonState } from '../viewer/season.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const KEY = 'home-studio:realistic';
const LAMPS_KEY = 'home-studio:realistic-lamps';
const WEATHER_KEY = 'home-studio:realistic-weather';
const SEASON_KEY = 'home-studio:realistic-season';
/** How long after the last movement the contact shading comes back. */
const STILL = 180;

type HouseLamp = Lamp & { groups?: (number | null)[] };
/** What the lamps need from the house; `sig` changes when any of it does. */
interface Read { version: number; sig: string; house: House | null; lamps: HouseLamp[]; rooms: Map<string, Area[]>; inside: Map<string, ZBox[]> }

export class RealisticView implements Realistic {
  /** The switch as the person left it (kept in this browser). */
  wanted = false;
  /** Drawing realistically: wanted and the device can. */
  on = false;
  minutes = 14 * 60;
  date: string;
  /** How the lamps are lit (kept in this browser), and those switched by hand until the next such choice. */
  mode: LampMode = 'time';
  /** The weather looked at (kept in this browser). */
  weather: Sky = 'clear';
  /** Render's simulated season for the date (kept in this browser); while one is on the sky is clear. */
  season: SeasonChoice = 'off';
  /** The outdoors: cover, rain and snow, map and neighbours. */
  readonly outside: Outside;
  private surround: { el: HTMLDetailsElement; key: string } | null = null;
  private credit: HTMLElement | null = null;
  private creditKey = '';
  private showWeather: () => void = () => {};
  readonly own = new Map<string, boolean>();
  /** Frames drawn with and without contact shading, shadow maps asked for, times the lamp lights and window
   *  glows were set up, and times the windows' hours of sun were worked out (for tests). */
  stats = { ao: 0, plain: 0, shadows: 0, relights: 0, studies: 0 };
  /** The windows now glowing. */
  glows = 0;
  /** The lamp lights now shining. */
  lit = 0;
  private bar: HTMLElement | null = null;
  private showSun: () => void = () => {};
  private list: SunList | null = null;
  private ao?: Awaited<ReturnType<typeof createAO>>;
  private sky: THREE.CanvasTexture | null = null;
  private skyKey = '';
  private lights: THREE.Group | null = null;
  private glowing = new Map<THREE.MeshStandardMaterial, { color: number; intensity: number }>();
  private lampKey = '';
  private relightKey = '';
  private known: Read | null = null;
  private panes = new THREE.Group();
  private paneLooks = new Map<number, THREE.MeshBasicMaterial>();
  private dusk = 0;
  private showLamp: () => void = () => {};
  private light: Daylight | null = null;
  private lightKey = '';
  private lastView = '';
  private lastTarget = new THREE.Vector3();
  private shadowsDue = true;
  private busy = false;
  private pointerDown = false;
  private moved = -1e9;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private active = false;                      // the scene holds realistic light now
  private settling = false;                    // the next frame may only bring the AO back

  constructor(private ed: Editor, private vp: Viewport, private button: HTMLButtonElement) {
    const d = new Date();
    this.date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    try {
      this.wanted = localStorage.getItem(KEY) === 'true';
      const mode = localStorage.getItem(LAMPS_KEY) as LampMode | null;
      if (mode && LAMP_MODES.includes(mode)) this.mode = mode;
      const weather = localStorage.getItem(WEATHER_KEY) as Sky | null;
      if (weather && SKIES.includes(weather)) this.weather = weather;
      const season = localStorage.getItem(SEASON_KEY) as SeasonChoice | null;
      if (season && SEASON_CHOICES.includes(season)) this.season = season;
    } catch { /* storage unavailable */ }
    this.outside = new Outside(ed, vp);
    button.onclick = () => this.set(!this.on, true);
    vp.el.addEventListener('pointerdown', (e) => { if (e.target === vp.renderer.domElement) this.pointerDown = true; }, true);
    const up = () => { if (this.pointerDown) { this.pointerDown = false; this.later(); this.list?.refresh(); } };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    vp.renderer.domElement.addEventListener('pointermove', () => { if (this.on) this.moved = performance.now(); }, true);
    vp.renderer.domElement.addEventListener('webglcontextrestored', () => { this.shadowsDue = true; this.skyKey = ''; });
    window.addEventListener('resize', () => { if (this.wanted && this.on !== !this.reason()) this.set(this.wanted, false); });
    ed.on((what) => {
      if (what === 'model') { this.showSun(); this.list?.refresh(); this.showSurroundings(); }  // the house's place or walls may have changed
      if (what === 'model' || what === 'selection') this.showLamp();
    });
    // Every program the editor's renderer compiles while the lamps are in its scene gets their bounds, whoever
    // asks for the frame; a program's cache key does not tell the two shaders apart, so none may slip by. Lamp
    // lights are only visible while `active`, and Render mode draws with a renderer of its own.
    const renderer = vp.renderer, render = renderer.render.bind(renderer);
    renderer.render = (scene, camera) => (this.active ? withRoomShaders(() => render(scene, camera)) : render(scene, camera));
    vp.realistic = this;
    if (this.wanted) this.set(true, false);
    else this.sync();
  }

  /** Why the plain view is used here, or null. */
  private reason(): 'small' | 'weak' | null {
    const r = this.vp.renderer, gl = r.getContext();
    return plainReason({
      width: window.innerWidth, height: window.innerHeight,
      floatTargets: r.extensions.has('EXT_color_buffer_float'), maxTexture: r.capabilities.maxTextureSize,
      maxUniforms: gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) as number, cores: navigator.hardwareConcurrency,
    });
  }

  /** Turn the switch on or off; `chosen`: by the person, so it is remembered. */
  set(wanted: boolean, chosen: boolean): void {
    this.wanted = wanted;
    const why = wanted ? this.reason() : null;
    if (chosen) try { localStorage.setItem(KEY, String(wanted)); } catch { /* storage unavailable */ }
    if (why) this.ed.toast(why === 'small' ? t('Realistic needs a larger screen, so the plain view is shown.')
      : t('This device is too weak for Realistic, so the plain view is shown.'));
    const on = wanted && !why;
    if (on !== this.on) {
      this.on = on;
      if (on) void this.start();
      else this.stop();
    }
    this.sync();
    this.vp.requestRender();
  }

  /** Show the time bar in 3D while on (the switch itself is for 3D only). */
  sync(): void {
    const plan = this.vp.mode === 'plan';
    this.button.hidden = plan;
    this.button.classList.toggle('on', this.on);
    this.button.setAttribute('aria-pressed', String(this.on));
    if (this.on && !this.bar) this.bar = this.makeBar();
    else if (!this.on && this.bar) { this.bar.remove(); this.bar = null; this.showSun = () => {}; this.showLamp = () => {}; this.showWeather = () => {}; this.surround = null; this.list = null; }
    if (this.bar) this.bar.hidden = plan;
    if (!plan) this.list?.refresh();
  }

  private async start(): Promise<void> {
    this.shadowsDue = true;
    this.lastView = '';
    try {
      const pass = await createAO(this.vp.scene, this.vp.persp);
      if (!this.on || this.ao) return this.vp.disposeAO(pass);
      composeAO(pass);
      this.ao = pass;
      this.vp.requestRender();
    } catch (error) {
      console.warn('Ambient occlusion unavailable', error);
    }
  }

  /** Back to the editor's own light, keeping what is worth keeping for a plan or a film. */
  private restore(): void {
    if (!this.active) return;
    this.active = false;
    this.vp.look.light(null);
    this.vp.renderer.shadowMap.autoUpdate = true;
    this.vp.renderer.shadowMap.needsUpdate = true;
    if (this.lights) this.lights.visible = false;
    this.unglow();
    this.panes.visible = false;
    this.lampKey = this.relightKey = '';
    this.outside.hide();
    if (this.credit) this.credit.hidden = true;
  }

  private stop(): void {
    this.restore();
    this.outside.dispose();
    this.credit?.remove();
    this.credit = null;
    this.creditKey = '';
    clearTimeout(this.timer);
    if (this.ao) this.vp.disposeAO(this.ao);
    this.ao = undefined;
    this.sky?.dispose();
    this.sky = null;
    this.skyKey = '';
    if (this.lights) { this.vp.root.remove(this.lights); for (const l of this.lights.children) (l as THREE.PointLight).dispose(); }
    this.lights = null;
    this.clearPanes();
    this.vp.root.remove(this.panes);
    for (const m of this.paneLooks.values()) m.dispose();
    this.paneLooks.clear();
    this.known = null;
    this.lit = 0;
  }

  private clearPanes(): void {
    for (const o of this.panes.children) (o as THREE.Mesh).geometry.dispose();
    this.panes.clear();
    this.glows = 0;
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.on) this.vp.requestRender(); }, STILL + 10);
  }

  /** A point of a floor of another building is in that building's coordinates (#603). */
  private toView(floor: { frame?: House['floors'][number]['frame'] } | undefined, [x, y, z]: [number, number, number]): [number, number, number] {
    const f = floor?.frame, to = this.vp.placedAs;
    return frameKey({ frame: f }) === frameKey({ frame: to }) ? [x, y, z] : [...toOwn(to, toSite(f, [x, y])), z] as [number, number, number];
  }

  /** The lamps and rooms of the house as drawn, read again only when the model changed. */
  private read(): Read {
    if (this.known?.version === this.vp.modelVersion) return this.known;
    const house = (this.ed.alternative ? this.ed.drawnHouse : this.ed.shownHouse) ?? null;
    const sig = house ? JSON.stringify(house.floors.map((f) => [f.id, f.z, f.height, f.cut, f.sill, f.head, f.frame, f.lamps, f.rooms, f.walls])) : '';
    if (this.known && sig === this.known.sig) return Object.assign(this.known, { version: this.vp.modelVersion, house });
    const rooms = new Map<string, Area[]>((house?.floors ?? []).map((f) => [f.id, areas(f)]));
    return this.known = { version: this.vp.modelVersion, sig, house, lamps: house ? houseLamps(house) : [], rooms, inside: new Map() };
  }

  /** The inside of the floors standing in this frame. */
  private inside(frame: string, house: House): ZBox[] {
    const known = this.known!.inside;
    if (!known.has(frame)) known.set(frame, insideBoxes(house.floors.filter((f) => frameKey(f) === frame).map((floor) => ({ floor, list: this.known!.rooms.get(floor.id) ?? [] }))));
    return known.get(frame)!;
  }

  /** Each point of a lamp: the room it lights (and its group), or in no room, everywhere but inside the house. */
  private bounded(l: HouseLamp, house: House): HouseLamp {
    const floor = house.floors.find((f) => f.id === l.floor)!, list = this.known!.rooms.get(l.floor) ?? [];
    // the way from a point of the view to the floor's own metres
    const own = (x: number, y: number) => toOwn(floor.frame, toSite(this.vp.placedAs, [x, y]));
    const [tx, ty] = own(0, 0), [ex, ey] = own(1, 0), to: Bound['to'] = [ex - tx, ey - ty, tx, ty];
    const homes = l.points.map((p) => areaAt(list, [p[0], p[1]], l.outdoor ? 0 : 0.25));
    const inside = homes.every(Boolean) ? [] : this.inside(frameKey(floor), house);
    const bounds = homes.map((home, i): Bound | null => {
      if (!home) return inside.length ? { boxes: inside, to, out: true } : null;
      const z: [number, number] = [floor.z - 0.05, floor.z + Math.max(floor.height, l.points[i]![2] - floor.z) + 0.1];
      return { boxes: litRects(list, home).map((r): ZBox => [...r, ...z]), to };
    });
    return { ...l, points: l.points.map((p) => this.toView(floor, p)), bounds, groups: homes.map((a) => a?.group ?? null) };
  }

  private level(key: string | undefined): number {
    return lampLevel(this.mode, key === undefined ? undefined : this.own.get(key), this.dusk);
  }

  /** Light the lamps: fittings on every change of the model, the lights and windows only when what they stand on changes. */
  private lamps(dusk: number): void {
    const vp = this.vp, outside = vp.site || vp.roof;
    const view = `${vp.floor}|${vp.site}|${vp.roof}|${vp.wholeWalls}|${dusk.toFixed(2)}|${this.mode}|${[...this.own].join()}`;
    const key = `${vp.modelVersion}|${view}`;
    if (key === this.lampKey) return;
    this.lampKey = key;
    this.dusk = dusk;
    this.shadowsDue = true;
    this.glowFittings();
    const read = this.read(), relight = `${read.sig}|${view}`;
    if (relight === this.relightKey) return;
    this.relightKey = relight;
    this.stats.relights++;
    const { house } = read;
    // the floor looked at; from outside, every floor that is drawn
    const shown = new Set(outside ? vp.model.children.filter((r) => r.visible).map((r) => String(r.userData.floor)) : [vp.floors[vp.floor]?.id]);
    const lit = house ? read.lamps.filter((l) => shown.has(l.floor)).map((l) => this.bounded(l, house))
      .map((l) => ({ ...l, watts: l.watts * this.level(l.key) })).filter((l) => l.watts > 0) : [];
    this.shine(lit);
    this.windows(lit, outside, dusk);
    this.showLamp();
  }

  private shine(lamps: HouseLamp[]): void {
    const vp = this.vp, target = vp.controls.target;
    const sources = lampSources(lamps, [target.x, -target.z, vp.floorZ() + 1.5]);
    this.lit = sources.length;
    // always the same number of lights while any shine: changing it compiles the shaders again
    if (sources.length && !this.lights) {
      this.lights = new THREE.Group();
      for (let i = 0; i < MAX_LIGHTS; i++) this.lights.add(new THREE.PointLight(0xffffff, 0, reachOf(i), 1.6));
      vp.root.add(this.lights);
    }
    if (!this.lights) return;
    this.lights.visible = sources.length > 0;
    setBounds(sources.map((s) => s.bound));
    this.lights.children.forEach((o, i) => {
      const light = o as THREE.PointLight, s = sources[i];
      light.intensity = s ? s.intensity : 0;
      if (s) { light.position.set(...s.at); light.color.setRGB(...s.color); }
    });
  }

  /** The windows of rooms with a lamp on, glowing from outside after dark in that lamp's colour (as the
   *  viewer's panes do, viewer/surface-shaders.ts addGlow, but by room rather than by distance). */
  private windows(lamps: HouseLamp[], outside: boolean, dusk: number): void {
    this.clearPanes();
    const house = this.known?.house;
    if (dusk <= 0.01 || !house) return;
    const vp = this.vp, whole = outside || vp.wholeWalls;
    const colours = new Map<number, { color: THREE.Color; points: number[] }>();
    for (const floor of house.floors) {
      const here = lamps.filter((l) => l.floor === floor.id);
      if (!here.length) continue;
      for (const pane of panes(floor, this.known!.rooms.get(floor.id) ?? [], whole ? Infinity : floor.cut)) {
        const behind = here.filter((l) => l.groups!.includes(pane.group)).sort((a, b) => b.watts - a.watts)[0];
        if (!behind) continue;
        const color = new THREE.Color().setRGB(...behind.color).multiplyScalar(0.9);
        const into = colours.get(color.getHex()) ?? colours.set(color.getHex(), { color, points: [] }).get(color.getHex())!;
        for (let i = 0; i < pane.triangles.length; i += 3) into.points.push(...this.toView(floor, pane.triangles.slice(i, i + 3) as [number, number, number]));
        this.glows++;
      }
    }
    for (const [hex, { color, points }] of colours) {
      let look = this.paneLooks.get(hex);
      if (!look) {
        look = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false });
        vp.cutaway.patch(look);                               // gone with the part of a wall that is lowered
        this.paneLooks.set(hex, look);
      }
      look.opacity = 0.65 * dusk;
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      const mesh = new THREE.Mesh(geometry, look);
      mesh.renderOrder = 2;                                   // over the glass
      this.panes.add(mesh);
    }
    this.panes.visible = true;
    if (!this.panes.parent) vp.root.add(this.panes);
  }

  private glowFittings(): void {
    this.unglow();
    for (const obj of this.vp.objectsWhere((x) => x.role === 'lamp')) obj.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        const name = String(mat.userData.key ?? '');
        if (!name.startsWith('glow:') || this.glowing.has(mat as THREE.MeshStandardMaterial)) continue;
        const level = this.level(name.slice(5));
        if (level <= 0) continue;
        const g = mat as THREE.MeshStandardMaterial;
        this.glowing.set(g, { color: g.emissive.getHex(), intensity: g.emissiveIntensity });
        g.emissive.setRGB(1, 0.78, 0.52);
        g.emissiveIntensity = 1.8 * level;
      }
    });
  }

  private unglow(): void {
    for (const [m, was] of this.glowing) { m.emissive.setHex(was.color); m.emissiveIntensity = was.intensity; }
    this.glowing.clear();
  }

  /** Choose how the lamps are lit; lamps switched by hand follow the choice again. */
  setMode(mode: LampMode): void {
    this.mode = mode;
    this.own.clear();
    try { localStorage.setItem(LAMPS_KEY, mode); } catch { /* storage unavailable */ }
    this.showLamp();
    this.vp.requestRender();
  }

  /** The floor whose windows are listed; from outside, every one. */
  private shownFloor(): string {
    return this.vp.site || this.vp.roof ? 'all' : this.vp.floors[this.vp.floor]?.id ?? 'all';
  }

  /** Look at the house in another weather. */
  setWeather(weather: Sky): void {
    this.weather = weather;
    try { localStorage.setItem(WEATHER_KEY, weather); } catch { /* storage unavailable */ }
    this.outside.stir();
    this.vp.requestRender();
  }

  /** Choose a season, as Render does: a named one moves the date into it. */
  setSeason(choice: SeasonChoice): void {
    this.season = choice;
    this.date = seasonDate(choice, this.date, sunPlace(this.ed.house?.site).latitude);
    try { localStorage.setItem(SEASON_KEY, choice); } catch { /* storage unavailable */ }
    this.shadowsDue = true;
    this.showWeather();
    this.showSun();
    this.list?.refresh();
    this.vp.requestRender();
  }

  /** Render's "Surroundings", in a fold: made when first opened, again when the house or the choice changed. */
  private showSurroundings(): void {
    const fold = this.surround;
    if (!fold?.el.open) return;
    const house = this.ed.house ?? undefined;
    const key = JSON.stringify([!!house?.site.geo, house?.site.context, surroundingsKey(), surroundingsOptions(house).neighbours]);
    if (key === fold.key) return;
    fold.key = key;
    const changed = () => { this.showSurroundings(); this.vp.requestRender(); };
    const section = surroundingsSection({ house, changed, neighbours: changed, place: () => this.place() }, { christmas: false });
    const open = fold.el.querySelector('details')?.open;
    const focused = (document.activeElement as HTMLElement | null)?.dataset.surround;
    if (open) section.querySelector('details')!.open = true;
    fold.el.querySelector('section')?.remove();
    fold.el.append(section);
    if (focused) section.querySelector<HTMLElement>(`[data-surround=${focused}]`)?.focus({ preventScroll: true });
  }

  /** To House ▸ Place on map. */
  private place(): void {
    this.ed.select(null);
    document.querySelector<HTMLButtonElement>('#panel-tabs [data-tab=house]')?.click();
    const group = document.querySelector('[data-place-map]');
    const fold = group?.closest('details');
    if (fold && !fold.open) fold.querySelector('summary')!.click();
    group?.scrollIntoView({ block: 'start' });
    group?.querySelector('input')?.focus({ preventScroll: true });
  }

  /** The map's credit over the view, while its tiles are shown. */
  private showCredit(house: House | null): void {
    const key = `${surroundingsKey()}|${!!house?.site.geo}`;
    if (key !== this.creditKey) {
      this.creditKey = key;
      this.credit?.remove();
      this.credit = mapCredit(house ?? undefined);
      this.credit?.classList.add('realistic-credit');
      if (this.credit) this.vp.el.append(this.credit);
    }
    if (this.credit) this.credit.hidden = !(this.vp.site || this.vp.roof || this.vp.showContext);
  }

  /** What switches the selected lamp; none when no lamp is selected. */
  private selectedKeys(): string[] {
    const uid = this.ed.selection?.uid;
    return uid ? [...new Set(this.read().lamps.filter((l) => l.uid === uid).map((l) => l.key!))] : [];
  }

  private now(): { pos: { elevation: number; azimuth: number }; north: number; place: ReturnType<typeof sunPlace>; at: Date } {
    const site = this.ed.house?.site;
    const place = sunPlace(site);
    const at = new Date(zonedTime(this.date, this.minutes, place.timeZone));
    return { pos: sunPosition(at, place.latitude, place.longitude), north: (site?.geo?.north ?? 0) - (this.vp.placedAs?.rot ?? 0), place, at };
  }

  private skyTexture(top: string, bottom: string): THREE.CanvasTexture {
    const key = top + bottom;
    if (this.sky && key === this.skyKey) return this.sky;
    const c = (this.sky?.image as HTMLCanvasElement | undefined) ?? Object.assign(document.createElement('canvas'), { width: 2, height: 256 });
    const g = c.getContext('2d')!, grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.fillRect(0, 0, 2, 256);
    this.sky ??= Object.assign(new THREE.CanvasTexture(c), { colorSpace: THREE.SRGBColorSpace });
    this.sky.needsUpdate = true;
    this.skyKey = key;
    return this.sky;
  }

  prepare(busy: boolean): boolean {
    if (!this.on || this.vp.mode === 'plan' || this.vp.filming) { this.restore(); return false; }
    const { pos, north, place, at } = this.now();
    const sky: Sky = this.season === 'off' ? this.weather : 'clear';
    const key = `${pos.elevation.toFixed(2)}|${pos.azimuth.toFixed(2)}|${north}|${sky}`;
    if (key !== this.lightKey || !this.light) { this.light = daylight(pos, north, sky); this.lightKey = key; this.shadowsDue = true; }
    if (!this.active) this.shadowsDue = true;
    this.active = true;
    this.busy = busy;
    const l = this.light;
    this.vp.look.light({ ...l, sky: this.skyTexture(l.skyTop, l.skyBottom) });
    this.lamps(l.lamps);
    const season = this.season === 'off' ? null : seasonState(at, place, resolveSeason(this.season === 'date' ? { date: at } : { season: this.season, date: at }, at, place).season);
    const read = this.read();
    this.outside.update({ weather: sky, season, at: season ? at : null, day: l.day, sky: new THREE.Color(l.skyTop).lerp(new THREE.Color(l.skyBottom), 0.4), house: read.house, rooms: read.rooms });
    this.showCredit(read.house);
    this.list?.follow();                                      // another floor lists other windows
    return true;
  }

  draw(camera: THREE.Camera): void {
    const vp = this.vp, r = vp.renderer;
    camera.updateMatrixWorld();
    const view = camera.matrixWorld.elements.join() + (camera as THREE.PerspectiveCamera).projectionMatrix.elements.join();
    const turned = view !== this.lastView;
    const fall = this.outside.takeFall() && !turned;
    const panned = !vp.controls.target.equals(this.lastTarget);
    const first = !this.lastView;
    this.lastView = view;
    this.lastTarget.copy(vp.controls.target);
    const since = performance.now() - this.moved;
    const moving = this.busy || this.pointerDown || (turned && !first) || since < STILL;
    // Shadows move with the model, the sun, the lowering walls and the point looked at, not with an orbit.
    // A frame with the camera still may be an edit (a drag preview), so it draws them again.
    const settle = this.settling && !turned;
    r.shadowMap.autoUpdate = false;
    if (turned && !first) this.outside.stir();
    if (this.shadowsDue || panned || this.busy || (!turned && !settle && !fall)) { r.shadowMap.needsUpdate = true; this.stats.shadows++; }
    this.shadowsDue = false;
    this.settling = false;
    const ao = moving ? undefined : this.ao;
    if (ao) this.stats.ao++; else this.stats.plain++;
    // the editor's marks go on last, so tone mapping and AO leave their colours alone
    const shown = vp.overlay.visible;
    vp.overlay.visible = false;
    try {
      this.outside.apply();
      // null, not undefined: undefined would take the editor's own AO setting
      vp.draw(camera, ao ?? null, () => { this.ao = undefined; });
    } finally {
      this.outside.restore();
      vp.overlay.visible = shown;
    }
    if (shown) {
      const autoClear = r.autoClear;
      r.autoClear = false;
      try { r.render(vp.overlay, camera); } finally { r.autoClear = autoClear; }
    }
    if (moving) {
      // a press that is held waits for its release (later())
      if (!this.pointerDown) { this.settling = true; this.later(); } else clearTimeout(this.timer);
    }
    this.outside.after(moving);
  }
  // --- the time of day ----------------------------------------------------------------------------
  private makeBar(): HTMLElement {
    const date = h('input', { type: 'date', 'data-real': 'date', 'aria-label': t('Date') }) as HTMLInputElement;
    const time = h('input', { type: 'range', min: '0', max: '1435', step: '5', 'data-real': 'time', 'aria-label': t('Time of day') }) as HTMLInputElement;
    const readout = h('span', { class: 'muted', 'data-real': 'readout' });
    date.value = this.date;
    time.value = String(this.minutes);
    const show = () => {
      const { pos } = this.now();
      const text = `${hhmm(this.minutes)} · ${sunText(pos.elevation, pos.azimuth)}`;
      readout.textContent = text;
      time.setAttribute('aria-valuetext', text);
      const site = this.ed.house?.site;
      bar.title = site?.latitude != null && site.longitude != null ? ''
        : t(' The house has no latitude and longitude: {lat}° N is assumed.', { lat: Math.round(sunPlace(site).latitude) }).trim();
    };
    time.oninput = () => { this.minutes = Number(time.value); show(); this.vp.requestRender(); };
    date.onchange = () => {
      if (!date.value) return;
      this.date = date.value;
      this.season = choiceForDate(this.season, this.date, sunPlace(this.ed.house?.site).latitude);
      showWeather();
      show();
      this.list?.refresh();
      this.vp.requestRender();
    };
    const skies: Record<Sky, string> = { clear: t('Clear'), cloudy: t('Cloudy'), rain: t('Rain'), snow: t('Snow') };
    const weather = h('select', { 'data-real': 'weather', 'aria-label': t('Weather') }) as HTMLSelectElement;
    weather.replaceChildren(...SKIES.map((w) => new Option(skies[w], w)));
    weather.value = this.weather;
    weather.onchange = () => this.setWeather(weather.value as Sky);
    const season = h('select', { 'data-real': 'season', 'aria-label': t('Season') }) as HTMLSelectElement;
    season.replaceChildren(...SEASON_CHOICES.map((c) => new Option(c === 'off' ? t('No season') : SEASON_LABELS[c](), c)));
    season.onchange = () => this.setSeason(season.value as SeasonChoice);
    const seasonNote = h('p', { class: 'muted note' }, t('A season has a clear sky, so the weather waits until it is off.'));
    const showWeather = () => {
      const on = this.season !== 'off';
      season.value = this.season;
      weather.value = on ? 'clear' : this.weather;
      weather.disabled = on;
      seasonNote.hidden = !on;
      date.value = this.date;
    };
    const around = h('details', { 'data-real': 'surroundings' }, h('summary', {}, t('Surroundings'))) as HTMLDetailsElement;
    this.surround = { el: around, key: '' };
    around.ontoggle = () => this.showSurroundings();
    const list = sunList(this.ed, { date: () => this.date, floor: () => this.shownFloor(), held: () => this.pointerDown || this.vp.mode === 'plan' || !!this.vp.filming, count: () => this.stats.studies++ });
    const names: Record<LampMode, string> = { time: t('By time'), on: t('All on'), off: t('All off') };
    const modes = LAMP_MODES.map((m) => {
      const b = h('button', { type: 'button', 'data-real': `lamps-${m}` }, names[m]) as HTMLButtonElement;
      b.onclick = () => this.setMode(m);
      return b;
    });
    const one = h('button', { type: 'button', 'data-real': 'lamp' }) as HTMLButtonElement;
    one.onclick = () => {
      const keys = this.selectedKeys(), on = keys.some((k) => this.level(k) > 0);
      for (const k of keys) this.own.set(k, !on);
      this.showLamp();
      this.vp.requestRender();
    };
    const lamps = () => {
      modes.forEach((b, i) => b.setAttribute('aria-pressed', String(LAMP_MODES[i] === this.mode)));
      const keys = this.selectedKeys(), on = keys.some((k) => this.level(k) > 0);
      one.hidden = !keys.length;
      one.textContent = on ? t('Turn this lamp off') : t('Turn this lamp on');
    };
    const bar = h('div', { id: 'realistic-bar', class: 'float pill', role: 'group', 'aria-label': t('Sun and time') }, time, h('div', { class: 'row' }, date, readout),
      h('div', { class: 'weather' }, weather, season), seasonNote,
      h('div', { class: 'lamps', role: 'group', 'aria-label': t('Lamps') }, h('span', { class: 'muted' }, t('Lamps')), ...modes), one, around, list.el);
    this.vp.el.append(bar);
    this.showWeather = showWeather;
    if (this.season !== 'off') this.date = seasonDate(this.season, this.date, sunPlace(this.ed.house?.site).latitude);
    showWeather();
    this.showSun = show;
    this.showLamp = lamps;
    this.list = list;
    show();
    lamps();
    return bar;
  }
}
