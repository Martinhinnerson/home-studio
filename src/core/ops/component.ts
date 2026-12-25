// The house's reusable definitions as ops (#222): components (`components:`, used by furniture, garden things and
// site features with `component: <id>`) and the house's own door and window styles (`opening_styles:`, used by
// openings with `style: <id>`). For both: add, set (null removes a key), rename (every use and every `like:` follows)
// and delete (refused while something uses it, unless `detach: true` — for a component: each thing keeps the
// component's keys as its own; for a style: each opening falls back to the style it was `like`, or loses its style).
// component.use points things at a component (or with `component: null` detaches them, keeping their look).
// Each op checks the whole set of definitions after the change and throws OpError with the field.
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { COMPONENT_ID, COMPONENT_LOCAL_KEYS, componentHolders, componentUses, merge, resolveComponents } from '../components.ts';
import { lookupStyle, OPENING_STYLES, resolveStyles, styleProblem } from '../../geom/opening-styles.ts';
import { parseOpeningRef } from '../edit-ops.ts';
import { uidKey, uids } from '../normalize.ts';

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const pathText = (p: (string | number)[]) => p.map((x, i) => (typeof x === 'number' ? `[${x}]` : i ? `.${x}` : x)).join('');
const listed = (ps: (string | number)[][]) => ps.slice(0, 3).map(pathText).join(', ') + (ps.length > 3 ? ', …' : '');

/** The two kinds of definition: where they live, what names one, and how a whole set is checked. */
interface Library {
  key: 'components' | 'opening_styles';
  noun: string;
  idRule: RegExp;
  idText: string;
  uses(raw: any, id: string): (string | number)[][];   // paths of the holders of the reference
  ref: 'component' | 'style';
  problems(defs: unknown): string[];
}
const COMPONENTS: Library = {
  key: 'components', noun: 'component', idRule: COMPONENT_ID, idText: 'lowercase letters, digits, _ and - (e.g. white_kitchen)',
  uses: componentUses, ref: 'component', problems: (d) => resolveComponents(d).problems,
};
const STYLES: Library = {
  key: 'opening_styles', noun: 'opening style', idRule: /^[a-z0-9][a-z0-9_-]*$/, idText: 'lowercase letters, digits, _ and - (e.g. front-door)',
  uses: styleUses, ref: 'style', problems: (d) => resolveStyles(d).problems,
};

/** Every opening of the house with a style, as [path of the opening, the opening]. */
function styledOpenings(raw: any): [(string | number)[], Obj][] {
  const out: [(string | number)[], Obj][] = [];
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((fl: any, f: number) => {
    (isObj(fl) && Array.isArray(fl.walls) ? fl.walls : []).forEach((w: any, wi: number) => {
      (isObj(w) && Array.isArray(w.openings) ? w.openings : []).forEach((o: any, j: number) => { if (isObj(o) && o.style != null) out.push([['floors', f, 'walls', wi, 'openings', j], o]); });
    });
  });
  return out;
}

/** The openings whose `style:` is `id`, or whose own style (#222, `style: {like: id, ...}`) starts from it, as paths of the openings. */
export function styleUses(raw: any, id: string): (string | number)[][] {
  return styledOpenings(raw).filter(([, o]) => o.style === id || (isObj(o.style) && o.style.like === id)).map(([p]) => p);
}

/** The keys an opening's own style changes over the style it is like (#222), [] for a plain `style: <id>`. */
export const styleOverrides = (style: unknown): string[] => (isObj(style) ? Object.keys(style).filter((k) => k !== 'like') : []);

const defsOf = (doc: HouseDocument, lib: Library): Obj => (isObj(doc.raw()[lib.key]) ? doc.raw()[lib.key] : {});

function own(doc: HouseDocument, lib: Library, id: unknown): string {
  if (typeof id !== 'string' || !id) throw new OpError(`id is the ${lib.noun}'s id`, 'id');
  if (!Object.hasOwn(defsOf(doc, lib), id)) {
    const have = Object.keys(defsOf(doc, lib));
    throw new OpError(`no ${lib.noun} '${id}' in this house${have.length ? ` (it has ${have.join(', ')})` : ''}`, 'id');
  }
  return id;
}

