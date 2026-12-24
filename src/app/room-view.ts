// Room isolation (#345): only one room is shown and framed, and leaving puts back exactly what was hidden before,
// the plan's layers, the surroundings and the camera. This session only: never in the house file or the undo
// history. What is hidden is decided in room-isolation.ts and kept in object-states.ts.
import * as THREE from 'three';
import type { Editor, Selection } from './editor.ts';
import type { PlanLayer } from './plan-pick.ts';
import { outsideRoom, roomPolys } from './room-isolation.ts';
import { refOf } from './selection-set.ts';
import { t } from './i18n.ts';

export interface RoomViewHooks {
  /** go to a floor, leaving the site or the roof level */
  goToFloor: (i: number) => void;
  setLayer: (layer: PlanLayer, on: boolean) => void;
  setSurroundings: (on: boolean) => void;
}

interface Before { session: number; camera: ReturnType<Editor['vp']['keepCamera']>; layers: Set<PlanLayer>; context: boolean }
const views = new WeakMap<Editor, { hooks: RoomViewHooks; before: Before | null }>();

export function mountRoomView(ed: Editor, hooks: RoomViewHooks): void {
  views.set(ed, { hooks, before: null });
  // another house: the hidden objects are gone with the old one, the view's settings still have to come back
  ed.on((what) => {
    const v = views.get(ed)!;
    if (what === 'doc' && v.before && v.before.session !== ed.session) {
      restore(ed, v.before);
      v.before = null;
    }
  });
}

export const isolatedRoom = (ed: Editor): string | null => ed.states.room?.name ?? null;
export const isIsolated = (ed: Editor, s: Selection): boolean => ed.states.room?.src === s.src;

function restore(ed: Editor, before: Before): void {
  const { hooks } = views.get(ed)!;
  for (const layer of new Set([...before.layers, ...ed.vp.hiddenLayers])) if (before.layers.has(layer) !== ed.vp.hiddenLayers.has(layer)) hooks.setLayer(layer, !before.layers.has(layer));
  hooks.setSurroundings(before.context);
}

/** The whole floor, from the house itself: the model may still hold only the room. */
function frameFloor(ed: Editor): void {
  const floor = ed.house?.floors[ed.vp.floor];
  if (!floor) return;
  const box = new THREE.Box3();
  for (const w of floor.walls) for (const [x, y] of [[w.rect[0], w.rect[1]], [w.rect[2], w.rect[3]]]) {
    box.expandByPoint(new THREE.Vector3(x, y, floor.z)).expandByPoint(new THREE.Vector3(x, y, floor.z + floor.cut));
  }
  if (!box.isEmpty()) ed.vp.frame(box);
}

/** Frame the isolated room in the view shown now. */
export function frameRoom(ed: Editor): void {
  const room = ed.states.room, floor = ed.house?.floors[ed.vp.floor];
  if (!room || !floor) return;
  const polys = roomPolys(floor, room.src);
  if (!polys) return;
  const box = new THREE.Box3(), z1 = floor.z + (ed.vp.mode === 'floor' && !ed.vp.wholeWalls ? floor.cut : floor.height);
  for (const [x, y] of polys.flat()) box.expandByPoint(new THREE.Vector3(x, y, floor.z)).expandByPoint(new THREE.Vector3(x, y, z1));
  ed.vp.frame(box.expandByVector(new THREE.Vector3(0.3, 0.3, 0)));
}

/** Show only this room. Another room while one is isolated replaces it; the way back stays the first view. */
export function isolateRoom(ed: Editor, sel: Selection): boolean {
  const v = views.get(ed);
  if (!v || sel.kind !== 'room' || sel.path[0] !== 'floors' || !sel.src) return false;
  const fi = Number(sel.path[1]), vp = ed.vp;
  if (vp.site || vp.roof || vp.floor !== fi) v.hooks.goToFloor(fi);
  const floor = ed.house?.floors[fi];
  const paths = floor && outsideRoom(ed.raw, floor, fi, sel.src);
  if (!paths) return false;
  v.before ??= { session: ed.session, camera: vp.keepCamera(), layers: new Set(vp.hiddenLayers), context: vp.showContext };
  const name = String(floor.rooms.find((r) => r.src === sel.src)?.name || floor.rooms.find((r) => r.src === sel.src)?.key || t('Room'));
  ed.states.isolateRoom(ed.raw, paths, { src: sel.src, name });
  v.hooks.setSurroundings(false);
  const room = ed.selectionFrom({ src: sel.src });
  ed.select(room && refOf(room) === refOf(sel) ? room : sel);
  ed.rebuild();
  frameRoom(ed);
  return true;
}

/** Back to the whole house, as it was before. False when no room was isolated. */
export function exitRoom(ed: Editor): boolean {
  const v = views.get(ed);
  if (!v || !ed.states.room) return false;
  ed.states.showHouse();
  if (v.before) {
    restore(ed, v.before);
    if (!ed.vp.restoreCamera(v.before.camera)) frameFloor(ed);
    v.before = null;
  }
  ed.rebuild();
  ed.drawSelection();
  ed.emit('selection');
  return true;
}
