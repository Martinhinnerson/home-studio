// The house's reusable definitions as ops (#222): components (`components:`, used by furniture, garden things and
// site features with `component: <id>`) and the house's own door and window styles (`opening_styles:`, used by
// openings with `style: <id>`). For both: add, set (null removes a key), rename (every use and every `like:` follows)
// and delete (refused while something uses it, unless `detach: true` — for a component: each thing keeps the
// component's keys as its own; for a style: each opening falls back to the style it was `like`, or loses its style).
// component.use points things at a component (or with `component: null` detaches them, keeping their look).
// Each op checks the whole set of definitions after the change and throws OpError with the field.
import type { HouseDocument, Path } from '../document.ts';
import { OpError } from '../edit-ops.ts';
import { COMPONENT_ID, COMPONENT_LOCAL_KEYS, componentHolders, componentUses, KIND_LOCAL_KEYS, KIND_TYPE, definitionSlot, merge, railingValue, resolveComponents, type ComponentHolder, type HolderKind, type RailingSlot } from '../components.ts';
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

/** A thing at `path` stops using its component and keeps `keys` (the component's resolved keys) under its own. A
 *  railing mapping (its path ends in `railing` or `guard`) becomes what its place takes without a component. */
function detachThing(doc: HouseDocument, path: Path, keys: Obj) {
  const slot = railingSlot(path, doc);
  if (slot) {
    const owner = path.slice(0, -1), mine = doc.get(path) as Obj;
    const v = railingValue(slot, merge(keys, mine), doc.get(owner) as Obj);
    doc.set(path, v.value);
    if (v.railing_material !== undefined) doc.set([...owner, 'railing_material'], v.railing_material);
    return;
  }
  const item = doc.get(path) as Obj;
  for (const [k, v] of Object.entries(keys)) {
    if (k === 'size' && Array.isArray(item.size)) { const m = merge({ size: v }, { size: item.size }).size; if (JSON.stringify(m) !== JSON.stringify(item.size)) doc.set([...path, 'size'], m); continue; }
    if (item[k] === undefined) doc.set([...path, k], v);
    else if (isObj(v) && isObj(item[k])) doc.set([...path, k], merge(v, item[k]));
  }
  doc.remove([...path, 'component']);
}

/** Where a railing mapping's path is (#222): a deck's (site.features), a balcony's, a stair's or a void's; else null. */
function railingSlot(path: Path, doc?: HouseDocument): RailingSlot | null {
  const last = path[path.length - 1];
  if (path[0] === 'components' && path.length === 3 && last === 'railing') return definitionSlot((doc?.get(path.slice(0, 2)) ?? {}) as Obj);
  if (path[0] === 'site' && path[1] === 'features' && last === 'railing' && path.length === 4) return 'deck';
  if (path[0] !== 'floors' || path.length !== 5) return null;
  if (path[2] === 'balconies' && last === 'railing') return 'balcony';
  if (path[2] === 'stairs' && last === 'railing') return 'stair';
  if (path[2] === 'voids' && last === 'guard') return 'void';
  return null;
}

/** A stair, balcony or void as "<floor>.stairs[k]" (also "site.features[k]"), its path; null when the text is no such ref. */
function placeRef(doc: HouseDocument, ref: string): Path | null {
  const m = /^([^.\s]+)\.(stairs|balconies|voids|features)\[(\d+)\]$/.exec(ref);
  if (!m || (m[2] === 'features') !== (m[1] === 'site')) return null;
  let p: Path;
  try { p = doc.pathOf(ref); } catch { return null; }
  return isObj(doc.get(p)) ? p : null;
}

/** The place a component.use item names (a uid, or a stair, balcony, void or site feature ref) and, for a railing
 *  component, the railing mapping's path on it (which may not be a mapping yet). */
function useTarget(doc: HouseDocument, ref: string, railing: boolean, holders: Map<string, ComponentHolder>): { path: Path; kind: HolderKind; slot?: RailingSlot } {
  const hit = doc.findItem(ref);
  const path = hit?.path ?? placeRef(doc, ref);
  if (!path) throw new OpError(`unknown item '${ref}': a uid (furniture, devices, lamps, garden things, site features) or a place like "ground.stairs[0]", "upper.balconies[0]", "upper.voids[0]". Inspect the current revision for IDs`, 'items');
  if (railing) {
    const owner = doc.get(path) as Obj;
    const slot: RailingSlot | null = path[0] === 'site' && path[1] === 'features' ? (['deck', 'terrace'].includes(owner.type) ? 'deck' : null)
      : path[2] === 'balconies' ? 'balcony' : path[2] === 'stairs' ? 'stair' : path[2] === 'voids' ? 'void' : null;
    if (!slot) throw new OpError(`'${ref}' has no railing (a railing component goes on a deck or terrace, a balcony, a stair or a void)`, 'items');
    return { path: [...path, slot === 'void' ? 'guard' : 'railing'], kind: 'railing', slot };
  }
  const h = holders.get(pathText(path));
  if (!h || h.kind === 'railing') throw new OpError(`'${ref}' is not furniture, a device, a lamp, a stair, a garden thing or a site feature`, 'items');
  return { path, kind: h.kind };
}

