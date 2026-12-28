// The camera keys' moves (W A S D, the arrows, Q and E), for the editor's own view (viewport.ts) and the 3D pane of
// Side by side (split-companion.ts). World coordinates: x east, y up, z south. No DOM: test/camera-moves.test.ts.
import { Vector3 } from 'three';

/** Where a camera stands and what it looks at; moved in place. */
export interface Eye { position: Vector3; target: Vector3 }
/** Screen right and screen up as directions on the ground (house x, y; unit length). */
export interface Axes { right: [number, number]; up: [number, number] }
/** A view that the camera keys can move. */
export interface CameraPane {
  visibleWidth(): number;
  panBy(right: number, up: number): void;
  orbitBy(rad: number): void;
  zoomBy(factor: number): void;
}

/** The camera's right and its forward along the ground; looking straight down, north is up. */
export function groundAxes({ position, target }: Eye): Axes {
  let fx = target.x - position.x, fy = position.z - target.z;      // world (x, -z) is house (x, y)
  const L = Math.hypot(fx, fy);
  if (L < 1e-6) { fx = 0; fy = 1; } else { fx /= L; fy /= L; }
  return { right: [fy, -fx], up: [fx, fy] };
}

/** Pan by metres along the ground. */
export function panGround(eye: Eye, { right: r, up: u }: Axes, right: number, up: number): void {
  const d = new Vector3(r[0] * right + u[0] * up, 0, -(r[1] * right + u[1] * up));
  eye.target.add(d);
  eye.position.add(d);
}

/** Turn about the target around the vertical, by radians. */
export function orbitRound({ position, target }: Eye, rad: number): void {
  position.sub(target).applyAxisAngle(new Vector3(0, 1, 0), rad).add(target);
}
