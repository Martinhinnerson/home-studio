// Which of its maps a vacuum uses, and whether the fit of that map still holds (#957). A robot carried upstairs has another
// map, and one that has mapped the home again has new numbers: with the old fit it would be drawn through walls. So when a
// map is lined up, the house file keeps what it was known by (RobotMapSpec), and each time the robot tells its map that is
// compared. In doubt nothing is drawn but the robot in its dock, with the reason (`RobotTrack.doubt`). Pure.
//
// A file that has only `track.map` with how the map lies (from before #957, or by hand) is used as it is, unchecked.
//
// What the robots say of their maps (read 2026-12-30):
//   Dreame     map_id, and map_name where the integration gives it, on its map camera
//   Extractor  map_name
//   Roborock   get_maps lists all maps ({flag, name, rooms}) and not which one is used; Home Assistant's own integration
//              has that as the state of select.<robot>_selected_map
//              (https://github.com/home-assistant/core/blob/dev/homeassistant/components/roborock/select.py,
//              RoborockCurrentMapSelectEntity): `track.selected`
//   Valetudo   no name and no id: metaData.nonce is a new random one each time the map is sent
//              (https://github.com/Hypfer/Valetudo/blob/master/backend/lib/entities/map/ValetudoMap.js). Its rooms tell it.
//   Ecovacs, Roomba   nothing: only the dock and the places it drives
import { mapsChecked } from './robot-house.ts';
import { applyFit, type RobotDevice, type RobotDoubt, type RobotMapFit, type RobotMapSpec, type TrackSpec } from './robot-track.ts';
import type { VacuumMap } from './robot-adapters/vacuum-map.ts';
import type { P2 } from './spec.ts';

/** What a robot tells of the map it uses now, in its own units. */
export interface ToldMap {
  /** Its name and id, whichever it gives. */
  names: readonly string[];
  signature?: string;
  dock?: P2;
  /** It has several maps and does not say which one it uses. */
  several?: true;
}

/** The dock may be told this far from where it should be, metres. */
export const DOCK_OFF = 0.5;
/** Outside a room by more than this is outside, for this many places, metres; places nearer each other than PLACE are one. */
export const OUTSIDE_BY = 0.3, OUTSIDE_PLACES = 10, PLACE = 0.25;

// ------------------------------------------------------------------------------------------ to know a map again

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
/** `r<rooms>.<hash of their ids>`, and when their outlines are known the box round them: `.<w>x<h>.<x>x<y>`, in the
 *  robot's own units. Undefined for a map without rooms: that says nothing. */
export function mapSignature(rooms: readonly { id: string; outline?: readonly P2[] }[]): string | undefined {
  if (!rooms.length) return undefined;
  const ps = rooms.flatMap((r) => r.outline ?? []), xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]), low = (v: number[]) => v.reduce((a, b) => Math.min(a, b)), high = (v: number[]) => v.reduce((a, b) => Math.max(a, b));
  const box = ps.length ? `.${Math.round(high(xs) - low(xs))}x${Math.round(high(ys) - low(ys))}.${Math.round(low(xs))}x${Math.round(low(ys))}` : '';
  return `r${rooms.length}.${hash(rooms.map((r) => r.id).sort().join('\n'))}${box}`;
}
export const toldOf = (m: VacuumMap): ToldMap => {
  const signature = mapSignature(m.areas.filter((a) => a.kind === 'room'));
  return { names: m.names, ...(signature && { signature }), ...(m.dock && { dock: m.dock }) };
};

const SIGNATURE = /^(r\d+\.[a-z0-9]+)(?:\.(\d+)x(\d+)\.(-?\d+)x(-?\d+))?$/;
/** The same rooms, and a map as large and as far from its [0, 0]. The edge of a map moves a little each time the robot
 *  cleans, so the box may differ by 0.5 m or a tenth of its size. Undefined: one of them says nothing. */
export function sameSignature(a: string | undefined, b: string | undefined, scale: number): boolean | undefined {
  const x = SIGNATURE.exec(a ?? ''), y = SIGNATURE.exec(b ?? '');
  if (!x || !y) return undefined;
  if (x[1] !== y[1]) return false;
  if (x[2] === undefined || y[2] === undefined) return true;
  const [w, h] = [Number(x[2]), Number(x[3])], most = [w, h, w, h].map((v) => Math.max(0.5, v * scale * 0.1));
  return most.every((m, i) => Math.abs(Number(x[i + 2]) - Number(y[i + 2])) * scale <= m);
}
const apart = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
/** How far the dock is from where it was when this map was lined up, metres. */
const dockMoved = (f: RobotMapSpec, told: ToldMap): number | undefined => (f.dock && told.dock ? apart(f.dock, told.dock) * f.scale : undefined);

