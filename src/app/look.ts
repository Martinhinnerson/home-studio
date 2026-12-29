// The look of the 3D views, ported from the Home Assistant card (home-studio-card.js 1461-1520, 3860-3920 at
// full day; docs/card-editor-reuse.md section 3): ACES tone mapping, a room environment, a cool hemisphere
// light, a warm sun with a soft shadow, a fill from the other side, a 25° camera and a sky gradient.
// The plan keeps the flat, untoned look: setMode('plan') switches all of it off. viewport.ts only calls
// createLook, look.setMode, look.fit and look.sync; every number lives here.

import { CAMERA } from '../viewer/profiles.ts';
import * as THREE from 'three';
import { DARK_PAPER } from './canvas-colours.ts';
import { canvasDark, darkSky } from './canvas-theme.ts';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const LOOK = {
  fov: CAMERA.fov,                  // the card's camera (the editor had 45°)
  exposure: 0.8,
  envIntensity: 0.18,               // 0.01 + 0.17 · day²  at full day
  envBlur: 0.04,
  hemi: { sky: [0.9, 0.93, 1.0] as const, ground: 0x8a8478, intensity: 0.8 },   // sky as the card's linear setRGB; (0.3+0.7·day)·0.85 at day 1
  sun: { color: [1, 0.98, 0.95] as const,   // linear, as setRGB(1, 0.9+0.08·day, 0.75+0.2·day) at day 1
         intensity: 2.2, distance: 40, dir: [-0.28, 0.574, 0.77] as const,   // elevation 35°, azimuth 200°
         map: 2048, bias: -0.0005, normalBias: 0.03, near: 1, far: 80, minHalf: 16, maxHalf: 40 },
  fill: { color: 0xdfe8ff, intensity: 0.9, up: 22 },
  sky: { top: '#8fbfe6', bottom: '#d9e9f5' },
  plain: '#e9e9e4',                 // the plan's background (and the editor's old one)
};

/** A sun and sky: colours are linear RGB, `dir` points at the sun (world, y up). */
export interface Light {
  dir: [number, number, number];
  sun: { color: [number, number, number]; intensity: number };
  hemi: { sky: [number, number, number]; ground: [number, number, number]; intensity: number };
  fill: number;
  env: number;
  exposure: number;
  sky: THREE.Texture;
}

export interface Look {
  /** 3D (floor, outside) gets the look; the plan the flat one. */
  setMode(mode: string): void;
  /** Size the sun's shadow to the house (a box in house coordinates), and to the building round it when that is given. */
  fit(box: THREE.Box3, around?: THREE.Box3): void;
  /** The realistic view's light (realistic.ts) instead of the fixed one; null: the fixed one again. */
  light(l: Light | null): void;
  /** Before each render: the lights follow the orbit target; overlay materials skip tone mapping. */
  sync(target: THREE.Vector3, overlay: THREE.Object3D): void;
  /** How fine the sun's shadow is, the side of its map in pixels; 0: none (detail.ts). */
  shadows(size: number): void;
}

function skyTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 2; c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, LOOK.sky.top);
  grad.addColorStop(1, LOOK.sky.bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createLook(renderer: THREE.WebGLRenderer, scene: THREE.Scene): Look {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const s = LOOK.sun;
  const hemi = new THREE.HemisphereLight(0xffffff, LOOK.hemi.ground, LOOK.hemi.intensity);
  const sun = new THREE.DirectionalLight(0xffffff, s.intensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(s.map, s.map);
  sun.shadow.bias = s.bias;
  sun.shadow.normalBias = s.normalBias;
  const cam = sun.shadow.camera as THREE.OrthographicCamera;
  cam.near = s.near; cam.far = s.far;
  const fill = new THREE.DirectionalLight(LOOK.fill.color, LOOK.fill.intensity);
  scene.add(hemi, sun, sun.target, fill, fill.target);
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromScene(new RoomEnvironment(), LOOK.envBlur).texture;
  pm.dispose();
  const sky = skyTexture();
  const dir = new THREE.Vector3(...s.dir).normalize();
  let on = true;
  let mode = 'floor';
  let other: THREE.Vector3 | null = null;     // the realistic view's sun direction
  let half = s.minHalf, away: number = s.distance;
  const setHalf = (h: number) => {
    half = h;
    cam.left = cam.bottom = -h; cam.right = cam.top = h;
    cam.updateProjectionMatrix();
  };
  setHalf(half);
  // behind the house: the sky in 3D, plain in the plan, both dark on the dark drawing area (#582)
  const backdrop = () => on ? (canvasDark() ? darkSky() : sky) : new THREE.Color(canvasDark() ? DARK_PAPER : LOOK.plain);

  return {
    setMode(to) {
      mode = to;
      other = null;
      on = mode !== 'plan';
      renderer.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
      renderer.toneMappingExposure = LOOK.exposure;
      renderer.shadowMap.enabled = on;
      scene.environment = on ? env : null;
      scene.environmentIntensity = LOOK.envIntensity;
      scene.background = backdrop();
      if (on) { hemi.intensity = LOOK.hemi.intensity; sun.intensity = s.intensity; fill.intensity = LOOK.fill.intensity; }
      else { hemi.intensity = 1.85; sun.intensity = 1.45; fill.intensity = 0; }   // the plan: flat, as before
      if (on) { sun.color.setRGB(...s.color); hemi.color.setRGB(...LOOK.hemi.sky); } else { sun.color.set('#fff6ea'); hemi.color.set('#ffffff'); }
      hemi.groundColor.set(on ? LOOK.hemi.ground : '#b7aba0');
    },
    light(l) {
      if (!l) return this.setMode(mode);
      other = new THREE.Vector3(...l.dir).normalize();
      renderer.toneMappingExposure = l.exposure;
      scene.environmentIntensity = l.env;
      scene.background = l.sky;
      sun.color.setRGB(...l.sun.color); sun.intensity = l.sun.intensity;
      hemi.color.setRGB(...l.hemi.sky); hemi.groundColor.setRGB(...l.hemi.ground); hemi.intensity = l.hemi.intensity;
      fill.intensity = l.fill;
    },
    shadows(size) {
      sun.castShadow = size > 0;                 // the lights changed, so the materials' programs follow by themselves
      if (!size || sun.shadow.mapSize.x === size) return;
      sun.shadow.mapSize.set(size, size);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;                     // made again in the new size at the next frame
    },
    fit(box, around) {
      if (box.isEmpty()) return;
      const size = box.getSize(new THREE.Vector3());
      away = s.distance; cam.far = s.far;
      if (around) {                              // seen whole, high as it is (#917)
        const r = Math.min(70, Math.max(s.minHalf, around.getSize(size).length() / 2 + 4));
        away = s.distance + r; cam.far = away + Math.max(s.distance, r);
        return setHalf(r);
      }
      setHalf(THREE.MathUtils.clamp(Math.max(size.x, size.y) * 0.75 + 4, s.minHalf, s.maxHalf));
    },
    sync(target, overlay) {
      const d = other ?? dir;
      if (!other) scene.background = backdrop();
      sun.target.position.copy(target);
      sun.position.copy(target).addScaledVector(d, away);
      fill.target.position.copy(target);
      fill.position.set(target.x - d.x * s.distance, target.y + LOOK.fill.up, target.z - d.z * s.distance);
      if (!on) return;
      overlay.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        for (const x of Array.isArray(m) ? m : m ? [m] : []) if (x.toneMapped) x.toneMapped = false;
      });
    },
  };
}