/** Refuses a set of definitions that does not resolve; the first problem's key is the field. */
function check(lib: Library, defs: Obj, id: string) {
  const problems = lib.problems(defs);
  if (!problems.length) return;
  const mine = problems.find((p) => p.startsWith(`${lib.key}.${id}`)) ?? problems[0];
  const field = /^[^.]+\.[^.:]+\.([^.:]+)/.exec(mine)?.[1] ?? 'id';
  throw new OpError(mine, field);
}

/** The keys an add or set gives: an opening style's fields as they are; a component's `type` and `like` and its `keys`
 *  mapping (any thing keys, so they travel in one field). */
function fieldsOf(lib: Library, c: Obj): Obj {
  const { op: _o, id: _i, to: _t, detach: _d, as: _a, items: _it, keys, ...fields } = c;
  if (lib !== COMPONENTS) return fields;
  if (keys !== undefined && !isObj(keys)) throw new OpError('keys is a mapping of the keys things share ({material: white, handle: bar})', 'keys');
  for (const k of Object.keys(keys ?? {})) if (k === 'type' || k === 'like') throw new OpError(`give ${k} beside keys, not in it`, 'keys');
  return { ...fields, ...(keys ?? {}) };
}

function add(doc: HouseDocument, lib: Library, id: unknown, fields: Obj) {
  if (typeof id !== 'string' || !lib.idRule.test(id)) throw new OpError(`id is ${lib.idText}`, 'id');
  const defs = defsOf(doc, lib);
  if (Object.hasOwn(defs, id)) throw new OpError(`${lib.noun} '${id}' exists already; use ${lib.key === 'components' ? 'component' : 'opening_style'}.set`, 'id');
  if (lib === STYLES && OPENING_STYLES[id] && fields.like === undefined && fields.kind === undefined) fields = { like: id, ...fields };
  const entry = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== null));
  check(lib, { ...defs, [id]: entry }, id);
  if (isObj(doc.raw()[lib.key])) doc.set([lib.key, id], entry); else doc.set([lib.key], { [id]: entry });
  return { id, fields: entry };
}

function set(doc: HouseDocument, lib: Library, id: unknown, fields: Obj) {
  const key = own(doc, lib, id);
  if (!Object.keys(fields).length) throw new OpError(`give a key to change (null removes one)`, lib.noun);
  const defs = defsOf(doc, lib);
  const next = structuredClone(defs[key]);
  for (const [k, v] of Object.entries(fields)) { if (v === null) delete next[k]; else if (v !== undefined) next[k] = v; }
  check(lib, { ...defs, [key]: next }, key);
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    if (v === null) { if (defs[key][k] !== undefined) doc.remove([lib.key, key, k]); }
    else if (JSON.stringify(v) !== JSON.stringify(defs[key][k])) doc.set([lib.key, key, k], v);
  }
  return { id: key, fields, uses: lib.uses(doc.raw(), key).length };
}

function rename(doc: HouseDocument, lib: Library, id: unknown, to: unknown) {
  const key = own(doc, lib, id);
  if (typeof to !== 'string' || !lib.idRule.test(to)) throw new OpError(`to is the new id: ${lib.idText}`, 'to');
  if (to === key) throw new OpError(`'${key}' is its id already`, 'to');
  if (Object.hasOwn(defsOf(doc, lib), to)) throw new OpError(`${lib.noun} '${to}' exists already`, 'to');
  const uses = lib.uses(doc.raw(), key);
  const likes = Object.entries(defsOf(doc, lib)).filter(([, e]) => isObj(e) && e.like === key).map(([k]) => k);
  doc.set([lib.key, to], structuredClone(defsOf(doc, lib)[key]));
  doc.remove([lib.key, key]);
  for (const p of uses) {   // an opening's own style starts from it: its like follows (#222)
    if (lib === STYLES && isObj(doc.get([...p, 'style']))) doc.set([...p, 'style', 'like'], to); else doc.set([...p, lib.ref], to);
  }
  for (const k of likes) doc.set([lib.key, k, 'like'], to);
  return { id: to, from: key, uses: uses.length, likes };
}

