// The differences between two versions of a house as marks on the plan (#585). Pure, no DOM. The difference is
// history-diff.ts's (the things) and snapshots.ts's (settings and files, which have no place to draw); this file
// only says what kind each one is and where it was and is.

import { elements } from '../core/alternatives.ts';
import { HouseDocument } from '../core/document.ts';
import { showLength } from '../core/display-units.ts';
import { diffSnapshots, type SnapshotManifest } from '../core/snapshots.ts';
import type { Floor, House } from '../core/spec.ts';
import { CATALOGUE } from './catalogue.ts';
import { wallLine } from './edits.ts';
import { diffHouse, type Altered, type Thing } from './history-diff.ts';
import { nameOf } from './history-flash.ts';
import { t } from './i18n.ts';
import { wallPoly } from './overlay.ts';
import { boxRing, roofShapes } from './plan-roof.ts';
import { floorObjects, siteObjects, type P, type PlanObject } from './selection-set.ts';
import { describeDiff } from './versions-words.ts';

export const KINDS = ['added', 'removed', 'moved', 'changed'] as const;
export type Kind = (typeof KINDS)[number];

export interface Mark {
  key: string;
  kind: Kind;
  /** a floor's id, 'site' or 'roof' */
  level: string;
  list: string;
  /** its place in the newer house file; for a removed thing in the older one */
  src: string;
  name: string;
  /** what else to say: "1.20 m" (how far), "Size", "From Ground floor" */
  detail: string[];
  /** outlines in house coordinates; both empty: it cannot be drawn */
  was: P[][];
  now: P[][];
}
export interface Level {
  id: string;
  name: string;
  /** the floor drawn under the marks: the newer one, or the older when the floor is gone */
  floor?: Floor;
  gone?: boolean;
}
export interface Compared {
  marks: Mark[];
  /** the levels that have something to draw or a change, in the order of the house file */
  levels: Level[];
  /** what differs that is not a thing with a place: settings, materials, files */
  other: string[];
  /** the newer house, or the older when the newer cannot be built */
  house: House | null;
}
export interface Side { text: string; manifest: Pick<SnapshotManifest, 'alts' | 'assets'> }

interface Read { raw: any; house: House | null }
function read(text: string): Read {
  try {
    const doc = HouseDocument.parse(text);
    let house: House | null = null;
    try { house = doc.house({ dir: '.' }); } catch { /* a version that cannot be built still has its list */ }
    return { raw: doc.raw() ?? {}, house };
  } catch { return { raw: {}, house: null }; }
}

const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const points = (v: unknown): P[] | null =>
  (Array.isArray(v) && v.length > 1 && v.every((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) ? v.map((p) => [p[0], p[1]] as P) : null);
const square = ([x, y]: number[], r: number): P[] => [[x! - r, y! - r], [x! + r, y! - r], [x! + r, y! + r], [x! - r, y! + r]];

/** The outlines of a thing of one side's house; [] when it has no place on a plan. */
function placer({ raw, house }: Read): (thing: Thing) => P[][] {
  const floors = new Map<string, Map<string, PlanObject>>();
  const byRef = (list: PlanObject[]) => new Map(list.map((o) => [o.ref, o]));
  let garden: Map<string, PlanObject> | null = null;
  // furniture, lamps, devices and garden things go by their uid, which the built house holds beside the src
  const ids = new Map<string, string>(!house ? [] : [...house.floors.flatMap((f) => [...f.furniture, ...f.lamps, ...f.devices]),
    ...house.site.outdoor, ...(house.site.features ?? []), ...(house.site.ramps ?? [])].flatMap((x: any) => (x.src && x.uid ? [[x.src, x.uid]] : [])));
  /** what the house file itself says about where it is, for what the plan does not list */
  const written = (r: any): P[][] => {
    const line = points(r?.points) ?? points(r?.polygon);
    if (line) return [line];
    const wall = wallLine(r);
    if (wall) return [wallPoly(wall[0], wall[1], 0.2) as P[]];
    if (Array.isArray(r?.rect) && r.rect.length >= 4) return [boxRing(r.rect) as P[]];
    return Array.isArray(r?.at) && Number.isFinite(r.at[0]) && Number.isFinite(r.at[1]) ? [square(r.at, 0.15)] : [];
  };
  return (thing) => {
    if (!house) return [];
    try {
      const uid = ids.get(thing.src), ref = uid ?? thing.src;
      if (thing.level === 'roof') {
        const shape = roofShapes(house)[Number(/\[(\d+)\]$/.exec(thing.src)?.[1] ?? 0)];
        return shape ? [(shape.ring ?? boxRing(shape.outline)) as P[]] : [];
      }
      if (thing.level === 'site') {
        garden ??= byRef(siteObjects(house));
        return garden.get(ref)?.polys ?? written(thing.raw);
      }
      const floor = house.floors.find((f) => f.id === thing.level);
      if (!floor) return [];
      let objects = floors.get(thing.level);
      if (!objects) {
        const fi = (raw.floors ?? []).findIndex((f: any, i: number) => String(f?.id ?? `floor${i}`) === thing.level);
        floors.set(thing.level, objects = byRef(floorObjects(raw, floor, fi)));
      }
      const found = objects.get(ref)?.polys;
      if (found) return found;
      if (thing.list === 'openings') return [];                 // its `at` is along the wall, not on the plan
      const point = thing.list === 'electrical' ? floor.electrical?.find((p) => p.src === thing.src) : undefined;
      return point ? [square(point.at, 0.1)] : written(thing.raw);
    } catch { return []; }
  };
}

/** An entry without what says which one it is. */
const nameless = (v: any) => JSON.stringify(obj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'id' && k !== 'key' && k !== 'uid')) : v);
const identity = (v: any) => String(v?.id ?? v?.key ?? '');

