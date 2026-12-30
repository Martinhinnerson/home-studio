// Saved views and walkthrough paths (#258, G3), project scope: `views:` and `paths:` in the house file. Pure.
//   views: [{id, name, camera: {position: [x,y,z], target: [x,y,z], fov?, ortho?}, floor?, cutaway?, layers?: [lighting|temperature|availability|problems|energy|robots|network|air_quality|security|water|occupancy], building?: whole|through|cut|off, travel?: seconds, hold?: seconds}]
//   paths: [{id, name, duration?: seconds, views?: [view id ...] | keyframes?: [{at: seconds, camera, floor?, cutaway?, layers?, building?}]}]
//   A view may also name a reference photo, `photo` (view-photo.ts, #934).
// Device scope (this browser only) lives in src/viewer/view-store.ts and has the same shape.
import { WITHIN_MODES } from './within.ts';
import type { SavedView, TwinLayer, ViewCamera, Waypoint } from '../viewer/contract.ts';
import { viewPhotoProblem } from './view-photo.ts';
export type { SavedView, ViewCamera, Waypoint, TwinLayer };

export interface WalkPath { id: string; name: string; duration: number; views?: string[]; keyframes?: (SavedView & { at: number })[] }

/** Seconds per leg when a path names no duration. */
export const DEFAULT_LEG_SECONDS = 3;
/** The card's layers (viewer/layers.ts TWIN_LAYERS). */
export const LAYER_IDS: readonly string[] = ['lighting', 'temperature', 'availability', 'problems', 'energy', 'robots', 'network', 'air_quality', 'security', 'water', 'occupancy'];
/** The longest travel or pause a view can ask of the editor's tour (#404). */
const MAX_VIEW_SECONDS = 60;

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const p3 = (v: unknown, w: string): [number, number, number] => {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(fin)) throw new Error(`${w} must be [x, y, z] in metres`);
  return [v[0], v[1], v[2]];
};

export function cameraOf(v: unknown, w: string): ViewCamera {
  if (!isObj(v)) throw new Error(`${w} must be {position, target, fov?, ortho?}`);
  const position = p3(v.position, `${w}.position`), target = p3(v.target, `${w}.target`);
  if (position.every((x, i) => x === target[i])) throw new Error(`${w}: position and target must differ`);
  const out: ViewCamera = { position, target };
  if (v.fov !== undefined) { if (!fin(v.fov) || v.fov <= 5 || v.fov >= 150) throw new Error(`${w}.fov must be 5 to 150 degrees`); out.fov = v.fov; }
  if (v.ortho !== undefined) { if (!fin(v.ortho) || v.ortho <= 0) throw new Error(`${w}.ortho must be a positive height in metres`); out.ortho = v.ortho; }
  return out;
}

/** One view; throws Error with the path in the message. `at` is `views[i]`. */
export function viewOf(v: unknown, at: string): SavedView {
  if (!isObj(v)) throw new Error(`${at} must be a mapping`);
  if (typeof v.id !== 'string' || !v.id.trim()) throw new Error(`${at}.id is required`);
  const out: SavedView = { id: v.id.trim(), camera: cameraOf(v.camera, `${at}.camera`) };
  if (v.name !== undefined && v.name !== null) out.name = String(v.name);
  if (v.floor !== undefined && v.floor !== null) out.floor = String(v.floor);
  if (v.cutaway !== undefined && v.cutaway !== null) { if (typeof v.cutaway !== 'boolean') throw new Error(`${at}.cutaway must be true or false`); out.cutaway = v.cutaway; }
  if (v.layers !== undefined && v.layers !== null) {
    if (!Array.isArray(v.layers)) throw new Error(`${at}.layers must be a list of layer ids`);
    const bad = v.layers.find((l) => !LAYER_IDS.includes(String(l)));
    if (bad !== undefined) throw new Error(`${at}.layers: '${bad}' is not a layer (${LAYER_IDS.join(', ')})`);
    out.layers = LAYER_IDS.filter((l) => v.layers.map(String).includes(l)) as TwinLayer[];
  }
  if (v.building !== undefined && v.building !== null) {
    if (!(WITHIN_MODES as readonly unknown[]).includes(v.building)) throw new Error(`${at}.building must be ${WITHIN_MODES.join(', ')}`);
    out.building = v.building;
  }
  for (const key of ['travel', 'hold'] as const) {
    const s = v[key];
    if (s === undefined || s === null) continue;
    if (!fin(s) || s < 0 || s > MAX_VIEW_SECONDS) throw new Error(`${at}.${key} must be 0 to ${MAX_VIEW_SECONDS} seconds`);
    out[key] = s;
  }
  // a reference photo (#934) is checked and not given on: what is built, shared or sent is made from what this returns
  const photo = v.photo === undefined || v.photo === null ? null : viewPhotoProblem(v.photo);
  if (photo) throw new Error(`${at}.photo: ${photo}`);
  return out;
}