function del(doc: HouseDocument, lib: Library, id: unknown, detach: unknown) {
  const key = own(doc, lib, id);
  if (detach !== undefined && detach !== null && typeof detach !== 'boolean') throw new OpError('detach is true or false', 'detach');
  const defs = defsOf(doc, lib);
  const uses = lib.uses(doc.raw(), key);
  const likes = Object.entries(defs).filter(([, e]) => isObj(e) && e.like === key).map(([k]) => k);
  if ((uses.length || likes.length) && !detach) {
    const what = [...uses.map(pathText), ...likes.map((k) => `${lib.key}.${k}.like`)];
    throw new OpError(`${lib.noun} '${key}' is used in ${what.length} place${what.length === 1 ? '' : 's'} (${what.slice(0, 3).join(', ')}${what.length > 3 ? ', …' : ''}); give detach: true to keep their look without it`, 'detach');
  }
  const entry = defs[key] as Obj;
  if (lib === COMPONENTS) {
    const { defs: resolved } = resolveComponents(defs);
    const { type: _t, ...keys } = resolved[key] ?? {};
    for (const p of uses) detachThing(doc, p, keys);
    for (const k of likes) {        // a definition `like` this one takes its keys as its own
      const { like: _l, ...rest } = defs[k];
      const { like: up } = entry;
      doc.set([lib.key, k], { ...(up !== undefined ? { like: up } : {}), ...merge(stripLike(entry), rest) });
    }
  } else {
    // an opening that used it keeps the style it was like (a built-in or another of the house's), else none
    const base = typeof entry.like === 'string' ? entry.like : null;
    for (const p of uses) {
      const mine = doc.get([...p, 'style']);
      if (isObj(mine)) {   // an opening's own style (#222): it takes the deleted style's fields under its own keys
        const { like: _l, ...over } = mine;
        doc.set([...p, 'style'], { ...(base ? { like: base } : { kind: entry.kind }), ...stripLike(entry), ...over });
      } else if (base) doc.set([...p, 'style'], base); else doc.remove([...p, 'style']);
    }
    for (const k of likes) {
      const { like: _l, kind: _k, ...rest } = defs[k];
      doc.set([lib.key, k], { ...(base ? { like: base } : { kind: entry.kind }), ...stripLike(entry), ...rest });
    }
  }
  doc.remove([lib.key, key]);
  if (!Object.keys(defsOf(doc, lib)).length) doc.remove([lib.key]);
  return { id: key, detached: uses.length, likes };
}
const stripLike = (e: Obj) => { const { like: _l, ...rest } = e; return rest; };

/** A thing at `path` stops using its component and keeps `keys` (the component's resolved keys) under its own. */
function detachThing(doc: HouseDocument, path: Path, keys: Obj) {
  const item = doc.get(path) as Obj;
  for (const [k, v] of Object.entries(keys)) {
    if (k === 'size' && Array.isArray(item.size)) { const m = merge({ size: v }, { size: item.size }).size; if (JSON.stringify(m) !== JSON.stringify(item.size)) doc.set([...path, 'size'], m); continue; }
    if (item[k] === undefined) doc.set([...path, k], v);
    else if (isObj(v) && isObj(item[k])) doc.set([...path, k], merge(v, item[k]));
  }
  doc.remove([...path, 'component']);
}

/** component.use: things (by uid, furniture, garden things and site features) follow component `id`; with id null
 *  they stop following theirs and keep its keys as their own. The things' own keys stay: they are its overrides,
 *  unless `reset: true`, which drops each of their keys the component sets (so the component's value shows). */
