// What a property that may be left out falls back to (#346): for one object of the house file and one key,
// whether it is set there, the value that counts and where it comes from. Pure: reads the raw house, changes
// nothing. The fallbacks are the model builder's own (normalize.ts, lamps.ts, furniture.ts, lighting.ts);
// test/inherit.test.ts holds them to the built house.

import { DEFAULTS, ROOF_DEFAULTS, ROOM_CEILING, ROOM_FLOOR, WALL_MATERIAL, floorDefaults, houseFacade, openingWidthKey, thicknessKey } from './normalize.ts';
import { lumensFromWatts, SPOTS_BEAM } from './lighting.ts';
import { defaultSize, drawnFromModel, LIB } from '../geom/furniture.ts';
import { lampZ } from '../geom/lamps.ts';
import { HOUSE_MODEL } from './model-spec.ts';
import { rawRoofs } from './roof-level.ts';
import modelIndex from '../../library/models/index.json';
import { applyComponent, resolveComponents } from './components.ts';
import { rawGrade } from './within.ts';

/** 'here': written on the object. 'model': a library or house model's own. 'watts': worked out from the lamp's watts.
 *  'component': the component the thing uses (#222, #547); the fallback's `key` is the component's id. */
export type Source = 'here' | 'floor' | 'house' | 'catalogue' | 'model' | 'built-in' | 'watts' | 'component';
export type Value = number | string | number[] | null;
export interface Fallback {
  /** metres, lm, degrees, a material id or a word; null: the source has its own, with no name */
  value: Value;
  from: Exclude<Source, 'here'>;
  /** the floor it comes from (from 'floor'), the default's key (from 'floor' and 'house') */
  floor?: number;
  key?: string;
}
export interface Inherited {
  set: boolean;
  value: Value;
  from: Source;
  fromRef?: { floor?: number; key?: string };
  /** what it is, or would be after a reset, when not written here */
  back: Fallback;
}

export type ObjectClass = 'house' | 'floor' | 'wall' | 'opening' | 'room' | 'item' | 'lamp' | 'roof';