export function viewsOf(raw: unknown): SavedView[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('views must be a list');
  const out = raw.map((v, i) => viewOf(v, `views[${i}]`));
  const seen = new Set<string>();
  for (const v of out) { if (seen.has(v.id)) throw new Error(`views: id '${v.id}' is used twice`); seen.add(v.id); }
  return out;
}

export function pathsOf(raw: unknown, views: readonly SavedView[]): WalkPath[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error('paths must be a list');
  const known = new Set(views.map((v) => v.id)), seen = new Set<string>();
  return raw.map((p, i) => {
    const at = `paths[${i}]`;
    if (!isObj(p)) throw new Error(`${at} must be a mapping`);
    if (typeof p.id !== 'string' || !p.id.trim()) throw new Error(`${at}.id is required`);
    const id = p.id.trim();
    if (seen.has(id)) throw new Error(`paths: id '${id}' is used twice`);
    seen.add(id);
    if ((p.views === undefined) === (p.keyframes === undefined)) throw new Error(`${at}: give views (a list of view ids) or keyframes, not both`);
    let duration = p.duration;
    if (duration !== undefined && (!fin(duration) || duration <= 0)) throw new Error(`${at}.duration must be a positive number of seconds`);
    const out: WalkPath = { id, name: p.name !== undefined && p.name !== null ? String(p.name) : id, duration: 0 };
    if (p.views !== undefined) {
      if (!Array.isArray(p.views) || !p.views.length) throw new Error(`${at}.views must be a list of view ids`);
      out.views = p.views.map(String);
      for (const v of out.views) if (!known.has(v)) throw new Error(`${at}.views: no view '${v}'`);
      out.duration = duration ?? DEFAULT_LEG_SECONDS * Math.max(0, out.views.length - 1);
    } else {
      if (!Array.isArray(p.keyframes) || !p.keyframes.length) throw new Error(`${at}.keyframes must be a list of {at, camera}`);
      let last = -1;
      out.keyframes = p.keyframes.map((k, j) => {
        const w = `${at}.keyframes[${j}]`;
        if (!isObj(k) || !fin(k.at) || k.at < 0) throw new Error(`${w}.at must be seconds from the start`);
        if (k.at <= last) throw new Error(`${w}.at must be later than the one before`);
        last = k.at;
        return { ...viewOf({ id: `${id}#${j + 1}`, ...k }, w), at: k.at };
      });
      out.duration = duration ?? out.keyframes[out.keyframes.length - 1].at;
    }
    return out;
  });
}

/** The waypoints of a path, times scaled so the last is at `duration` (views: evenly spaced; keyframes: their `at`, stretched). */
export function resolvePath(path: WalkPath, views: readonly SavedView[]): Waypoint[] {
  if (path.keyframes) {
    const end = path.keyframes[path.keyframes.length - 1].at, k = end > 0 ? path.duration / end : 1;
    return path.keyframes.map((f) => ({ at: f.at * k, view: f }));
  }
  const by = new Map(views.map((v) => [v.id, v]));
  const ids = path.views ?? [], n = ids.length;
  return ids.map((id, i) => {
    const view = by.get(id);
    if (!view) throw new Error(`path '${path.id}': no view '${id}'`);
    return { at: n > 1 ? (i / (n - 1)) * path.duration : 0, view };
  });
}