// ------------------------------------------------------------------------------------------ which map it is

/** The map in use: its key in `track.maps` (null: `track.map`), how it lies (null: nobody has lined it up) and its floor. */
export interface MapOn { key: string | null; fit: RobotMapSpec | null; floor: string }

/** Names in `track.floors` with no fit of their own: `track.map` is theirs. */
const onBase = (k: TrackSpec, but: readonly string[] = []) => Object.keys(k.floors ?? {}).filter((n) => !but.includes(n) && !Object.hasOwn(k.maps ?? {}, n));

/** Null: nothing is shown and nothing said. The robot has not told enough of its map yet, or it is one the house file has
 *  no floor for, in a file whose maps are not checked. */
export function mapOn(track: TrackSpec, home: string, told: ToldMap): MapOn | null {
  const { map = null, maps = {}, floors } = track, named = (o: object | undefined) => told.names.find((n) => !!o && Object.hasOwn(o, n));
  const all: MapOn[] = [...(map ? [{ key: null, fit: map, floor: home }] : []), ...Object.entries(maps).map(([key, fit]) => ({ key, fit, floor: floors?.[key] ?? home }))];
  if (told.several && (floors || track.maps)) return mapsChecked(track) ? { key: null, fit: map, floor: home } : null;      // mapDoubt says which
  if (told.names.length) {
    const key = named(maps), listed = named(floors), floor = listed === undefined ? home : floors![listed]!;
    if (key !== undefined) return { key, fit: maps[key]!, floor };
    if (listed !== undefined) return { key: null, fit: map, floor };
    if (!floors) return { key: null, fit: map, floor: home };
    if (!mapsChecked(track)) return null;
    // a name nobody knows: the same map under a new name, when its rooms and its dock are where they were
    const again = all.find((m) => sameSignature(m.fit!.signature, told.signature, m.fit!.scale) && (dockMoved(m.fit!, told) ?? Infinity) <= DOCK_OFF);
    if (again) { const own = onBase(track); return again.key === null && own.length === 1 ? { ...again, floor: floors[own[0]!]! } : again; }
    return { key: null, fit: onBase(track).length ? null : map, floor: home };
  }
  if (!Object.keys(maps).length) return { key: null, fit: map, floor: home };
  // no name: by its rooms, and of maps with the same ones by the dock
  const like = all.filter((m) => sameSignature(m.fit!.signature, told.signature, m.fit!.scale)).sort((a, b) => (dockMoved(a.fit!, told) ?? Infinity) - (dockMoved(b.fit!, told) ?? Infinity) || 0);
  if (like[0] || told.signature) return like[0] ?? { key: null, fit: map, floor: home };
  if (!told.dock) return all.length === 1 ? all[0]! : null;             // not a word of it yet
  return all.filter((m) => m.fit!.dock).sort((a, b) => dockMoved(a.fit!, told)! - dockMoved(b.fit!, told)!)[0] ?? (map ? all[0]! : { key: null, fit: null, floor: home });
}

/** Why this fit is not trusted, by what the robot tells of its map; null: it is. */
export function mapDoubt(robot: RobotDevice, on: MapOn, told: ToldMap): RobotDoubt | null {
  const { track, floor: home, at } = robot, f = on.fit;
  if (told.several && mapsChecked(track) && (track.maps || track.floors)) return 'which';
  if (!f) return 'new';
  if (!mapsChecked(track)) return null;
  if (sameSignature(f.signature, told.signature, f.scale) === false) return 'changed';
  if (!told.dock) return null;
  // the dock may stand where it stood when the map was lined up, or where it is drawn: then the map is the same
  const here = applyFit(f, told.dock), places = [...(f.dock ? [applyFit(f, f.dock)] : []), ...(at && on.floor === home ? [at] : [])];
  return places.length && places.every((p) => apart(p, here) > DOCK_OFF) ? 'dock' : null;
}

// ------------------------------------------------------------------------------------------ outside every room

function outsideBy(p: P2, ring: readonly P2[]): number {
  let within = false, best = Infinity;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length]!, dx = b[0] - a[0], dy = b[1] - a[1], u = Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy));
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + (p[1] - a[1]) / (b[1] - a[1]) * dx) within = !within;
  });
  return within ? 0 : best;
}
/** Counts the newest places that lie outside every room. It counts places, not messages and not time: a robot that stands
 *  still, or a source that says the same place each second, adds nothing. A floor without rooms says nothing. */