/** What kind of object a path of the house file names; null: none with anything to inherit. */
export function objectClass(path: readonly (string | number)[]): ObjectClass | null {
  if (path.length === 1 && path[0] === 'defaults') return 'house';
  if (path[0] === 'floors') {
    if (path.length === 2) return 'floor';
    if (path.length === 4) return path[2] === 'walls' ? 'wall' : path[2] === 'rooms' ? 'room' : path[2] === 'furniture' ? 'item' : path[2] === 'lamps' ? 'lamp' : path[2] === 'roofs' ? 'roof' : null;
    if (path.length === 6 && path[2] === 'walls' && path[4] === 'openings') return 'opening';
    return null;
  }
  if (path[0] === 'site' && path.length === 3) return path[1] === 'outdoor' ? 'item' : path[1] === 'roofs' ? 'roof' : null;
  return null;
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const written = (v: unknown) => v !== undefined && v !== null;

/** The house's `defaults` value for `key`, else the built-in one. */
function houseBack(raw: any, key: keyof typeof DEFAULTS): Fallback {
  const own = raw?.defaults?.[key];
  return written(own) ? { value: own as Value, from: 'house', key } : { value: DEFAULTS[key] as Value, from: 'built-in', key };
}
/** The floor's own `key`, else the house's, else the built-in one. */
function floorBack(raw: any, fi: number, key: keyof typeof DEFAULTS): Fallback {
  return written(raw?.floors?.[fi]?.[key]) ? { value: floorDefaults(raw, raw.floors[fi])[key] as number, from: 'floor', floor: fi, key } : houseBack(raw, key);
}
const builtIn = (value: Value): Fallback => ({ value, from: 'built-in' });

const FLOOR_SIZES = ['wall', 'outer_wall', 'sill', 'head', 'door_height', 'door_width', 'window_width', 'cut', 'height'];

function fallback(raw: any, cls: ObjectClass, path: readonly (string | number)[], obj: any, key: string): Fallback | null {
  const fi = path[0] === 'floors' ? Number(path[1]) : -1;
  switch (cls) {
    case 'house': return key in DEFAULTS && key !== 'furniture' ? builtIn(DEFAULTS[key as 'wall']) : null;
    case 'floor': return FLOOR_SIZES.includes(key) ? houseBack(raw, key as 'wall') : null;
    case 'wall': {
      if (key === 'thickness') return floorBack(raw, fi, thicknessKey(obj.outer));
      if (key === 'material') return builtIn(WALL_MATERIAL);
      if (key === 'facade') {
        const floor = raw.floors[fi];
        const of = 'facade' in floor ? floor.facade : houseFacade(raw, floor);
        if (!obj.outer || !of) return null;
        const name = typeof of === 'string' ? of : 'brick';
        return 'facade' in floor ? { value: name, from: 'floor', floor: fi, key } : written(raw.facade) ? { value: name, from: 'house', key } : builtIn(name);
      }
      return null;
    }
    case 'opening': {
      const kind = obj.type ?? 'window', polygon = obj.shape === 'polygon';
      const shaped = !!obj.shape && obj.shape !== 'rect';
      if (key === 'width') return polygon ? null : floorBack(raw, fi, openingWidthKey(kind));
      if (key === 'door.height') return kind === 'door' ? floorBack(raw, fi, 'door_height') : null;
      // a door's hole runs from the floor to its own head, else the floor's; an open passage's to the ceiling unless it has a shape
      if (polygon || (kind === 'open' && !shaped)) return null;
      if (key === 'sill') return kind === 'door' ? null : floorBack(raw, fi, 'sill');
      if (key === 'head') return floorBack(raw, fi, 'head');
      return null;
    }
    case 'room': return key === 'floor' ? builtIn(ROOM_FLOOR) : key === 'ceiling' ? builtIn(ROOM_CEILING) : null;
    case 'item': {
      const type = String(obj.type || 'box'), style = raw.defaults?.furniture;
      if (type === 'import' || obj.rect || !drawnFromModel(obj, style)) return null;   // a built-in shape has sizes of its own
      const model = typeof obj.model === 'string' ? obj.model : '';
      const house = model.startsWith(HOUSE_MODEL) ? raw.models?.[model.slice(HOUSE_MODEL.length)] : undefined;
      const lib = model.startsWith('lib:') ? (modelIndex.models as { model: string; size: number[] }[]).find((m) => m.model === model) : undefined;
      if (key === 'size') {
        if (model.startsWith(HOUSE_MODEL)) return Array.isArray(house?.size) ? { value: house.size.map(Number), from: 'model' } : null;
        if (model.startsWith('lib:') && !lib) return null;
        const d = defaultSize(type, { model: obj.model, r: obj.r }, lib?.size);
        return d.from === 'built-in' ? null : { value: d.size, from: d.from };
      }
      if (key === 'material') {
        if (house || lib) return { value: null, from: 'model' };
        const e = LIB[type], value = e?.[3][e[2]];
        return value ? { value, from: 'catalogue' } : null;
      }
      return null;
    }
    case 'lamp': {
      const kind = String(obj.kind ?? 'ceiling'), floor = raw.floors[fi];
      if (key === 'z') {
        const z = obj.mesh === false ? null : lampZ(kind, Number(floorDefaults(raw, floor).height), rawGrade(raw) - Number(floor.z ?? 0));
        return z === null ? null : builtIn(Math.round(z * 1000) / 1000);
      }
      if (key === 'lumens') return kind !== 'strip' && written(obj.watts) ? { value: Math.round(lumensFromWatts(Number(obj.watts))), from: 'watts' } : null;
      if (key === 'kelvin') return obj.color ? null : builtIn('warm');
      if (key === 'beam') return kind === 'strip' || obj.profile !== undefined ? null : builtIn(kind === 'spots' ? SPOTS_BEAM : 'all round');
      return null;
    }
    case 'roof': {
      const type = (obj.type ?? ROOF_DEFAULTS.type) as keyof typeof ROOF_DEFAULTS.pitch;
      if (key === 'overhang') return builtIn(ROOF_DEFAULTS.overhang);
      if (key === 'pitch') return type === 'flat' || written(obj.continues) ? null : builtIn(ROOF_DEFAULTS.pitch[type] ?? null);
      return null;
    }
  }
}

/** The object of the raw house a path names; the house's defaults may be absent. */
function objectAt(raw: any, cls: ObjectClass, path: readonly (string | number)[]): any {
  if (cls === 'house') return isObj(raw?.defaults) ? raw.defaults : {};
  if (cls === 'roof') return rawRoofs(raw)[Number(path[path.length - 1])];
  return path.reduce((v: any, k) => v?.[k], raw);
}

/** What the object writes for `key` ("door.height": nested); undefined when nothing. */
export function writtenValue(obj: any, key: string): Value | undefined {
  if (key === 'overhang' && isObj(obj?.overhang)) return obj.overhang.eaves;   // {eaves, gables}
  const v = key.split('.').reduce((o: any, k) => (isObj(o) ? o[k] : undefined), obj);
  return written(v) ? (v as Value) : undefined;
}

/** The property `key` of the object at `path`; null when it has nothing to fall back to. */
export function inherited(raw: any, path: readonly (string | number)[], key: string): Inherited | null {
  const cls = objectClass(path);
  if (!cls || !isObj(raw)) return null;
  let obj = objectAt(raw, cls, path);
  if (cls === 'wall' && Array.isArray(obj)) obj = {};                             // a wall as [x0, y0, x1, y1]
  if (!isObj(obj)) return null;
  if (cls === 'item' && typeof obj.component === 'string') {     // a thing that uses a component (#547)
    const { defs } = resolveComponents(raw.components);
    const r = applyComponent(obj, defs, 'item');
    const def = defs[obj.component];
    if ('item' in r && def) {
      const top = key.split('.')[0];
      if (top !== 'type' && Object.hasOwn(def, top)) {
        const value = writtenValue(r.item, key), from = writtenValue(def, key);
        if (from !== undefined) {
          const back: Fallback = { value: from, from: 'component', key: obj.component };
          const here = writtenValue(obj, key);
          return here !== undefined ? { set: true, value: value ?? here, from: 'here', back } : { set: false, value: from, from: 'component', fromRef: { key: obj.component }, back };
        }
      }
      obj = r.item;                                              // what is left falls back as for the merged thing
    }
  }
  const back = fallback(raw, cls, path, obj, key);
  if (!back) return null;
  const here = writtenValue(obj, key);
  if (here !== undefined) return { set: true, value: here, from: 'here', back };
  const fromRef = back.floor === undefined && back.key === undefined ? undefined : { ...(back.floor === undefined ? {} : { floor: back.floor }), ...(back.key ? { key: back.key } : {}) };
  return { set: false, value: back.value, from: back.from, ...(fromRef ? { fromRef } : {}), back };
}

/** Several objects' values of one property, as one field shows them. */
export interface Summary {
  /** none, all or only some of them write it */
  set: 'none' | 'all' | 'some';
  /** they do not all come to the same value */
  mixed: boolean;
  value: Value;
  /** the one source of those not written here; null: several (or all are written here) */
  from: Fallback | null;
  /** the one thing a reset goes back to, over those written here; null: it differs between them */
  back: Fallback | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const one = (list: Fallback[]): Fallback | null => (list.length && list.every((x) => same([x.value, x.from, x.floor], [list[0].value, list[0].from, list[0].floor])) ? list[0] : null);

export function summarize(list: readonly Inherited[]): Summary {
  const set = list.filter((i) => i.set);
  return {
    set: !set.length ? 'none' : set.length === list.length ? 'all' : 'some',
    mixed: list.some((i) => !same(i.value, list[0].value)),
    value: list[0].value,
    from: one(list.filter((i) => !i.set).map((i) => i.back)),
    back: one(set.map((i) => i.back)),
  };
}
