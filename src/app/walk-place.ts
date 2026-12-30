// Where a walk (#586) from the editor starts. Apart from walk-mode.ts, which comes with Live (#985).
import { toSite } from '../core/frame.ts';
import type { WalkAt } from '../viewer/walk.ts';
import type { Editor } from './editor.ts';

/** Where the editor's 3D view looks from: the floor shown, the spot in the middle and the way the camera looks. */
export function editorPlace(ed: Editor): WalkAt | undefined {
  const vp = ed.vp, placed = vp.placedAs;
  // world x, z = house x, -y; while a building with a place of its own is open these are its own metres (#603)
  const site = (x: number, z: number): [number, number] => (placed ? toSite(placed, [x, -z]) as [number, number] : [x, -z]);
  const target = vp.controls.target, from = vp.camera.position;
  const [x, y] = site(target.x, target.z), [cx, cy] = site(from.x, from.z);
  const turned = vp.mode !== 'plan' && Math.hypot(x - cx, y - cy) > 0.3;
  return { floor: vp.site ? undefined : ed.house?.floors[vp.floor]?.id, x, y,
    heading: turned ? ((Math.atan2(x - cx, y - cy) * 180) / Math.PI + 360) % 360 : undefined };
}
