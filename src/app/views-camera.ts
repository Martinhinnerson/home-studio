// The editor's camera as a saved view's camera, both ways (#387), in house coordinates (x east, y north, z up).
// The 3D view is the perspective camera; the plan is the orthographic one, stored as `ortho` (metres shown, top to
// bottom) from 100 m straight above its target.
import type { ViewCamera } from '../viewer/contract.ts';
import { transitionMs, tweenCamera } from '../viewer/view-tween.ts';
import { LOOK } from './look.ts';
import type { Viewport } from './viewport.ts';
import { toOwn, toSite } from '../core/frame.ts';

const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

export function cameraNow(vp: Viewport): ViewCamera {
  const t = vp.controls.target.clone(), p = vp.camera.position.clone();
  if (vp.roof && vp.placedAs) for (const v of [t, p]) { const [x, y] = toSite(vp.placedAs, [v.x, -v.z]); v.set(x, v.y, -y); }   // the roof level is the whole house's (#603)
  const target: ViewCamera['target'] = [mm(t.x), mm(-t.z), mm(t.y)];          // world (x, y up, -north)
  if (vp.mode === 'plan') return { position: [target[0], target[1], mm(target[2] + 100)], target, ortho: mm((vp.ortho.top - vp.ortho.bottom) / vp.ortho.zoom) };
  return { position: [mm(p.x), mm(-p.z), mm(p.y)], target, fov: mm(vp.persp.fov) };
}

/** Puts the camera there at once. The view mode must already suit the camera (`ortho`: the plan). */
function place(vp: Viewport, c: ViewCamera): void {
  const own = (q: number[]) => (vp.roof ? toOwn(vp.placedAs, q) : [q[0]!, q[1]!]);
  const [x, y] = own(c.target) as [number, number], z = c.target[2];
  vp.controls.target.set(x, z, -y);
  if (vp.mode === 'plan') {
    vp.ortho.position.set(x, z + 100, -y);
    if (c.ortho !== undefined) {
      vp.ortho.top = c.ortho / 2; vp.ortho.bottom = -c.ortho / 2; vp.ortho.zoom = 1;
      vp.resize();                                    // the width follows the height
    }
  } else {
    const [px, py] = own(c.position) as [number, number];
    vp.persp.position.set(px, c.position[2], -py);
    vp.persp.fov = c.fov ?? LOOK.fov;
    vp.persp.updateProjectionMatrix();
  }
  vp.controls.update();
  vp.requestRender();
}

/** Exactly where a 3D view's camera says, for a comparison with a photo (#934): also looking up, as from a garden at a
 *  roof, which turning the view by hand stops short of (OrbitControls' maxPolarAngle moves the camera instead). */
export function standAt(vp: Viewport, c: ViewCamera): void {
  const own = (q: readonly number[]) => (vp.roof ? toOwn(vp.placedAs, [q[0]!, q[1]!]) : q) as [number, number];
  const [px, py] = own(c.position), [x, y] = own(c.target);
  vp.persp.position.set(px, c.position[2], -py);
  vp.persp.lookAt(x, c.target[2], -y);
  vp.requestRender();
}

let stop: (() => void) | null = null;

/** Moves the camera from `from` to `to` over `ms`; at once for reduced motion, or without `from`. A new move, a press
 *  or the wheel on the view ends a running one where it is. */
export function moveCamera(vp: Viewport, to: ViewCamera, from: ViewCamera | null, ms = 450): void {
  stop?.();
  const time = from ? transitionMs(ms, matchMedia('(prefers-reduced-motion: reduce)').matches) : 0;
  if (!time) return place(vp, to);
  const mode = vp.mode, start = performance.now();
  let frame = 0;
  const end = () => { cancelAnimationFrame(frame); vp.el.removeEventListener('pointerdown', end, true); vp.el.removeEventListener('wheel', end, true); if (stop === end) stop = null; };
  const tick = () => {
    if (vp.mode !== mode) return end();
    const p = Math.min(1, (performance.now() - start) / time);
    place(vp, tweenCamera(from!, to, p));
    if (p >= 1) end(); else frame = requestAnimationFrame(tick);
  };
  stop = end;
  vp.el.addEventListener('pointerdown', end, true);
  vp.el.addEventListener('wheel', end, { capture: true, passive: true });
  place(vp, from!);
  frame = requestAnimationFrame(tick);
}
