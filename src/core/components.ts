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

type Obj = Record<string, any>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** Keys that belong to one thing and never to a shared definition: where it is, who it is, what it is bound to. */
export const COMPONENT_LOCAL_KEYS = ['id', 'uid', 'src', 'name', 'at', 'rect', 'points', 'rot', 'entity', 'entity_down', 'sensor_doors', 'gates',
  'component', 'ha', 'area', 'confirmed', 'guessed', 'provenance'] as const;
const LOCAL = new Set<string>(COMPONENT_LOCAL_KEYS);
/** The lists whose entries may use a component, as [section path, list key]. */
export const COMPONENT_LISTS = ['furniture', 'site.outdoor', 'site.features'] as const;
export const COMPONENT_ID = /^[a-z0-9][a-z0-9_-]*$/;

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

/** One thing with its component's keys under its own, or a problem (`where` names it). */
export function applyComponent(item: Obj, defs: Record<string, Obj>, where: string): { item: Obj } | { problem: string } {
  const id = item.component;
  if (typeof id !== 'string' || !id) return { problem: `${where}.component: the id of one of the house's components` };
  const def = defs[id];
  if (!def) return { problem: `${where}.component: no component '${id}'${Object.keys(defs).length ? ` (this house has ${Object.keys(defs).join(', ')})` : ' (add it under components:)'}` };
  if (def.type !== undefined) {
    if (item.type === undefined || item.type === null) return { problem: `${where}: give type: ${def.type} too (component '${id}' is a ${def.type})` };
    if (item.type !== def.type) return { problem: `${where}.component: '${id}' is a ${def.type} component, not for a ${item.type}` };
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

/** Every entry of the lists that may use a component, with its path. */
export function componentHolders(raw: any): { path: (string | number)[]; item: Obj }[] {
  const out: { path: (string | number)[]; item: Obj }[] = [];
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((fl: any, f: number) => {
    (isObj(fl) && Array.isArray(fl.furniture) ? fl.furniture : []).forEach((e: any, i: number) => { if (isObj(e)) out.push({ path: ['floors', f, 'furniture', i], item: e }); });
  });
  for (const lst of ['outdoor', 'features']) {
    (Array.isArray(raw?.site?.[lst]) ? raw.site[lst] : []).forEach((e: any, i: number) => { if (isObj(e)) out.push({ path: ['site', lst, i], item: e }); });
  }
  return out;
}

const pathText = (p: (string | number)[]) => p.map((x, i) => (typeof x === 'number' ? `[${x}]` : i ? `.${x}` : x)).join('');

/** The house with every `component:` applied (a copy where anything changed; the same object when nothing uses one).
 *  Throws the problems joined by lines through `fail`. Site features lose the `component` key (their keys are checked
 *  strictly); furniture and garden things keep it, so the editor can tell which definition a thing follows. */
export function expandComponents(house: Obj, fail: (m: string) => never): Obj {
  const { defs, problems } = resolveComponents(house.components);
  const holders = componentHolders(house).filter((h) => h.item.component !== undefined && h.item.component !== null);
  if (!holders.length && !problems.length) return house;
  for (const h of holders) {
    const r = applyComponent(h.item, defs, pathText(h.path));
    if ('problem' in r) problems.push(r.problem);
  }
  if (problems.length) fail([...new Set(problems)].join('\n'));
  const out: Obj = { ...house, floors: Array.isArray(house.floors) ? house.floors.map((f: any) => (isObj(f) ? { ...f, ...(Array.isArray(f.furniture) ? { furniture: [...f.furniture] } : {}) } : f)) : house.floors };
  if (isObj(house.site)) {
    out.site = { ...house.site };
    for (const lst of ['outdoor', 'features']) if (Array.isArray(house.site[lst])) out.site[lst] = [...house.site[lst]];
  }
  for (const h of holders) {
    const r = applyComponent(h.item, defs, pathText(h.path)) as { item: Obj };
    if (h.path[1] === 'features') delete r.item.component;
    const list = h.path[0] === 'site' ? out.site[h.path[1]] : out.floors[h.path[1] as number].furniture;
    list[h.path[h.path.length - 1] as number] = r.item;
  }
  return out;
}
