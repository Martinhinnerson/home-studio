// Reusable parametric components (#222, roadmap A7): a top-level `components:` map of named definitions that
// furniture, garden things and site features use with `component: <id>`. A definition holds the keys many things
// share (a kitchen's fronts, worktop, handles, plinth and unit widths; a fence's style, height and material; a wall
// cabinet's model, height and size), so changing it once changes every thing that uses it. A thing's own keys win
// over its component's (an override), `null` drops a component key for that thing (the builder's default), and its
// placement, name, id and Home Assistant bindings are always its own: a component may not hold them.
//
// `like: <component>` starts a definition from another one. `type`, when given, says which type the component is
// for; a thing that uses it must be of that type. Expanded before normalizing (so every builder and check sees the
// merged keys); pure, no I/O.
//
// Slice 3: lamps and devices (`floors[].lamps`, `floors[].devices`) and stairs use components too, for their look
// only: a lamp's fitting (kind, z, colour, light), a stair's materials, `under` and railing, never where it is or
// how big (a stair's rect, rise, steps, shape ...; a lamp's at, points, out, aim). A **railing** component
// (`type: railing`: style, height, material) is used inside a railing mapping: a deck's or terrace's `railing:`,
// a balcony's `railing:`, a stair's `railing: {component, side}` and a void's `guard: {component}`.

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keys that belong to one thing and never to a shared definition: where it is, who it is, what it is bound to. */
export const COMPONENT_LOCAL_KEYS = ['id', 'uid', 'src', 'name', 'at', 'rect', 'points', 'rot', 'entity', 'entity_down', 'segments', 'sensor_doors', 'gates',
  'component', 'ha', 'area', 'confirmed', 'guessed', 'provenance'] as const;
const LOCAL = new Set<string>(COMPONENT_LOCAL_KEYS);
/** The lists whose entries may use a component, as [section path, list key]. */
export const COMPONENT_LISTS = ['furniture', 'devices', 'lamps', 'stairs', 'site.outdoor', 'site.features'] as const;
export const COMPONENT_ID = /^[a-z0-9][a-z0-9_-]*$/;

/** What holds a `component:`: a thing (furniture, a device, a garden thing, a site feature), a lamp, a stair, or a
 *  railing mapping (a deck's, terrace's or balcony's `railing`, a stair's `railing`, a void's `guard`). */
export type HolderKind = 'thing' | 'lamp' | 'stair' | 'railing';
/** Where a railing mapping is: on a deck or terrace (site.features), a balcony, a stair or a void. */
export type RailingSlot = 'deck' | 'balcony' | 'stair' | 'void';
/** The component type each kind but a thing takes (a thing's is its own `type`). */
export const KIND_TYPE: Record<Exclude<HolderKind, 'thing'>, string> = { lamp: 'lamp', stair: 'stair', railing: 'railing' };
/** Keys that are one lamp's, stair's or railing's own besides COMPONENT_LOCAL_KEYS: where it is, which way it faces,
 *  how big a stair is (its geometry), which sides a railing runs along. */
export const KIND_LOCAL_KEYS: Record<HolderKind, readonly string[]> = {
  thing: [],
  lamp: ['aim', 'out'],
  stair: ['up', 'shape', 'turn', 'width', 'landing', 'winders', 'degrees', 'pole', 'z', 'rise', 'steps', 'flights', 'well', 'well_shape', 'to'],
  railing: ['sides', 'gaps', 'side'],
};
const KIND_WORD: Record<HolderKind, string> = { thing: 'thing', lamp: 'lamp', stair: 'stair', railing: 'railing' };
/** A value that binds one thing to Home Assistant (an entity id of a common domain): never in a component. */
const ENTITY_VALUE = /^(light|switch|sensor|binary_sensor|media_player|climate|cover|valve|lock|fan|camera|device_tracker|person|input_boolean|input_number|input_select|vacuum|lawn_mower|water_heater|alarm_control_panel|button|number|select|automation|script|scene)\.[a-z0-9_]+$/;