/** component.use: things (by uid: furniture, devices, lamps, garden things and site features; stairs by
 *  "<floor>.stairs[k]") follow component `id`; a railing component goes into the railing of a deck or terrace, a
 *  balcony, a stair or a void (by its uid or ref). With id null they stop following theirs and keep its keys as their
 *  own. The things' own keys stay: they are its overrides, unless `reset: true`, which drops each of their keys the
 *  component sets (so the component's value shows). */
function use(doc: HouseDocument, id: unknown, items: unknown, reset: unknown) {
  if (!Array.isArray(items) || !items.length || !items.every((x) => typeof x === 'string' && x)) throw new OpError('items is a list of thing ids (uids) or places ("ground.stairs[0]")', 'items');
  if (reset !== undefined && reset !== null && typeof reset !== 'boolean' && !(Array.isArray(reset) && reset.every((k) => typeof k === 'string' && k)))
    throw new OpError('reset is true, false or a list of keys to give back to the component', 'reset');
  const holders = new Map(componentHolders(doc.raw()).map((h) => [pathText(h.path), h]));
  const defs = defsOf(doc, COMPONENTS);
  const { defs: resolved } = resolveComponents(defs);
  if (id === null) {
    for (const ref of items as string[]) {
      // a thing's own component; else the component of its railing
      let t: { path: Path } | null = null;
      try { const x = useTarget(doc, ref, false, holders); if (typeof (doc.get(x.path) as Obj).component === 'string') t = x; } catch { /* a balcony or void: only its railing */ }
      if (!t) { try { t = useTarget(doc, ref, true, holders); } catch (e) { if (!(e instanceof OpError)) throw e; } }
      if (!t) throw new OpError(`'${ref}' uses no component`, 'items');
      const item = doc.get(t.path);
      if (!isObj(item) || typeof item.component !== 'string') continue;
      const { type: _t, ...keys } = resolved[item.component] ?? {};
      detachThing(doc, t.path, keys);
    }
    return { component: null, items };
  }
  const key = own(doc, COMPONENTS, id);
  const def = resolved[key];
  if (!def) throw new OpError(`component '${key}' is not valid: ${resolveComponents(defs).problems.join('; ')}`, 'id');
  const railing = def.type === 'railing';
  const targets = (items as string[]).map((ref) => useTarget(doc, ref, railing, holders));
  const out: Obj[] = [];
  for (const [n, tg] of targets.entries()) {
    const p = tg.path;
    let item = doc.get(p) as any;
    if (tg.kind === 'thing') {
      if (def.type !== undefined && item.type !== def.type) throw new OpError(`'${items[n]}' is a ${item.type ?? 'box'}; component '${key}' is for a ${def.type}`, 'items');
    } else {
      if (def.type !== undefined && def.type !== KIND_TYPE[tg.kind as Exclude<HolderKind, 'thing'>]) throw new OpError(`'${items[n]}' is a ${tg.kind}; component '${key}' is for a ${def.type}`, 'items');
      const bad = Object.keys(def).find((k) => KIND_LOCAL_KEYS[tg.kind].includes(k));
      if (bad) throw new OpError(`component '${key}' holds '${bad}', which is each ${tg.kind}'s own`, 'id');
    }
    if (railing && !isObj(item)) {
      // no railing mapping yet: a stair keeps its side (and its railing_material, an override); a deck, balcony or void
      // gets one (a balcony's or void's `false` is a railing now)
      const side = tg.slot === 'stair' && ['left', 'right', 'both'].includes(item) ? item : 'both';
      doc.set(p, tg.slot === 'stair' ? { component: key, side } : { component: key });
      item = doc.get(p);
    } else if (item.component !== key) doc.set([...p, 'component'], key);
    const local = new Set<string>([...COMPONENT_LOCAL_KEYS, ...KIND_LOCAL_KEYS[tg.kind], 'type', 'component']);
    const overrides = Object.keys(item).filter((k) => !local.has(k) && Object.hasOwn(def, k));
    // a stair's own railing_material overrides a railing component's material
    const owner = tg.slot === 'stair' ? doc.get(p.slice(0, -1)) as Obj : null;
    if (owner && owner.railing_material !== undefined && def.material !== undefined) overrides.push('railing_material');
    // reset: true gives every override but size back; a list of keys gives exactly those back (size too: the thing
    // then takes the component's whole size)
    const back = reset === true ? overrides.filter((k) => k !== 'size') : Array.isArray(reset) ? overrides.filter((k) => reset.includes(k)) : [];
    for (const k of back) doc.remove(k === 'railing_material' && owner ? [...p.slice(0, -1), k] : [...p, k]);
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
  { op: 'component.add', fields: ['id', 'type', 'like', 'keys'], summary: 'add a reusable component (components:): keys, the keys things share (any furniture or feature keys: material, worktop, handle, units, plinth, counter, model, size, z, style, height ...; a lamp\'s kind, z, color, watts, kelvin ...; a stair\'s material, under, under_material, railing; a railing\'s style, height, material), optionally type (only things of that type use it; lamp, stair or railing for those) and like (another component to start from). Not placement, name, id or HA bindings: those stay on each thing. Things use it with component: <id> (item.add/item.set component, or component.use); their own keys override it', example: '{"op":"component.add","id":"white_kitchen","type":"kitchen","keys":{"material":"white","worktop":"oak","handle":"bar","plinth":0.12}}' },
  { op: 'component.set', fields: ['id', 'type', 'like', 'keys'], summary: 'change a component\'s type, like or keys (null removes one); every thing that uses it follows, except where it overrides that key. Returns how many things use it', example: '{"op":"component.set","id":"white_kitchen","keys":{"material":"#2f4f4f","plinth":null}}' },
  { op: 'component.rename', fields: ['id', 'to'], summary: 'rename a component; every component: and like: that names it follows', example: '{"op":"component.rename","id":"white_kitchen","to":"kitchen_fronts"}' },
  { op: 'component.delete', fields: ['id', 'detach'], summary: 'delete a component; refused while things or other components use it, unless detach: true (each keeps the component\'s keys as its own, so nothing changes in the build)', example: '{"op":"component.delete","id":"white_kitchen","detach":true}' },
  { op: 'component.use', fields: ['id', 'items', 'reset'], summary: 'make things (uids of furniture, devices, lamps, garden things or site features; stairs as "ground.stairs[0]") follow component id; a railing component (type railing) goes into the railing of a deck or terrace (its uid), a balcony, a stair or a void ("upper.balconies[0]", "ground.stairs[0]", "upper.voids[0]"); their own keys stay as overrides (listed in the result) unless reset: true drops the ones the component sets (except size), or reset: [keys] drops just those. id null: they stop following their component and keep its keys', example: '{"op":"component.use","id":"white_kitchen","items":["ground:kitchen:kitchen_run"],"reset":true}' },
  { op: 'opening_style.add', fields: ['id', 'like', 'kind', 'label', 'stile', 'rail', 'bottom', 'bands', 'handle', 'strip', 'transom', 'overhead', 'leaves', 'slide', 'side_light', 'fold', 'frame', 'depth', 'cols', 'rows', 'mullion', 'sash', 'bars', 'frame_material', 'glass', 'casing', 'sill_board', 'threshold'], summary: 'add one of the house\'s own door or window styles (opening_styles:): like (a built-in or house style) or kind door|window, then its fields (door: stile, rail, bottom, bands, handle, strip, transom, overhead, leaves 1|2, slide surface|pocket|patio|bypass, side_light {side: hinge|handle|both, width, bar}, fold 2|4|6, frame/depth (the lining), threshold {height, depth, material}; window: frame, depth, cols, rows, mullion, sash, transom, bars {cols, rows, width}, sill_board {depth, overhang, material} or false; both: frame_material, glass (the panes\' material: frosted_glass, another material id or #rrggbb), casing {width, inside, outside, material} or false); openings use it with style: <id>', example: '{"op":"opening_style.add","id":"front","like":"glass-strip","handle":false}' },
  { op: 'opening_style.set', fields: ['id', 'like', 'kind', 'label', 'stile', 'rail', 'bottom', 'bands', 'handle', 'strip', 'transom', 'overhead', 'leaves', 'slide', 'side_light', 'fold', 'frame', 'depth', 'cols', 'rows', 'mullion', 'sash', 'bars', 'frame_material', 'glass', 'casing', 'sill_board', 'threshold'], summary: 'change fields of a house door or window style (null removes one); every opening with that style follows', example: '{"op":"opening_style.set","id":"front","bottom":0.25}' },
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
export { componentProblem } from '../components.ts';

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
    const uses = componentHolders(raw).filter((h) => h.item.component === id).map(({ path, item, kind, owner }) => {
      const local = new Set<string>([...COMPONENT_LOCAL_KEYS, ...KIND_LOCAL_KEYS[kind], 'type', 'component']);
      if (path[0] === 'components') {   // another component's railing uses it
        const where = `components.${path[1]}.railing`;
        return { ref: where, type: 'railing of a component', path: where, overrides: Object.keys(item).filter((k) => !local.has(k) && Object.hasOwn(def, k)) };
      }
      const at = owner ?? path;
      const sec = at[0] === 'site' ? 'site' : String(raw.floors[at[1] as number]?.id);
      const lst = at[0] === 'site' ? String(at[1]) : String(at[2]), i = at[at.length - 1] as number;
      const overrides = Object.keys(item).filter((k) => !local.has(k) && Object.hasOwn(def, k));
      const place = `${sec}.${lst}[${i}]`, o = owner ? owner.reduce((x: any, k) => x?.[k], raw) : item;
      const type = kind === 'thing' ? String(item.type ?? 'box') : kind === 'railing' ? `railing of a ${lst === 'features' ? String(o?.type ?? 'deck') : lst === 'stairs' ? 'stair' : lst === 'voids' ? 'void' : 'balcony'}` : kind;
      return { ref: ids.get(uidKey(sec, lst, i)) ?? place, ...(o?.name ? { name: String(o.name) } : {}), type, path: owner ? `${place}.${path[path.length - 1]}` : place, overrides };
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
