// Cameras in the viewer core (1.20, #969): what each sees lies on the ground, faint while its box is open and filled while
// one of its `detect` entities is on, with the text over the camera; a tap opens a box beside it with its still. The box
// asks for a still only while it is open, on live states, through the host's `pictures`; it closes when the page is hidden,
// the floor or view changes, another source is shown or the camera leaves the view. The still is an element over the
// canvas, so a picture taken of the 3D view never holds it. Names and texts come from outside: always escaped.

import * as THREE from 'three';
import type { TwinCamera } from '../core/camera-view.ts';
import { isCameraId } from '../core/still.ts';
import { StillLoop } from './camera-picture.ts';
import type { CameraPictures } from './contract.ts';
import { esc } from './html.ts';
import { locale, t } from './i18n.ts';
import { b2t } from './maths.ts';

const EYE = '<svg class="eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5C6 5 2 12 2 12s4 7 10 7 10-7 10-7-4-7-10-7Zm0 11.5a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9Zm0-2.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z"/></svg>';
const CAMERA = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h11a1.5 1.5 0 0 1 1.5 1.5v2.6L21 7.5v9l-4.5-2.6v2.6A1.5 1.5 0 0 1 15 18H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 6Z"/></svg>';
const FILL = 0xffb000;
/** What a sensor says when the house gives no text, by its device class. */
const SAYS: Record<string, string> = { motion: 'Motion', occupancy: 'Someone is there', presence: 'Someone is there' };

const CSS = `
.label.htag.hcam { background: #6b3f00; border: 1.5px solid #ffc24a; pointer-events: none; }
.hcam .eye { width: 15px; height: 15px; vertical-align: -3px; margin-right: 4px; fill: #ffc24a; }
.hv-camera { position: absolute; left: 0; top: 0; z-index: 7; width: min(280px, calc(100% - 16px)); box-sizing: border-box; padding: 8px; border-radius: 12px;
  background: rgba(20,20,24,0.94); color: #fff; font: 13px/1.35 sans-serif; text-align: left; box-shadow: 0 4px 18px rgba(0,0,0,0.35); pointer-events: auto; }
.hv-camera header { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; padding: 0; background: none; }
.hv-camera header b { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
.hv-camera button { font: inherit; color: inherit; background: rgba(255,255,255,0.14); border: 0; border-radius: 8px; min-height: 32px; padding: 4px 10px; cursor: pointer; }
.hv-camera .close { min-width: 32px; padding: 0; background: none; font-size: 20px; line-height: 1; }
.hv-camera button:focus-visible { outline: 3px solid #4aa8ff; }
.hv-camera .still { display: grid; place-items: center; aspect-ratio: 16 / 9; border-radius: 8px; overflow: hidden; background: #33363d; }
.hv-camera .still img { display: block; width: 100%; height: 100%; object-fit: contain; background: #000; }
.hv-camera .none { padding: 8px 14px; text-align: center; color: #e4e6ea; }
.hv-camera .none svg { display: block; width: 34px; height: 34px; margin: 0 auto 4px; fill: #aeb4bf; }
.hv-camera .sees { margin: 6px 0 0; font-weight: 700; color: #ffc24a; }
.hv-camera .sees .eye { width: 16px; height: 16px; vertical-align: -3px; margin-right: 4px; fill: currentColor; }
.hv-camera footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 6px 0 0; padding: 0; color: #cfd3da; font-size: 12px; background: none; }
.hv-camera [hidden] { display: none; }
@media (pointer: coarse) { .hv-camera button { min-height: 44px; } .hv-camera .close { min-width: 44px; } }`;

/** Why a box shows no still: guest and shared views, made-up states, another moment than now, no connection. */
export type PictureMode = 'live' | 'guest' | 'simulated' | 'past' | 'lost' | 'none';

interface Cam extends TwinCamera { pos: THREE.Vector3; cone: THREE.Group | null; fill: THREE.MeshBasicMaterial | null; line: THREE.LineBasicMaterial | null; tag: any; sees: string }

export class CameraLayer {
  private cams: Cam[] = [];
  private byEntity = new Map<string, Cam>();
  private style: HTMLStyleElement | null = null;
  private box: HTMLElement | null = null;
  private shown: Cam | null = null;
  private mode: PictureMode = 'none';
  private loop: StillLoop | null = null;
  private url: string | null = null;
  private off: (() => void) | null = null;

  constructor(private core: any) {}

