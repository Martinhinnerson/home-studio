// What one step of undo or redo changed (#339), from the raw house before and after. Pure. Entries are matched by
// what they are, never by their place in a list: equal ones first, then the same `id` or room key, then the most
// alike of what is left, so an entry put in or taken out does not make the later ones look changed.
/** One thing of the house file, on one side of the change. */
export interface Thing {
  /** a floor's id, 'site', or 'roof' for anything of the roofs */
  level: string;
  list: string;
  /** its src in that house file: "ground.walls[2].openings[0]" */
  src: string;
  raw: any;
}
export interface Altered { kind: 'altered' | 'added' | 'removed'; before?: Thing; after?: Thing }

/** A wall's own lists, compared on their own. */
const INNER = ['openings', 'electrical'];
const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const identity = (v: any): string | null => (isObj(v) ? String(v.id ?? v.key ?? '') || null : null);
/** An entry as compared: without a wall's openings and points. */
const own = (v: any, list: string) => JSON.stringify(list === 'walls' && isObj(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => !INNER.includes(k))) : v);
const whole = (v: any) => JSON.stringify(v);

/** How alike two entries are, 0 to 1: the share of their fields that are equal. */
function alike(a: any, b: any): number {
  if (!isObj(a) || !isObj(b)) return 0;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let same = 0;
  for (const k of keys) if (whole(a[k]) === whole(b[k])) same++;
  return keys.size ? same / keys.size : 0;
}

/** Pairs of [before index, after index]; -1 where there is no partner. Only those that differ are returned. */
export function matchEntries(before: any[], after: any[]): [number, number][] {
  const left = new Set(before.keys()), right = new Set(after.keys()), pairs: [number, number][] = [];
  const take = (i: number, j: number) => { left.delete(i); right.delete(j); };
  // equal entries, in order: unchanged
  const exact = new Map<string, number[]>();
  after.forEach((v, j) => { const k = whole(v); const list = exact.get(k); if (list) list.push(j); else exact.set(k, [j]); });
  before.forEach((v, i) => { const j = exact.get(whole(v))?.shift(); if (j !== undefined) take(i, j); });
  // the same id or key
  const named = new Map<string, number>();
  for (const j of right) { const id = identity(after[j]); if (id) named.set(id, j); }
  for (const i of [...left]) {
    const id = identity(before[i]), j = id ? named.get(id) : undefined;
    if (j !== undefined && right.has(j)) { pairs.push([i, j]); take(i, j); }
  }
  // a room that got an id (an edit gives it one) still has its key
  const key = (v: any) => (isObj(v) && typeof v.key === 'string' ? v.key : null);
  for (const i of [...left]) {
    const k = key(before[i]), j = k === null ? undefined : [...right].find((x) => key(after[x]) === k && !(before[i].id && after[x].id));
    if (j !== undefined) { pairs.push([i, j]); take(i, j); }
  }
  // the most alike of the rest; in a big rewrite, in order
  const even = left.size === right.size;
  const may = (i: number, j: number) => !(identity(before[i]) && identity(after[j])) && before[i]?.type === after[j]?.type;
  const oneNamed = (i: number, j: number) => !!identity(before[i]) !== !!identity(after[j]);
  if (left.size * right.size <= 10000) {
    const scored: [number, number, number][] = [];
    for (const i of left) for (const j of right) {
      if (!may(i, j)) continue;
      const score = alike(before[i], after[j]);
      if (oneNamed(i, j) && score < 0.5) continue;           // it got an id or lost it; otherwise it must be much the same
      // nothing in common is one thing gone and another come, unless the counts say each was changed
      if (score > 0 || even) scored.push([score - Math.abs(i - j) * 1e-6, i, j]);
    }
    for (const [, i, j] of scored.sort((a, b) => b[0] - a[0])) if (left.has(i) && right.has(j)) { pairs.push([i, j]); take(i, j); }
  } else {
    const rest = [...right];
    for (const i of [...left]) { const j = rest.shift(); if (j !== undefined) { pairs.push([i, j]); take(i, j); } }
  }
  for (const i of left) pairs.push([i, -1]);
  for (const j of right) pairs.push([-1, j]);
  return pairs;
}