/** The keys of a component, its `like` chain resolved (without `like`), or a problem naming its place. */
export function resolveComponents(raw: unknown): { defs: Record<string, Obj>; problems: string[] } {
  const defs: Record<string, Obj> = {}, problems: string[] = [];
  if (raw === undefined || raw === null) return { defs, problems };
  if (!isObj(raw)) return { defs, problems: ['components: a mapping of a component id to its keys ({type, like, material, ...})'] };
  const state = new Map<string, Obj | null>();
  const build = (id: string, chain: string[]): Obj | null => {
    if (state.has(id)) return state.get(id)!;
    const at = `components.${id}`;
    const fail = (key: string, why: string): null => { problems.push(`${at}${key ? '.' + key : ''}: ${why}`); state.set(id, null); return null; };
    if (!COMPONENT_ID.test(id)) return fail('', 'a component id is lowercase letters, digits, _ and - (e.g. white_kitchen)');
    const e = raw[id];
    if (!isObj(e)) return fail('', 'a component is a mapping of the keys its things share ({type: kitchen, material: white, ...})');
    for (const k of Object.keys(e)) {
      if (LOCAL.has(k)) return fail(k, `'${k}' belongs to each thing, not to a component (a component holds what things share: no ${COMPONENT_LOCAL_KEYS.filter((x) => !['uid', 'src'].includes(x)).join(', ')})`);
    }
    if (e.type !== undefined && (typeof e.type !== 'string' || !e.type)) return fail('type', 'type is the furniture or feature type the component is for (kitchen, fence ...)');
    if (typeof e.lamp === 'string' && /^light\./.test(e.lamp)) return fail('lamp', `'lamp: ${e.lamp}' binds one thing to a light; give it on the thing, not the component`);
    for (const [k, v] of Object.entries(e)) if (k !== 'model' && typeof v === 'string' && ENTITY_VALUE.test(v)) return fail(k, `'${k}: ${v}' binds one thing to Home Assistant; give it on the thing, not the component`);
    const kind = (Object.keys(KIND_TYPE) as Exclude<HolderKind, 'thing'>[]).find((k) => KIND_TYPE[k] === e.type);
    if (kind) for (const k of Object.keys(e)) if (KIND_LOCAL_KEYS[kind].includes(k)) return fail(k, localWhy(kind, k));
    let base: Obj = {};
    if (e.like !== undefined) {
      const like = e.like;
      if (typeof like !== 'string' || !like) return fail('like', 'like is the id of the component to start from');
      if (like === id || chain.includes(like)) {
        const loop = [...chain.slice(Math.max(0, chain.indexOf(like))), id, like];
        problems.push(`components.${loop[0]}.like: a cycle: ${loop.join(' → ')}`);
        state.set(id, null);
        return null;
      }
      if (!Object.hasOwn(raw, like)) return fail('like', `no component '${like}' (this house has ${Object.keys(raw).filter((k) => k !== id).join(', ') || 'no other'})`);
      const b = build(like, [...chain, id]);
      if (!b) { state.set(id, null); return null; }
      if (e.type !== undefined && b.type !== undefined && e.type !== b.type) return fail('type', `'${like}' is a ${b.type} component, not a ${e.type} one`);
      base = b;
    }
    const { like: _l, ...own } = e;
    const out = merge(base, own);
    state.set(id, out);
    defs[id] = out;
    return out;
  };
  for (const id of Object.keys(raw)) build(id, []);
  return { defs, problems };
}

/** `over` on top of `base`: plain objects merge key by key, `size` place by place (a missing or null place keeps
 *  the base's), other values and lists replace; `null` removes the key. */
export function merge(base: Obj, over: Obj): Obj {
  const out: Obj = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    if (v === null) { delete out[k]; continue; }
    if (k === 'size' && Array.isArray(v) && Array.isArray(out.size)) {
      const n = Math.max(v.length, out.size.length);
      out.size = Array.from({ length: n }, (_, i) => (v[i] === undefined || v[i] === null ? out.size[i] : v[i]));
    } else if (isObj(v) && isObj(out[k])) out[k] = merge(out[k], v);
    else out[k] = structuredClone(v);
  }
  return out;
}

/** Why key `k` can't be in a component used by a `kind`. */
function localWhy(kind: HolderKind, k: string): string {
  if (kind === 'stair') return `'${k}' is one stair's own (where it is and how big: rect, up, rise, steps, shape ...); a stair component holds its look (materials, under, railing)`;
  if (kind === 'lamp') return `'${k}' is one lamp's own (where it is and which way it faces); a lamp component holds its fitting (kind, z, color, watts, light ...)`;
  return `'${k}' is one railing's own (the sides it runs along); a railing component holds its style, height and material`;
}

/** One thing (or lamp, stair, railing mapping: `kind`) with its component's keys under its own, or a problem
 *  (`where` names it). */
