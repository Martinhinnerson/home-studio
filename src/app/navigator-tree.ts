// The contents of the house as a tree (#215): levels (roof, floors from the top, site), their rooms and what is in
// each, from the search's index (house-search.ts) so there is one list of the house. No DOM:
// test/navigator-tree.test.ts.
import type { House } from '../core/spec.ts';
import type { ResolvedPart } from '../core/house-parts.ts';
import type { PlanLayer } from './plan-pick.ts';
import { search, type Entry, type Index } from './house-search.ts';
import { t } from './i18n.ts';

export interface Node {
  /** 'level:<floor>', 'loose:<floor>', 'stairs:<floor>', 'ground:site', 'parts', 'part:<id>', else the entry's id */
  id: string;
  title: string;
  /** the thing of the house; a level or a group has none */
  entry?: Entry;
  parent?: Node;
  children: Node[];
  /** things under it (rooms are not counted) */
  count: number;
  /** the Home Assistant entities bound to it */
  entities: string[];
  /** the plan layer that draws it, on a floor */
  layer?: PlanLayer;
  /** ObjectStates can hide it on its own: doors, windows and sockets go with their wall, and openings in a floor, plantings and the ground's points are always drawn */
  hideable: boolean;
  /** a part of the house (#843): its row hides, shows and selects the part's members */
  part?: ResolvedPart;
}
export interface Tree { roots: Node[]; byId: Map<string, Node>; byRef: Map<string, Node> }

/** A point, line or pad that shapes the ground (#868). */
export const ofGround = (e: Entry): boolean => !!e.ref?.startsWith('site.terrain.');