function use(doc: HouseDocument, id: unknown, items: unknown, reset: unknown) {
  if (!Array.isArray(items) || !items.length || !items.every((x) => typeof x === 'string' && x)) throw new OpError('items is a list of thing ids (uids)', 'items');
  if (reset !== undefined && reset !== null && typeof reset !== 'boolean' && !(Array.isArray(reset) && reset.every((k) => typeof k === 'string' && k)))
    throw new OpError('reset is true, false or a list of keys to give back to the component', 'reset');
  const holders = new Map(componentHolders(doc.raw()).map((h) => [pathText(h.path), h]));
  const paths: Path[] = [];
  for (const uid of items as string[]) {
    const hit = doc.findItem(uid);
    if (!hit || !holders.has(pathText(hit.path))) throw new OpError(hit ? `'${uid}' is not furniture, a garden thing or a site feature` : `unknown item '${uid}'. Inspect the current revision for IDs`, 'items');
    paths.push(hit.path);
  }
  const defs = defsOf(doc, COMPONENTS);
  const { defs: resolved } = resolveComponents(defs);
  if (id === null) {
    for (const p of paths) {
      const item = doc.get(p) as Obj;
      if (typeof item.component !== 'string') continue;
      const { type: _t, ...keys } = resolved[item.component] ?? {};
      detachThing(doc, p, keys);
    }
    return { component: null, items };
  }
  const key = own(doc, COMPONENTS, id);
  const def = resolved[key];
  if (!def) throw new OpError(`component '${key}' is not valid: ${resolveComponents(defs).problems.join('; ')}`, 'id');
  const out: Obj[] = [];
  for (const [n, p] of paths.entries()) {
    const item = doc.get(p) as Obj;
    if (def.type !== undefined && item.type !== def.type) throw new OpError(`'${items[n]}' is a ${item.type ?? 'box'}; component '${key}' is for a ${def.type}`, 'items');
    if (item.component !== key) doc.set([...p, 'component'], key);
    const overrides = Object.keys(item).filter((k) => k !== 'type' && k !== 'component' && !(COMPONENT_LOCAL_KEYS as readonly string[]).includes(k) && Object.hasOwn(def, k));
    // reset: true gives every override but size back; a list of keys gives exactly those back (size too: the thing
    // then takes the component's whole size)
    const back = reset === true ? overrides.filter((k) => k !== 'size') : Array.isArray(reset) ? overrides.filter((k) => reset.includes(k)) : [];
    for (const k of back) doc.remove([...p, k]);
    out.push({ id: items[n], overrides: overrides.filter((k) => !back.includes(k)) });
  }
  return { component: key, items: out };
}

/** opening_style.use (#222): openings follow style `id` (the house's or a built-in). An opening with a style of its own
 *  keeps its keys as overrides (`style: {like: id, ...keys}`, listed in the result) unless `reset: true` makes it plain
 *  `style: id`. id null: each opening's style becomes one of its own with the fields it had, so it keeps its look. */
function styleUse(doc: HouseDocument, id: unknown, openings: unknown, reset: unknown) {
  if (!Array.isArray(openings) || !openings.length || !openings.every((x) => typeof x === 'string' && x)) throw new OpError('openings is a list of openings ("ground.walls[0].openings[1]" or their ids)', 'openings');
  if (reset !== undefined && reset !== null && typeof reset !== 'boolean') throw new OpError('reset is true or false', 'reset');
  const raw = doc.raw() as Obj;
  const local = resolveStyles(raw.opening_styles).styles;
  const targets = (openings as string[]).map((ref) => {
    const t = parseOpeningRef(raw, ref, 'openings');
    return { ref, path: ['floors', t.fi, 'walls', t.wi, 'openings', t.j] as Path, o: raw.floors[t.fi].walls[t.wi].openings[t.j] as Obj };
  });
  const out: Obj[] = [];
  if (id === null) {
    for (const { ref, path, o } of targets) {
      if (o.style == null) { out.push({ opening: ref, style: null }); continue; }
      if (isObj(o.style)) { out.push({ opening: ref, style: o.style }); continue; }
      const st = lookupStyle(String(o.style), local);
      if (!st) throw new OpError(`${ref}: its style "${o.style}" is unknown`, 'openings');
      const { label: _l, ...fields } = structuredClone(st) as Obj;
      doc.set([...path, 'style'], fields);
      out.push({ opening: ref, style: fields });
    }
    return { style: null, openings: out };
  }
  if (typeof id !== 'string' || !lookupStyle(id, local)) throw new OpError(`no door or window style '${String(id)}' (the house's: ${Object.keys(local).join(', ') || 'none'}; built-in: ${Object.keys(OPENING_STYLES).join(', ')})`, 'id');
  for (const { ref, path, o } of targets) {
    const kind = o.type ?? 'window';
    const over = isObj(o.style) ? Object.fromEntries(Object.entries(o.style).filter(([k]) => k !== 'like' && k !== 'kind')) : {};
    const next = reset === true || !Object.keys(over).length ? id : { like: id, ...over };
    const why = styleProblem(next, kind, !!o.shape && o.shape !== 'rect', local);
    if (why) throw new OpError(`${ref}: ${why}`, 'openings');
    if (JSON.stringify(o.style) !== JSON.stringify(next)) doc.set([...path, 'style'], next);
    out.push({ opening: ref, overrides: typeof next === 'string' ? [] : Object.keys(over) });
  }
  return { style: id, openings: out };
}

