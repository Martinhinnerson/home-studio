// #855 · Look-only alternatives: a style kept as what it changes and nothing else (`look:` in the alternative's file).
// Each change names its thing by the stable key the merge uses (alternatives.ts `elements`: ground/walls/w-1), and holds
// only colours, materials, the kind of a piece of furniture, and pieces that are added or left out. Walls, places,
// measurements, confirmed values and Home Assistant bindings are never in it and never written by it, also when a file
// written by hand says so. The house may change as it likes meanwhile: the look is put on the house as it is, and what
// has nothing to go on any more is named (`left`), never forced. Pure: texts in, texts out.
import { parse } from 'yaml';
import { elements, type Alternative, type Element, type LookChange } from './alternatives.ts';
import { certaintyCheck } from './certainty.ts';
import { HouseDocument, type Path } from './document.ts';
import { LISTS, normalize, uidKey, uids } from './normalize.ts';
import { ITEM_REPLACE_FIELDS } from './ops/item-replace.ts';
import { revisionOf } from './sha256.ts';

type Obj = Record<string, any>;
/** Why a change could not be put on the house: the thing is gone, it is another piece now, it would change a confirmed
 *  measurement, it is linked to Home Assistant, the house has another definition of that name, there is nothing to
 *  colour there now, or it is not a change a look may make (or the house would not load with it). */
export type LeftWhy = 'gone' | 'other' | 'confirmed' | 'bound' | 'taken' | 'nothing' | 'not-look';
export interface LookLeft { id: string; name: string; why: LeftWhy }
const WHY: Record<LeftWhy, string> = {
  gone: 'it is not in the house any more', other: 'it is another piece now', confirmed: 'it would change a confirmed measurement', bound: 'it is linked to Home Assistant',
  taken: 'the house has another one with that id', nothing: 'there is nothing there to colour', 'not-look': 'it is not something a look may change',
};
/** As the command line says it. */
export const leftText = (l: LookLeft): string => `NOT APPLIED ${l.id}${l.name && !l.id.endsWith(l.name) ? ` (${l.name})` : ''}: ${WHY[l.why]}`;

// ---- what a look is ----------------------------------------------------------------------------------------------