/** A thing taken out here and put in there is one thing: on another floor, or under another id. */
function joined(changes: Altered[]): Altered[] {
  const gone = changes.filter((c) => c.kind === 'removed'), used = new Set<Altered>();
  const pairs = new Map<Altered, Altered>();
  const tries: ((a: Thing, b: Thing) => boolean)[] = [
    (a, b) => a.level !== b.level && !!identity(a.raw) && identity(a.raw) === identity(b.raw),
    (a, b) => a.level !== b.level && nameless(a.raw) === nameless(b.raw),
    (a, b) => a.level === b.level && nameless(a.raw) === nameless(b.raw),
  ];
  for (const fits of tries) for (const came of changes) {
    if (came.kind !== 'added' || pairs.has(came)) continue;
    const went = gone.find((g) => !used.has(g) && g.before!.list === came.after!.list && fits(g.before!, came.after!));
    if (went) { used.add(went); pairs.set(came, went); }
  }
  return changes.filter((c) => !used.has(c)).map((c) => (pairs.has(c) ? { kind: 'altered', before: pairs.get(c)!.before!, after: c.after! } : c));
}

const bounds = (polys: P[][]) => {
  const all = polys.flat(), xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { at: [(x0 + x1) / 2, (y0 + y1) / 2] as P, size: [x1 - x0, y1 - y0].sort((a, b) => a - b) };
};

const SIZE = ['size', 'width', 'height', 'w', 'd', 'h', 'thickness', 'sill', 'head', 'radius', 'r', 'length', 'depth', 'rise'];
const TURN = ['rotate', 'rot', 'turn', 'angle', 'facing', 'dir', 'hinge', 'swing'];
const LOOK = ['material', 'finish', 'floor', 'color', 'colour', 'look', 'bands', 'fill', 'pattern', 'style'];
const PLACE = ['at', 'pos', 'offset', 'from', 'to', 'rect', 'rects', 'points', 'polygon'];
const NAME = ['name'];
const ID = ['id', 'key', 'uid'];
/** A wall's own lists are compared on their own. */
const INNER = ['openings', 'electrical'];

/** The fields of a raw entry that differ; `door.name` and the like count as their own. */
function differing(a: any, b: any, list: string): string[] {
  if (!obj(a) || !obj(b)) return ['other'];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !(list === 'walls' && INNER.includes(k)) && JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

/** Moved or changed, and what to say about it. `was`/`now` are empty for what has no outline. */
export function judge(before: Thing, after: Thing, was: P[][], now: P[][]): { kind: 'moved' | 'changed'; detail: string[] } {
  const fields = differing(before.raw, after.raw, after.list);
  const has = (list: string[]) => fields.some((f) => list.includes(f));
  const turned = has(TURN);
  let moved = 0, resized = has(SIZE);
  if (was.length && now.length) {
    const a = bounds(was), b = bounds(now);
    const delta = Math.max(...a.size.map((s, i) => Math.abs(s - b.size[i]!)));
    if (!turned && delta > 0.01) resized = true;
    const shift = Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]);
    // a wall made longer at one end moves its middle by half of what it grew: that is size, not a move
    if (shift > 0.01 && (!resized || shift > delta / 2 + 0.01)) moved = shift;
  }
  const detail: string[] = [];
  if (before.level !== after.level) detail.push('floor');
  if (moved) detail.push(showLength(moved));
  if (resized) detail.push(t('Size'));
  if (turned) detail.push(t('Turned'));
  const name = (r: any) => String(r?.name ?? r?.door?.name ?? '');
  if (name(before.raw) !== name(after.raw)) detail.push(name(before.raw) ? t('Renamed from “{name}”', { name: name(before.raw) }) : t('Named'));
  if (has(LOOK)) detail.push(t('Material or colour'));
  if (has(ID)) detail.push(t('New id'));
  if (fields.some((f) => ![...SIZE, ...TURN, ...LOOK, ...NAME, ...ID, ...(was.length && now.length ? PLACE : []), 'door'].includes(f))) detail.push(t('Other settings'));
  if (!detail.length) detail.push(t('Other settings'));
  return { kind: moved || before.level !== after.level ? 'moved' : 'changed', detail };
}

