// Cameras and doorbells for the viewer (#969): where each stands, what it sees on the ground and which sensors say that
// it sees something, for twin.json `cameras`. What a camera sees is the coverage planner's answer (coverage.ts), so the
// plan and the 3D view agree. No picture and nothing of Home Assistant's comes near this file.
import { floorCoverage, visibleFan } from './coverage.ts';
import type { Floor, House, Item, P2 } from './spec.ts';

const ENTITY = /^[a-z_]+\.[a-z0-9_]+$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** `detect:` as pairs of sensor and text ('' when the house gives none): one entity, or {entity: text, ...}. */
export function detectList(v: unknown): [entity: string, text: string][] {
  if (typeof v === 'string') return ENTITY.test(v) ? [[v, '']] : [];
  return isObj(v) ? Object.entries(v).filter(([k]) => ENTITY.test(k)).map(([k, text]) => [k, typeof text === 'string' ? text.trim() : '']) : [];
}

/** The shortest way to write the pairs in the house file; null: none. */
export function detectValue(list: readonly (readonly [string, string])[]): string | Record<string, string> | null {
  if (!list.length) return null;
  return list.length === 1 && !list[0]![1] ? list[0]![0] : Object.fromEntries(list);
}

/** Why a `detect:` cannot be used, or null. */
export function detectProblem(v: unknown): string | null {
  if (typeof v === 'string' ? ENTITY.test(v) : isObj(v) && Object.keys(v).length && Object.entries(v).every(([k, x]) => ENTITY.test(k) && typeof x === 'string')) return null;
  return 'detect is an entity id or {entity: text, ...}, e.g. {binary_sensor.door_person: person}';
}

export interface TwinCamera {
  uid: string; name?: string; floor: string;
  /** the camera's own entity, when it has one */
  entity?: string;
  /** [x, y, z] in house metres (the floor's own on a building with a frame) */
  at: [number, number, number];
  /** it stands in no room: what it sees lies on the ground outside */
  outside?: true;
  /** the outline of what it sees, the camera first; only a thing of `kind: camera` */
  fan?: P2[];
  detect?: [entity: string, text: string][];
}

const isCamera = (it: Item): boolean => it.kind === 'camera';
const showsPicture = (it: Item): boolean => typeof it.entity === 'string' && /^camera\.[a-z0-9_]+$/.test(it.entity);
const r2 = (v: number) => Math.round(v * 100) / 100;

function camerasOn(floor: Floor, list: readonly Item[], z: number): TwinCamera[] {
  const mine = list.filter((it) => (isCamera(it) || showsPicture(it)) && Array.isArray(it.at));
  if (!mine.length) return [];
  // only for the direction, view and range it takes when the house gives none: no suggestions, a coarse grid
  const seen = new Map(floorCoverage({ ...floor, devices: mine.filter(isCamera) } as Floor, { kind: 'camera', cell: 0.25, threshold: 0 }).sensors.map((s) => [s.id, s]));
  return mine.map((it) => {
    const s = isCamera(it) ? seen.get(it.uid ?? it.src) : undefined, detect = isCamera(it) ? detectList(it.detect) : [];
    return {
      uid: it.uid, ...(it.name ? { name: String(it.name) } : {}), floor: floor.id, ...(showsPicture(it) ? { entity: it.entity as string } : {}),
      at: [r2(it.at![0]), r2(it.at![1]), r2(z + (Number(it.z) || 0))],
      ...(s && !s.room ? { outside: true as const } : {}),
      ...(s ? { fan: visibleFan(floor, s).map(([x, y]) => [r2(x), r2(y)] as P2) } : {}),
      ...(detect.length ? { detect } : {}),
    };
  });
}

/** Every camera of the house and its garden. A garden thing belongs to the floor its `level` names, else to `base`. */
export function houseCameras(house: House, base?: string): TwinCamera[] {
  const garden = (id: string) => (house.site.outdoor ?? []).filter((it) => (house.floors.some((f) => f.id === it.level) ? it.level : base) === id);
  return house.floors.flatMap((f) => [
    ...camerasOn(f, [...f.furniture, ...f.devices], f.z),
    ...camerasOn(f, garden(f.id), garden(f.id).length ? house.site.grade ?? 0 : 0),
  ]);
}
