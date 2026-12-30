// The light in a photo's rooms (#933). The picture is exposed for the garden by day, and a room gets a small part of that
// light through its windows, so it came out nearly black. An estate agent's photographer turns the lamps on and adds light of
// their own until the room and the view through the window are both seen; so does this. With the camera in a room, it and every
// room its light reaches are lit to one level: by the house's lamps, as far as they reach, and by a plain soft light for the rest.
// From outside nothing is added unless it is asked for. Pure; house metres, z up.
import { toOwn, toSite } from '../core/frame.ts';
import type { Floor, House, Item, Room } from '../core/spec.ts';
import { bodiesAt, indoors, reach } from '../geom/camera-place.ts';
import { buildLamp } from '../geom/lamps.ts';
import { Materials } from '../geom/materials.ts';
import { lampInModel } from '../geom/model-lights.ts';
import type { V3 } from '../geom/mesh.ts';
import { roomInside, solids } from '../geom/room-inside.ts';
import type { SceneNode } from '../geom/scene.ts';
import { ceilingOf } from '../geom/site.ts';
import { ceilingRects } from '../viewer/plain-ceiling.ts';
import { gather, type Gathered } from './scene.ts';
import { opaqueOf } from './stand.ts';

/** `auto`: when the camera is in a room; `on`: from outside too; `off`: daylight only. */
export const LIGHTS = ['auto', 'on', 'off'] as const;
export type Lights = typeof LIGHTS[number];
/** A point of light. `power`: its strength at 1 m, red, green and blue, as the renderer counts it. */
export interface Light { at: V3; power: V3; /** the way it shines, and the cosines where its beam begins to end and has ended */ aim: V3; inner: number; outer: number; /** how large it is, m² */ soft: number; /** 0: it makes no highlights, so it is not seen in a mirror or a tap */ shine: number }
/** The numbers the film reads for each (photo.blood). */
export const NUMBERS = 13;

/** What the walls of a lit room get: a white one comes out light, not white, at the exposure of a sunny garden. */
const LEVEL = 0.75;
/** How much of the light stays in a room at each bounce, about. */
const BOUNCE = 0.5;
/** Lumens per m² of floor at which the lamps do it alone, and the most they do: the rest keeps their shadows open. */
const ENOUGH = 120, MOST = 0.65;
const LUMENS: Record<string, number> = { ceiling: 1500, spots: 1500, strip: 1200, pendant: 1000, chandelier: 1500, crystal: 1500, floor: 800 };
/** The most lights in one picture: the nearest are kept. */
export const LIMIT = 48;
const DOWN: V3 = [0, 0, -1];

interface Lamp { floor: Floor; room?: Room; points: V3[]; color: V3; lumens: number; spot: boolean; aim: V3 }
function lampsOf(house: House, floor: Floor): Lamp[] {
  const mats = new Materials(house.materials, true);
  return floor.lamps.flatMap((item): Lamp[] => {
    let made;
    // a lamp no light is bound to is lit here as well: that is what the entity is for
    try { made = buildLamp({ ...lampInModel(floor, item), entity: item.entity || 'light.photo' } as Item, { house, floor, z: floor.z, zBase: 0, ground: false, mats, readFile: async () => new Uint8Array() }); } catch { return []; }
    return made.twinLamps.flatMap((t): Lamp[] => {
      const points = (t.points as V3[] ?? []).filter((p) => p.every(Number.isFinite)); if (!points.length) return [];
      const [x, y] = points[0]!, room = floor.rooms.find((r) => roomInside(floor, r).contains([x, y])), kind = String(item.kind ?? 'ceiling'), aim = t.aim as V3 | undefined;
      const color = (t.color as V3).map((v) => 0.55 + 0.45 * v) as V3;           // a camera's white balance takes most of the yellow away
      return [{ floor, ...(room && !t.outdoor ? { room } : {}), points: points.map((p) => [...toSite(floor.frame, p), p[2]] as V3), color, lumens: Number(item.lumens) || (item.watts ? Number(item.watts) * 12 : LUMENS[kind] ?? 400), spot: t.kind === 'SPOT', aim: aim ? [...toSite(floor.frame && { at: [0, 0], rot: floor.frame.rot }, aim), aim[2]] : DOWN }];
    });
  });
}