interface Holder { level: string; prefix: string; value: any }

/** The floors and the garden, by what they are called in a src. */
function holders(raw: any): Map<string, Holder> {
  const out = new Map<string, Holder>();
  (Array.isArray(raw?.floors) ? raw.floors : []).forEach((f: any, i: number) => {
    if (!isObj(f)) return;
    const id = String(f.id ?? `floor${i}`);
    out.set(f.kind === 'roof' ? 'roof' : id, { level: f.kind === 'roof' ? 'roof' : id, prefix: id, value: f });
  });
  if (isObj(raw?.site)) {
    const { roofs: _r, roof: _o, ...site } = raw.site;
    out.set('site', { level: 'site', prefix: 'site', value: site });
  }
  return out;
}

/** The roofs wherever the file keeps them: the roof level, else site.roofs or site.roof. */
function roofs(raw: any): { prefix: string; list: any[] } {
  const floor = (Array.isArray(raw?.floors) ? raw.floors : []).find((f: any) => f?.kind === 'roof');
  if (floor) return { prefix: `${floor.id}.roofs`, list: Array.isArray(floor.roofs) ? floor.roofs : [] };
  if (Array.isArray(raw?.site?.roofs)) return { prefix: 'site.roofs', list: raw.site.roofs };
  return { prefix: 'site.roof', list: isObj(raw?.site?.roof) ? [raw.site.roof] : [] };
}

/** Everything that differs between two versions of the house file, one entry per thing. */
export function diffHouse(before: any, after: any): Altered[] {
  const out: Altered[] = [];
  const compare = (level: string, list: string, a: any[], b: any[], src: [(i: number) => string, (i: number) => string]) => {
    if (whole(a) === whole(b)) return;
    const thing = (side: 0 | 1, i: number): Thing => ({ level, list, src: src[side](i), raw: (side ? b : a)[i] });
    for (const [i, j] of matchEntries(a, b)) {
      if (i < 0) { out.push({ kind: 'added', after: thing(1, j) }); continue; }
      if (j < 0) { out.push({ kind: 'removed', before: thing(0, i) }); continue; }
      if (own(a[i], list) !== own(b[j], list)) out.push({ kind: 'altered', before: thing(0, i), after: thing(1, j) });
      if (list === 'walls') for (const k of INNER) {
        compare(level, k, a[i]?.[k] ?? [], b[j]?.[k] ?? [], [(n) => `${src[0](i)}.${k}[${n}]`, (n) => `${src[1](j)}.${k}[${n}]`]);
      }
    }
  };
  const was = holders(before), is = holders(after);
  for (const key of new Set([...was.keys(), ...is.keys()])) {
    const a = was.get(key), b = is.get(key), level = (b ?? a)!.level;
    for (const list of new Set([...Object.keys(a?.value ?? {}), ...Object.keys(b?.value ?? {})])) {
      if (level === 'roof') break;                       // the roofs are compared below
      const x = a?.value[list], y = b?.value[list];
      const objects = (v: any) => v === undefined || (Array.isArray(v) && v.every(isObj));
      if (!objects(x) || !objects(y)) continue;
      compare(level, list, x ?? [], y ?? [], [(i) => `${a?.prefix}.${list}[${i}]`, (i) => `${b?.prefix}.${list}[${i}]`]);
    }
  }
  const r = roofs(before), s = roofs(after);
  const at = (prefix: string) => (i: number) => (prefix === 'site.roof' ? prefix : `${prefix}[${i}]`);
  compare('roof', 'roofs', r.list, s.list, [at(r.prefix), at(s.prefix)]);
  return out;
}
