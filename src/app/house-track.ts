// Which entry of the house file is which, before and after an operation (D4, #236). A position ("main.walls[3]") or a
// derived uid can name another entry once a list has shifted, so a proposal's groups are compared by tokens: every entry
// of the source gets one, and an entry keeps its token while operations change, move or renumber it.
import { uidKey, uids } from '../core/normalize.ts';
import type { Path } from '../core/document.ts';
import { fingerprint } from '../core/stable-ids.ts';

export interface TrackedNode {
  token: string;
  path: Path;
  /** the list it is in ("walls", "openings", "terrain.lines"); '' for the house itself */
  list: string;
  parent?: TrackedNode;
  /** its own content: dotted keys, without the entries of the lists inside it */
  own: Record<string, unknown>;
  ownJson: string;
  fp: string;
  id?: string;
  lists: Map<string, TrackedNode[]>;
}
export interface Tree { root: TrackedNode; byToken: Map<string, TrackedNode>; byPath: Map<string, TrackedNode>; raw: any; itemIds: Map<string, string> }

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
// lists of plain values or of parts that belong to their owner: content, not entries
const CONTENT = new Set(['finish', 'buildup', 'buildup_zones', 'layers', 'parts', 'points', 'twin', 'extra', 'car', 'place', 'defaults', 'materials']);
export const pathKey = (p: Path) => p.join('/');

function build(raw: any): Tree {
  const byPath = new Map<string, TrackedNode>();
  const node = (value: any, path: Path, list: string, parent?: TrackedNode): TrackedNode => {
    const v = Array.isArray(value) ? { from: [value[0], value[1]], to: [value[2], value[3]] } : value;   // a short-form wall
    const n: TrackedNode = { token: '', path, list, parent, own: {}, ownJson: '', fp: '', lists: new Map() };
    const scan = (o: Record<string, any>, prefix: string, at: Path) => {
      for (const [k, x] of Object.entries(o)) {
        const name = prefix + k;
        if (Array.isArray(x) && x.length && !CONTENT.has(k) && x.every((e) => isObj(e) || (k === 'walls' && Array.isArray(e)))) {
          n.lists.set(name, x.map((e, i) => node(e, [...at, k, i], name, n)));
        } else if (isObj(x) && !CONTENT.has(k) && Object.keys(x).length) scan(x, name + '.', [...at, k]);
        else n.own[name] = x;
      }
    };
    scan(isObj(v) ? v : { value: v }, '', path);
    const { id, ...rest } = n.own;
    if (id !== undefined && id !== null && id !== '') n.id = String(id);
    n.ownJson = JSON.stringify(rest);
    n.fp = fingerprint(rest);
    byPath.set(pathKey(path), n);
    return n;
  };
  let itemIds = new Map<string, string>();
  try { itemIds = uids(raw); } catch { /* two items with one id: the batch fails its own check */ }
  return { root: node(raw ?? {}, [], ''), byToken: new Map(), byPath, raw, itemIds };
}

const all = function* (n: TrackedNode): Generator<TrackedNode> { yield n; for (const l of n.lists.values()) for (const c of l) yield* all(c); };

/** The source: each entry's token is its position there. */
export function firstTree(raw: any): Tree {
  const t = build(raw);
  for (const n of all(t.root)) { n.token = 'b:' + pathKey(n.path); t.byToken.set(n.token, n); }
  return t;
}

/** What it costs to call `b` the same entry as `a`: 0 equal, up to 1.5; an entry never becomes one with another id. */
function cost(a: TrackedNode, b: TrackedNode): number {
  if (a.id !== undefined && a.id !== b.id) return 9;
  if (a.ownJson === b.ownJson) return 0;
  const keys = new Set([...Object.keys(a.own), ...Object.keys(b.own)]);
  keys.delete('id');
  let d = 0;
  for (const k of keys) if (JSON.stringify(a.own[k]) !== JSON.stringify(b.own[k])) d++;
  return 1.5 * d / Math.max(1, keys.size);
}