/** Places for the plain light: spread over the room, over head height, not in a cupboard. */
function places(floor: Floor, room: Room, nodes: readonly SceneNode[]): V3[] {
  const inside = roomInside(floor, room), [x0, y0, x1, y1] = inside.bounds, n = (l: number) => Math.max(1, Math.min(3, Math.round(l / 3))), nx = n(x1 - x0), ny = n(y1 - y0), z = floor.z + Math.min(2.1, floor.height * 0.8), out: V3[] = [];
  const free = (x: number, y: number) => { const p: V3 = [...toSite(floor.frame, [x, y]), z]; return inside.contains([x, y]) && !bodiesAt(nodes, p).length ? p : null; };
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) { const p = free(x0 + (x1 - x0) * (i + 0.5) / nx, y0 + (y1 - y0) * (j + 0.5) / ny); if (p) out.push(p); }
  // an angled or a very full room: anywhere there is room
  for (let i = 1; !out.length && i < 60; i++) { const p = free(x0 + (x1 - x0) * ((i * 0.618034) % 1), y0 + (y1 - y0) * ((i * 0.754878) % 1)); if (p) out.push(p); }
  return out;
}

/** One room's lights: together they give its walls, floor and ceiling LEVEL on the whole. */
function roomLights(floor: Floor, room: Room, lamps: readonly Lamp[], nodes: readonly SceneNode[]): Light[] {
  const { area, perimeter } = roomInside(floor, room); if (!(area > 0.2)) return [];
  const flux = LEVEL * (2 * area + perimeter * floor.height) * (1 - BOUNCE), lumens = lamps.reduce((s, l) => s + l.lumens, 0), fill = places(floor, room, nodes);
  const share = !lumens ? 0 : fill.length ? Math.min(MOST, lumens / (ENOUGH * area)) : 1, out: Light[] = [];
  for (const l of lamps) for (const at of l.points) {
    const inner = l.spot ? 0.85 : 1, outer = l.spot ? 0.2 : -1, sr = l.spot ? 2 * Math.PI * (1 - (inner + outer) / 2) : 4 * Math.PI, power = flux * share * l.lumens / lumens / l.points.length / sr;
    out.push({ at, power: l.color.map((v) => v * power) as V3, aim: l.aim, inner, outer, soft: 0.12, shine: 1 });
  }
  for (const at of fill) { const power = flux * (1 - share) / fill.length / (4 * Math.PI); out.push({ at, power: [power, power * 0.98, power * 0.94], aim: DOWN, inner: 1, outer: -1, soft: 1, shine: 0 }); }
  return out;
}

const WHITE = { key: 'photo:ceiling', name: 'Ceiling', color: '#f3f1ec', rough: 0.95, metal: 0, alpha: 1, extras: { plain: 1 } };
/** The plain white ceiling a room has unless the file says another (#892). The model leaves it out, as the views from above
 *  need no ceiling, and a photo in the room showed the underside of the floor over it. */
