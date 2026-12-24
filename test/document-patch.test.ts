// A number written for a number patches the parsed house file in place (#487). The result must be what reading the
// whole new text gives: the same values, and every node in the same place, or a later edit would write in the wrong spot.
import { expect, test } from 'bun:test';
import { Glob } from 'bun';
import { parseDocument, visit } from 'yaml';
import { HouseDocument, type Path } from '../src/core/document.ts';

const ranges = (doc: any) => {
  const out: string[] = [];
  visit(doc, { Node: (_, n: any) => { out.push(`${n.constructor.name} ${n.range}`); } });
  return [`doc ${doc.range}`, ...out];
};
function same(d: HouseDocument): void {
  const fresh = parseDocument(d.toString(), { uniqueKeys: true, prettyErrors: false });
  expect(fresh.errors).toEqual([]);
  expect(d.raw()).toEqual(fresh.toJS());
  expect(ranges((d as any).doc)).toEqual(ranges(fresh));
}
/** Every number, and list of numbers, of a value. */
function numbers(v: any, path: Path = [], out: Path[] = []): Path[] {
  if (typeof v === 'number') out.push(path);
  else if (Array.isArray(v)) {
    if (v.length && v.flat(3).every((x) => typeof x === 'number')) out.push(path);
    v.forEach((x, i) => numbers(x, [...path, i], out));
  } else if (v && typeof v === 'object') for (const k of Object.keys(v)) numbers(v[k], [...path, k], out);
  return out;
}

const HOUSE = `house: P  # name
a: 1 # one
b: [1, 2.5]   # list
c: {x: 3, y: [0, -4], z: }
d:
  - [0, 0, 1, 1]
  -   7
  # between
  - {at: [ 1 , 2 ], n: 5} # end

e: &here 4
f: *here
g:
  - 1
  - 2
h: 0x10
i: 1e3
j: "5"
k: [1, # inside
  2]
l: 12`;

test('hand-made cases: comments, anchors, blocks, odd spacing, the last line without a newline', () => {
  const d = HouseDocument.parse(HOUSE), edits: [Path, unknown][] = [
    [['a'], 1234.567], [['b'], [10, 20]], [['b', 1], 0], [['b'], [1, 2, 3]], [['c', 'x'], -0.5], [['c', 'y', 1], 44.25], [['c', 'z'], 5], [['c', 'z'], 6.125],
    [['d', 0], [1, 2, 3, 4]], [['d', 1], 70], [['d', 2, 'at'], [3, 4]], [['d', 2, 'n'], 55], [['e'], 40], [['g', 0], 100], [['g'], [3, 4]], [['h'], 3], [['i'], 3], [['j'], 3],
    [['k', 0], 11], [['k'], [5, 6]], [['l'], 1], [['l'], 123456], [['a'], 'text'], [['a'], 2]];
  for (const [path, v] of edits) { d.set(path, v); expect(d.get(path)).toEqual(v as any); same(d); }
});

test('random numbers all over real house files', async () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const files = [...new Glob('test/fixtures/**/house.yaml').scanSync('.')].slice(0, 12);
  expect(files.length).toBeGreaterThan(2);
  for (const file of files) {
    let d: HouseDocument;
    try { d = HouseDocument.parse(await Bun.file(file).text()); } catch { continue; }
    const all = numbers(d.raw()).filter((p) => !/^(lat|lon)/.test(String(p.at(-1))));
    if (!all.length) continue;
    for (let i = 0; i < 25; i++) {
      const path = all[Math.floor(rnd() * all.length)]!;
      const change = (v: any): any => (Array.isArray(v) ? v.map(change) : Math.round((rnd() - 0.3) * 10 ** Math.floor(rnd() * 6)) / 1000);
      try { d.set(path, change(d.get(path))); } catch { continue; }
      if (i % 5 === 4) same(d);
    }
    same(d);
  }
});
