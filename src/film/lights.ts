// The light in a film's rooms (#936): the lamps and the plain soft light that `photo` would add (photo/lights.ts), chosen once
// for a scene from its whole way and not frame by frame, so that no room jumps from dark to light while the camera looks at it:
// not at a doorway, and not in a room seen from outside through the open door. Pure.
import type { House } from '../core/spec.ts';
import { byRoom, indoors } from '../geom/camera-place.ts';
import type { V3 } from '../geom/mesh.ts';
import type { SceneNode } from '../geom/scene.ts';
import { LIMIT, litScene, plainCeiling, type Light, type Lights } from '../photo/lights.ts';
import { gather, type Gathered } from '../photo/scene.ts';
import { asShown } from '../photo/shown.ts';
import type { Moment, Scene } from './plan.ts';

/** A scene ready to be drawn. */
export interface Stage { nodes: readonly SceneNode[]; g: Gathered; lights: Light[] }

const far = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Metres between the places along the way that are asked what they need lit. */
const STEP = 0.7;
/** Metres a plain light that belongs to no room serves. */
const PATCH = 4;

/** The built house as a scene shows it: whole, or one floor open from above, its walls whole. */
function shownNodes(house: House, nodes: readonly SceneNode[], open: string | null): readonly SceneNode[] {
  if (!open) return nodes;
  const frame = house.floors.find((f) => f.id === open)?.frame;
  return asShown(house, { floor: open, outside: false, alone: false, whole: true, hiddenBuildings: [], hidden: [], lowered: [], doors: [], ...(frame ? { frame: { at: [frame.at[0], frame.at[1]], rot: frame.rot } } : {}) }).view(nodes);
}


/** Places along the way: one at every STEP, and the first in each room. */
export function eyesOf(house: House, moments: readonly Pick<Moment, 'camera'>[]): V3[] {
  const out: V3[] = []; let last: unknown;
  for (const { camera: { position: p } } of moments) {
    const at = indoors(house, p), room = at?.room ?? at?.floor ?? null;
    if (!out.length || room !== last || far(p, out.at(-1)!) >= STEP) out.push(p);
    last = room;
  }
  return out;
}

/** At most `most` lights, without a cut through any room: first the rooms the camera does not come to are left out, the
 *  farthest from the way first. If those it comes to are still too many, lights beside each other in the room that has the
 *  most become one of their joint strength, so that every room keeps its level. */
export function atMost(house: House, lights: readonly Light[], eyes: readonly V3[], most = LIMIT): Light[] {
  const visited = new Set(eyes.map((e) => indoors(house, e)?.room).filter(Boolean)), rooms = new Map<unknown, { lights: Light[]; far: number }>();
  for (const l of lights) {
    const key = indoors(house, l.at)?.room ?? l, r = rooms.get(key) ?? rooms.set(key, { lights: [], far: visited.has(key as never) ? -1 : Infinity }).get(key)!;
    r.lights.push(l); r.far = Math.min(r.far, ...eyes.map((e) => far(e, l.at)));
  }
  const kept = [...rooms.values()].sort((a, b) => a.far - b.far), count = () => kept.reduce((n, r) => n + r.lights.length, 0);
  while (count() > most && kept.at(-1)!.far >= 0 && kept.length > 1) kept.pop();
  while (count() > most) {
    const room = kept.reduce((a, b) => (b.lights.length > a.lights.length ? b : a)), all = room.lights; if (all.length < 2) { kept.pop(); continue; }
    let pair: [Light, Light] = [all[0]!, all[1]!], best = Infinity;
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) { const d = far(a.at, b.at) + (a.inner !== b.inner || a.shine !== b.shine ? 100 : 0); if (d < best) { best = d; pair = [a, b]; } }
    const [strong, weak] = pair[0].power[1] >= pair[1].power[1] ? pair : [pair[1], pair[0]];
    room.lights = all.filter((l) => l !== weak).map((l) => (l === strong ? { ...l, power: l.power.map((v, k) => v + weak.power[k]!) as V3 } : l));
  }
  return kept.flatMap((r) => r.lights);
}

/** What the camera needs lit anywhere along the way, each light once. `g`: the scene of these nodes. Nothing when it never comes into a room. */
export function lightsAlong(house: House, nodes: readonly SceneNode[], g: Gathered, eyes: readonly V3[], want: Lights = 'auto', most = LIMIT): Omit<Stage, 'nodes'> {
  if (want === 'off') return { g, lights: [] };
  const all = new Map<string, Light>(), loose: Light[] = [], buildings = new Set<string | null>(); let lit: Gathered | null = null, outside = false;
  for (const eye of eyes) {
    const at = indoors(house, eye); if (!at && (want !== 'on' || outside)) continue;
    const r = litScene(house, nodes, g, eye, { want, most: Infinity }), building = at?.floor.building ?? null; if (r.g === g) continue;
    if (!at) { outside = true; lit = r.g; }                             // it has every floor's ceiling
    else if (!lit) lit = r.g;
    else if (!outside && !buildings.has(building)) lit.pieces.push(...house.floors.filter((f) => (f.building ?? null) === building).flatMap((f) => plainCeiling(house, f)));
    if (at) buildings.add(building);
    for (const l of r.lights) {
      // where no room is drawn, `photo` hangs a light over the camera: here it stays where it is, and a doorway gets none
      if (at && !at.room && l.at[0] === eye[0] && l.at[1] === eye[1]) { if (!byRoom(house, eye) && !loose.some((x) => far(x.at, l.at) < PATCH)) loose.push(l); } else all.set(JSON.stringify(l), l);
    }
  }
  return lit ? { g: lit, lights: atMost(house, [...all.values(), ...loose], eyes, most) } : { g, lights: [] };
}

/** The scenes ready to be drawn. One that looks into an open floor from above gets no lights: the sky is in it already. */
export function stagesOf(house: House, built: readonly SceneNode[], scenes: readonly Scene[], moments: readonly Moment[], want: Lights): Stage[] {
  const whole = scenes.some((s) => !s.open) ? gather(built) : null;
  return scenes.map((s) => {
    const nodes = shownNodes(house, built, s.open);
    return { nodes, ...(s.open ? { g: gather(nodes), lights: [] } : lightsAlong(house, nodes, whole!, eyesOf(house, s.moments.map((i) => moments[i]!)), want)) };
  });
}