export class OutsideCount {
  private last: P2 | null = null;
  private n = 0;
  constructor(private readonly rooms: readonly (readonly P2[])[]) {}
  /** Once found out, it stays so for this map. */
  get out(): boolean { return this.n >= OUTSIDE_PLACES; }
  private far(p: P2): boolean { return this.rooms.length > 0 && this.rooms.every((r) => outsideBy(p, r) > OUTSIDE_BY); }
  hear(p: P2): void {
    if (this.out || (this.last && apart(this.last, p) < PLACE)) return;
    this.last = p;
    this.n = this.far(p) ? this.n + 1 : 0;
  }
  /** The whole line it has driven, told at once: only its end counts. */
  line(lines: readonly (readonly P2[])[]): void {
    if (this.out) return;
    let last: P2 | null = null;
    this.n = 0;
    for (let i = lines.length - 1; i >= 0; i--) for (let k = lines[i]!.length - 1; k >= 0; k--) {
      const p = lines[i]![k]!;
      if (last && apart(last, p) < PLACE) continue;
      last = p;
      if (!this.far(p)) return;
      if (++this.n >= OUTSIDE_PLACES) return;
    }
  }
}

/** The check of one robot, kept by its tracker: which map it uses, and whether that is where the house file has it. */
export class MapCheck {
  on: MapOn | null = null;
  doubt: RobotDoubt | null = null;
  told: ToldMap | null = null;
  private outside: OutsideCount | null = null;
  constructor(private readonly robot: RobotDevice) {}
  /** 'other': another map than before, so what was heard so far was somewhere else. 'known': the first time it says which
   *  map it is, and that one lies elsewhere than was thought. */
  tell(told: ToldMap): 'other' | 'known' | null {
    const was = this.told, on = mapOn(this.robot.track, this.robot.floor, told), fit = on?.fit ?? null, first = !!was && !was.names.length && !was.signature;
    const within = (a: readonly string[], b: readonly string[]) => a.every((n) => b.includes(n));
    const other = !!was && !(first && on?.fit === this.on?.fit) && (!(within(was.names, told.names) || within(told.names, was.names)) || on?.key !== this.on?.key || on?.fit !== this.on?.fit || mapsChecked(this.robot.track) && sameSignature(was.signature, told.signature, fit?.scale ?? 1) === false);
    if (!was || other) this.outside = fit && mapsChecked(this.robot.track) && !fit.outside ? new OutsideCount(this.robot.rooms?.[on!.floor] ?? []) : null;
    this.told = told; this.on = on;
    this.doubt = on && mapDoubt(this.robot, on, told);
    return other ? (first ? 'known' : 'other') : null;
  }
  /** Where it was heard, on the site; `lines`: the whole way it says it has driven. */
  place(p: P2, lines?: readonly (readonly P2[])[]): void {
    if (this.outside && lines?.length) this.outside.line(lines); else this.outside?.hear(p);
  }
  get why(): RobotDoubt | null { return this.doubt ?? (this.outside?.out ? 'outside' : null); }
}

// ------------------------------------------------------------------------------------------ what lining up writes

const plain = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A device's `track` with this map lined up on this floor, or null when that is what it says already. `raw`: `track` as the
 *  house file has it; all else in it stays. `fit`: how the map lies, as it is to be written. Another map than the ones the
 *  file knows is put beside them, never over one; a `map` that no name in `floors` stands for is taken to be this one. */
export function placedTrack(raw: Record<string, any>, home: string, told: ToldMap, floor: string, fit: Partial<RobotMapFit>, outside = false): Record<string, unknown> | null {
  const { names } = told, maps = plain(raw.maps) ? raw.maps : {}, floors = plain(raw.floors) ? raw.floors : {};
  let key: string | null = null, name: string | undefined;
  if (names.length) {
    const listed = names.find((n) => Object.hasOwn(floors, n)), own = names.find((n) => Object.hasOwn(maps, n)), others = onBase({ maps, floors } as unknown as TrackSpec, names).length;
    name = listed ?? own ?? names[0]!;
    key = own ?? (others || (listed === undefined && floor !== home) ? name : null);
  } else if (floor !== home) {
    const f = Object.keys(maps).find((k) => (floors[k] ?? home) === floor);      // it has no name: one map a floor
    key = name = f ?? floor;
  }
  // what it does not tell just now stays known, unless its dock says that this is another map
  const was: RobotMapSpec | undefined = key === null ? raw.map : maps[key], moved = was && dockMoved(was, told), keep = was && !(moved !== undefined && moved > DOCK_OFF) ? was : undefined;
  const signature = told.signature ?? keep?.signature, dock = told.dock?.map(Math.round) ?? keep?.dock;
  const entry = { ...fit, ...(signature && { signature }), ...(dock && { dock }), ...(outside && { outside: true }) };
  const next = { ...raw, ...(key === null ? { map: entry } : { maps: { ...maps, [key]: entry } }), ...(name !== undefined && { floors: { ...floors, [name]: floor } }) };
  return same(next, raw) ? null : next;
}
function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!plain(a)) return a === b;
  const keys = Object.keys(a);
  return plain(b) && keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}
