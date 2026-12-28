// #808: a thing is the same thing whatever ids it got: matched by uid first, then key, id, its content, its name, and by its
// place only when nothing else could be meant. The merge uses the same keys, so it is held against made-up edits whose
// truth is known: it combines what differs, asks when both changed one thing, and never mixes two things.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parse, stringify } from 'yaml';
import { diffElements, elements, mergeAlt, pairList, selectChanges, stampIds } from '../src/core/alternatives.ts';
import { diffSnapshots } from '../src/core/snapshots.ts';
import { describeDiff } from '../src/app/versions-words.ts';

const count = (from: any, to: any) => { const c = diffElements(from, to), n = (op: string) => c.filter((x) => x.op === op && !x.ids).length; return { added: n('add'), changed: n('change'), removed: n('remove'), ids: c.filter((x) => x.ids).length }; };
const house = (floor: Record<string, unknown>) => ({ house: 'Made up', floors: [{ id: 'g', z: 0, ...floor }] });
const text = (floor: Record<string, unknown>) => stringify(house(floor));
const box = (at: number[], more: object = {}) => ({ type: 'box', at, size: [1, 0.6, 0.8], ...more });

describe('which thing is which', () => {
  test('the probe of the review: two things only got an id, one moved: 1 changed, 0 added, 0 removed', () => {
    const was = house({ walls: [{ from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }], furniture: [{ type: 'box', name: 'Cabinet', at: [3, 2] }, { uid: 'u-77', type: 'box', name: 'Shelf', at: [1, 1] }] });
    const is = house({ walls: [{ id: 'w1', from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }], furniture: [{ id: 'cabinet', type: 'box', name: 'Cabinet', at: [3, 2] }, { id: 'shelf', uid: 'u-77', type: 'box', name: 'Shelf', at: [1, 1.5] }] });
    expect(count(was, is)).toEqual({ added: 0, changed: 1, removed: 0, ids: 2 });
    expect(count(is, was)).toMatchObject({ added: 0, removed: 0 });
  });
  test('stamping ids on a whole house changes nothing in it', () => {
    for (const f of ['test/fixtures/editor/house.yaml', 'test/fixtures/ha/house.yaml', 'test/fixtures/buildings/house.yaml', 'test/fixtures/semantic/house.yaml']) {
      const raw = readFileSync(f, 'utf8'), stamped = stampIds(raw), n = count(parse(raw), parse(stamped));
      expect([f, n.added, n.changed, n.removed]).toEqual([f, 0, 0, 0]);
      const none = { house: '', alts: {}, assets: {} }, d = diffSnapshots({ text: raw, manifest: none }, { text: stamped, manifest: none });
      expect(describeDiff(d, raw, stamped)).toEqual({ added: [], changed: [], removed: [], other: [] });         // History says so too
    }
  });
  test('uid before id; two ids are two things, however alike', () => {
    expect(pairList([{ uid: 'u', id: 'a' }, { id: 'b' }], [{ id: 'a' }, { uid: 'u', id: 'b2' }]).map((p) => p?.at)).toEqual([undefined, 0]);
    expect(pairList([box([1, 1], { id: 'a' })], [box([1, 1], { id: 'b' })])).toEqual([undefined]);
  });
  test('a thing taken out does not make the later ones look changed', () => {
    const l = [box([1, 1]), box([2, 2]), box([3, 3])];
    expect(count(house({ furniture: l }), house({ furniture: l.slice(1) }))).toMatchObject({ added: 0, changed: 0, removed: 1 });
  });
  test('when it cannot be known which of two it is, neither is matched', () => {
    // one of two boxes went and the other moved: which one is not known
    expect(pairList([box([1, 1]), box([2, 2])], [box([5, 5])])).toEqual([undefined]);
    // another kind of thing at the same place in the list is another thing
    expect(pairList([box([1, 1])], [{ type: 'sofa', at: [1, 1], size: [1, 0.6, 0.8] }])).toEqual([undefined]);
    expect(pairList([box([1, 1], { name: 'Bench' })], [{ id: 'bench', type: 'plant', name: 'Bench' }])).toEqual([undefined]);
  });
  test('a wall that got an id and a new end is one changed wall, also when it was written short', () => {
    const to = house({ walls: [{ id: 'w1', from: [0, 0], to: [7, 0] }, { from: [6, 0], to: [6, 4] }] });
    expect(count(house({ walls: [{ from: [0, 0], to: [6, 0] }, { from: [6, 0], to: [6, 4] }] }), to)).toMatchObject({ added: 0, changed: 1, removed: 0 });
    expect(count(house({ walls: [[0, 0, 6, 0], [6, 0, 6, 4]] }), to)).toMatchObject({ added: 0, changed: 1, removed: 0, ids: 0 });
  });
  test('an id given twice hides nothing: both things are seen', () => {
    expect([...elements(house({ walls: [{ id: 'w', from: [0, 0], to: [1, 0] }, { id: 'w', from: [2, 0], to: [3, 0] }] })).keys()].filter((k) => k.includes('/walls/'))).toHaveLength(2);
  });
  test('--only finds a thing by the id it got', () => {
    const c = diffElements(house({ furniture: [box([1, 1], { name: 'Cabinet' })] }), house({ furniture: [box([1, 2], { name: 'Cabinet', id: 'cabinet' })] }));
    expect(selectChanges(c, ['cabinet']).chosen.map((x) => x.key)).toEqual(['g/furniture/name:Cabinet']);
  });
});

