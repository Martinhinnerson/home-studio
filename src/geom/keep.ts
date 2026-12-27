// What one build may take from the builds before it (#784, docs/performance.md). The editor's build worker gives every
// build of one house the same BuildKeep (BuildOptions.keep); a build without one makes everything, as the command line
// and the exports do. Nothing is taken on trust: a kept result is stored with a copy of every input that made it, and
// taken again only when the inputs now are the same value for value (`same`). What is not used for a few builds is
// dropped, so a keep holds no more than a few states of one house.

import type { Mesh } from './mesh.ts';
import type { SceneNode } from './scene.ts';

/** Whether two plain values are the same in every part: the same numbers bit for bit (0 is not -0, NaN is NaN), the
 *  same keys in the same order. A function is itself or another. Anything else (a typed array, a Map, a Date ...)
 *  is never the same, so a result that depends on one is never taken from an earlier build. */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Object.is(a, b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b) || !plain(a) || !plain(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    const k = ka[i]!;
    if (k !== kb[i] || !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  }
  return true;
}

function plain(o: object): boolean {
  const p = Object.getPrototypeOf(o);
  return p === Object.prototype || p === null;
}

/** A copy of a plain value that nothing else holds, to compare with later. What `same` never takes for the same
 *  (see there) is left as it is. */
export function copyOf<T>(v: T): T {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) return v.map(copyOf) as T;
  if (!plain(v)) return v;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) out[k] = copyOf((v as Record<string, unknown>)[k]);
  return out as T;
}

/** A node of its own round the same mesh: a build names and marks its nodes, and a kept one is handed out again.
 *  `src`: where it is written now, when only that label changed. */
export function freshNode(n: SceneNode, src?: string): SceneNode {
  const out: SceneNode = { ...n };
  if (n.loc) out.loc = [n.loc[0], n.loc[1], n.loc[2]];
  if (n.scale) out.scale = [n.scale[0], n.scale[1], n.scale[2]];
  if (n.extras) out.extras = src !== undefined && n.extras.src !== undefined ? { ...n.extras, src } : { ...n.extras };
  if (n.children) out.children = n.children.map((c) => freshNode(c));
  return out;
}

/** A kept mesh is in every build's model from now on: nothing may add to it (Mesh.held stops what tries). */
export function holdMesh(m: Mesh | undefined): void {
  if (m) m.held = true;
}

/** holdMesh for every mesh of the nodes. */
export function holdNodes(nodes: SceneNode[]): void {
  for (const n of nodes) { holdMesh(n.mesh); if (n.children) holdNodes(n.children); }
}

/** The triangles of the nodes: what keeping them weighs. */
export function trianglesOf(nodes: SceneNode[]): number {
  let n = 0;
  for (const x of nodes) n += (x.mesh?.triangles() ?? 0) + (x.children ? trianglesOf(x.children) : 0);
  return n;
}

interface Entry<V> { inputs: unknown; value: V; used: number; weight: number }

/** How many builds a kept result outlives without being used: undo and redo find theirs, a drag leaves nothing behind. */
const TURNS = 3;

/** One kind of kept result (a garden thing's model, a floor's ...). */
export class Kept<V> {
  made = 0;
  kept = 0;
  private by = new Map<string, Entry<V>[]>();
  /** `last`: keep the so many results used last, however long ago (the ground: large, and slow to make again on undo). */
  constructor(private keep: BuildKeep, private last = 0) { keep.kinds.push(this); }

  /** The result kept for `inputs`, or undefined. `slot` only says where to look (cheap, need not be exact). */
  get(slot: string, inputs: unknown): V | undefined {
    if (this.keep.off) return undefined;
    const list = this.by.get(slot);
    if (list) for (const e of list) if (same(e.inputs, inputs)) { e.used = this.keep.turn; this.kept++; return e.value; }
    return undefined;
  }