export const COMPONENT_COMMANDS: { op: string; fields: string[]; summary: string; example: string }[] = [
  { op: 'component.add', fields: ['id', 'type', 'like', 'keys'], summary: 'add a reusable component (components:): keys, the keys things share (any furniture or feature keys: material, worktop, handle, units, plinth, counter, model, size, z, style, height ...), optionally type (only things of that type use it) and like (another component to start from). Not placement, name, id or HA bindings: those stay on each thing. Things use it with component: <id> (item.add/item.set component, or component.use); their own keys override it', example: '{"op":"component.add","id":"white_kitchen","type":"kitchen","keys":{"material":"white","worktop":"oak","handle":"bar","plinth":0.12}}' },
  { op: 'component.set', fields: ['id', 'type', 'like', 'keys'], summary: 'change a component\'s type, like or keys (null removes one); every thing that uses it follows, except where it overrides that key. Returns how many things use it', example: '{"op":"component.set","id":"white_kitchen","keys":{"material":"#2f4f4f","plinth":null}}' },
  { op: 'component.rename', fields: ['id', 'to'], summary: 'rename a component; every component: and like: that names it follows', example: '{"op":"component.rename","id":"white_kitchen","to":"kitchen_fronts"}' },
  { op: 'component.delete', fields: ['id', 'detach'], summary: 'delete a component; refused while things or other components use it, unless detach: true (each keeps the component\'s keys as its own, so nothing changes in the build)', example: '{"op":"component.delete","id":"white_kitchen","detach":true}' },
  { op: 'component.use', fields: ['id', 'items', 'reset'], summary: 'make things (uids of furniture, garden things or site features) follow component id; their own keys stay as overrides (listed in the result) unless reset: true drops the ones the component sets (except size), or reset: [keys] drops just those. id null: they stop following their component and keep its keys', example: '{"op":"component.use","id":"white_kitchen","items":["ground:kitchen:kitchen_run"],"reset":true}' },
  { op: 'opening_style.add', fields: ['id', 'like', 'kind', 'label', 'stile', 'rail', 'bottom', 'bands', 'handle', 'strip', 'transom', 'overhead', 'frame', 'depth', 'cols', 'rows', 'mullion', 'sash', 'frame_material', 'casing', 'sill_board', 'threshold'], summary: 'add one of the house\'s own door or window styles (opening_styles:): like (a built-in or house style) or kind door|window, then its fields (door: stile, rail, bottom, bands, handle, strip, transom, overhead, frame/depth (the lining), threshold {height, depth, material}; window: frame, depth, cols, rows, mullion, sash, transom, sill_board {depth, overhang, material} or false; both: frame_material, casing {width, inside, outside, material} or false); openings use it with style: <id>', example: '{"op":"opening_style.add","id":"front","like":"glass-strip","handle":false}' },
  { op: 'opening_style.set', fields: ['id', 'like', 'kind', 'label', 'stile', 'rail', 'bottom', 'bands', 'handle', 'strip', 'transom', 'overhead', 'frame', 'depth', 'cols', 'rows', 'mullion', 'sash', 'frame_material', 'casing', 'sill_board', 'threshold'], summary: 'change fields of a house door or window style (null removes one); every opening with that style follows', example: '{"op":"opening_style.set","id":"front","bottom":0.25}' },
  { op: 'opening_style.use', fields: ['id', 'openings', 'reset'], summary: 'make openings (refs or ids) follow door or window style id (the house\'s or a built-in); an opening with a style of its own ({like, ...keys}) keeps its keys as overrides, listed in the result, unless reset: true. id null: each opening keeps its look as a style of its own', example: '{"op":"opening_style.use","id":"front","openings":["ground.walls[0].openings[1]"]}' },
  { op: 'opening_style.rename', fields: ['id', 'to'], summary: 'rename a house door or window style; every opening\'s style: and every like: follows', example: '{"op":"opening_style.rename","id":"front","to":"entrance"}' },
  { op: 'opening_style.delete', fields: ['id', 'detach'], summary: 'delete a house door or window style; refused while openings or styles use it, unless detach: true (openings take the style it was like, or none; styles like it take its fields)', example: '{"op":"opening_style.delete","id":"front","detach":true}' },
];

export type ComponentCommand = { op: string; id?: unknown; to?: unknown; detach?: unknown; items?: unknown; openings?: unknown; reset?: unknown; [k: string]: unknown };

