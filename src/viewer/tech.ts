// What a house's own technical things say of themselves (#961, #971): the charge bar of a home battery and a UPS, the
// status light of an inverter, a printer's glowing bed, the figures in a tag over them, the sensors of any device's
// `tags`, and the picture of what is playing on a screen. A device's entity keys (soc, power, status, progress,
// remaining, tags) come with its node from the house file. The library's pieces name the parts that show a state:
// material `Gauge` (a bar that fills from below, or a light) and `Bed`. `v` is the viewer's HouseCore.
import * as THREE from 'three';
import { energyState, watts, type RawState } from '../core/capabilities.ts';
import { picSrc, esc } from './html.ts';
import { num as fnum, t as tr } from './i18n.ts';
import { isScreen } from './roles.ts';

const COLOUR: Record<string, number> = { charging: 0x35d07a, discharging: 0xffa826, idle: 0x35d07a, producing: 0x35d07a, fault: 0xff4a3d, bed: 0xff6a1a };
const ON_BATTERY = /\bOB\b|on.?batt|batteridrift/i, FAULT = /fault|error|alarm|\bfel\b/i, DONE = ['finished', 'clean', 'complete', 'completed'];
/** The states that say a machine with `progress` is at work. */
const BUSY = ['on', 'printing', 'running', 'working'];
const POWER_UNITS = ['W', 'kW', 'MW'];

/** A state of Home Assistant, as far as this file reads it. */
export type State = { state: string; attributes?: Record<string, any>; last_updated?: string } | undefined;
export type States = Record<string, State>;
/** The keys of a device that this file reads, from its node's extras. */
export interface Keys { entity_id?: string; kind?: string; soc?: string; power?: string; status?: string; progress?: string; remaining?: string; alert?: unknown; tags?: { entity: string; label?: string }[] }
type V3 = [number, number, number];
type Tri = [V3, V3, V3];
type Mat = THREE.MeshStandardMaterial;
type Part = THREE.Mesh<THREE.BufferGeometry, Mat>;
export interface Face { at: V3; normal: V3; right: V3; width: number; height: number }
/** One thing with its tag and the parts that show its state. */
export interface Thing {
  node: THREE.Object3D; kind: string; entity: string; u: Keys; floor: string | null; tag: unknown;
  gauges: Part[]; bed: Part[]; dot?: boolean; gauge?: string; url?: string; face?: Face | null; picture?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
}

const usable = (s: State): s is NonNullable<State> => !!s && !['unavailable', 'unknown', ''].includes(String(s.state));
const number = (s: State) => (usable(s) && Number.isFinite(Number(s.state)) ? Number(s.state) : undefined);
/** A power as people read it: watts below a kilowatt. */
const power = (w: number) => (Math.abs(w) < 1000 ? `${fnum(Math.round(w))} W` : `${fnum(w / 1000, 1)} kW`);

/** The status light over a thing of this size (#981): a factor on its size and height, 1 from half a metre up, and
 *  never so small that the overview loses it (a radius of 3 cm). */
export const lightScale = (size: { x: number; y: number; z: number }): number =>
  Math.min(1, Math.max(3 / 7, Math.max(size.x, size.y, size.z) / 0.5));