export function buildTree(house: House, index: Index): Tree {
  const byId = new Map<string, Node>(), byRef = new Map<string, Node>(), roots: Node[] = [];
  const node = (id: string, title: string, parent?: Node, entry?: Entry): Node => {
    const n: Node = { id, title, children: [], count: 0, entities: [], hideable: false, ...(parent ? { parent } : {}), ...(entry ? { entry } : {}) };
    byId.set(id, n);
    (parent ? parent.children : roots).push(n);
    if (entry?.ref && !byRef.has(entry.ref)) byRef.set(entry.ref, n);
    return n;
  };
  const lists = new Map<string, PlanLayer>();
  for (const f of house.floors) {
    for (const it of f.furniture) lists.set(it.uid, 'items');
    for (const it of [...f.devices, ...f.lamps]) lists.set(it.uid, 'devices');
  }
  const layerOf = (e: Entry): PlanLayer | undefined => {
    if (e.level === 'site' || e.level === 'roof') return undefined;
    const ref = e.ref!;
    return e.group === 'rooms' ? 'rooms' : e.group === 'openings' ? 'openings' : e.group === 'building' ? 'stairs'
      : /\.electrical\[\d+\]$/.test(ref) ? 'electrical' : /\.(motion|leak|power)\[\d+\]$/.test(ref) ? 'devices' : lists.get(ref);
  };
  const things = index.entries.filter((e) => e.ref && e.level && e.group !== 'ha' && e.group !== 'materials');
  const roomRefs = new Map(things.filter((e) => e.group === 'rooms').map((e) => [e.id, e.ref!] as const));
  // a room's own temperature and humidity are bindings of the room, not things in it
  const leaves = things.filter((e) => e.group !== 'rooms' && !(e.room && roomRefs.get(e.room) === e.ref));
  const fill = (n: Node, e: Entry) => {
    const layer = layerOf(e);
    if (layer) n.layer = layer;
    n.hideable = e.group !== 'openings' && !/\.(electrical|voids|plantings)\[\d+\]$/.test(e.ref!) && !ofGround(e);
  };
  const leaf = (parent: Node, e: Entry) => fill(node(e.id, e.title, parent, e), e);
  const byName = (a: Entry, b: Entry) => a.title.localeCompare(b.title, undefined, { numeric: true });
  // rooms in the file's order, as the House tab lists them
  const order = new Map(house.floors.flatMap((f) => f.rooms.map((r, i) => [r.src, i] as const)));
  const level = (id: string, title: string) => {
    const here = leaves.filter((e) => e.level === id), rooms = things.filter((e) => e.level === id && e.group === 'rooms').sort((a, b) => order.get(a.ref!)! - order.get(b.ref!)!);
    if ((id === 'roof' || id === 'site') && !here.length) return;
    const top = node(`level:${id}`, title);
    const inRoom = new Map(rooms.map((r) => [r.id, [] as Entry[]] as const)), loose: Entry[] = [], stairs: Entry[] = [];
    for (const e of here) (e.group === 'building' && id !== 'roof' ? stairs : (e.room && inRoom.get(e.room)) || loose).push(e);
    for (const r of rooms) {
      const n = node(r.id, r.title, top, r);
      fill(n, r);
      for (const e of inRoom.get(r.id)!.sort(byName)) leaf(n, e);
    }
    // the roof and the site have no rooms: their things sit right under them
    if (id === 'roof' || id === 'site') {
      loose.sort(byName);
      for (const e of loose) if (!ofGround(e)) leaf(top, e);
      const ground = loose.filter(ofGround);
      if (ground.length) { const group = node('ground:site', t('Points and lines of the ground'), top); for (const e of ground) leaf(group, e); }
      return;
    }
    for (const [key, name, list] of [['loose', t('In no room'), loose], ['stairs', t('Stairs'), stairs]] as const) {
      if (!list.length) continue;
      const group = node(`${key}:${id}`, name, top);
      for (const e of list.sort(byName)) leaf(group, e);
    }
  };
  if (house.roofLevel) level('roof', house.roofLevel.name !== 'Roof' ? house.roofLevel.name : t('Roof'));
  for (const f of [...house.floors].sort((a, b) => b.z - a.z)) level(f.id, String(f.name || f.id));
  level('site', t('Whole plot'));
  for (const e of index.entries) {
    const n = e.group === 'ha' && e.ref && e.entity ? byRef.get(e.ref) : undefined;
    if (n && !n.entities.includes(e.entity!)) n.entities.push(e.entity!);
  }
  const count = (n: Node): number => (n.count = n.children.reduce((sum, c) => sum + (c.entry && c.entry.group !== 'rooms' ? 1 : 0) + count(c), 0));
  roots.forEach(count);
  // the parts of the house (#843) on top: one row each; their things stay where they are in the tree
  if (house.parts?.length) {
    const top = node('parts', t('Parts'));
    roots.splice(roots.indexOf(top), 1);
    roots.unshift(top);
    for (const p of house.parts) node(`part:${p.id}`, p.name, top).part = p;
    for (const c of top.children) c.count = c.part!.members.length - c.part!.missing.length;
    top.count = top.children.length;
  }
  return { roots, byId, byRef };
}

/** What a filter keeps: what the search finds (an entity: the thing bound to it) and the branches above. */
export function filterTree(tree: Tree, index: Index, query: string): { keep: Set<Node>; matches: Set<Node> } | null {
  if (!/[\p{L}\p{N}]/u.test(query)) return null;
  const keep = new Set<Node>(), matches = new Set<Node>();
  for (const { entry } of search(index, query)) {
    const n = (entry.group === 'ha' ? undefined : tree.byId.get(entry.id)) ?? (entry.ref ? tree.byRef.get(entry.ref) : undefined);
    if (!n) continue;
    matches.add(n);
    for (let at: Node | undefined = n; at && !keep.has(at); at = at.parent) keep.add(at);
  }
  return { keep, matches };
}

/** What a row's eye hides (#843), as the refs of the things: the thing itself and, unless `own`, all under it. A room's
 *  row takes the furniture, devices and lamps the tree lists in it (the same "in the room" rule), never its walls: they
 *  are shared with the next room. Doors and windows hide with their wall, so they are not listed. */
export function refsUnder(n: Node, own = false): string[] {
  const out: string[] = [];
  const walk = (x: Node) => {
    if (x.entry?.ref && x.hideable) out.push(x.entry.ref);
    if (own && x.entry) return;
    for (const c of x.children) walk(c);
  };
  walk(n);
  return out;
}