export function plainCeiling(house: House, floor: Floor): Gathered['pieces'] {
  if (ceilingOf(floor, house) || !floor.rooms.length) return [];
  const over = house.floors.filter((f) => (f.building ?? null) === (floor.building ?? null) && f.z > floor.z).sort((a, b) => a.z - b.z)[0], walls = solids(floor);
  const holes = (over?.wells ?? []).flatMap((w) => w.rects).map(([x0, y0, x1, y1]) => ({ x0, z0: -y1, x1, z1: -y0 }));
  const wall = (x: number, y: number) => walls.some(({ box: b }) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]);
  const own = floor.rooms.filter((r) => !r.ceiling).map((r) => roomInside(floor, r)), boxes = [...own.map((r) => r.bounds)]; if (!boxes.length) return [];
  const box = { x0: Math.min(...boxes.map((b) => b[0])) - 0.1, x1: Math.max(...boxes.map((b) => b[2])) + 0.1, z0: -Math.max(...boxes.map((b) => b[3])) - 0.1, z1: -Math.min(...boxes.map((b) => b[1])) + 0.1 };
  const z = floor.z + floor.height - 0.004, pos: number[] = [], nrm: number[] = [];
  for (const r of ceilingRects((x, y) => own.some((o) => o.contains([x, y])) || wall(x, y), box, holes)) {
    const [a, b, c, d] = [[r.x0, -r.z1], [r.x1, -r.z1], [r.x1, -r.z0], [r.x0, -r.z0]].map((p) => [...toSite(floor.frame, p), z]) as [V3, V3, V3, V3];
    pos.push(...a, ...c, ...b, ...a, ...d, ...c); for (let i = 0; i < 6; i++) nrm.push(0, 0, -1);
  }
  return pos.length ? [{ material: WHITE, ground: false, turn: 0, pos, nrm }] : [];
}

/** `whole`: the picture is of the house as it stands, not of a view with the roof taken off, which the sky lights already.
 *  The scene as the picture shows it, and the lights to add; the scene as it was given, and none, where daylight is all. */
export function litScene(house: House, nodes: readonly SceneNode[], g: Gathered, eye: V3, { want = 'auto', whole = true, most = LIMIT }: { want?: Lights; whole?: boolean; most?: number } = {}): { g: Gathered; lights: Light[] } {
  const none = { g, lights: [] };
  if (want === 'off') return none;
  const at = indoors(house, eye), opaque = at ? opaqueOf(g) : [], inside = at && (whole || reach(opaque, eye, [0, 0, 1]) < Infinity) ? at.floor : null;
  if (!inside && (want !== 'on' || at)) return none;
  const lit: Gathered = { ...gather(nodes, { lamps: true }), ...(g.context ? { context: g.context } : {}) }, floors = inside ? house.floors.filter((f) => (f.building ?? null) === (inside.building ?? null)) : house.floors, lights: Light[] = [], from = [eye];
  const seen = (p: V3) => from.some((o) => reach(opaque, o, [0, 1, 2].map((k) => p[k]! - o[k]!) as V3) >= 0.95);
  if (inside) floors.sort((a, b) => Number(b === inside) - Number(a === inside));        // its own first: what its lights reach is seen
  for (const f of floors) {
    const lamps = lampsOf(house, f);
    const rooms = f.rooms.map((room) => ({ room, lights: roomLights(f, room, lamps.filter((l) => l.room === room), nodes) })), own = rooms.find((r) => r.room === at?.room);
    // in a room: the others only where their light comes in or they are seen, through a doorway or as one open space. Each light costs time
    if (own) from.push(...own.lights.map((l) => l.at));
    for (const r of rooms) if (!inside || r === own || r.lights.some((l) => seen(l.at))) lights.push(...r.lights);
    // no room is drawn where the camera stands: as if it held a soft light over itself, in a room of the usual size
    if (f === inside && !own) { const power = (LEVEL * 80 * (1 - BOUNCE)) / (4 * Math.PI); lights.push({ at: [eye[0], eye[1], eye[2] + 0.3], power: [power, power * 0.98, power * 0.94], aim: DOWN, inner: 1, outer: -1, soft: 1, shine: 0 }); }
    if (!inside) for (const l of lamps) if (!l.room) for (const p of l.points) lights.push({ at: p, power: l.color.map((v) => (v * LEVEL * l.lumens) / 900 / l.points.length) as V3, aim: l.aim, inner: l.spot ? 0.85 : 1, outer: l.spot ? 0.2 : -1, soft: 0.05, shine: 1 });
    lit.pieces.push(...plainCeiling(house, f));
  }
  const far = (l: Light) => Math.hypot(l.at[0] - eye[0], l.at[1] - eye[1], l.at[2] - eye[2]);
  return { g: lit, lights: lights.sort((a, b) => far(a) - far(b)).slice(0, most) };
}
