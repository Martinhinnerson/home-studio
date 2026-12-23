// TEMPORARY (#79): a small viewer behind the HouseViewer v1 signature (src/viewer/contract.ts), used by
// Render until #78's src/viewer/index.ts exports a working mount. It loads house.glb and the twin,
// refuses a pair checkPair() refuses, and shows the states a StateSource sends in a simple way: the sun
// and sky, clouds, rain and snow slanted by the wind, lamps as lights, doors swinging open, rooms
// glowing with motion, temperatures as a tint and leaks as a red mark. It is not the card's renderer.

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { checkPair, VIEWER_API, ViewerError, type CameraState, type GlbJson, type HouseViewer, type HTMLElementLike,
  type MountOptions, type StateMap, type StateSource, type Twin, type ViewerEvents, type ViewerModule, type ActionAdapter } from '../viewer/contract.ts';
import { t } from './i18n.ts';

export const apiVersion = VIEWER_API;
export const version = '0.0.0-stub';

type Row = Record<string, any>;
const rad = THREE.MathUtils.degToRad;
/** house (x east, y north, z up) -> three (x, z, -y), as the GLB writer does */
const toThree = (p: number[]) => new THREE.Vector3(p[0], p[2], -p[1]);

export function mount(elLike: HTMLElementLike, opts: MountOptions): HouseViewer {
  const el = elLike as unknown as HTMLElement;
  let disposed = false;
  const listeners: { [K in keyof ViewerEvents]?: Set<(e: ViewerEvents[K]) => void> } = {};
  const emit = <K extends keyof ViewerEvents>(k: K, e: ViewerEvents[K]) => { for (const cb of [...(listeners[k] ?? [])]) (cb as (x: ViewerEvents[K]) => void)(e); };
  const alive = () => { if (disposed) throw new ViewerError('disposed', t('The viewer was disposed.')); };

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  } catch (e) {
    const err = new ViewerError('webgl', t('No WebGL: {n}', { n: (e as Error).message }));
    const ready = Promise.reject(err);
    ready.catch(() => {});
    return { apiVersion: VIEWER_API, ready, getCamera: () => ({ floor: 'all', target: [0, 0, 0], distance: 1, azimuth: 0, polar: 45 }),
      setCamera() {}, setFloor() {}, setStates() {}, setActions() {}, on: () => () => {}, invalidate() {}, dispose() { disposed = true; } };
  }
  renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.domElement.className = 'viewer-canvas';
  el.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.maxPolarAngle = Math.PI * 0.495;
  const hemi = new THREE.HemisphereLight(0xdde8ff, 0x5a5040, 1.2);
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  scene.add(hemi, sun, sun.target);
  const fx = new THREE.Group();          // lamps, glows, marks, precipitation
  scene.add(fx);

  let twin: Twin | null = null;
  let model: THREE.Object3D | null = null;
  let floors: { key: string; z: number }[] = [];
  let floorKey = 'all';
  let states: StateSource | null = null, unsub: (() => void) | null = null;
  let actions: ActionAdapter | null = opts.actions ?? null;
  let dirty = true, raf = 0;
  const now = opts.now ?? (() => new Date());

  // --- size and frames ---------------------------------------------------------------------------
  const resize = () => {
    const w = el.clientWidth || 1, h = el.clientHeight || 1;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  };
  const ro = new ResizeObserver(resize);
  ro.observe(el);
  resize();
  controls.addEventListener('change', () => { dirty = true; emit('camera', getCamera()); });

  let precip: THREE.Points | null = null, fall = new THREE.Vector3(0, -8, 0);
  let last = performance.now();
  const loop = () => {
    raf = requestAnimationFrame(loop);
    const t = performance.now(), dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    if (precip) {
      const pos = precip.geometry.attributes.position as THREE.BufferAttribute;
      const box = precip.userData.box as THREE.Box3;
      for (let i = 0; i < pos.count; i++) {
        let x = pos.getX(i) + fall.x * dt, y = pos.getY(i) + fall.y * dt, z = pos.getZ(i) + fall.z * dt;
        if (y < box.min.y) { y = box.max.y; x = box.min.x + Math.random() * (box.max.x - box.min.x); z = box.min.z + Math.random() * (box.max.z - box.min.z); }
        if (x < box.min.x) x = box.max.x; if (x > box.max.x) x = box.min.x;
        if (z < box.min.z) z = box.max.z; if (z > box.max.z) z = box.min.z;
        pos.setXYZ(i, x, y, z);
      }
      pos.needsUpdate = true;
      dirty = true;
    }
    if (!dirty) return;
    dirty = false;
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);

  // --- camera (contract units: house metres, azimuth from north, polar from straight down) ----------
  function getCamera(): CameraState {
    const t = controls.target, off = camera.position.clone().sub(t);
    const d = off.length() || 1;
    // three offset (x, y up, z south) -> house (x east, y north, z up)
    const hx = off.x, hy = -off.z, hz = off.y;
    return { floor: floorKey, target: [t.x, -t.z, t.y], distance: d, azimuth: (THREE.MathUtils.radToDeg(Math.atan2(hx, hy)) + 360) % 360,
      polar: THREE.MathUtils.radToDeg(Math.acos(Math.max(-1, Math.min(1, hz / d)))), mode: 'perspective' };
  }
  function setCamera(c: Partial<CameraState>): void {
    alive();
    const cur = getCamera();
    const n = { ...cur, ...c };
    if (c.floor && c.floor !== floorKey) setFloor(c.floor);
    const a = rad(n.azimuth), p = rad(n.polar);
    const tgt = toThree(n.target);
    const off = toThree([Math.sin(p) * Math.sin(a), Math.sin(p) * Math.cos(a), Math.cos(p)]).multiplyScalar(n.distance);
    controls.target.copy(tgt);
    camera.position.copy(tgt).add(off);
    controls.update();
    dirty = true;
  }

  function setFloor(key: string): void {
    alive();
    floorKey = key;
    const top = floors.find((f) => f.key === key);
    for (const r of model?.children ?? []) {
      const f = r.userData.floor;
      if (typeof f !== 'string') continue;
      const z = floors.find((x) => x.key === f)?.z ?? 0;
      r.visible = !top || z <= top.z + 1e-6;
    }
    // one floor: cut it open as the card does (no roof, walls only up to the cut)
    model?.traverse((o) => {
      const x = o.userData;
      if (x?.role === 'roof' || x?.role === 'wall_upper' || x?.upper) o.visible = !top;
    });
    applyStates();
    dirty = true;
  }

  // --- states -----------------------------------------------------------------------------------
  const lamps: { entity: string; floor: string; light: THREE.PointLight; bulb: THREE.Mesh }[] = [];
  const doors: { entity: string; node: THREE.Object3D; base: THREE.Quaternion; swing: number }[] = [];
  const rooms: { motion: string[]; temp: string | null; floor: string; glow: THREE.Mesh }[] = [];
  const leaks: { entity: string; floor: string; mark: THREE.Mesh }[] = [];

  function buildFx(t: Twin): void {
    const fz = (k: string) => floors.find((f) => f.key === k)?.z ?? 0;
    for (const l of (t.lamps as Row[] | undefined) ?? []) {
      for (const p of (l.points as number[][]) ?? []) {
        const c = new THREE.Color(...((l.color as [number, number, number]) ?? [1, 0.8, 0.55]));
        const light = new THREE.PointLight(c, 0, 9, 2);
        light.position.copy(toThree(p));
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), new THREE.MeshBasicMaterial({ color: 0x444444 }));
        bulb.position.copy(light.position);
        light.userData.floor = bulb.userData.floor = l.floor;
        fx.add(light, bulb);
        lamps.push({ entity: String(l.entity ?? ''), floor: String(l.floor), light, bulb });
        (light.userData as Row).watts = Number(l.watts) || 60;
      }
    }
    model?.traverse((o) => {
      const x = o.userData;
      if (x?.role === 'door' && typeof x.entity_id === 'string') doors.push({ entity: x.entity_id, node: o, base: o.quaternion.clone(), swing: Number(x.swing) || 80 });
    });
    const motion = new Map<string, string[]>();
    for (const m of (t.motion as Row[] | undefined) ?? []) motion.set(m.room, [...(motion.get(m.room) ?? []), m.entity]);
    for (const r of (t.rooms as Row[] | undefined) ?? []) {
      const ms = motion.get(r.key) ?? [];
      if (!ms.length && !r.temperature) continue;
      const glow = new THREE.Mesh(new THREE.CircleGeometry(1.1, 32), new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0, depthWrite: false }));
      glow.rotation.x = -Math.PI / 2;
      const c = r.center as number[];
      glow.position.copy(toThree([c[0], c[1], (c[2] ?? fz(r.floor)) + 0.06]));
      glow.userData.floor = r.floor;
      fx.add(glow);
      rooms.push({ motion: ms, temp: typeof r.temperature === 'string' ? r.temperature : null, floor: r.floor, glow });
    }
    for (const l of (t.leaks as Row[] | undefined) ?? []) {
      const mark = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.03, 24), new THREE.MeshBasicMaterial({ color: 0xe02020 }));
      mark.position.copy(toThree(l.point));
      mark.userData.floor = l.floor;
      fx.add(mark);
      leaks.push({ entity: l.entity, floor: l.floor, mark });
    }
  }

  const shown = (floor: string) => {
    const top = floors.find((f) => f.key === floorKey);
    return !top || (floors.find((f) => f.key === floor)?.z ?? 0) <= top.z + 1e-6;
  };

  function applyStates(): void {
    const s: StateMap = states?.snapshot() ?? {};
    const on = (e: string | null) => !!e && s[e]?.state === 'on';
    // sun and sky
    const sunS = s['sun.sun'];
    const elev = sunS ? Number(sunS.attributes.elevation) : 35, az = sunS ? Number(sunS.attributes.azimuth) : 200;
    const day = THREE.MathUtils.smoothstep(elev, -6, 12);
    const wxId = Object.keys(s).find((k) => k.startsWith('weather.'));
    const wx = wxId ? s[wxId] : null, cond = wx?.state ?? 'sunny';
    const cloud = wx ? Number(wx.attributes.cloud_coverage ?? 0) / 100 : 0.1;
    const wind = wx ? Number(wx.attributes.wind_speed ?? 0) : 0, bearing = wx ? Number(wx.attributes.wind_bearing ?? 0) : 0;
    const e = rad(Math.max(elev, 8)), a = rad(az);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    const centre = controls.target.clone();
    sun.position.copy(centre).addScaledVector(dir, 40);
    sun.target.position.copy(centre);
    sun.intensity = 3 * day * (1 - 0.75 * cloud);
    sun.color.setHSL(0.1, 0.6, 0.55 + 0.4 * THREE.MathUtils.smoothstep(elev, 0, 25));
    hemi.intensity = 0.15 + 1.1 * day * (1 - 0.3 * cloud);
    const clearSky = new THREE.Color().lerpColors(new THREE.Color(0x0b1430), new THREE.Color(0x8cc0ff), day);
    const grey = new THREE.Color().lerpColors(new THREE.Color(0x15181d), new THREE.Color(0xa4abb4), day);
    const sky = clearSky.lerp(grey, cloud);
    if (cond === 'snowy') sky.lerp(new THREE.Color(0xd8dde4).multiplyScalar(0.2 + 0.8 * day), 0.4);
    scene.background = sky;
    scene.fog = cloud > 0.5 ? new THREE.Fog(sky, 25, 120 - 60 * cloud) : null;
    // precipitation
    const kind = cond === 'rainy' || cond === 'pouring' ? 'rain' : cond === 'snowy' ? 'snow' : null;
    const speed = kind === 'rain' ? 9 : 1.2;
    const b = rad(bearing);
    fall = new THREE.Vector3(-Math.sin(b) * wind * 0.6, -speed, Math.cos(b) * wind * 0.6);
    if ((precip?.userData.kind ?? null) !== kind) {
      if (precip) { fx.remove(precip); precip.geometry.dispose(); (precip.material as THREE.Material).dispose(); precip = null; }
      if (kind && model) {
        const box = new THREE.Box3().setFromObject(model).expandByVector(new THREE.Vector3(6, 4, 6));
        const n = kind === 'rain' ? 5000 : 3000, arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          arr[i * 3] = box.min.x + Math.random() * (box.max.x - box.min.x);
          arr[i * 3 + 1] = box.min.y + Math.random() * (box.max.y - box.min.y);
          arr[i * 3 + 2] = box.min.z + Math.random() * (box.max.z - box.min.z);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        precip = new THREE.Points(g, new THREE.PointsMaterial({ color: kind === 'rain' ? 0x9fb4d0 : 0xffffff, size: kind === 'rain' ? 0.05 : 0.09, transparent: true, opacity: 0.85 }));
        precip.userData = { kind, box };
        fx.add(precip);
      }
    }
    // lamps
    for (const l of lamps) {
      const lit = on(l.entity), vis = shown(l.floor);
      l.light.intensity = lit && vis ? 4 * ((l.light.userData as Row).watts / 60) : 0;
      (l.bulb.material as THREE.MeshBasicMaterial).color.set(lit ? 0xfff0c0 : 0x444444);
      l.bulb.visible = vis;
    }
    for (const d of doors) {
      d.node.quaternion.copy(d.base);
      if (on(d.entity)) d.node.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rad(d.swing)));
    }
    for (const r of rooms) {
      const m = r.glow.material as THREE.MeshBasicMaterial;
      const occupied = r.motion.some(on);
      const temp = r.temp ? Number(s[r.temp]?.state) : NaN;
      if (occupied) { m.color.set(0xffd27a); m.opacity = 0.55; }
      else if (Number.isFinite(temp)) { m.color.setHSL(THREE.MathUtils.clamp(0.66 - (temp - 14) / 14 * 0.66, 0, 0.66), 0.8, 0.5); m.opacity = 0.3; }
      else m.opacity = 0;
      r.glow.visible = shown(r.floor);
    }
    for (const l of leaks) l.mark.visible = on(l.entity) && shown(l.floor);
    dirty = true;
  }

  function setStates(src: StateSource | null): void {
    alive();
    unsub?.();
    unsub = null;
    states = src;
    if (src) unsub = src.subscribe(() => applyStates());
    applyStates();
  }

  // --- picking ----------------------------------------------------------------------------------
  const ray = new THREE.Raycaster();
  let downAt: [number, number] | null = null;
  const onDown = (e: PointerEvent) => { downAt = [e.clientX, e.clientY]; };
  const onUp = (e: PointerEvent) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4 || !model) return;
    downAt = null;
    const r = renderer.domElement.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
    const hit = ray.intersectObject(model, true).find((h) => h.object.visible);
    let o: THREE.Object3D | null = hit?.object ?? null, entityId: string | null = null, elementId: string | null = null, floor: string | null = null;
    for (; o; o = o.parent) {
      entityId ??= typeof o.userData.entity_id === 'string' ? o.userData.entity_id : null;
      elementId ??= typeof o.userData.element === 'string' ? o.userData.element : null;
      floor ??= typeof o.userData.floor === 'string' ? o.userData.floor : null;
    }
    emit('select', { entityId, elementId, floor });
    if (entityId && actions?.allowed.some((a) => a.domain === entityId!.split('.')[0] && a.service === 'toggle' && (!a.entities || a.entities.includes(entityId!)))) {
      void actions.perform({ domain: entityId.split('.')[0], service: 'toggle', data: { entity_id: entityId } });
    }
  };
  renderer.domElement.addEventListener('pointerdown', onDown);
  renderer.domElement.addEventListener('pointerup', onUp);

  // --- load ------------------------------------------------------------------------------------
  const ready = (async () => {
    let twin: Twin;
    try {
      twin = opts.model.twin ?? (await (await fetch(opts.model.twinUrl!)).json());
    } catch (e) { throw new ViewerError('load', t('twin.json could not be loaded: {n}', { n: (e as Error).message })); }
    let gltf: { scene: THREE.Group; parser: { json: GlbJson } };
    try {
      gltf = await new GLTFLoader().loadAsync(opts.model.glbUrl) as unknown as typeof gltf;
    } catch (e) { throw new ViewerError('load', t('house.glb could not be loaded: {n}', { n: (e as Error).message })); }
    if (disposed) throw new ViewerError('disposed', t('The viewer was disposed while loading.'));
    const pair = checkPair(gltf.parser.json, twin, { expect: opts.model.buildId, strict: opts.strict });
    if (!pair.ok) throw new ViewerError('pair', pair.error ?? t('house.glb and twin.json are not a pair.'));
    twin = twin;
    model = gltf.scene;
    model.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    scene.add(model);
    floors = Object.entries(twin.floors).map(([key, f]) => ({ key, z: Number((f as Row).z) || 0 })).sort((a, b) => a.z - b.z);
    buildFx(twin);
    // frame the house
    const box = new THREE.Box3().setFromObject(model), size = box.getSize(new THREE.Vector3());
    const c = box.getCenter(new THREE.Vector3());
    const s = (twin.site as Row | undefined)?.footprint as number[] | undefined;
    const target: [number, number, number] = s ? [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2, 1] : [c.x, -c.z, 1];
    const sc = s ? Math.max(s[2] - s[0], s[3] - s[1]) : Math.max(size.x, size.z) / 3;
    sun.shadow.camera.left = sun.shadow.camera.bottom = -sc * 1.5;
    sun.shadow.camera.right = sun.shadow.camera.top = sc * 1.5;
    sun.shadow.camera.far = 120;
    setCamera({ target, distance: sc * 2.2, azimuth: 200, polar: 55, ...opts.camera });
    if (opts.camera?.floor) setFloor(opts.camera.floor);
    setStates(opts.states ?? null);
    void now;      // the stub takes the sun from sun.sun; the real viewer may use the clock too
    dirty = true;
    emit('ready', { buildId: pair.buildId, floors: floors.map((f) => f.key) });
  })();
  ready.catch((e: ViewerError) => { if (!disposed) emit('error', { code: e.code ?? 'internal', message: e.message }); });

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(raf);
    ro.disconnect();
    unsub?.();
    unsub = null;
    controls.dispose();
    renderer.domElement.removeEventListener('pointerdown', onDown);
    renderer.domElement.removeEventListener('pointerup', onUp);
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    });
    sun.shadow.map?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    for (const k of Object.keys(listeners)) delete listeners[k as keyof ViewerEvents];
  }

  return {
    apiVersion: VIEWER_API,
    ready,
    getCamera,
    setCamera: (c) => setCamera(c),
    setFloor,
    setStates,
    setActions: (a) => { alive(); actions = a; },
    on(type, cb) {
      alive();
      (listeners[type] ??= new Set() as never).add(cb as never);
      return () => { listeners[type]?.delete(cb as never); };
    },
    invalidate: () => { dirty = true; },
    dispose,
  };
}

export const stubViewer: ViewerModule = { apiVersion: VIEWER_API, version, mount };