  /** Keep `value` as what `inputs` give. The inputs are copied: what the caller does with them later changes nothing
   *  here. `weight`: its triangles; when the keep is full (BuildKeep.limit) it is not kept, only made. */
  put(slot: string, inputs: unknown, value: V, weight = 0): V {
    this.made++;
    if (this.keep.off) return value;
    if (this.keep.weight + weight > this.keep.limit) { this.keep.full++; return value; }
    this.keep.weight += weight;
    const e = { inputs: copyOf(inputs), value, used: this.keep.turn, weight };
    const list = this.by.get(slot);
    if (list) list.push(e); else this.by.set(slot, [e]);
    return value;
  }

  get size(): number { let n = 0; for (const l of this.by.values()) n += l.length; return n; }

  sweep(turn: number): void {
    // `last`: the so many used last stay; else what the last builds used
    const stay = this.last ? new Set([...this.by.values()].flat().sort((a, b) => b.used - a.used).slice(0, this.last)) : null;
    for (const [slot, list] of this.by) {
      const left = list.filter((e) => (stay ? stay.has(e) : e.used > turn - TURNS));
      for (const e of list) if (!left.includes(e)) this.keep.weight -= e.weight;
      if (!left.length) this.by.delete(slot);
      else if (left.length !== list.length) this.by.set(slot, left);
    }
  }

  clear(): void {
    for (const list of this.by.values()) for (const e of list) this.keep.weight -= e.weight;
    this.by.clear();
  }
}

/** Everything kept between the builds of one house. Another house, or other files: a new BuildKeep. */
export class BuildKeep {
  /** nothing is taken from an earlier build, and nothing kept (tests: the build with nothing kept) */
  off = false;
  turn = 0;
  /** How many triangles may be kept in all, and how many are. A triangle kept is some 200 bytes in the worker: the
   *  made-up large house of the speed checks has half a million. What does not fit is made in every build. */
  limit = 1_500_000;
  weight = 0;
  /** how often something was not kept because the keep was full */
  full = 0;
  kinds: Kept<any>[] = [];
  private named = new Map<string, Kept<any>>();
  private world: unknown;

  /** The kept results of one kind, by name. */
  kind<V>(name: string, last = 0): Kept<V> {
    let k = this.named.get(name);
    if (!k) this.named.set(name, (k = new Kept<V>(this, last)));
    return k as Kept<V>;
  }

  private ids = new WeakMap<object, number>();
  private nextId = 0;
  private tokens = new Map<string, { value: unknown; n: number }>();

  /** A number for an object that is itself an input (the solved ground): the same object, the same number; never
   *  given to another object. For what is too large to compare and is never changed once made. */
  idOf(o: object | null | undefined): number {
    if (!o) return 0;
    let n = this.ids.get(o);
    if (!n) this.ids.set(o, (n = ++this.nextId));
    return n;
  }

  /** A number for a value many results depend on, compared once a build: the same number as last time when the
   *  value is the same as last time, else one never given before. */
  token(name: string, value: unknown): number {
    const t = this.tokens.get(name);
    if (t && !this.off && same(t.value, value)) return t.n;
    const n = ++this.nextId;
    this.tokens.set(name, { value: this.off ? undefined : copyOf(value), n });
    return n;
  }

  /** A build begins. `world` is what every kept result depends on besides its own inputs (the materials, the
   *  defaults, where files are read from): when it is not the same as last time, everything kept is dropped. */
  begin(world: unknown): void {
    this.turn++;
    if (this.off) return;
    if (!same(this.world, world)) {
      for (const k of this.kinds) k.clear();
      this.world = copyOf(world);
    }
  }

  /** How often a build had to start again with nothing kept (see `forget`): never, in a correct build. */
  broken = 0;

  /** Everything kept is dropped: something added to a kept mesh, so the build is made again from nothing. */
  forget(): void {
    this.broken++;
    for (const k of this.kinds) k.clear();
    this.world = undefined;
    this.tokens.clear();
  }

  /** A build ended: what the last builds did not use is dropped. */
  end(): void { for (const k of this.kinds) k.sweep(this.turn); }

  /** How much was made and taken, by kind (the guard and `studio.perf`). */
  work(): Record<string, { made: number; kept: number; held: number }> {
    const out: Record<string, { made: number; kept: number; held: number }> = {};
    for (const [name, k] of this.named) out[name] = { made: k.made, kept: k.kept, held: k.size };
    return out;
  }
}
