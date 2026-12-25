// Ids are looked up in an index kept per state of the parsed house file (#561). It must never be stale: after every
// way the file can change, findItem answers what reading the whole file again would. And resolving a selection must
// not read the file once per element: the work is counted, not timed.
import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { Glob } from 'bun';
import { selectedIds } from '../src/app/find-select.ts';
import { HouseDocument } from '../src/core/document.ts';
import { uids } from '../src/core/normalize.ts';
import { houseElements } from '../src/core/spatial-filter.ts';

/** findItem as it was before the index: every id made again, the first that fits. `d` is freshly read. */
function slow(d: HouseDocument, uid: string): { path: (string | number)[]; item: any } | null {
  for (const [key, u] of uids(d.raw())) {
    if (u !== uid) continue;
    const [sec, lst, i] = key.split('|');
    const path = d.pathOf(`${sec}.${lst}[${i}]`);
    return { path, item: d.get(path) };
  }
  return null;
}
const attempt = (fn: () => unknown): unknown => { try { return fn(); } catch (e) { return `throws ${(e as Error).message}`; } };
const known = new Set<string>();     // every id seen so far, so ids that are gone are asked for too
function same(d: HouseDocument): void {
  const fresh = HouseDocument.parse(d.toString());
  try { for (const u of uids(fresh.raw()).values()) known.add(u); } catch { /* two with one id */ }
  for (const u of [...known, 'nope']) {
    const want = attempt(() => slow(fresh, u));
    expect(attempt(() => d.findItem(u))).toEqual(want);
    expect(attempt(() => d.hasItem(u))).toEqual(typeof want === 'string' ? want : want !== null);
  }
}
afterEach(() => known.clear());

const HOUSE = `house: T
floors:
  - id: g
    z: 0
    furniture:
      - {id: 5, type: sofa, at: [1, 1]}
      - {type: chair, at: [2, 1]}
      - {type: chair, at: [3, 1]}
      - type: table
        at: [4, 1]
    lamps:
      - {id: lamp, kind: ceiling, at: [2, 2]}
  - id: 7
    z: 3
    furniture:
      - {type: chair, name: 12, at: [2, 1]}
site:
  outdoor:
    - {type: tree, name: Oak, at: [9, 9]}
`;