  /** The twin's cameras, once the model stands in the scene. */
  setup(twin: { cameras?: TwinCamera[] }): void {
    const core = this.core, list = Array.isArray(twin.cameras) ? twin.cameras.filter((c) => core._floors[c.floor] && Array.isArray(c.at)) : [];
    this.cams = []; this.byEntity.clear();
    if (!list.length) return;
    const nodes = new Map<string, THREE.Object3D>(), decks: THREE.Mesh[] = [];
    core._model.traverse((o: THREE.Object3D) => {
      if (o.userData.uid) nodes.set(o.userData.uid, o);
      if (o.userData.role === 'deck' || ['deck', 'terrace', 'paving'].includes(o.userData.feature)) o.traverse((m) => { if ((m as THREE.Mesh).isMesh) decks.push(m as THREE.Mesh); });
    });
    for (const c of list) {
      const node = nodes.get(c.uid), top = b2t(c.at).add(new THREE.Vector3(0, 0.1, 0));
      if (node) { const b = new THREE.Box3().setFromObject(node); if (!b.isEmpty()) { b.getCenter(top); top.y = b.max.y; } }
      const cam: Cam = { ...c, pos: top, cone: null, fill: null, line: null, tag: null, sees: '' };
      if (c.fan && c.fan.length > 2) this.lay(cam, decks);
      if (c.detect?.length) {
        cam.tag = core._addTag('htag hcam', c.floor, top.clone().add(new THREE.Vector3(0, 0.2, 0)));
        cam.tag.view = true;
        core._tagMoreInfo({ tag: cam.tag, entity: c.entity ?? c.detect[0]![0] });
      }
      this.cams.push(cam);
      if (isCameraId(c.entity)) this.byEntity.set(c.entity, cam);
    }
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    core._wrap.appendChild(this.style);
  }

