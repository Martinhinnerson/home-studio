// The dark drawing area (#582): an opt-in choice in Settings, kept in this browser like the theme (theme.ts).
// It works only while the dark theme is in use. While it does, <html data-canvas="dark"> is set and the
// stylesheet of canvas-colours.ts is added; otherwise nothing on the page differs. Exports are built from the
// same generators without the stylesheet, so they never change.

import * as THREE from 'three';
import { CANVAS_GRID, DARK_SKY, TOOL_LINES, canvasCss } from './canvas-colours.ts';

export const CANVAS_KEY = 'home-studio:dark-canvas';

let chosen = false, held = false;
const listeners = new Set<() => void>();

/** Whether the plan and 3D are drawn dark now. */
export const canvasDark = (): boolean =>
  chosen && !held && typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark';

/** A video or tour is showing (film-stage.ts): drawn light, as it always is. */
export function holdLight(on: boolean): void {
  if (on === held) return;
  held = on;
  apply();
}

/** Redraw when the drawing area changes colour. */
export function onCanvasChange(f: () => void): void { listeners.add(f); }

let was = false;
function apply(): void {
  const dark = canvasDark(), root = document.documentElement;
  if (dark === was) return;
  was = dark;
  if (dark) {
    root.dataset.canvas = 'dark';
    const style = document.createElement('style');
    style.id = 'canvas-dark';
    style.media = 'screen';                         // printing stays light
    style.textContent = canvasCss();
    document.head.append(style);
  } else {
    delete root.dataset.canvas;
    document.getElementById('canvas-dark')?.remove();
  }
  for (const f of listeners) f();
}

let dusk: THREE.CanvasTexture | null = null;
/** The dark sky behind the 3D views. */
export function darkSky(): THREE.CanvasTexture {
  if (dusk) return dusk;
  const c = document.createElement('canvas');
  c.width = 2; c.height = 256;
  const g = c.getContext('2d')!, grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, DARK_SKY.top);
  grad.addColorStop(1, DARK_SKY.bottom);
  g.fillStyle = grad;
  g.fillRect(0, 0, 2, 256);
  dusk = new THREE.CanvasTexture(c);
  dusk.colorSpace = THREE.SRGBColorSpace;
  return dusk;
}

export const gridInk = (light: number, plan: boolean): THREE.ColorRepresentation =>
  canvasDark() ? CANVAS_GRID[plan ? 'plan' : 'model'] : light;

type Painted = THREE.Material & { color?: THREE.Color; userData: { lightColour?: number } };
/** The tools' lines over the plan take their dark colours, and their own back. 3D keeps them: they lie on materials. */
export function paintToolLines(overlay: THREE.Object3D, on: boolean): void {
  overlay.traverse((o) => {
    const m = (o as THREE.Mesh).material as Painted | Painted[] | undefined;
    for (const x of Array.isArray(m) ? m : m ? [m] : []) {
      if (!x.color) continue;
      const light = x.userData.lightColour;
      if (on && light === undefined) {
        const dark = TOOL_LINES['#' + x.color.getHexString()];
        if (dark) { x.userData.lightColour = x.color.getHex(); x.color.set(dark); }
      } else if (!on && light !== undefined) {
        x.color.setHex(light);
        delete x.userData.lightColour;
      }
    }
  });
}

function init(): void {
  try { chosen = localStorage.getItem(CANVAS_KEY) === '1'; } catch { /* storage unavailable */ }
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  apply();
  const box = document.querySelector<HTMLInputElement>('#dark-canvas');
  if (!box) return;
  box.checked = chosen;
  box.onchange = () => {
    chosen = box.checked;
    try {
      if (chosen) localStorage.setItem(CANVAS_KEY, '1');
      else localStorage.removeItem(CANVAS_KEY);
    } catch { /* for this page only */ }
    apply();
  };
}

if (typeof document !== 'undefined') init();