describe('the id index is never stale', () => {
  const steps: [string, (d: HouseDocument) => void][] = [
    ['a position (number patch)', (d) => d.set(['floors', 0, 'furniture', 0, 'at'], [1.5, 1])],
    ['an id that is a number (number patch)', (d) => d.set(['floors', 0, 'furniture', 0, 'id'], 6)],
    ['a name that is a number (number patch)', (d) => d.set(['floors', 1, 'furniture', 0, 'name'], 13)],
    ['a floor id that is a number (number patch)', (d) => d.set(['floors', 1, 'id'], 8)],
    ['an id as text', (d) => d.set(['floors', 0, 'furniture', 0, 'id'], 'sofa')],
    ['a new id', (d) => d.set(['floors', 0, 'furniture', 1, 'id'], 'own')],
    ['a type', (d) => d.set(['floors', 0, 'furniture', 2, 'type'], 'bench')],
    ['insert first', (d) => d.insert(['floors', 0, 'furniture'], 0, { type: 'chair', at: [0, 0] })],
    ['move', (d) => d.move(['floors', 0, 'furniture'], 0, 3)],
    ['move a floor', (d) => d.move(['floors'], 0, 1)],
    ['remove', (d) => d.remove(['floors', 1, 'furniture', 0])],
    ['moveItem', (d) => d.moveItem('lamp', [3, 3])],
    ['syncEntries', (d) => d.syncEntries(['site', 'outdoor'], [{ type: 'bush', at: [1, 1] }, { type: 'tree', at: [2, 2] }], 'type')],
    ['remove a list', (d) => d.remove(['site', 'outdoor'])],
    ['remove a floor', (d) => d.remove(['floors', 0])],
  ];

  test('after every kind of edit, one after another', () => {
    const d = HouseDocument.parse(HOUSE);
    same(d);
    for (const [name, step] of steps) {
      const before = d.toString();
      step(d);
      expect([name, d.toString() !== before]).toEqual([name, true]);
      same(d);
    }
  });

  test('inside a change listener', () => {
    const d = HouseDocument.parse(HOUSE), seen: unknown[] = [];
    d.onChange(() => seen.push([d.hasItem('5'), d.hasItem('6')]));
    expect(d.hasItem('5')).toBe(true);
    d.set(['floors', 0, 'furniture', 0, 'id'], 6);
    expect(seen).toEqual([[false, true]]);
  });

  test('after an edit that fails halfway and is taken back', () => {
    const d = HouseDocument.parse(HOUSE), text = d.toString();
    same(d);
    // the id is written, and looked up, before the value after it is refused
    let midway = false;
    const bad = { toJSON: () => { midway = d.hasItem('half'); throw new Error('refused'); } };
    expect(() => d.set(['floors', 0, 'furniture', 3], { id: 'half', type: 'table', note: bad })).toThrow('refused');
    expect(midway).toBe(true);
    expect(d.toString()).toBe(text);
    same(d);
  });

  test('two things with one id: refused every time, and found again once it is put right', () => {
    const d = HouseDocument.parse(HOUSE);
    d.set(['floors', 0, 'furniture', 1, 'id'], 'lamp');
    for (let i = 0; i < 2; i++) expect(() => d.findItem('lamp')).toThrow('given twice');
    expect(d.pathOf('g.lamps[0]')).toEqual(['floors', 0, 'lamps', 0]);
    d.set(['floors', 0, 'furniture', 1, 'id'], 'other');
    same(d);
  });

  test('what callers do with an answer or with raw() does not reach the index', () => {
    const d = HouseDocument.parse(HOUSE);
    const hit = d.findItem('lamp')!;
    hit.path.push('x'); hit.item.id = 'changed';
    d.raw().floors.length = 0;
    same(d);
  });

  test('undo, redo and reload read a new document; each keeps its own ids', () => {
    const a = HouseDocument.parse(HOUSE);
    expect(a.hasItem('5')).toBe(true);
    const text = a.toString();
    a.set(['floors', 0, 'furniture', 0, 'id'], 6);
    const undone = HouseDocument.parse(text);
    expect([a.hasItem('5'), a.hasItem('6'), undone.hasItem('5'), undone.hasItem('6')]).toEqual([false, true, true, false]);
  });

  test('random edits of real house files', async () => {
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    let edits = 0;
    for (const file of [...new Glob('test/fixtures/**/house.yaml').scanSync('.')].sort().slice(0, 8)) {
      let d: HouseDocument;
      try { d = HouseDocument.parse(await Bun.file(file).text()); } catch { continue; }
      known.clear();
      for (let k = 0; k < 8; k++) {
        const lists = (d.raw().floors ?? []).flatMap((f: any, i: number) => ['furniture', 'devices', 'lamps'].filter((l) => f?.[l]?.length).map((l) => ({ path: ['floors', i, l], n: f[l].length })));
        if (!lists.length) break;
        const { path, n } = lists[rnd(lists.length)], i = rnd(n);
        try {
          [() => d.remove([...path, i]), () => d.insert(path, i, { type: 'chair', at: [1, 1] }), () => d.move(path, i, rnd(n)), () => d.set([...path, i, 'id'], rnd(50)),
            () => d.set([...path, i, 'name'], `n${rnd(5)}`)][k % 5]();
          edits++;
        } catch { /* refused: must be as it was */ }
        same(d);
      }
    }
    expect(edits).toBeGreaterThan(10);
  });
});

describe('the work of resolving a selection', () => {
  const house = (n: number) => HouseDocument.parse(`house: T\nfloors:\n  - id: g\n    z: 0\n    walls: [[0, 0, 9, 0], [9, 0, 9, 9], [9, 9, 0, 9], [0, 9, 0, 0]]\n    furniture:\n${Array.from({ length: n }, (_, i) => `      - {type: chair, at: [${i}, 1]}\n`).join('')}`);
  /** Times the whole file is read while `fn` runs, and entries looked up. */
  function count(doc: HouseDocument, fn: () => void): { reads: number; asked: number } {
    const spies = [spyOn(doc, 'raw'), spyOn(doc, 'hasItem'), spyOn(doc, 'findItem')];
    fn();
    const [reads, has, find] = spies.map((s) => s.mock.calls.length);
    for (const s of spies) s.mockRestore();
    return { reads, asked: has + find };
  }
  const setup = (n: number) => { const doc = house(n); return { doc, els: houseElements(doc.house(), doc.raw()) }; };
  const pick = (uid: string) => ({ kind: 'item', uid, path: [], label: '' });

  test('the file is read once, however many things there are, and again only after an edit', () => {
    for (const n of [5, 80]) {
      const { doc, els } = setup(n), last = els.at(-1)!.id, ed: any = { doc, selected: [pick(last), { kind: 'wall', src: 'g.walls[0]', path: [] }] };
      const run = () => expect(selectedIds(ed, els)).toEqual({ ids: [last], other: 1 });
      expect(els.length).toBe(n);
      expect(count(doc, run)).toEqual({ reads: 1, asked: n });
      expect(count(doc, run).reads).toBe(0);
      expect(count(doc, () => { for (const e of els) doc.findItem(e.id); }).reads).toBe(0);
      doc.set(['floors', 0, 'furniture', 0, 'at'], [0.5, 1]);
      expect(count(doc, run).reads).toBe(1);
    }
  });

  test('nothing selected: nothing is looked up', () => {
    const { doc, els } = setup(5);
    expect(count(doc, () => expect(selectedIds({ doc, selected: [] } as any, els)).toEqual({ ids: [], other: 0 }))).toEqual({ reads: 0, asked: 0 });
  });
});
