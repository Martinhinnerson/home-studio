// What the 3D view shows, for a picture "as in the 3D view now" (#835). Only read from the viewport: the floor, how the
// walls stand, what is hidden, and what the folded walls (cutaway.ts) do not draw just now. photo/shown.ts applies it.
import * as THREE from 'three';
import type { PhotoShown } from '../photo/wish.ts';
import { toSite } from '../core/frame.ts';
import type { ViewCamera } from '../viewer/contract.ts';
import type { Editor } from './editor.ts';
import { cameraNow } from './views-camera.ts';
import type { Viewport } from './viewport.ts';

const mm = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** The camera on the site. A detached building with a place of its own is looked at in its own metres. */
export function photoCamera(vp: Viewport): ViewCamera {
  const c = cameraNow(vp), f = vp.placedAs;
  if (vp.roof || !f) return c;                             // the roof level's is the site's already
  const at = (p: readonly number[]): [number, number, number] => { const [x, y] = toSite(f, p); return [mm(x), mm(y), p[2]!]; };
  return { ...c, position: at(c.position), target: at(c.target) };
}

/** Undefined: nothing to leave out, the whole house is the picture. */
export function shownNow(ed: Editor): PhotoShown | undefined {
  const vp = ed.vp, floor = vp.floors[vp.floor];
  if (vp.mode !== 'floor' || !floor) return;
  const outside = vp.site || vp.roof, hidden = ed.shownAlternative ? [] : ed.states.refs, hiddenBuildings = [...vp.hiddenBuildings];
  const whole = !outside && vp.wholeWalls, out: PhotoShown = { floor: floor.id, outside, alone: !outside && !vp.showContext, whole, hidden, hiddenBuildings, lowered: [], doors: [] };
  if (outside) return hidden.length || hiddenBuildings.length ? out : undefined;
  if (vp.placedAs) out.frame = { at: [vp.placedAs.at[0], vp.placedAs.at[1]], rot: vp.placedAs.rot };
  if (!whole) return out;
  // the boxes are in the world, y up and -z north
  out.lowered = vp.cutaway.boxes.map((b) => [mm(b.x0), mm(-b.z1), mm(b.x1), mm(-b.z0), mm(b.y0), mm(b.y1)]);
  const p = new THREE.Vector3();
  vp.model.traverseVisible((o) => {
    const x = o.userData;
    if (x.role !== 'door' || !x.stretch || o.scale.z > Number(x.stretch) - 0.01) return;
    o.updateWorldMatrix(true, false);
    o.getWorldPosition(p);
    if (out.doors.length < 500) out.doors.push([mm(p.x), mm(-p.z), mm(p.y)]);
  });
  return out;
}