/** Pairs the entries of one list before and after an operation (the cheapest alignment; order is kept). */
function align(a: TrackedNode[], b: TrackedNode[]): [TrackedNode, TrackedNode][] {
  const same = (x: TrackedNode, y: TrackedNode) => x.id === y.id && x.ownJson === y.ownJson;
  const pairs: [TrackedNode, TrackedNode][] = [];
  let lo = 0, ea = a.length, eb = b.length;
  while (lo < ea && lo < eb && same(a[lo], b[lo])) { pairs.push([a[lo], b[lo]]); lo++; }
  while (ea > lo && eb > lo && same(a[ea - 1], b[eb - 1])) { ea--; eb--; pairs.push([a[ea], b[eb]]); }
  const n = ea - lo, m = eb - lo;
  if (!n || !m) return pairs;
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const sub = Array.from({ length: n }, (_, i) => Float64Array.from({ length: m }, (_x, j) => cost(a[lo + i], b[lo + j])));
  for (let i = n; i >= 0; i--) for (let j = m; j >= 0; j--) {
    if (i === n || j === m) { best[i][j] = (n - i) + (m - j); continue; }
    best[i][j] = Math.min(sub[i][j] + best[i + 1][j + 1], 1 + best[i + 1][j], 1 + best[i][j + 1]);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (best[i][j] === sub[i][j] + best[i + 1][j + 1]) { pairs.push([a[lo + i], b[lo + j]]); i++; j++; }
    else if (best[i][j] === 1 + best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
}

/** The tree after an operation, with the tokens carried over. `born` names the entries it created. Also returns the
 *  tokens of the entries whose own content the operation changed or that it removed (not those it added). */
export function nextTree(prev: Tree, raw: any, born: string): { tree: Tree; touched: string[] } {
  const tree = build(raw);
  const touched: string[] = [];
  const carry = (a: TrackedNode, b: TrackedNode) => {
    b.token = a.token;
    if (a.ownJson !== b.ownJson) touched.push(a.token);
    for (const [name, list] of a.lists) {
      const pairs = align(list, b.lists.get(name) ?? []), kept = new Set(pairs.map(([x]) => x));
      for (const [x, y] of pairs) carry(x, y);
      for (const x of list) if (!kept.has(x)) for (const gone of all(x)) touched.push(gone.token);
    }
  };
  carry(prev.root, tree.root);
  let k = 0;
  for (const n of all(tree.root)) { if (!n.token) n.token = `n:${born}:${k++}`; tree.byToken.set(n.token, n); }
  return { tree, touched: touched.sort() };
}

/** The positional name: "main.walls[3].openings[0]", "site.terrain.lines[1]". */
export function srcName(tree: Tree, n: TrackedNode): string {
  const [head, ...rest] = n.path;
  if (head === undefined) return 'house';
  const base = head === 'floors' ? String(tree.raw.floors[rest.shift() as number]?.id) : String(head);
  return rest.reduce<string>((s, p) => s + (typeof p === 'number' ? `[${p}]` : `.${p}`), base);
}
/** The uid of an item (furniture, devices, lamps, garden things and features), its own or derived. */
export function itemUid(tree: Tree, n: TrackedNode): string | undefined {
  const [head, a, b, c] = n.path;
  if (head === 'floors' && n.path.length === 4) return tree.itemIds.get(uidKey(String(tree.raw.floors[a as number]?.id), String(b), c as number));
  if (head === 'site' && n.path.length === 3) return tree.itemIds.get(uidKey('site', String(a), b as number));
}
/** The name to show and to edit it by: its own id, a room's key, an item's uid, else its position. */
export function nameOf(tree: Tree, n: TrackedNode): string {
  if (n.list === 'rooms' && n.own.key !== undefined) return String(n.own.key);
  return n.id ?? itemUid(tree, n) ?? srcName(tree, n);
}
export const floorOf = (tree: Tree, n: TrackedNode) => n.path[0] === 'floors' ? String(tree.raw.floors[n.path[1] as number]?.id) : n.path[0] === 'site' ? 'site' : undefined;

/** How to find an entry again in another revision: by its id or a room's key, else by unchanged content. */
export interface TargetPin { list: string; id?: string; key?: string; fp: string; parent?: string; label: string }
export function pinOf(tree: Tree, n: TrackedNode): TargetPin {
  return { list: n.list, ...(n.id !== undefined ? { id: n.id } : {}), ...(n.list === 'rooms' ? { key: String(n.own.key) } : {}), fp: n.fp, ...(n.parent ? { parent: n.parent.token } : {}), label: nameOf(tree, n) };
}
export type Found = { node: TrackedNode; changed: boolean } | { error: 'missing' | 'ambiguous'; message: string };
/** The one entry of `tree` that `token` was in the revision the pins were taken from. Never a guess: an entry without an
 *  id must be there once with the same content, in the same parent. */
export function findPinned(tree: Tree, targets: Record<string, TargetPin>, token: string): Found {
  if (token === 'b:') return { node: tree.root, changed: false };
  const pin = targets[token];
  if (!pin) return { error: 'missing', message: 'its target was not recorded; create the proposal again' };
  const found = (hits: TrackedNode[], how: string): Found =>
    hits.length === 1 ? { node: hits[0], changed: hits[0].fp !== pin.fp }
      : hits.length ? { error: 'ambiguous', message: `${pin.label} is ambiguous: ${hits.length} entries ${how}` }
        : { error: 'missing', message: `${pin.label} ${pin.id !== undefined || pin.key !== undefined ? 'is gone' : 'has changed or is gone'} since the proposal was made` };
  if (pin.id !== undefined) return found([...tree.byPath.values()].filter((n) => n.list === pin.list && n.id === pin.id), `have the id '${pin.id}'`);
  const parent = findPinned(tree, targets, pin.parent ?? 'b:');
  if ('error' in parent) return { error: parent.error, message: `${pin.label}: ${parent.message}` };
  const siblings = parent.node.lists.get(pin.list) ?? [];
  if (pin.key !== undefined) return found(siblings.filter((n) => String(n.own.key) === pin.key), `have the key '${pin.key}'`);
  return found(siblings.filter((n) => n.fp === pin.fp), 'have the same content');
}
