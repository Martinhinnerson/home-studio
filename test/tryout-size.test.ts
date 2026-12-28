// The size of each house being tried, in the House tab (#837): the same as putting the design on the house gives, and
// not worked out again when something else in the house is edited (it held the page about 0.2 s a design on every edit).
import { expect, setDefaultTimeout, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { placeOf, sizeOf } from '../src/app/tryout-panel.ts';
import { tryDesign } from '../src/app/tryout-logic.ts';
import { HouseDocument } from '../src/core/document.ts';
import { readings } from '../src/core/normalize.ts';

const PLOT = readFileSync(join(import.meta.dir, 'fixtures/plot-houses/house.yaml'), 'utf8');
const design = (width: number, depth: number, rot = 0) => {
  const alt = tryDesign(PLOT, { name: `d${width}`, title: 'A', spot: 'Guest', at: [-10, -14], rot, source: { kind: 'template', id: 'small-cottage', params: { width, depth } } } as never);
  return { file: `d${width}-${rot}.yaml`, raw: JSON.stringify(alt), alt };
};
/** Just what the section asks of the editor. */
const editor = (text: string) => {
  const doc = HouseDocument.parse(text);
  const ed = { session: 1, revision: 1, doc, fileDoc: doc, raw: doc.raw() };
  return { ed: ed as never, edit(...ops: Record<string, unknown>[]) { applyCommands(doc, ops as unknown as EditCommand[]); ed.revision++; ed.raw = doc.raw(); } };
};

setDefaultTimeout(30_000);

test('the size is the one the house with the design has', () => {
  const { ed } = editor(PLOT);
  for (const d of [design(6, 5), design(7.5, 4.5, 30)]) {
    expect(placeOf(ed, d as never)).not.toBeNull();
    expect(sizeOf(ed, d as never)).toEqual(placeOf(ed, d as never)!.size);
  }
});

test('an edit of the house works no design out again', () => {
  const { ed, edit } = editor(PLOT), d = [design(6, 5), design(8, 5)] as never[];
  const before = d.map((x) => sizeOf(ed, x));
  edit({ op: 'item.copy', id: 'pine', by: [1, 0] });
  const read = readings.count;
  expect(d.map((x) => sizeOf(ed, x))).toEqual(before);
  expect(readings.count - read).toBe(0);
});

test('other default sizes in the house: worked out again, and as placeOf has it', () => {
  const raw = HouseDocument.parse(PLOT).raw() as { defaults?: Record<string, unknown> }, d = design(6, 5) as never;
  const other = editor(PLOT);
  sizeOf(other.ed, d);
  (other.ed as any).fileDoc.set(['defaults'], { ...raw.defaults, outer_wall: 0.5, wall: 0.4 });
  Object.assign(other.ed, { revision: 2, raw: (other.ed as any).fileDoc.raw() });
  expect(sizeOf(other.ed, d)).toEqual(placeOf(other.ed, d)!.size);
});