export function applyComponent(item: Obj, defs: Record<string, Obj>, where: string, kind: HolderKind = 'thing'): { item: Obj } | { problem: string } {
  const id = item.component;
  if (typeof id !== 'string' || !id) return { problem: `${where}.component: the id of one of the house's components` };
  const def = defs[id];
  if (!def) return { problem: `${where}.component: no component '${id}'${Object.keys(defs).length ? ` (this house has ${Object.keys(defs).join(', ')})` : ' (add it under components:)'}` };
  if (kind === 'thing') {
    if (def.type !== undefined && Object.values(KIND_TYPE).includes(def.type) && item.type !== def.type) {
      return { problem: `${where}.component: '${id}' is a ${def.type} component; it goes on ${def.type === 'railing' ? 'a railing (a deck\'s, a balcony\'s or a stair\'s railing, a void\'s guard)' : `a ${def.type}`}, not a ${item.type ?? 'box'}` };
    }
    if (def.type !== undefined) {
      if (item.type === undefined || item.type === null) return { problem: `${where}: give type: ${def.type} too (component '${id}' is a ${def.type})` };
      if (item.type !== def.type) return { problem: `${where}.component: '${id}' is a ${def.type} component, not for a ${item.type}` };
    }
  } else {
    if (def.type !== undefined && def.type !== KIND_TYPE[kind]) return { problem: `${where}.component: '${id}' is a ${def.type} component, not for a ${KIND_WORD[kind]}` };
    const bad = Object.keys(def).find((k) => KIND_LOCAL_KEYS[kind].includes(k));
    if (bad) return { problem: `${where}.component: component '${id}': ${localWhy(kind, bad)}` };
  }
  const { type: _t, ...keys } = def;
  return { item: merge(keys, item) };
}

/** Each place in the raw file that uses component `id`: paths of the `component` key's holder. */
export function componentUses(raw: any, id: string): (string | number)[][] {
  const out: (string | number)[][] = [];
  for (const { path, item } of componentHolders(raw)) if (item.component === id) out.push(path);
  return out;
}

/** One place that may hold a `component:`: its path, the entry (a railing's mapping for a railing), its kind, and
 *  for a railing where it is and the path of what it is on. */
export interface ComponentHolder { path: (string | number)[]; item: Obj; kind: HolderKind; slot?: RailingSlot; owner?: (string | number)[] }

/** Every entry that may use a component, with its path: furniture, devices, lamps and stairs per floor, garden things
 *  and site features, and every railing mapping (a deck's or terrace's or balcony's `railing`, a stair's `railing`,
 *  a void's `guard`, when it is a mapping). */
export function componentHolders(raw: any): ComponentHolder[] {
  const out: ComponentHolder[] = [];
  const each = (list: unknown, f: (e: Obj, i: number) => void) => (Array.isArray(list) ? list : []).forEach((e: any, i: number) => { if (isObj(e)) f(e, i); });
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((fl: any, f: number) => {
    if (!isObj(fl)) return;
    each(fl.furniture, (e, i) => out.push({ path: ['floors', f, 'furniture', i], item: e, kind: 'thing' }));
    each(fl.devices, (e, i) => out.push({ path: ['floors', f, 'devices', i], item: e, kind: 'thing' }));
    each(fl.lamps, (e, i) => out.push({ path: ['floors', f, 'lamps', i], item: e, kind: 'lamp' }));
    each(fl.stairs, (e, i) => out.push({ path: ['floors', f, 'stairs', i], item: e, kind: 'stair' }));
    each(fl.stairs, (e, i) => { if (isObj(e.railing)) out.push({ path: ['floors', f, 'stairs', i, 'railing'], item: e.railing, kind: 'railing', slot: 'stair', owner: ['floors', f, 'stairs', i] }); });
    each(fl.balconies, (e, i) => { if (isObj(e.railing)) out.push({ path: ['floors', f, 'balconies', i, 'railing'], item: e.railing, kind: 'railing', slot: 'balcony', owner: ['floors', f, 'balconies', i] }); });
    each(fl.voids, (e, i) => { if (isObj(e.guard)) out.push({ path: ['floors', f, 'voids', i, 'guard'], item: e.guard, kind: 'railing', slot: 'void', owner: ['floors', f, 'voids', i] }); });
  });
  for (const lst of ['outdoor', 'features']) each(raw?.site?.[lst], (e, i) => out.push({ path: ['site', lst, i], item: e, kind: 'thing' }));
  each(raw?.site?.features, (e, i) => { if (isObj(e.railing)) out.push({ path: ['site', 'features', i, 'railing'], item: e.railing, kind: 'railing', slot: 'deck', owner: ['site', 'features', i] }); });
  // a component's own railing (a stair's or a deck's component) may use a railing component too
  if (isObj(raw?.components)) for (const [id, e] of Object.entries(raw.components)) {
    if (isObj(e) && isObj(e.railing)) out.push({ path: ['components', id, 'railing'], item: e.railing, kind: 'railing', slot: definitionSlot(e), owner: ['components', id] });
  }
  return out;
}

/** Where a component's own railing goes: a stair's (a stair component's: `railing: {component, side}`) or a
 *  deck's mapping. */
export const definitionSlot = (e: Obj): RailingSlot => (e.type === 'stair' || (e.type === undefined && ('under' in e || 'railing_material' in e)) ? 'stair' : 'deck');