const PIECES = [...LISTS, 'outdoor'] as const;
const DEFS = ['materials', 'components', 'opening_styles', 'models'] as const;
/** A piece's own shape and colours: the ones another piece brings (item.replace), without its Home Assistant link. */
const PIECE = new Set<string>([...ITEM_REPLACE_FIELDS, 'component', 'parts', 'stretch', 'lamp', 'dark', 'glass'].filter((k) => k !== 'name' && k !== 'sensor_doors'));
/** Of those, what is a measurement, and what makes it another piece: the first only goes with the second. */
const SIZES = ['size', 'r', 'h', 'stretch', 'units'], WHICH = ['type', 'model', 'component', 'parts'];
const ROOF = ['material', 'gables', 'gutters', 'fascia', 'barge', 'ridge_cap', 'chimney.material', 'posts.material'];
/** The keys that are look, per list of the house file. */
const KEYS: Record<string, readonly string[]> = {
  walls: ['material', 'facade', 'plinth', 'finish.*'],
  openings: ['style', 'frame', 'door.material', 'door.glass', 'covering.type', 'covering.side', 'covering.material'],
  rooms: ['floor', 'ceiling'],
  floor: ['facade'],
  roofs: ROOF,
  balconies: ['material', 'railing.material', 'railing.style'],
  blocks: ['material'], chimneys: ['material'], voids: ['guard.material'],
  stairs: ['component', 'material', 'railing_material', 'under_material', 'well_rail_material'],
  lamps: ['kind', 'color', 'kelvin', 'component', 'profile', 'mesh'],
  features: ['material', 'pattern', 'style', 'fill', 'colors', 'density', 'centre', 'sides', 'rim', 'kerbs.material', 'railing.material', 'railing.style'],
  ramps: ['material', 'walls.material'],
  site: ['ground'],
};
const COMPONENT = [...PIECE].filter((k) => !SIZES.includes(k));

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const canon = (v: unknown): string => JSON.stringify(v ?? null, (_k, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);
const isPiece = (list: string) => (PIECES as readonly string[]).includes(list);
const LIGHT = /^light\./, ENTITY = /^(light|switch|sensor|binary_sensor|media_player|climate|cover|valve|lock|fan|camera|device_tracker|person|input_boolean|input_number|input_select|vacuum|lawn_mower|water_heater|alarm_control_panel|button|number|select|automation|script|scene)\.[a-z0-9_]+$/;
/** Whether anything in it is linked to Home Assistant. */
const bound = (v: unknown, key = ''): boolean => (['installs', 'ha', 'sensor_doors'].includes(key) || (typeof v === 'string' && key !== 'name' && key !== 'model' && ENTITY.test(v))
  || (Array.isArray(v) ? v.some((x) => bound(x)) : isObj(v) && Object.entries(v).some(([k, x]) => bound(x, k))));
const whichPiece = (o: Obj): string => [o.type, o.model, o.component].filter((x) => typeof x === 'string').join(' ');
const nameOf = (key: string, o: unknown): string => (isObj(o) && typeof o.name === 'string' && o.name) || (isObj(o) && typeof o.type === 'string' ? o.type : '') || key.split('/').pop()!.replace(/^name:/, '');

/** The list a change's thing is in, to say what it was. */
export const lookList = (id: string): string => DEF_KEY.exec(id)?.[1] ?? listOf(id);
/** The list a thing is in: `walls`, `openings`, `furniture`; `floor` and `site` for their own keys. */
function listOf(key: string, e?: Element): string {
  if (e?.list) return String(e.list[e.list.length - 1]);
  if (/^[^/]+\/walls\/[^/]+\/o\//.test(key)) return 'openings';
  return key === 'top/site' ? 'site' : key.endsWith('/floor') && key.split('/').length === 2 ? 'floor' : key.split('/')[1] ?? '';
}
const DEF_KEY = new RegExp(`^(${DEFS.join('|')})/(.+)$`);

/** Whether `key` of a thing in `list` is look, whole or (`finish.n`) one inside it. */
function mayKey(list: string, key: string): boolean {
  if (list === 'materials' || list === 'opening_styles' || list === 'models') return true;
  if (list === 'components') return COMPONENT.includes(key);
  if (list !== 'lamps' && isPiece(list)) return PIECE.has(key) || key === 'name';
  return (KEYS[list] ?? []).some((k) => k === key || (k.endsWith('.*') && key.startsWith(k.slice(0, -1))));
}
const insideOf = (list: string, key: string): string[] => (KEYS[list] ?? []).filter((k) => k.startsWith(`${key}.`)).map((k) => k.slice(key.length + 1));

const read = (o: unknown, dotted: string): unknown => { const [a, b] = dotted.split(/\.(.*)/s) as [string, string?]; const v = isObj(o) ? o[a] : undefined; return b === undefined ? v : isObj(v) ? v[b] : undefined; };

let named: [string, string] | null = null;
/** The house with an id written on every piece: the one it answers to already, so nothing it is bound to changes. A look
 *  is made and edited on this (two chairs alike stay two chairs when one is left out); the house file is left as it is.
 *  A wall without an id is told by the house the look was made on, as the merge tells it: an id made up here could be
 *  another than the one an edit gives the wall later. */
export function withIds(house: string): string {
  if (named?.[0] === house) return named[1];
  let out = house;
  try {
    const doc = HouseDocument.parse(house), raw = doc.raw() as any;
    for (const [key, uid] of uids(raw)) {
      const [sec, list, i] = key.split('|') as [string, string, string], path: Path = [...(sec === 'site' ? ['site'] : ['floors', raw.floors.findIndex((f: any) => String(f?.id) === sec)]), list, Number(i)];
      const o = path.reduce<any>((v, k) => v?.[k], raw);
      if (isPiece(list) && (o.id === undefined || o.id === null || o.id === '')) doc.set([...path, 'id'], uid);
    }
    out = doc.toString();
  } catch { /* kept by name and place */ }
  named = [house, out];
  return out;
}

// ---- what an edited house changed --------------------------------------------------------------------------------

/** Something a look may not hold: `what` is the key that was changed, or add, remove. */
export interface Outside { key: string; what: string; name: string }
export interface LookDiff { changes: LookChange[]; outside: Outside[] }

/** What `editedText` changes against `baseText`, as a look; `outside`: what no look keeps. */
export function lookDiff(baseText: string, editedText: string): LookDiff {
  const B = parse(baseText) ?? {};
  return diffRaw(B, elements(B), parse(editedText) ?? {});
}
/** lookDiff of houses already read; `eb`: the elements of `B`. */
function diffRaw(B: any, eb: Map<string, Element>, E: any): LookDiff {
  const ee = elements(E, B), idsNow = uids(E);
  const defs: LookChange[] = [], changes: LookChange[] = [], outside: Outside[] = [];
  const not = (key: string, what: string, o: unknown) => { outside.push({ key, what, name: nameOf(key, o) }); };

  const compare = (key: string, list: string, was: Obj, now: Obj, to: LookChange[]) => {
    const set: Record<string, unknown> = {}, unset: string[] = [], piece = isPiece(list) && list !== 'lamps';
    const put = (k: string, v: unknown) => { if (v === undefined) unset.push(k); else set[k] = v; };
    const swapped = piece && WHICH.some((k) => !same(was[k], now[k]));
    // another piece may stand where a drawn rectangle was: the same middle (item.replace)
    const middle = swapped && Array.isArray(was.rect) && Array.isArray(now.at) && now.rect === undefined && [0, 1].every((i) => Math.abs((+was.rect[i] + +was.rect[i + 2]) / 2 - +now.at[i]) < 0.002);
    for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const a = was[k], b = now[k], inside = insideOf(list, k);
      if (same(a, b) && (a === undefined) === (b === undefined)) continue;
      if ((k === 'id' || k === 'uid') && a === undefined) continue;                       // it was only given an id
      if (Array.isArray(b ?? a) && !(b ?? a).length && (a === undefined || b === undefined)) continue;      // an empty list is none
      if (middle && (k === 'at' || k === 'rect')) continue;
      if (inside.length) {
        const x = isObj(a) ? a : {}, y = isObj(b) ? b : {};
        // no railing, and one: that is more than its look
        if ((a === undefined || a === false) !== (b === undefined || b === false) && !inside.includes('*') && k !== 'covering') { not(key, k, now); continue; }
        for (const s of new Set([...Object.keys(x), ...Object.keys(y)])) {
          if (same(x[s], y[s])) continue;
          if (inside.includes('*') || inside.includes(s)) put(`${k}.${s}`, y[s]); else not(key, `${k}.${s}`, now);
        }
        continue;
      }
      if (!mayKey(list, k) || (k === 'lamp' && [a, b].some((v) => LIGHT.test(String(v))))) { not(key, k, now); continue; }
      if (piece && SIZES.includes(k) && !swapped) { not(key, k, now); continue; }
      put(k, b);
    }
    if (!Object.keys(set).length && !unset.length) return;
    const head = { id: key, name: nameOf(key, was) };
    if (!swapped) { to.push({ ...head, ...(piece ? { of: whichPiece(was) } : {}), ...(Object.keys(set).length ? { set } : {}), ...(unset.length ? { unset } : {}) }); return; }
    const whole = Object.fromEntries(Object.entries(now).filter(([k, v]) => PIECE.has(k) && !(k === 'lamp' && LIGHT.test(String(v)))));
    to.push({ ...head, piece: { ...whole, ...(set.name !== undefined ? { name: set.name } : {}) } });
  };

  for (const kind of DEFS) {
    const was: Obj = isObj(B[kind]) ? B[kind] : {}, now: Obj = isObj(E[kind]) ? E[kind] : {};
    for (const id of new Set([...Object.keys(was), ...Object.keys(now)])) {
      const key = `${kind}/${id}`;
      if (same(was[id], now[id])) continue;
      if (now[id] === undefined) not(key, 'remove', was[id]);
      else if (was[id] === undefined) defs.push({ id: key, name: nameOf(key, now[id]), add: now[id] });
      else compare(key, kind, was[id], now[id], defs);
    }
  }
  if (!same(B.facade, E.facade)) defs.push({ id: 'top/facade', name: 'facade', ...(E.facade === undefined ? { unset: ['facade'] } : { set: { facade: E.facade } }) });

  for (const [key, e] of ee) {
    const was = eb.get(key), list = listOf(key, e);
    if (key.startsWith('top/') && key !== 'top/site') {
      const top = key.slice(4);
      if (!(DEFS as readonly string[]).includes(top) && top !== 'facade' && !same(was?.value, e.value)) not(key, was ? 'change' : 'add', e.value);
      continue;
    }
    if (was) { if (isObj(was.value) && isObj(e.value)) compare(key, list, was.value, e.value, changes); else if (!same(was.value, e.value)) not(key, 'change', e.value); continue; }
    if (key === 'top/site' && isObj(e.value)) { compare(key, 'site', {}, e.value, changes); continue; }
    if (!isPiece(list) || bound(e.value)) { not(key, 'add', e.value); continue; }
    const sec = e.path[0] === 'site' ? 'site' : String(E.floors[e.path[1] as number].id);
    const uid = idsNow.get(uidKey(sec, list, e.path[e.path.length - 1] as number)), { uid: _u, confirmed: _c, guessed: _g, provenance: _p, ...item } = e.value;
    changes.push({ id: `${key.slice(0, key.lastIndexOf('/'))}/${uid ?? e.value.id}`, name: nameOf(key, item), add: { ...item, ...(uid ? { id: uid } : {}) } });
  }
  for (const [key, e] of eb) {
    if (ee.has(key)) continue;
    const list = listOf(key, e), marks = isObj(e.value) && e.value.confirmed != null;
    if (key.startsWith('top/')) { if (key === 'top/site' ? Object.keys(e.value).length : !(DEFS as readonly string[]).includes(key.slice(4)) && key !== 'top/facade') not(key, 'remove', e.value); continue; }
    if (isPiece(list) && !marks && !bound(e.value)) changes.push({ id: key, name: nameOf(key, e.value), of: whichPiece(e.value), remove: true });
    else not(key, 'remove', e.value);
  }
  return { changes: [...defs, ...changes], outside };
}

/** What a step from `before` to `after` did that the look being edited on `house` cannot keep. For the edits of one
 *  session: the house is read once, and `raw` is `after` as already read (HouseDocument.raw), so a step reads no YAML. */
export function lookStep(house: string): (before: string, after: string, raw?: unknown) => Outside[] {
  const B = parse(house) ?? {}, eb = elements(B);
  const outsideOf = (E: unknown) => diffRaw(B, eb, E ?? {}).outside;
  let last = { text: house, outside: [] as Outside[] };          // the state the last allowed step ended in
  return (before, after, raw) => {
    const now = outsideOf(raw ?? parse(after));
    if (now.length) {
      const was = new Set((last.text === before ? last.outside : outsideOf(parse(before))).map((o) => `${o.key}|${o.what}`));
      let left = now.filter((o) => !was.has(`${o.key}|${o.what}`));
      if (left.some((o) => SIZES.includes(o.what))) {
        // swapped, and swapped back to a piece like the first but of another size: a piece brings its size
        const swap = new Set(lookDiff(before, after).changes.filter((c) => c.piece).map((c) => c.id));
        left = left.filter((o) => !(SIZES.includes(o.what) && swap.has(o.key)));
      }
      if (left.length) return left;
    }
    last = { text: after, outside: now };
    return [];
  };
}
export const outsideLook = (house: string, before: string, after: string): Outside[] => lookStep(house)(before, after);

// ---- on a house --------------------------------------------------------------------------------------------------

/** Where each change's thing is in `C`, the house as it is; `B` is the house the look was made on. */
function finder(B: any, C: any): (id: string) => Element | undefined {
  const by = elements(C, B), items = new Map([...uids(C)].map(([k, u]) => [u, k]));
  let own: Map<string, Element> | null = null;
  return (id) => {
    // a piece is what it answers to, written down as its id or not
    const at = isPiece(listOf(id)) ? items.get(id.split('/').slice(2).join('/'))?.split('|') : undefined;
    if (at && at[1] === listOf(id)) {
      const path: Path = [...(at[0] === 'site' ? ['site'] : ['floors', C.floors.findIndex((f: any) => String(f?.id) === at[0])]), at[1]!, Number(at[2])];
      return { value: path.reduce<any>((o, k) => o?.[k], C), path };
    }
    const hit = by.get(id);
    if (hit) return hit;
    // on another floor, or in another wall, by now: the one thing of its kind with that id
    const label = id.split('/').pop()!, list = listOf(id);
    if (/^(#|name:)/.test(label) || list === 'floor') return undefined;
    own ??= elements(C);
    const all = [...own].filter(([k, e]) => k.split('/').pop() === label && listOf(k, e) === list);
    return all.length === 1 ? all[0]![1] : undefined;
  };
}
const setIn = (doc: HouseDocument, path: Path, dotted: string, v: unknown): boolean => {
  const [a, b] = dotted.split(/\.(.*)/s) as [string, string?];
  if (b === undefined) { doc.set([...path, a], v); return true; }
  const holder = (doc.get(path) as any)?.[a];
  if (isObj(holder)) doc.set([...path, a, b], v);
  else if (a === 'finish' || a === 'covering' || holder === true) doc.set([...path, a], { [b]: v });
  else return false;
  return true;
};
const unsetIn = (doc: HouseDocument, path: Path, dotted: string): void => {
  const [a, b] = dotted.split(/\.(.*)/s) as [string, string?], holder = (doc.get(path) as any)?.[a];
  if (b === undefined) { if (holder !== undefined) doc.remove([...path, a]); return; }
  if (!isObj(holder) || holder[b] === undefined) return;
  if (Object.keys(holder).length === 1) doc.remove([...path, a]); else doc.remove([...path, a, b]);
};

/** Puts one change on `doc`; why it was not, else null. Only keys that are look are ever written. */
function put(doc: HouseDocument, c: LookChange, find: (id: string) => Element | undefined, ids: Map<string, string>): LeftWhy | null {
  const def = DEF_KEY.exec(c.id), keys = [...Object.keys(c.set ?? {}), ...(c.unset ?? [])];
  if (def) {
    const [, kind, id] = def as unknown as [string, string, string], all = (doc.raw() as any)[kind], there = isObj(all) ? all[id] : undefined;
    if (c.add) {
      if (there !== undefined) return same(there, c.add) ? null : 'taken';
      if (bound(c.add)) return 'not-look';
      if (isObj(all)) doc.set([kind, id], c.add); else doc.set([kind], { [id]: c.add });
      return null;
    }
    if (there === undefined) return 'gone';
    if (!keys.every((k) => mayKey(kind, k))) return 'not-look';
    for (const [k, v] of Object.entries(c.set ?? {})) doc.set([kind, id, k], v);
    for (const k of c.unset ?? []) if (there[k] !== undefined) doc.remove([kind, id, k]);
    return null;
  }
  if (c.id === 'top/facade') {
    if (!keys.every((k) => k === 'facade')) return 'not-look';
    if (c.set) doc.set(['facade'], c.set.facade); else if ((doc.raw() as any).facade !== undefined) doc.remove(['facade']);
    return null;
  }
  const list = listOf(c.id);
  if (c.add) {
    if (!isPiece(list) || bound(c.add)) return 'not-look';
    const raw = doc.raw() as any, ids = uids(raw), want = String(c.add.id ?? '');
    const at = [...ids].find(([, uid]) => uid === want)?.[0];
    if (at) {      // it is in the house by now (the look was chosen), or something else took its id
      const [sec, l, i] = at.split('|') as [string, string, string], o = (sec === 'site' ? raw.site : raw.floors.find((f: any) => String(f?.id) === sec))?.[l]?.[Number(i)];
      return isObj(o) && whichPiece(o) === whichPiece(c.add) ? null : 'taken';
    }
    const head = c.id.split('/')[0]!, fi = head === '@site' ? -1 : (raw.floors ?? []).findIndex((f: any) => String(f?.id) === head.replace(/^floor:/, '').replace(/%2F/g, '/').replace(/%25/g, '%'));
    if (head !== '@site' && fi < 0) return 'gone';
    const into: Path = head === '@site' ? ['site', list] : ['floors', fi, list], have = doc.get(into);
    if (head === '@site' && !isObj(raw.site)) return 'gone';
    if (Array.isArray(have)) doc.insert(into, Infinity, c.add); else doc.set(into, [c.add]);
    return null;
  }
  const e = find(c.id);
  if (!e) return c.remove ? null : 'gone';
  const path = e.path, now = e.value as Obj;
  if (c.of !== undefined && whichPiece(now) !== c.of) return 'other';
  if (c.remove) {
    if (!isPiece(list)) return 'not-look';
    if (bound(now)) return 'bound';
    if (now.confirmed != null) return 'confirmed';
    const sec = path[0] === 'site' ? 'site' : String((doc.raw() as any).floors[path[1] as number].id);
    takeOut(doc, ids.get(uidKey(sec, list, path[path.length - 1] as number))!);
    return null;
  }
  if (c.piece) {
    if (!isPiece(list) || list === 'lamps' || !Object.keys(c.piece).every((k) => k === 'name' || PIECE.has(k)) || bound(c.piece)) return 'not-look';
    if (now.type === 'import' || !(Array.isArray(now.at) || Array.isArray(now.rect))) return 'other';
    if (now.sensor_doors !== undefined && c.piece.type !== 'closet') return 'bound';      // its doors follow sensors
    for (const k of Object.keys(now)) if (PIECE.has(k) && c.piece[k] === undefined && !(k === 'lamp' && LIGHT.test(String(now[k])))) doc.remove([...path, k]);
    for (const [k, v] of Object.entries(c.piece)) if (!same(now[k], v) && !(k === 'lamp' && LIGHT.test(String(now[k])))) doc.set([...path, k], v);
    if (Array.isArray(now.rect)) {
      doc.set([...path, 'at'], [0, 1].map((i) => Math.round((+now.rect[i] + +now.rect[i + 2]) * 500) / 1000));
      doc.remove([...path, 'rect']);
    }
    return null;
  }
  if (!keys.length || !keys.every((k) => mayKey(list, k)) || (isPiece(list) && keys.some((k) => SIZES.includes(k) || WHICH.includes(k)) && list !== 'lamps') || bound(c.set)) return 'not-look';
  if (keys.includes('lamp') && LIGHT.test(String(now.lamp))) return 'bound';
  if (Array.isArray(doc.get(path))) doc.set(path, now);                                    // a short wall: written out first
  let missed = false;
  for (const [k, v] of Object.entries(c.set ?? {})) if (!same(read(now, k), v) && !setIn(doc, path, k, v)) missed = true;
  for (const k of c.unset ?? []) unsetIn(doc, path, k);
  return missed ? 'nothing' : null;
}

/** An id made from a thing's type and name would change with them: written down first, so what points at it still does. */
function keepIds(doc: HouseDocument, before: Map<string, string>): void {
  const raw = doc.raw() as any, now = uids(raw);
  for (const [key, uid] of before) {
    if (now.get(key) === uid) continue;
    const [sec, list, i] = key.split('|') as [string, string, string];
    doc.set([...(sec === 'site' ? ['site'] : ['floors', raw.floors.findIndex((f: any) => String(f?.id) === sec)]), list, Number(i), 'id'], uid);
  }
}
/** Takes a piece out; the ones after it in its list keep what they are called. */
function takeOut(doc: HouseDocument, uid: string): void {
  const before = uids(doc.raw() as any), key = [...before].find(([, u]) => u === uid)?.[0];
  if (!key) return;
  const [sec, list, n] = key.split('|') as [string, string, string], k = Number(n);
  doc.remove([...(sec === 'site' ? ['site'] : ['floors', (doc.raw() as any).floors.findIndex((f: any) => String(f?.id) === sec)]), list, k]);
  keepIds(doc, new Map([...before].filter(([x]) => x !== key).map(([x, u]) => {
    const [s, l, i] = x.split('|') as [string, string, string];
    return [s === sec && l === list && Number(i) > k ? uidKey(s, l, Number(i) - 1) : x, u];
  })));
}

const order = (c: LookChange) => (DEF_KEY.test(c.id) ? 0 : c.add ? 2 : c.remove ? 3 : 1);
function write(current: string, C: any, find: (id: string) => Element | undefined, look: LookChange[]): { text: string; left: LookLeft[] } {
  const doc = HouseDocument.parse(current), left: LookLeft[] = [], ids = uids(C);
  let named = false;
  // places are read from the house as it was: what keeps the places comes first, a new piece last in its list, then what goes
  for (const c of [...look].sort((a, b) => order(a) - order(b))) {
    if (!named && order(c) >= 2) { keepIds(doc, ids); named = true; }
    const why = put(doc, c, find, ids);
    if (why) left.push({ id: c.id, name: c.name ?? nameOf(c.id, null), why });
  }
  if (!named) keepIds(doc, ids);
  return { text: doc.toString(), left };
}

/** The house `current` with the look on it, and what of the look could not be put there. */
export function applyLook(a: Pick<Alternative, 'base' | 'look'>, current: string): { text: string; left: LookLeft[] } {
  const look = a.look ?? [], C = parse(current) ?? {}, find = finder(parse(a.base.text) ?? {}, C);
  if (!look.length) return { text: current, left: [] };
  /** null: fine; else why the house may not be so */
  const wrong = (text: string): LeftWhy | null => {
    try { const now = parse(text); normalize(now); const r = certaintyCheck(C, now); return r.violations.length || r.deleted.some((d) => d.confirmed.length) ? 'confirmed' : null; } catch { return 'not-look'; }
  };
  const all = write(current, C, find, look);
  if (!wrong(all.text)) return all;
  // something in it may not be: one more at a time, and those are left out
  const fine: LookChange[] = [], left: LookLeft[] = [];
  let out = { text: current, left: [] as LookLeft[] };
  for (const c of [...look].sort((x, y) => order(x) - order(y))) {
    const next = write(current, C, find, [...fine, c]), why = wrong(next.text);
    if (why) left.push({ id: c.id, name: c.name ?? nameOf(c.id, null), why }); else { fine.push(c); out = next; }
  }
  return { text: out.text, left: [...left, ...out.left] };
}

// ---- made and edited ---------------------------------------------------------------------------------------------

const OUTSIDE = 'a look holds only colours, materials and furniture pieces';
export const outsideLookText = (o: Outside[]): string => `${OUTSIDE}; where things stand, measurements and Home Assistant links stay the house's. This is not in it:\n  ${o.map((x) => `${x.key}: ${x.what}`).join('\n  ')}`;

/** The look after it was edited: `shown` was the house as it is with the look on it, and became `edited`. The house as
 *  it is becomes its base. What could not be shown (`left`) stays in it, and so does what the house has the same now. */
export function editedLook(a: Alternative, house: string, edited: string, left: LookLeft[]): Alternative {
  const H = parse(house) ?? {}, find = finder(parse(a.base.text) ?? {}, H), own = new Map([...elements(H)].map(([k, e]) => [canon(e.path), k]));
  const E = parse(edited) ?? {}, now = elements(E, H), look = lookDiff(house, edited).changes, at = new Map(look.map((c) => [c.id, c]));
  const keep = (c: LookChange) => { look.push(c); at.set(c.id, c); };
  const skipped = new Set(left.map((l) => l.id));
  for (const o of a.look ?? []) {
    const def = DEF_KEY.exec(o.id), e = def || o.add || o.id === 'top/facade' ? undefined : find(o.id), id = e ? own.get(canon(e.path)) ?? o.id : o.id, next = at.get(id);
    if (skipped.has(o.id)) {
      // one that only had a place in a list cannot be told apart once the house it was made on is another
      if (!next || (o.piece && !next.piece && !next.remove)) { if (e || !/\/#\d+$/.test(id)) keep({ ...o, id }); }
      else if (o.set || o.unset) Object.assign(next, merged(o, next));
      continue;
    }
    if (def && o.add) { if (!next && E[def[1]!]?.[def[2]!] !== undefined) keep({ ...o, add: E[def[1]!][def[2]!] }); continue; }
    if (o.add) { if (!next && [...uids(E).values()].includes(String(o.add.id))) keep(o); continue; }
    if (o.remove) { if (!next && !e) keep(o); continue; }
    const value = def ? E[def[1]!]?.[def[2]!] : o.id === 'top/facade' ? E : now.get(id)?.value;
    if (value === undefined) continue;
    if (o.piece) {
      if (next?.piece) continue;
      if (Object.entries(o.piece).every(([k, v]) => same(value[k], v))) { if (next) at.delete(id), look.splice(look.indexOf(next), 1); keep({ ...o, id }); }
      continue;
    }
    if (next?.piece || next?.remove) continue;
    const still: LookChange = { ...o, id, set: Object.fromEntries(Object.entries(o.set ?? {}).filter(([k, v]) => same(read(value, k), v))), unset: (o.unset ?? []).filter((k) => read(value, k) === undefined) };
    const both = next ? merged(still, next) : trimmed(still);
    if (next) Object.assign(next, both); else if (both.set || both.unset) keep(both);
  }
  const { ops: _o, text: _t, adopted: _a, ...rest } = a;
  return { ...rest, base: { revision: revisionOf(house), text: house }, look };
}
const trimmed = (c: LookChange): LookChange => { const { set, unset, ...rest } = c; return { ...rest, ...(set && Object.keys(set).length ? { set } : {}), ...(unset?.length ? { unset } : {}) }; };
/** `old` under `now`: what `now` says of a key counts. */
function merged(old: LookChange, now: LookChange): LookChange {
  const says = new Set([...Object.keys(now.set ?? {}), ...(now.unset ?? [])]);
  return trimmed({ ...now, set: { ...Object.fromEntries(Object.entries(old.set ?? {}).filter(([k]) => !says.has(k))), ...now.set }, unset: [...new Set([...(old.unset ?? []).filter((k) => !says.has(k)), ...(now.unset ?? [])])] });
}
