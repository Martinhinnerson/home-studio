// Borrows the editor's 3D view for a film (#404): shows cameras, floors and walls without touching the editor's
// floor switcher, tools or selection, and gives everything back. `keep()` instead leaves the camera where the
// person has taken it and brings the editor's controls in line.
import * as THREE from 'three';
import type { ViewCamera } from '../viewer/contract.ts';
import { LOOK } from './look.ts';
import { fromAbove, orbitDistance, TURNTABLE_ELEVATION, type Orbit } from './film-plan.ts';
import { cameraNow, moveCamera } from './views-camera.ts';
import type { ViewsHost } from './views-panel.ts';
import type { WithinMode } from '../core/within.ts';
import { showWithinMode, withinMode } from './within-mode.ts';

/** What something is shown with: a saved view's `floor`, `cutaway` and `building`. */
export interface Level { floor?: string; cutaway?: boolean; building?: WithinMode }

export function borrowView(host: ViewsHost) {
  const { ed, vp } = host;
  const plan = vp.mode === 'plan' ? {
    target: vp.controls.target.clone(), position: vp.ortho.position.clone(), top: vp.ortho.top, zoom: vp.ortho.zoom,
  } : null;
  if (plan) { host.setView('floor'); vp.stopGlide(); }
  const before = {
    floor: vp.floor, site: vp.site, whole: vp.wholeWalls, building: withinMode(),
    target: vp.controls.target.clone(), position: vp.persp.position.clone(), fov: vp.persp.fov,
  };
  vp.setFilming({});
  document.body.classList.add('filming');

  function level(to: { floor: number; site: boolean; whole: boolean; building: WithinMode }): void {
    if (to.site !== vp.site) {
      if (to.site) vp.siteZ = ed.house?.site.grade ?? 0;
      vp.setSite(to.site);
    }
    if (to.floor !== vp.floor) vp.changeFloor(to.floor);
    if (to.whole !== vp.wholeWalls) { vp.wholeWalls = to.whole; vp.updateVisibility(); }
    showWithinMode(to.building);
  }

  /** What a view with this floor, cutaway and building shows; what it does not say stays as it was before the film. */
  function levelOf(v: Level) {
    const building = v.building ?? before.building;
    // at the whole plot the walls are whole anyway: the choice for the floors stays (#845)
    if (v.floor === 'all' || v.floor === 'outdoor') return { floor: vp.floor, site: true, whole: before.whole, building };
    const whole = v.cutaway === undefined ? before.whole : !v.cutaway;
    const i = vp.floors.findIndex((f) => f.id === v.floor);
    return i >= 0 ? { floor: i, site: false, whole, building } : { floor: before.floor, site: before.site, whole, building };
  }

  function put(target: THREE.Vector3, position: THREE.Vector3, fov: number): void {
    vp.controls.target.copy(target);
    vp.persp.position.copy(position);
    vp.persp.fov = fov;
    vp.persp.updateProjectionMatrix();
    vp.controls.update();
    vp.requestRender();
  }

  function done(): void {
    vp.setFilming(null);
    document.body.classList.remove('filming');
  }

  return {
    /** The camera the film started from (house coordinates). */
    start: cameraNow(vp),
    show(camera: ViewCamera, at: Level): void {
      level(levelOf(at));
      const c = fromAbove(camera, LOOK.fov), [x, y, z] = c.target, [px, py, pz] = c.position;
      put(new THREE.Vector3(x, z, -y), new THREE.Vector3(px, pz, -py), c.fov ?? LOOK.fov);
    },
    /** Put the view back exactly as it was. */
    restore(): void {
      done();
      level(before);
      put(before.target, before.position, before.fov);
      if (!plan) return;
      host.setView('plan');
      vp.stopGlide();
      vp.controls.target.copy(plan.target);
      vp.ortho.position.copy(plan.position);
      vp.ortho.top = plan.top;
      vp.ortho.bottom = -plan.top;
      vp.ortho.zoom = plan.zoom;
      vp.resize();                                     // the width follows the height
      vp.controls.update();
    },
    /** Stay here: the editor's floor buttons and wall toggle take over what is on screen. */
    keep(): void {
      const shown = { floor: vp.floor, site: vp.site, whole: vp.wholeWalls, building: withinMode() };
      const camera = cameraNow(vp);
      done();
      level(before);
      if (shown.site) { if (!vp.site) host.setSite(); }
      else if (shown.site !== vp.site || shown.floor !== vp.floor) host.setFloor(shown.floor);
      if (shown.whole !== vp.wholeWalls) host.setWholeWalls(shown.whole);
      showWithinMode(shown.building);
      moveCamera(vp, camera, null);
    },
  };
}

/** The turntable round the whole house, starting from the side the camera is on. */
export function houseOrbit(host: ViewsHost, from: ViewCamera, aspect: number): Orbit {
  const { vp } = host;
  const box = vp.modelBox();
  // The roofs belong in the picture: they are the exterior parts, in house coordinates under the root.
  vp.root.updateMatrixWorld(true);
  const toHouse = vp.root.matrixWorld.clone().invert();
  for (const o of vp.objectsWhere((x) => x.exterior !== undefined)) {
    const part = new THREE.Box3().setFromObject(o);
    if (!part.isEmpty()) box.union(part.applyMatrix4(toHouse));
  }
  return {
    centre: [(box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, (box.min.z + box.max.z) / 2],
    distance: orbitDistance(box.min.toArray(), box.max.toArray(), LOOK.fov, aspect),
    azimuth: Math.atan2(from.position[0] - from.target[0], from.position[1] - from.target[1]),
    elevation: TURNTABLE_ELEVATION, fov: LOOK.fov,
  };
}
