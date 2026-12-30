// A tap on a room's floor in Live (#958). The viewer answers a tap on a thing, a lamp or a door; a tap on nothing of the
// kind is worked out here, from the floor that is shown, so that the room can be sent for cleaning. Only a short tap in
// place counts: turning the view is no tap.

import { Raycaster, Vector2 } from 'three';
import { inRoom } from '../core/coverage.ts';
import { slug } from '../core/element-ids.ts';
import type { House } from '../core/spec.ts';
import type { HouseViewer } from '../viewer/contract.ts';

/** The room at a place on one floor, as the viewer names a room's floor (floor:<floor>:<room>); null: no room there. */
export function roomElementAt(house: House, floor: string, p: [number, number]): string | null {
  const room = house.floors.find((f) => f.id === floor)?.rooms.find((r) => inRoom(p, r));
  return room ? `floor:${floor}:${slug(room.key)}` : null;
}

/** Calls `tapped` for a tap that the viewer had no answer to and that is on a room of the floor in view. `canvas`: this
 *  viewer's own element, gone with it, so there is nothing to take away. */
export function watchRoomTaps(v: HouseViewer, canvas: HTMLElement, house: () => House | null, tapped: (element: string) => void): void {
  let down: { x: number; y: number; at: number } | null = null, answered = false;
  v.on('select', () => { answered = true; });
  const core = (v as unknown as { core?: any }).core;
  canvas.addEventListener('pointerdown', (e) => { answered = false; down = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null; }, true);
  canvas.addEventListener('pointercancel', () => { down = null; }, true);
  canvas.addEventListener('pointerup', (e) => {                        // after the viewer's own, which has said `select` by now
    const d = down, h = house(), key = core?._floor, floor = h?.floors.find((f) => f.id === key), dom = core?._renderer?.domElement;
    down = null;
    if (!d || answered || !floor || e.target !== dom || e.timeStamp - d.at > 500 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
    const r = dom.getBoundingClientRect(), ray = new Raycaster();
    ray.setFromCamera(new Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), core._camera);
    const { origin: o, direction: n } = ray.ray, t = (floor.z - o.y) / n.y;
    if (!(t > 0) || !Number.isFinite(t)) return;
    const x = o.x + n.x * t, z = o.z + n.z * t, turned = core._floors?.[key]?.frame, [a, b] = turned ? core._ownXZ(turned, { x, z }) : [x, z];
    const element = roomElementAt(h!, key, [a, -b]);
    if (element) tapped(element);
  });
}