function called(thing: Thing): string {
  const raw = thing.raw ?? {};
  if (raw.name ?? raw.door?.name) return String(raw.name ?? raw.door.name);
  const known = thing.list === 'furniture' || thing.level === 'site' ? CATALOGUE.find((c) => c.type === raw.type) : undefined;
  return known ? t(known.name) : nameOf(thing);
}

/** Settings of the house and of the floors, and files: no thing of its own, so words only. */
function otherwise(from: Side, to: Side, a: Read, b: Read): string[] {
  const same = from.text === to.text;
  const manifest = (s: Side) => ({ house: '', alts: s.manifest.alts, assets: s.manifest.assets });
  const diff = diffSnapshots({ text: from.text, manifest: manifest(from) }, { text: to.text, manifest: manifest(to) });
  const was = same ? new Map() : elements(a.raw), is = same ? new Map() : elements(b.raw);
  /** without the lists of things, which have their marks */
  const settings = (v: any): string => JSON.stringify(!obj(v) ? v : Object.fromEntries(Object.entries(v)
    .filter(([k, x]) => k !== 'roofs' && k !== 'roof' && !(Array.isArray(x) && x.every(obj)))));
  const changes = diff.changes.filter(({ key, op }) => {
    const parts = key.split('/');
    if (parts[0] === 'top') return parts[1] !== 'roofs' && (parts[1] !== 'site' || settings(was.get(key)?.value ?? {}) !== settings(is.get(key)?.value ?? {}));
    return parts.length === 2 && parts[1] === 'floor' && (op !== 'change' || settings(was.get(key)?.value) !== settings(is.get(key)?.value));
  });
  const words = describeDiff({ ...diff, changes }, from.text, to.text);
  return [...words.added.map((w) => t('Added: {what}', { what: w })), ...words.changed.map((w) => t('Changed: {what}', { what: w })),
    ...words.removed.map((w) => t('Removed: {what}', { what: w })), ...words.other];
}

/** What `to` changes against `from`, placed on the plan. */
export function compareVersions(from: Side, to: Side): Compared {
  const a = read(from.text), b = from.text === to.text ? a : read(to.text);
  const floorsOf = (r: Read) => (Array.isArray(r.raw.floors) ? r.raw.floors : []).flatMap((f: any, i: number) =>
    (obj(f) && f.kind !== 'roof' ? [{ id: String(f.id ?? `floor${i}`), name: String(f.name ?? f.id ?? '') }] : []));
  const names = new Map<string, string>([...floorsOf(a), ...floorsOf(b)].map((f) => [f.id, f.name]));
  const levelName = (id: string) => (id === 'site' ? t('Whole plot') : id === 'roof' ? t('Roof') : names.get(id) ?? id);
  const oldPlace = placer(a), newPlace = a === b ? oldPlace : placer(b);
  const changes = from.text === to.text ? [] : joined(diffHouse(a.raw, b.raw));

  const marks = changes.map((c, i): Mark => {
    const thing = (c.after ?? c.before)!;
    const was = c.before ? oldPlace(c.before) : [], now = c.after ? newPlace(c.after) : [];
    const base = { key: `m${i}`, level: thing.level, list: thing.list, src: thing.src, name: called(thing), was, now };
    if (c.kind !== 'altered') return { ...base, kind: c.kind, detail: [] };
    const said = judge(c.before!, c.after!, was, now);
    return { ...base, kind: said.kind, detail: said.detail.map((d) => (d === 'floor' ? t('From {floor}', { floor: levelName(c.before!.level) }) : d)) };
  });

  const newer = floorsOf(b), older = floorsOf(a).filter((f: { id: string }) => !newer.some((g: { id: string }) => g.id === f.id));
  const levels: Level[] = [...newer.map((f: Level) => ({ ...f, floor: b.house?.floors.find((x) => x.id === f.id) })),
    ...older.map((f: Level) => ({ ...f, floor: a.house?.floors.find((x) => x.id === f.id), gone: true }))]
    .filter((l) => marks.some((m) => m.level === l.id) || !!(l.floor?.walls.length || l.floor?.rooms.length));
  for (const id of ['site', 'roof']) if (marks.some((m) => m.level === id)) levels.push({ id, name: levelName(id) });
  // by level, then from the top of the sheet down, left to right: the order of Previous and Next
  const at = (m: Mark): P => { const polys = m.now.length ? m.now : m.was; return polys.length ? bounds(polys).at : [Infinity, -Infinity]; };
  const order = (m: Mark) => levels.findIndex((l) => l.id === m.level);
  marks.sort((x, y) => order(x) - order(y) || at(y)[1] - at(x)[1] || at(x)[0] - at(y)[0]);
  return { marks, levels, other: otherwise(from, to, a, b), house: b.house ?? a.house };
}