  /** What the camera sees as a sheet on the floor, or on the ground, terraces and decks outside. */
  private lay(cam: Cam, decks: THREE.Mesh[]): void {
    const core = this.core, fan = cam.fan!, [ax, ay] = cam.at;
    const round = Math.hypot(fan[0]![0] - ax, fan[0]![1] - ay) > 0.02;      // all the way round: the outline does not hold the camera
    const rim = round ? [...fan, fan[0]!] : fan.slice(1);
    const far = Math.max(...rim.map(([x, y]) => Math.hypot(x - ax, y - ay)));
    const n = cam.outside ? Math.min(24, Math.max(1, Math.ceil(far / 0.6))) : 1;
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
    const span = new THREE.Box3().setFromPoints(rim.map(([x, y]) => new THREE.Vector3(x, 0, -y)));
    span.expandByPoint(new THREE.Vector3(ax, 0, -ay));
    const near = !cam.outside ? [] : decks.filter((m) => {
      const b = new THREE.Box3().setFromObject(m);
      return b.max.x > span.min.x && b.min.x < span.max.x && b.max.z > span.min.z && b.min.z < span.max.z;
    });
    const high = (x: number, z: number): number => {
      if (!cam.outside) return core._floors[cam.floor].z + 0.04;
      let y = core._site.ground(x, z);
      if (near.length) { ray.set(from.set(x, Math.max(cam.pos.y, y + 1), z), down); const hit = ray.intersectObjects(near, false)[0]; if (hit) y = Math.max(y, hit.point.y); }
      return y + 0.05;
    };
    const pos: number[] = [ax, high(ax, -ay), -ay], idx: number[] = [], edge: THREE.Vector3[] = [];
    rim.forEach(([x, y], i) => {
      for (let k = 1; k <= n; k++) { const f = k / n, px = ax + (x - ax) * f, pz = -(ay + (y - ay) * f); pos.push(px, high(px, pz), pz); }
      if (!i) return;
      const a = 1 + (i - 1) * n, b = 1 + i * n;
      idx.push(0, a, b);
      for (let k = 0; k < n - 1; k++) idx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
    });
    const at = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1]! + 0.01, pos[i * 3 + 2]);
    if (!round) { edge.push(at(0)); for (let k = 0; k < n - 1; k++) edge.push(at(1 + k)); }
    for (let i = 0; i < rim.length; i++) edge.push(at((i + 1) * n));
    if (!round) { for (let k = n - 2; k >= 0; k--) edge.push(at(1 + (rim.length - 1) * n + k)); edge.push(at(0)); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    cam.fill = new THREE.MeshBasicMaterial({ color: FILL, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    cam.line = new THREE.LineBasicMaterial({ color: 0x8a5200, transparent: true, opacity: 0.7, depthWrite: false });
    const mesh = new THREE.Mesh(geo, cam.fill), line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(edge), cam.line);
    mesh.renderOrder = 3; line.renderOrder = 4;
    cam.cone = new THREE.Group();
    cam.cone.add(mesh, line);
    cam.cone.visible = false;
    core._scene.add(cam.cone);                 // not in the model: a drawing style leaves it as it is
  }

  /** Which kind of box a tap opens now. */
  private modeNow(): PictureMode {
    const core = this.core, st = core._status;
    if (core._config.guest) return st === 'offline' ? 'none' : 'guest';
    if (core._replay?.ready) return 'past';
    if (st === 'simulated' || core._seasonSim || core._sim) return 'simulated';
    if (st === 'offline' || !this.pictures) return 'none';
    return st === 'live' ? 'live' : 'lost';
  }
  private get pictures(): CameraPictures | undefined { return this.core._opts.pictures; }

  /** Look at the states again. */
  apply(hass: any): void {
    if (!this.cams.length) return;
    const core = this.core, out = core._floor === 'outdoor';
    for (const c of this.cams) {
      const says: string[] = [];
      for (const [entity, text] of c.detect ?? []) {
        const s = hass?.states?.[entity];
        if (s?.state === 'on') says.push(text || t(SAYS[s.attributes?.device_class] ?? 'Sees something'));
      }
      c.sees = [...new Set(says)].join(' · ');
      const floor = out && c.outside ? core._base : c.floor;
      if (c.tag) { c.tag.floor = floor; core._setTag(c.tag, c.sees ? EYE + esc(c.sees) : '', !!c.sees); }
      if (c.cone) {
        c.cone.visible = (!!c.sees || c === this.shown) && core._shows(floor) && (!out || !!c.outside);
        c.fill!.opacity = c.sees ? 0.5 : 0.14;
        c.line!.opacity = c.sees ? 1 : 0.7;
      }
    }
    if (this.shown) {
      const mode = this.modeNow();
      if (mode === 'none') this.close();
      else { if (mode !== this.mode) this.begin(mode); this.words(); }
    }
    core._invalidate();
  }

  /** Does a tap on this entity open the box here? */
  owns(entity: string | null | undefined): boolean { return !!entity && this.byEntity.has(entity) && this.modeNow() !== 'none'; }

  /** Home Assistant's own dialog plays the camera: not from a guest's view, which gets the box that says so. */
  guards(entity: string): boolean { return !!this.core._config.guest && this.owns(entity); }

  /** The entity whose box is open, and whether it asks for stills (tests and hosts read it). */
  get state(): { entity: string | null; mode: PictureMode; asking: boolean } { return { entity: this.shown?.entity ?? null, mode: this.mode, asking: !!this.loop?.running }; }

  open(entity: string): void {
    const cam = this.byEntity.get(entity);
    if (!cam || !this.owns(entity)) return;
    if (this.shown === cam) return this.close();        // a second tap closes it
    this.close();
    this.shown = cam;
    const core = this.core, box = (this.box = document.createElement('div')), doc = document;
    box.className = 'hv-camera';
    box.setAttribute('role', 'dialog');
    box.dataset.entity = entity;
    box.innerHTML = `<header><b></b><button type="button" class="close" aria-label="${esc(t('Close'))}">×</button></header><div class="still"></div>`
      + `<p class="sees" role="status" hidden></p><footer><span class="when"></span><button type="button" class="more" hidden>${esc(t('Details'))}</button></footer>`;
    for (const ev of ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'touchstart']) box.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    box.querySelector('.close')!.addEventListener('click', () => this.close());
    box.querySelector('.more')!.addEventListener('click', () => { this.close(); core._request({ type: 'more-info', entityId: entity }); });
    core._wrap.appendChild(box);
    const hidden = () => { if (doc.visibilityState === 'hidden') this.close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); this.close(); } };
    const gone = () => this.close();
    doc.addEventListener('visibilitychange', hidden);
    doc.addEventListener('keydown', key, true);
    addEventListener('pagehide', gone);
    this.off = () => { doc.removeEventListener('visibilitychange', hidden); doc.removeEventListener('keydown', key, true); removeEventListener('pagehide', gone); };
    this.begin(this.modeNow());
    core._applyStates();
  }

  /** (Re)start for a mode: only 'live' ever asks for a picture. */
  private begin(mode: PictureMode): void {
    this.loop?.stop();
    this.loop = null;
    this.mode = mode;
    const cam = this.shown!, pictures = this.pictures;
    this.box!.dataset.mode = mode;
    (this.box!.querySelector('.more') as HTMLElement).hidden = mode !== 'live' && mode !== 'lost' && mode !== 'past';
    if (mode !== 'live' || !pictures) return this.none(mode);
    this.none('live');
    this.loop = new StillLoop({ ask: (signal) => pictures.still(cam.entity!, signal), show: (p) => this.show(p),
      may: () => { const ok = this.core._wrap.isConnected && this.core._wrap.clientWidth > 0 && document.visibilityState !== 'hidden'; if (!ok) this.close(); return ok; } });
    this.loop.start();
  }

  private none(mode: PictureMode | 'failed'): void {
    this.drop();
    const words = { live: t('Asking for the picture…'), failed: t('The camera gives no picture right now.'), guest: t('Camera pictures are not shown to guests.'),
      simulated: t('Simulated: no camera is asked for a picture.'), past: t('Pictures are not kept, so there is none of this moment.'),
      lost: t('No picture: these are not the current states.'), none: '' }[mode];
    const still = this.box!.querySelector('.still')!;
    still.innerHTML = `<div class="none">${CAMERA}<span>${esc(words)}</span></div>`;
    this.box!.querySelector('.when')!.textContent = '';
  }

  private show(picture: Blob | null): void {
    if (!this.box) return;
    if (!picture) return this.none('failed');
    const old = this.url, still = this.box.querySelector('.still')!;
    this.url = URL.createObjectURL(picture);
    let img = still.querySelector('img');
    if (!img) { img = document.createElement('img'); still.replaceChildren(img); }
    img.alt = t('Picture from {name}', { name: this.name() });
    img.src = this.url;
    if (old) URL.revokeObjectURL(old);
    this.box.querySelector('.when')!.textContent = t('Picture from {time}', { time: new Date().toLocaleTimeString(locale()) });
  }

  private drop(): void {
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.box?.querySelector('img')?.remove();
  }

  private name(): string {
    const c = this.shown!, s = this.core._hass?.states?.[c.entity!];
    return String(s?.attributes?.friendly_name || c.name || c.entity!.slice('camera.'.length).replace(/_/g, ' '));
  }

  private words(): void {
    const box = this.box!, name = this.name(), sees = box.querySelector('.sees') as HTMLElement, text = this.shown!.sees;
    box.querySelector('header b')!.textContent = name;
    box.setAttribute('aria-label', t('Camera: {name}', { name }));
    sees.hidden = !text;
    const html = text ? EYE + esc(text) : '';
    if (sees.innerHTML !== html && sees.dataset.text !== text) { sees.innerHTML = html; sees.dataset.text = text; }
  }

  /** Each drawn frame: the sheets with their floors, the box beside its camera. A camera out of the view closes it. */
  place(w: number, h: number): void {
    const core = this.core;
    for (const c of this.cams) if (c.cone && !c.outside) c.cone.position.y = core._floors[c.floor].lift || 0;
    const c = this.shown, box = this.box;
    if (!c || !box) return;
    const v = c.pos.clone();
    v.y += core._floors[c.floor].lift || 0;
    v.project(core._camera);
    const x = (v.x + 1) / 2 * w, y = (1 - v.y) / 2 * h;
    if (v.z >= 1 || x < -20 || y < -20 || x > w + 20 || y > h + 20) return this.close();
    const bw = box.offsetWidth, bh = box.offsetHeight, gap = 26, edge = 8;
    // a host with a panel over the view says so with the box's margins: the box keeps to what is left, when it fits there
    const css = getComputedStyle(box), right = parseFloat(css.marginRight) || 0, under = parseFloat(css.marginBottom) || 0;
    if (w - right >= bw + 2 * edge) w -= right;
    if (h - under >= bh + 2 * edge) h -= under;
    const left = x + gap + bw <= w - edge ? x + gap : x - gap - bw >= edge ? x - gap - bw : Math.min(w - bw - edge, Math.max(edge, x - bw / 2));
    const beside = left >= x || left + bw <= x;
    const top = beside ? y - bh / 2 : y - gap - bh >= edge ? y - gap - bh : y + gap;      // no room beside it: over or under
    box.style.transform = `translate(${Math.round(left)}px, ${Math.round(Math.max(edge, Math.min(h - bh - edge, top)))}px)`;
  }

  /** Close the box: the request under way is ended, no other is made, and the still is let go. */
  close(): void {
    if (!this.shown) return;
    this.loop?.stop();
    this.loop = null;
    this.off?.();
    this.off = null;
    this.drop();
    this.box?.remove();
    this.box = null;
    this.shown = null;
    this.mode = 'none';
    if (this.core._ready) this.core._applyStates();
  }

  dispose(): void {
    this.close();
    this.style?.remove();
    this.style = null;
    this.cams = []; this.byEntity.clear();
  }
}