describe('the merge', () => {
  const W1 = { id: 'w1', from: [0, 0], to: [6, 0] }, W2 = { id: 'w2', from: [6, 0], to: [6, 4] }, door = { id: 'o1', type: 'door', offset: 1, width: 0.9 };
  const floor = (r: { text?: string }) => parse(r.text!).floors[0];
  test('one side gave it an id, the other moved it: both, when it is surely the same thing', () => {
    const b = { furniture: [box([1, 1], { name: 'Cabinet' })] }, id = { furniture: [box([1, 1], { name: 'Cabinet', id: 'cab' })] }, moved = { furniture: [box([2, 1], { name: 'Cabinet' })] };
    for (const [a, c] of [[id, moved], [moved, id]]) {
      const r = mergeAlt(text(b), text(a!), text(c!));
      expect(r.mode).toBe('rebased');
      expect(floor(r).furniture).toEqual([box([2, 1], { name: 'Cabinet', id: 'cab' })]);
    }
    // without a name the moved one is matched by its place only: asked, never guessed
    const anon = (at: number[], more = {}) => text({ furniture: [box(at, more)] });
    expect(mergeAlt(anon([1, 1]), anon([1, 1], { id: 'cab' }), anon([2, 1])).mode).toBe('conflict');
    // two ids for one thing: asked too
    expect(mergeAlt(text(b), text(id), text({ furniture: [box([1, 1], { name: 'Cabinet', id: 'other' })] })).mode).toBe('conflict');
  });
  test('a list emptied on one side keeps what the other side added', () => {
    const r = mergeAlt(text({ furniture: [box([1, 1], { id: 'a' })] }), text({ furniture: [] }), text({ furniture: [box([1, 1], { id: 'a' }), box([3, 3], { id: 'n' })] }));
    expect(floor(r).furniture.map((f: any) => f.id)).toEqual(['n']);
  });
  test('a wall taken away on one side and given a door on the other is asked, and goes whole either way', () => {
    const b = { walls: [W1, W2] }, gone = { walls: [W2] }, withDoor = { walls: [{ ...W1, openings: [door] }, W2] };
    for (const [a, c] of [[gone, withDoor], [withDoor, gone]] as const) {
      const r = mergeAlt(text(b), text(a), text(c));
      expect(r.conflicts).toMatchObject([{ key: 'g/walls/w1', whole: true }]);
      expect(floor(mergeAlt(text(b), text(a), text(c), { settle: () => 'alternative' })).walls.toSorted((x: any, y: any) => (x.id < y.id ? -1 : 1))).toEqual(a.walls);
      expect(floor(mergeAlt(text(b), text(a), text(c), { settle: () => 'current' })).walls).toEqual(c.walls);
    }
  });
  test('something put on a floor the other side took away is asked', () => {
    const two = (more: object[] = [], up = true) => stringify({ house: 'T', floors: [{ id: 'g', z: 0 }, ...(up ? [{ id: 'up', z: 3, furniture: [box([1, 1], { id: 'a' }), ...more] }] : [])] });
    for (const [a, c] of [[two([], false), two([box([2, 2], { id: 'n' })])], [two([box([2, 2], { id: 'n' })]), two([], false)]] as const) expect(mergeAlt(two(), a, c).conflicts).toMatchObject([{ key: 'up/floor', whole: true }]);
  });
  test('walls written short are merged like the others', () => {
    const b = [[0, 0, 6, 0], [6, 0, 6, 4]], c = { walls: b, furniture: [box([2, 2])] };
    expect(floor(mergeAlt(text({ walls: b }), text({ walls: [...b, { id: 'w9', from: [1, 1], to: [2, 2] }] }), text(c))).walls).toHaveLength(3);
    expect(floor(mergeAlt(text({ walls: b }), text({ walls: [[0, 0, 7, 0], b[1]] }), text(c))).walls[0]).toEqual({ from: [0, 0], to: [7, 0] });
  });
  test('each conflict can be settled its own way', () => {
    const f = (a: number, b: number) => text({ furniture: [box([a, 1], { id: 'a' }), box([b, 1], { id: 'b' })] });
    const r = mergeAlt(f(1, 2), f(3, 4), f(5, 6), { settle: (k) => (k.endsWith('/a') ? 'alternative' : 'current') });
    expect(floor(r).furniture.map((x: any) => x.at[0])).toEqual([3, 6]);
    expect(mergeAlt(f(1, 2), f(3, 4), f(5, 6), { settle: (k) => (k.endsWith('/a') ? 'current' : undefined) }).conflicts.map((c) => c.key)).toEqual(['g/furniture/b']);
  });

  // ---- made-up edits with a known truth --------------------------------------------------------------------------
  // Every thing has a number that is never written to the file, and every place is new, so a text tells which thing it is.
  type T = { n: number; v: any; o?: T[] };
  const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const strip = (v: any) => { const { id: _i, uid: _u, openings: _o, ...rest } = Array.isArray(v) ? { from: v.slice(0, 2), to: v.slice(2) } : v; return JSON.stringify(rest); };
  function round(seed: number) {
    const r = rng(seed), who = new Map<string, number>(), ids = new Map<string, number>();
    let next = 0, idn = 0, spot = 0;
    const put = (t: T): T => { who.set(strip(t.v), t.n); if (t.v.id) ids.set(t.v.id, t.n); return t; };
    const id = (p: number) => (r() < p ? { id: `i${idn++}` } : {});
    const opening = () => put({ n: next++, v: { type: r() < 0.5 ? 'door' : 'window', offset: ++spot, width: 1, ...id(0.3) } });
    const wall = () => put({ n: next++, v: { from: [++spot, 0], to: [++spot, 0], ...id(0.4) }, o: r() < 0.5 ? [opening()] : [] });
    // (a name is an identity: a new thing never takes the name of one that was there)
    const item = (named: () => string) => put({ n: next++, v: { ...box([++spot, 1]), ...id(0.3), ...(r() < 0.4 ? { name: named() } : {}) } });
    const base = { f: Array.from({ length: Math.floor(r() * 4) }, () => item(() => `N${Math.floor(r() * 3)}`)), w: Array.from({ length: 1 + Math.floor(r() * 4) }, wall) };
    const edit = (l: T[], make: () => T, move: (v: any) => any): T[] => [...l.flatMap((t) => {
      const x = r(), got = t.v.id ? {} : id(0.5), o = t.o && edit(t.o, opening, (v) => ({ ...v, offset: ++spot }));
      return x < 0.12 ? [] : [put({ n: t.n, v: x < 0.35 ? { ...move(t.v), ...got } : x < 0.5 ? { ...t.v, ...got } : t.v, ...(o ? { o } : {}) })];
    }), ...(r() < 0.3 ? [make()] : [])];
    const side = () => ({ f: edit(base.f, () => item(() => `New ${next}`), (v) => ({ ...v, at: [++spot, 1] })), w: edit(base.w, wall, (v) => (r() < 0.6 ? { ...v, to: [++spot, 0] } : { ...v, from: [++spot, 0], to: [++spot, 0] })) });
    const A = side(), C = side();
    const short = (v: any, o: T[]) => (seed % 3 === 0 && !v.id && !o.length ? [...v.from, ...v.to] : { ...v, ...(o.length ? { openings: o.map((x) => x.v) } : {}) });
    const file = (s: typeof base) => text({ walls: s.w.map((t) => short(t.v, t.o!)), furniture: s.f.map((t) => t.v) });
    /** thing -> what it is, and the wall it is in */
    const flat = (s: typeof base) => new Map([...s.f, ...s.w.flatMap((w) => [w, ...w.o!.map((o) => ({ ...o, on: w.n }))])].map((t) => [t.n, { c: strip(t.v), on: (t as any).on as number | undefined }]));
    const b = flat(base), a = flat(A), c = flat(C), want: string[] = [];
    let both = false;                                                  // both sides changed one thing, each its own way
    for (let n = 0; n < next; n++) {
      const [x, y, z] = [b.get(n)?.c, a.get(n)?.c, c.get(n)?.c], on = (a.get(n) ?? c.get(n) ?? b.get(n))?.on;
      if (y !== x && z !== x && y !== z) both = true;
      const now = y === x ? z : y;
      if (now === undefined) continue;
      if (on !== undefined && b.has(on) && !(a.has(on) && c.has(on))) { if ((y !== undefined && y !== x) || (z !== undefined && z !== x)) both = true; continue; }
      want.push(`${on ?? ''}>${now}`);
    }
    return { files: [file(base), file(A), file(C)] as const, both, want: want.sort(), who, ids };
  }
  test('1500 pairs of random edits to walls, doors and furniture: right or asked, never two things mixed', () => {
    let combined = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const { files, both, want, who, ids } = round(seed), m = mergeAlt(...files);
      if (m.text === undefined) continue;                              // asked: always allowed
      combined++;
      expect([seed, both]).toEqual([seed, false]);
      const f = parse(m.text).floors[0], got: string[] = [];
      const take = (v: any, on: number | '') => { if (v.id) expect([seed, v.id, ids.get(v.id)]).toEqual([seed, v.id, who.get(strip(v))]); got.push(`${on}>${strip(v)}`); };
      for (const v of f.furniture ?? []) take(v, '');
      for (const w of f.walls ?? []) { take(w, ''); for (const o of w.openings ?? []) take(o, who.get(strip(w))!); }
      expect([seed, got.sort()]).toEqual([seed, want]);
    }
    expect(combined).toBeGreaterThan(300);
  });
  test('what is asked does not depend on which side is which, and a settled merge has no question left', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const [b, a, c] = round(seed).files, keys = (r: { conflicts: { key: string }[] }) => r.conflicts.map((x) => x.key).sort();
      expect([seed, keys(mergeAlt(b, a, c))]).toEqual([seed, keys(mergeAlt(b, c, a))]);
      for (const side of ['alternative', 'current'] as const) expect(mergeAlt(b, a, c, { settle: () => side }).text).toBeString();
    }
  });
});