/** One component or opening-style command. */
export function componentCommand(doc: HouseDocument, c: ComponentCommand): Record<string, unknown> {
  const lib = c.op.startsWith('component.') ? COMPONENTS : STYLES;
  const verb = c.op.slice(c.op.indexOf('.') + 1);
  switch (verb) {
    case 'add': return { op: c.op, ...add(doc, lib, c.id, fieldsOf(lib, c)) };
    case 'set': return { op: c.op, ...set(doc, lib, c.id, fieldsOf(lib, c)) };
    case 'rename': return { op: c.op, ...rename(doc, lib, c.id, c.to) };
    case 'delete': return { op: c.op, ...del(doc, lib, c.id, c.detach) };
    case 'use': return lib === COMPONENTS ? { op: c.op, ...use(doc, c.id, c.items, c.reset) } : { op: c.op, ...styleUse(doc, c.id, c.openings, c.reset) };
  }
  throw new OpError(`unknown op ${c.op}`, 'op');
}

/** Why `component` can't go on a thing of `type` in this house, or null (item.add / item.set). */
export function componentProblem(raw: any, component: unknown, type: unknown): string | null {
  if (typeof component !== 'string' || !component) return 'component is the id of one of the house\'s components (null removes it)';
  const { defs } = resolveComponents(raw?.components);
  const def = defs[component];
  if (!def) return `no component '${component}' in this house${Object.keys(defs).length ? ` (it has ${Object.keys(defs).join(', ')})` : ' (component.add makes one)'}`;
  if (def.type !== undefined && def.type !== (type ?? 'box')) return `component '${component}' is for a ${def.type}, not a ${type ?? 'box'}`;
  return null;
}

/** One thing or opening that uses a component or style, with the keys it overrides. */
export interface DefinitionUse { ref: string; name?: string; type?: string; path: string; overrides: string[] }
/** What uses a component or a door/window style (#222, `query uses <id>`): the things or openings (each with the ref the
 *  ops take and the keys it overrides) and the definitions `like` it. A built-in style is found too (only openings use it);
 *  null when nothing of that id exists. */
export function definitionUses(raw: any, id: string): { id: string; kind: 'component' | 'opening_style' | 'built-in style'; uses: DefinitionUse[]; likes: string[] } | null {
  const comps = isObj(raw?.components) ? raw.components : {}, styles = isObj(raw?.opening_styles) ? raw.opening_styles : {};
  const likes = (defs: Obj) => Object.entries(defs).filter(([, e]) => isObj(e) && e.like === id).map(([k]) => k);
  if (Object.hasOwn(comps, id)) {
    const ids = uids(raw), def = resolveComponents(comps).defs[id] ?? {};
    const uses = componentHolders(raw).filter((h) => h.item.component === id).map(({ path, item }) => {
      const sec = path[0] === 'site' ? 'site' : String(raw.floors[path[1] as number]?.id);
      const lst = path[0] === 'site' ? String(path[1]) : String(path[2]), i = path[path.length - 1] as number;
      const overrides = Object.keys(item).filter((k) => k !== 'type' && k !== 'component' && !(COMPONENT_LOCAL_KEYS as readonly string[]).includes(k) && Object.hasOwn(def, k));
      return { ref: ids.get(uidKey(sec, lst, i)) ?? pathText(path), ...(item.name ? { name: String(item.name) } : {}), type: String(item.type ?? 'box'), path: `${sec}.${lst}[${i}]`, overrides };
    });
    return { id, kind: 'component', uses, likes: likes(comps) };
  }
  if (!Object.hasOwn(styles, id) && !OPENING_STYLES[id]) return null;
  const uses = styledOpenings(raw).filter(([, o]) => o.style === id || (isObj(o.style) && o.style.like === id)).map(([p, o]) => {
    const ref = `${raw.floors[p[1] as number]?.id}.walls[${p[3]}].openings[${p[5]}]`;
    const name = isObj(o.door) && o.door.name ? String(o.door.name) : o.name ? String(o.name) : undefined;
    return { ref: typeof o.id === 'string' ? o.id : ref, ...(name ? { name } : {}), type: String(o.type ?? 'window'), path: ref, overrides: styleOverrides(o.style) };
  });
  return { id, kind: Object.hasOwn(styles, id) ? 'opening_style' : 'built-in style', uses, likes: likes(styles) };
}
