// A picture from an exact place with a lens of one's own (#931): `preview --camera --target --fov`, and the seventh number
// of `--shot camera:`. The card's own camera keeps to the plot, 2.5 m or more from what it looks at, and shows a floor cut
// open; a photographer stands anywhere and sees the house whole: from outside with its roofs, in a room with its ceiling.
import { indoors } from '../geom/camera-place.ts';
import type { V3 } from '../geom/mesh.ts';
import type { House } from '../core/spec.ts';

/** `room`: it stands on this floor's inside, so everything shows whole, ceilings too. */
export interface Stand { eye: V3; target: V3; fov: number; room?: string; /** the openings over each floor (a room open to the roof), in the viewer's x and z: the plain ceiling leaves them free */ voids?: Record<string, { x0: number; z0: number; x1: number; z1: number }[]> }
/** The lens when none is said, degrees up and down: the same as `photo`'s outside, wide in a room, as on foot. */
export const FOV = { outside: 38, room: 65 } as const;

export function standAt(house: House, eye: V3, target: V3, fov?: number): Stand {
  if (Math.hypot(eye[0] - target[0], eye[1] - target[1]) < 0.01) throw new Error('the camera and what it looks at must not be straight above each other');
  if (fov !== undefined && !(fov >= 5 && fov <= 100)) throw new Error('--fov is 5 to 100 degrees');
  const room = indoors(house, eye)?.floor.id;
  return { eye, target, fov: fov ?? (room === undefined ? FOV.outside : FOV.room), ...(room === undefined ? {} : { room, voids: voidsOver(house) }) };
}
function voidsOver(house: House): NonNullable<Stand['voids']> {
  const out: NonNullable<Stand['voids']> = {};
  for (const f of house.floors) {
    const under = house.floors.filter((u) => (u.building ?? null) === (f.building ?? null) && u.z < f.z).sort((a, b) => b.z - a.z)[0];
    // a hatch is shut
    if (under) for (const v of f.voids ?? []) if (v.kind === 'void') for (const [x0, y0, x1, y1] of v.rects) (out[under.id] ??= []).push({ x0, z0: -y1, x1, z1: -y0 });
  }
  return out;
}

const point = (text: string, what: string): V3 => {
  const v = text.split(',').map((x) => (x.trim() ? Number(x) : NaN));
  if (v.length !== 3 || !v.every(Number.isFinite)) throw new Error(`${what} is x,y,z in metres (write ${what}=-3,2,1 when x is negative)`);
  return v as V3;
};
/** `--camera`, `--target` and `--fov` as given on the command line. */
export function standOf(house: House, v: { camera?: string; target?: string; fov?: string }): Stand {
  if (v.camera === undefined || v.target === undefined) throw new Error('--camera and --target go together, and --fov needs them');
  const fov = v.fov === undefined ? undefined : v.fov.trim() ? Number(v.fov) : NaN;
  return standAt(house, point(v.camera, '--camera'), point(v.target, '--target'), fov);
}

/** Runs in the page, on the mounted viewer's core: the camera there, and nothing that would move it again. */
export function standInPage(core: any, s: Stand): void {
  if (s.room !== undefined) {
    // what first person shows (core.ts _gameWalls): every floor, the roofs, whole walls and the ceilings, without its figure
    core._game = { cam: 'first', floor: s.room, keys: new Set() };
    core._gameFrame = () => false;
    core._ceilVoids = s.voids;
    core._wrap.classList.add('fp');
    core._gameWalls();
  }
  const c = core._camera, t = core._controls.target;
  core._controls.enabled = false;
  core._controls.update = () => false;
  core._focusTo = null;
  core._aimLens = () => {};
  c.fov = s.fov;
  c.near = 0.05;
  c.position.set(s.eye[0], s.eye[2], -s.eye[1]);
  t.set(s.target[0], s.target[2], -s.target[1]);
  c.lookAt(t);
  c.updateProjectionMatrix();
  core._invalidate();
}
