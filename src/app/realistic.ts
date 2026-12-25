// The Realistic switch (#415): the editor's own 3D view, with Render's light. Same camera, floors, cutaway,
// selection and tools; the sun from a date and a time of day at the house's place, a matching sky, contact
// shading (viewer/ao.ts) and the lamps lit after dark. The selection, handles, snap marks and ghosts are drawn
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
import { daylight, houseLamps, lampSources, plainReason, MAX_LIGHTS, type Daylight, type Lamp } from './realistic-light.ts';
import { hhmm, sunPlace, sunText } from './render-sun.ts';
import { h } from './panel.ts';
import { t } from './i18n.ts';

const KEY = 'home-studio:realistic';
/** How long after the last movement the contact shading comes back. */
const STILL = 180;

export class RealisticView implements Realistic {
  /** The switch as the person left it (kept in this browser). */
  wanted = false;
  /** Drawing realistically: wanted and the device can. */
  on = false;
  minutes = 14 * 60;
  date: string;
  /** Frames drawn with and without contact shading, and shadow maps asked for (for tests). */
  stats = { ao: 0, plain: 0, shadows: 0 };
  /** The lamp lights now shining. */
  lit = 0;
  private bar: HTMLElement | null = null;
  private showSun: () => void = () => {};
  private ao?: Awaited<ReturnType<typeof createAO>>;
  private sky: THREE.CanvasTexture | null = null;
  private skyKey = '';
  private lights: THREE.Group | null = null;
  private glowing = new Map<THREE.MeshStandardMaterial, { color: number; intensity: number }>();
  private lampKey = '';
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
    try { this.wanted = localStorage.getItem(KEY) === 'true'; } catch { /* storage unavailable */ }
    button.onclick = () => this.set(!this.on, true);
    vp.el.addEventListener('pointerdown', (e) => { if (e.target === vp.renderer.domElement) this.pointerDown = true; }, true);
    const up = () => { if (this.pointerDown) { this.pointerDown = false; this.later(); } };
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    vp.renderer.domElement.addEventListener('pointermove', () => { if (this.on) this.moved = performance.now(); }, true);
    vp.renderer.domElement.addEventListener('webglcontextrestored', () => { this.shadowsDue = true; this.skyKey = ''; });
    window.addEventListener('resize', () => { if (this.wanted && this.on !== !this.reason()) this.set(this.wanted, false); });
    ed.on((what) => { if (what === 'model') this.showSun(); });    // the house's place may have changed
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
    else if (!this.on && this.bar) { this.bar.remove(); this.bar = null; this.showSun = () => {}; }
    if (this.bar) this.bar.hidden = plan;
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
    this.lampKey = '';
  }

  private stop(): void {
    this.restore();
    clearTimeout(this.timer);
    if (this.ao) this.vp.disposeAO(this.ao);
    this.ao = undefined;
    this.sky?.dispose();
    this.sky = null;
    this.skyKey = '';
    if (this.lights) { this.vp.root.remove(this.lights); for (const l of this.lights.children) (l as THREE.PointLight).dispose(); }
    this.lights = null;
    this.lit = 0;
  }

  private later(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.on) this.vp.requestRender(); }, STILL + 10);
  }

  /** A lamp of another building stands in that building's coordinates (#603). */
  private onScreen(l: Lamp, house: House): Lamp {
    const f = house.floors.find((x) => x.id === l.floor)?.frame, to = this.vp.placedAs;
    if (frameKey({ frame: f }) === frameKey({ frame: to })) return l;
    return { ...l, points: l.points.map(([x, y, z]) => [...toOwn(to, toSite(f, [x, y])), z] as [number, number, number]) };
  }

  private now(): { pos: { elevation: number; azimuth: number }; north: number } {
    const site = this.ed.house?.site;
    const place = sunPlace(site);
    const at = new Date(zonedTime(this.date, this.minutes, place.timeZone));
    return { pos: sunPosition(at, place.latitude, place.longitude), north: (site?.geo?.north ?? 0) - (this.vp.placedAs?.rot ?? 0) };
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
    const { pos, north } = this.now();
    const key = `${pos.elevation.toFixed(2)}|${pos.azimuth.toFixed(2)}|${north}`;
    if (key !== this.lightKey || !this.light) { this.light = daylight(pos, north); this.lightKey = key; this.shadowsDue = true; }
    if (!this.active) this.shadowsDue = true;
    this.active = true;
    this.busy = busy;
    const l = this.light;
    this.vp.look.light({ ...l, sky: this.skyTexture(l.skyTop, l.skyBottom) });
    this.lamps(l.lamps);
    return true;
  }

  /** The lamps' lights and glowing fittings, redone only when the model, the floor or the dusk changes. */
  private lamps(k: number): void {
    const vp = this.vp, key = `${vp.modelVersion}|${vp.floor}|${vp.site}|${k.toFixed(2)}`;
    if (key === this.lampKey) return;
    this.lampKey = key;
    this.shadowsDue = true;
    this.unglow();
    const house = this.ed.alternative ? this.ed.drawnHouse : this.ed.shownHouse;
    const floor = vp.floors[vp.floor]?.id;
    const lamps = k > 0 && house ? houseLamps(house).filter((l) => vp.site || l.floor === floor) : [];
    const target = vp.controls.target;
    const sources = lampSources(lamps.map((l) => this.onScreen(l, house!)), [target.x, -target.z, vp.floorZ() + 1.5]);
    this.lit = sources.length;
    // always the same number of lights while any shine: changing it compiles the shaders again
    if (sources.length && !this.lights) {
      this.lights = new THREE.Group();
      for (let i = 0; i < MAX_LIGHTS; i++) this.lights.add(new THREE.PointLight(0xffffff, 0, 6.5, 1.6));
      vp.root.add(this.lights);
    }
    if (this.lights) {
      this.lights.visible = sources.length > 0;
      this.lights.children.forEach((o, i) => {
        const light = o as THREE.PointLight, s = sources[i];
        light.intensity = s ? s.intensity * k : 0;
        if (s) { light.position.set(...s.at); light.color.setRGB(...s.color); }
      });
    }
    if (k <= 0) return;
    for (const obj of vp.objectsWhere((x) => x.role === 'lamp')) obj.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
        if (!String(mat.userData.key ?? '').startsWith('glow:') || this.glowing.has(mat as THREE.MeshStandardMaterial)) continue;
        const g = mat as THREE.MeshStandardMaterial;
        this.glowing.set(g, { color: g.emissive.getHex(), intensity: g.emissiveIntensity });
        g.emissive.setRGB(1, 0.78, 0.52);
        g.emissiveIntensity = 1.8 * k;
      }
    });
  }

  private unglow(): void {
    for (const [m, was] of this.glowing) { m.emissive.setHex(was.color); m.emissiveIntensity = was.intensity; }
    this.glowing.clear();
  }

  draw(camera: THREE.Camera): void {
    const vp = this.vp, r = vp.renderer;
    camera.updateMatrixWorld();
    const view = camera.matrixWorld.elements.join() + (camera as THREE.PerspectiveCamera).projectionMatrix.elements.join();
    const turned = view !== this.lastView;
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
    if (this.shadowsDue || panned || this.busy || (!turned && !settle)) { r.shadowMap.needsUpdate = true; this.stats.shadows++; }
    this.shadowsDue = false;
    this.settling = false;
    const ao = moving ? undefined : this.ao;
    if (ao) this.stats.ao++; else this.stats.plain++;
    // the editor's marks go on last, so tone mapping and AO leave their colours alone
    const shown = vp.overlay.visible;
    vp.overlay.visible = false;
    try {
      // null, not undefined: undefined would take the editor's own AO setting
      vp.draw(camera, ao ?? null, () => { this.ao = undefined; });
    } finally { vp.overlay.visible = shown; }
    if (shown) {
      const autoClear = r.autoClear;
      r.autoClear = false;
      try { r.render(vp.overlay, camera); } finally { r.autoClear = autoClear; }
    }
    if (moving) {
      // a press that is held waits for its release (later())
      if (!this.pointerDown) { this.settling = true; this.later(); } else clearTimeout(this.timer);
    }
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
    date.onchange = () => { if (date.value) { this.date = date.value; show(); this.vp.requestRender(); } };
    const bar = h('div', { id: 'realistic-bar', class: 'float pill', role: 'group', 'aria-label': t('Sun and time') }, time, h('div', { class: 'row' }, date, readout));
    this.vp.el.append(bar);
    this.showSun = show;
    show();
    return bar;
  }
}