/** Minutes left as '41 min' or '1 h 05'. `state`: a sensor in minutes, hours or seconds, or the time it ends. */
export function timeLeft(state: State, now = Date.now()): string {
  if (!usable(state)) return '';
  const u = state.attributes?.unit_of_measurement;
  let m = Number(state.state);
  if (!Number.isFinite(m)) m = /^\d{4}-/.test(state.state) ? (Date.parse(state.state) - now) / 60000 : NaN;
  else if (u === 'h') m *= 60;
  else if (u === 's') m /= 60;
  if (!(m > 0.5)) return '';
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.floor(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`;
}

/** One sensor of `tags`: 'label value unit', with '?' when there is no usable state. */
export function sensorLine(tag: { entity: string; label?: string }, state: State): string {
  const name = tag.label ?? state?.attributes?.friendly_name ?? tag.entity;
  let value = '?';
  if (usable(state)) {
    const n = number(state), unit = state.attributes?.unit_of_measurement;
    value = (n === undefined ? String(state.state) : fnum(n, Math.abs(n) < 100 ? 1 : 0)) + (unit ? ` ${unit}` : '');
  }
  return `${esc(name)} <b>${esc(value)}</b>`;
}

/** What one device shows for these states: the lines of its tag, the look of its gauge, and whether it is at work
 *  (`busy`, only for one with `progress`). Pure. `car`: the car's charge, for a charger without `soc` of its own. */
export function techState(kind: string, u: Keys, states: States, { car, stale = false, now = Date.now() }: { car?: State; stale?: boolean; now?: number } = {}) {
  const st = (e?: string): State => (e ? states[e] : undefined);
  const unit = st(u.entity_id)?.attributes?.unit_of_measurement;
  const socId = u.soc ?? (kind === 'battery' && unit === '%' ? u.entity_id : undefined);
  const powerId = u.power ?? (['battery', 'inverter', 'meter'].includes(kind) && POWER_UNITS.includes(unit!) ? u.entity_id : undefined);
  const status = st(u.status), p = watts(st(powerId) as RawState), lines: string[] = [];
  const out: { lines: string[]; level?: number; gauge?: string; busy?: boolean } = { lines };
  if (kind === 'battery') {
    const vs = energyState('battery', { soc: st(socId), power: st(powerId), status });
    const known = vs.visual !== 'unknown';
    const onBattery = usable(status) && ON_BATTERY.test(status.state);
    const head = [];
    if (socId) head.push(number(st(socId)) === undefined ? '?' : `${Math.round(number(st(socId))!)} %`);
    if (powerId) head.push(p === undefined ? '?' : power(Math.abs(p)));
    if (onBattery) head.push(`⚠ ${tr('on battery')}`);
    else if (known && vs.visual !== 'idle') head.push(tr(vs.visual === 'charging' ? 'charging' : 'discharging'));
    if (head.length) lines.push(`<b>${head.join(' · ')}</b>`);
    out.level = known && number(st(socId)) !== undefined ? vs.level : undefined;
    out.gauge = !known ? 'unknown' : onBattery ? 'discharging' : vs.visual;
  } else if (kind === 'charger') {
    const connected = String(st(u.entity_id)?.state ?? '').startsWith('connected');
    const vs = energyState('charger', { power: st(powerId), soc: u.soc ? st(u.soc) : car });
    const charge = number(u.soc ? st(u.soc) : car);
    if (powerId && (connected || vs.visual === 'charging')) lines.push(`<b>${[p === undefined ? '?' : power(p), charge === undefined ? '' : `${Math.round(charge)} %`].filter(Boolean).join(' · ')}</b>`);
  } else if (kind === 'inverter') {
    const fault = usable(status) && FAULT.test(status.state), main = st(powerId ?? u.status ?? u.entity_id);
    if (fault) lines.push(`<b>⚠ ${esc(status.state)}</b>`);
    else if (powerId) lines.push(`<b>${p === undefined ? '?' : power(p)}</b>`);
    out.gauge = !usable(main) ? 'unknown' : fault ? 'fault' : p === undefined || p >= 20 ? 'producing' : 'idle';
  } else if (kind === 'meter') {
    if (powerId) lines.push(`<b>${p === undefined ? '?' : power(p)}</b>`);
  } else if (u.progress) {
    const state = String(st(u.entity_id)?.state ?? '').toLowerCase();
    // linked to the progress itself (nothing else to say it prints): under way while between the ends
    const own = u.entity_id === u.progress ? number(st(u.progress)) : undefined;
    out.busy = BUSY.includes(state) || (own !== undefined && own > 0 && own < 100);
    if (out.busy) {
      const done = number(st(u.progress)), left = timeLeft(st(u.remaining), now);
      lines.push(`<b>${[done === undefined ? '?' : `${Math.round(done)} %`, left && tr('{time} left', { time: left })].filter(Boolean).join(', ')}</b>`);
    } else if (usable(status) && DONE.includes(status.state.toLowerCase())) lines.push(`<b>✓ ${tr('done')}</b>`);
  }
  for (const tag of Array.isArray(u.tags) ? u.tags.slice(0, 3) : []) lines.push(sensorLine(tag, st(tag.entity)));
  if (stale && lines.length) lines[0] = `◷ ${lines[0]}`;
  return out;
}

/** Where the face of a screen is: the screen's own triangles (in the node's frame, y up) and the middle of the whole
 *  thing, which lies behind it. Null when the screen does not stand upright. */
export function screenFace(tris: Tri[], body: V3): Face | null {
  const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  let n: V3 | null = null, most = 0;
  const points = tris.flat(), middle = [0, 1, 2].map((k) => (Math.min(...points.map((p) => p[k]!)) + Math.max(...points.map((p) => p[k]!))) / 2) as V3;
  for (const [a, b, c] of tris) {
    const x = cross(sub(b, a), sub(c, a)), area = Math.hypot(...x);
    if (area > most && Math.abs(x[1]) < 0.3 * area) { most = area; n = x.map((q) => q / area) as V3; }
  }
  if (!n) return null;
  if (dot(sub(middle, body), n) < 0) n = n.map((q) => -q) as V3;
  const right = cross([0, 1, 0], n), len = Math.hypot(...right);
  const r = right.map((q) => q / len) as V3, along = (axis: V3) => points.map((p) => dot(p, axis));
  const span = (v: number[]): [number, number] => [Math.min(...v), Math.max(...v)];
  const [x0, x1] = span(along(r)), [y0, y1] = span(points.map((p) => p[1])), out = Math.max(...along(n));
  const face = n, at = [0, 1, 2].map((k) => r[k]! * (x0 + x1) / 2 + (k === 1 ? (y0 + y1) / 2 : 0) + face[k]! * out) as V3;
  return { at, normal: n, right: r, width: x1 - x0, height: y1 - y0 };
}

const meshes = (node: THREE.Object3D, test: (m: Mat) => boolean): Part[] => {
  const out: Part[] = [];
  node.traverse((o) => { const m = o as Part; if (m.isMesh && !Array.isArray(m.material) && test(m.material)) out.push(m); });
  return out;
};

/** The things of `model` that have something to show here, each with its tag. */
export function setupTech(v: any, model: THREE.Object3D): Thing[] {
  const out: Thing[] = [];
  model.traverse((o) => {
    const u = o.userData as Keys, kind = String(u.kind);
    if (!u.entity_id) return;
    if (!(['battery', 'inverter', 'meter', 'charger', 'screen'].includes(kind) || u.progress || u.tags)) return;
    if (kind === 'meter' && !u.power && !u.tags) return;           // a lock or a fuse box: tapped for details
    let floor: string | null = null;
    for (let p: THREE.Object3D | null = o; p && !floor; p = p.parent) floor = p.userData.floor ?? null;
    const box = new THREE.Box3().setFromObject(o), c = box.getCenter(new THREE.Vector3());
    // over the thing; higher where the viewer has a tag of its own there (now playing, a warning)
    const tag = v._addTag('htag htech', floor, new THREE.Vector3(c.x, box.max.y + (kind === 'screen' || u.alert ? 0.8 : 0.3), c.z));
    tag.view = true;
    const d: Thing = { node: o, kind, entity: u.entity_id, u, floor, tag, gauges: [], bed: [] };
    v._tagMoreInfo(d);
    const own = (name: string) => meshes(o, (m) => m.name === name).map((m) => { m.material = m.material.clone(); return m; });
    d.gauges = own('Gauge');
    for (const m of d.gauges) { m.geometry.computeBoundingBox(); m.userData.rest = { y: m.position.y, s: m.scale.y }; }
    d.bed = own('Bed');
    // drawn as a plain box: a small light over it instead of the gauge it has not got
    if (!d.gauges.length && (kind === 'battery' || kind === 'inverter')) {
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), new THREE.MeshStandardMaterial({ color: 0x777777 }));
      dot.position.copy(o.worldToLocal(new THREE.Vector3(c.x, box.max.y + 0.08, c.z)));
      dot.raycast = () => {};
      o.add(dot);
      d.gauges = [dot];
      d.dot = true;
    }
    out.push(d);
  });
  return out;
}

/** The picture of what a player plays, on its screen; only where the host can load it (`hassUrl`, or a data: picture). */
function screenPicture(v: any, d: Thing, hass: any): void {
  const st = hass.states[d.entity], src = st?.state === 'playing' ? st.attributes?.entity_picture : undefined;
  const url = typeof src !== 'string' ? '' : src.startsWith('data:image/') ? src : hass.hassUrl ? picSrc(hass.hassUrl(src)) : '';
  if (url === (d.url ?? '')) return;
  d.url = url;
  if (d.picture) d.picture.visible = false;
  if (!url || typeof document === 'undefined') return;
  new THREE.TextureLoader().load(url, (map) => {
    if (d.url !== url) return map.dispose();
    const face = d.face ?? (d.face = faceOfNode(d.node));
    if (!face) return map.dispose();
    if (!d.picture) {
      d.picture = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ toneMapped: false }));
      d.picture.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(...face.right), new THREE.Vector3(0, 1, 0), new THREE.Vector3(...face.normal)));
      d.picture.position.set(...face.at).addScaledVector(new THREE.Vector3(...face.normal), 0.003);
      d.picture.raycast = () => {};
      d.node.add(d.picture);
    }
    map.colorSpace = THREE.SRGBColorSpace;
    d.picture.material.map?.dispose();
    d.picture.material.map = map;
    d.picture.material.needsUpdate = true;
    // whole, in the middle: a square cover on a wide screen has black beside it
    const ratio = (map.image?.width || 1) / (map.image?.height || 1), wide = face.width / face.height;
    d.picture.scale.set(wide > ratio ? face.height * ratio : face.width, wide > ratio ? face.height : face.width / ratio, 1);
    d.picture.visible = true;
    v._invalidate?.();
  }, undefined, () => {});   // not to be loaded here: the tag says what plays
}

function faceOfNode(node: THREE.Object3D): Face | null {
  node.updateWorldMatrix(true, true);
  const into = node.matrixWorld.clone().invert(), p = new THREE.Vector3(), tris: Tri[] = [];
  for (const m of meshes(node, isScreen)) {
    const pos = m.geometry.attributes.position, index = m.geometry.index, to = into.clone().multiply(m.matrixWorld);
    const at = (i: number): V3 => { p.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(to); return [p.x, p.y, p.z]; };
    for (let i = 0; i + 2 < (index ? index.count : pos.count); i += 3) tris.push([at(i), at(i + 1), at(i + 2)]);
  }
  if (!tris.length) return null;
  const body = node.worldToLocal(new THREE.Box3().setFromObject(node).getCenter(new THREE.Vector3()));
  return screenFace(tris, [body.x, body.y, body.z]);
}

/** New states. */
export function applyTech(v: any, hass: any): void {
  const stale = v._status === 'stale' || v._status === 'disconnected';
  const car = v._car ? hass.states[v._car.battery] : undefined;
  const now = v._now ? v._now().getTime() : Date.now();
  for (const d of (v._tech || []) as Thing[]) {
    if (d.kind === 'screen') screenPicture(v, d, hass);
    const s = techState(d.kind, d.u, hass.states, { car, stale, now });
    v._setTag(d.tag, s.lines.join('<br>'), s.lines.length > 0);
    d.gauge = s.gauge;
    for (const m of d.gauges) {
      if (!d.dot && d.kind === 'battery') {                      // the bar fills from its foot
        const k = s.level === undefined ? 1 : Math.max(0.03, s.level), foot = m.geometry.boundingBox!.min.y, rest = m.userData.rest;
        m.scale.y = rest.s * k;
        m.position.y = rest.y + foot * rest.s * (1 - k);
      }
      const hex = s.gauge ? COLOUR[s.gauge] : undefined;
      m.material.color?.set(hex ?? 0x777777);
      m.material.emissive?.set(hex ?? 0x000000);
      m.material.emissiveIntensity = hex ? 0.8 : 0;
    }
    // the viewer's own running light and hum follow the machine's state words
    if (s.busy !== undefined) for (const x of v._devices || []) if (x.node === d.node) x.to = x.on = s.busy ? 1 : 0;
    for (const m of d.bed) {
      m.material.emissive?.set(s.busy ? COLOUR.bed! : 0x000000);
      m.material.emissiveIntensity = s.busy ? 0.9 : 0;
    }
  }
}

/** A charging battery breathes; true while anything moves. */
export function animateTech(v: any, time: number): boolean {
  let moving = false;
  for (const d of (v._tech || []) as Thing[]) {
    if (d.gauge !== 'charging' && d.gauge !== 'discharging') continue;
    for (const m of d.gauges) m.material.emissiveIntensity = 0.55 + 0.45 * Math.sin(time / 500);
    moving = true;
  }
  return moving;
}