/** A railing mapping with its component applied, as the place it is on takes it: a deck's or balcony's mapping
 *  without `component`; a void's `guard` its {height, material} (true when it has neither); for a stair the
 *  `railing` side and the `railing_material` (unless the stair gives its own). */
export function railingValue(slot: RailingSlot, merged: Obj, owner: Obj): { value: unknown; railing_material?: string } {
  const { component: _c, ...keys } = merged;
  if (slot === 'deck' || slot === 'balcony') return { value: keys };
  if (slot === 'void') {
    const g = Object.fromEntries(['height', 'material'].filter((k) => keys[k] !== undefined).map((k) => [k, keys[k]]));
    return { value: Object.keys(g).length ? g : true };
  }
  const side = keys.side ?? 'both';
  return { value: side, ...(owner.railing_material === undefined && typeof keys.material === 'string' && side !== 'none' ? { railing_material: keys.material } : {}) };
}

/** Why `component` can't go on a thing of `type` (lamp, stair or railing for those) in this house, or null. */
export function componentProblem(raw: any, component: unknown, type: unknown): string | null {
  if (typeof component !== 'string' || !component) return 'component is the id of one of the house\'s components (null removes it)';
  const { defs } = resolveComponents(raw?.components);
  const def = defs[component];
  if (!def) return `no component '${component}' in this house${Object.keys(defs).length ? ` (it has ${Object.keys(defs).join(', ')})` : ' (component.add makes one)'}`;
  if (def.type !== undefined && def.type !== (type ?? 'box')) return `component '${component}' is for a ${def.type}, not a ${type ?? 'box'}`;
  return null;
}

/** A railing mapping that uses a component ({component: <id>, ...overrides}): why it can't, or null; undefined when
 *  `v` is no such mapping (the place's own rules apply). */
export function railingComponentProblem(raw: any, v: unknown): string | null | undefined {
  if (!isObj(v) || v.component === undefined) return undefined;
  return componentProblem(raw, v.component, 'railing');
}

const pathText = (p: (string | number)[]) => p.map((x, i) => (typeof x === 'number' ? `[${x}]` : i ? `.${x}` : x)).join('');

/** The house with every `component:` applied (a copy where anything changed; the same object when nothing uses one).
 *  Throws the problems joined by lines through `fail`. Site features lose the `component` key (their keys are checked
 *  strictly) and so do railing mappings; furniture, devices, lamps, garden things and stairs keep it, so the editor can
 *  tell which definition a thing follows. Things, lamps and stairs first, then the railings (a stair's or deck's
 *  component may give a railing that uses a railing component). */
export function expandComponents(house: Obj, fail: (m: string) => never): Obj {
  const { defs, problems } = resolveComponents(house.components);
  const uses = (h: ComponentHolder) => h.item.component !== undefined && h.item.component !== null;
  const first = componentHolders(house).filter((h) => h.kind !== 'railing' && uses(h));
  if (!first.length && !problems.length && !componentHolders(house).some((h) => h.kind === 'railing' && h.path[0] !== 'components' && uses(h))) return house;
  const merged = first.map((h) => ({ h, r: applyComponent(h.item, defs, pathText(h.path), h.kind) }));
  for (const { r } of merged) if ('problem' in r) problems.push(r.problem);
  if (problems.length) fail([...new Set(problems)].join('\n'));
  // copy on write: only the containers along a changed path are copied
  const fresh = new WeakSet<object>();
  const own = (v: any) => { if (fresh.has(v)) return v; const c = Array.isArray(v) ? [...v] : { ...v }; fresh.add(c); return c; };
  const out: Obj = own(house);
  const put = (path: (string | number)[], value: unknown) => {
    let cur: any = out;
    for (let i = 0; i < path.length - 1; i++) { const next = own(cur[path[i]]); cur[path[i]] = next; cur = next; }
    if (value === undefined) delete cur[path[path.length - 1]]; else cur[path[path.length - 1]] = value;
  };
  for (const { h, r } of merged) {
    const item = (r as { item: Obj }).item;
    if (h.path[1] === 'features') delete item.component;
    fresh.add(item);
    put(h.path, item);
  }
  const rails = componentHolders(out).filter((h) => h.kind === 'railing' && h.path[0] !== 'components' && uses(h));
  const rs = rails.map((h) => ({ h, r: applyComponent(h.item, defs, pathText(h.path), 'railing') }));
  for (const { r } of rs) if ('problem' in r) problems.push(r.problem);
  if (problems.length) fail([...new Set(problems)].join('\n'));
  for (const { h, r } of rs) {
    const owner = h.owner!.reduce((o: any, k) => o[k], out);
    const v = railingValue(h.slot!, (r as { item: Obj }).item, owner);
    put(h.path, v.value);
    if (v.railing_material !== undefined) put([...h.owner!, 'railing_material'], v.railing_material);
  }
  return out;
}
