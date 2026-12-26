// The coloured squares of the radio and cut and fill studies (#756), as one picture laid flat over the plan. Drawn in
// the viewport's 3D overlay, so drawing exports do not have them.
import * as THREE from 'three';
import type { P2 } from '../core/spec.ts';
import type { Editor } from './editor.ts';

export interface Sheet { g: CanvasRenderingContext2D; X: (x: number) => number; Y: (y: number) => number; ppm: number; lay: (ed: Editor, name: string, opacity: number) => void }

/** A canvas over [x0, y0, x1, y1] in metres; X, Y and ppm turn metres into its pixels. */
export function sheet([x0, y0, x1, y1]: readonly [number, number, number, number]): Sheet {
  const ppm = Math.min(80, 2048 / Math.max(x1 - x0, y1 - y0, 0.1)), canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil((x1 - x0) * ppm));
  canvas.height = Math.max(1, Math.ceil((y1 - y0) * ppm));
  const w = canvas.width / ppm, h = canvas.height / ppm;
  return {
    g: canvas.getContext('2d')!, ppm, X: (x) => (x - x0) * ppm, Y: (y) => (y1 - y) * ppm,
    lay(ed, name, opacity) {
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      const material = new THREE.MeshBasicMaterial({ map, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false });
      material.addEventListener('dispose', () => map.dispose());
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material), group = new THREE.Group();
      mesh.position.set(x0 + w / 2, y1 - h / 2, ed.vp.floorZ() + 0.03);
      group.add(mesh);
      ed.overlay.set(name, group);
      group.traverse((o) => { o.renderOrder = 6; });          // under the selection and the tools' marks
      ed.vp.requestRender();
    },
  };
}

/** The box round the points, `margin` metres wider. */
export function boxOf(points: P2[], margin: number): [number, number, number, number] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0 - margin, y0 - margin, x1 + margin, y1 + margin];
}
