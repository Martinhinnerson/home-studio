import { describe, expect, test } from 'bun:test';
import { applyCommands } from '../src/app/commands.ts';
import { changeDimensions, dimAt, layoutDims } from '../src/app/plan-autodims-layout.ts';
import { planDimensions } from '../src/core/auto-dims.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';

const HOUSE = `house: Test
floors:
  - id: main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [6, 0], openings: [{type: window, offset: 1, width: 1.2}]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
`;
const floorOf = (doc: HouseDocument) => normalize(doc.raw()).floors[0];
const layout = (doc: HouseDocument, mpp = 0.01) => {
  const f = floorOf(doc), plan = planDimensions(f);
  return { plan, items: layoutDims(plan, plan.ext!, f.dimensions?.linked ?? [], { mpp, width: (s) => s.length * 6 }) };
};
const set = (doc: HouseDocument, dimensions: unknown) => applyCommands(doc, [{ op: 'floor.set', floor: 'main', dimensions }]);
const ids = (doc: HouseDocument) => (doc.raw() as any).floors[0].walls.map((w: any) => w.id);

describe('plan automatic dimensions (#434)', () => {
  test('one item per chain of the plan, outside ones outside, figures at least as long as their text', () => {
    const doc = HouseDocument.parse(HOUSE), { plan, items } = layout(doc);
    expect(items.map((i) => i.key).sort()).toEqual(plan.chains.map((c) => c.key).sort());
    const south = items.find((i) => i.key === 'overall:s')!;
    expect(south.across).toBeLessThan(plan.ext![1]);
    expect(south.figures.length).toBe(1);
  });

  test('zoomed far out, figures that do not fit are left out instead of overlapping', () => {
    const doc = HouseDocument.parse(HOUSE);
    const boxes = layout(doc, 0.08).items.flatMap((i) => i.figures.map((f) => f.box));
    expect(boxes.length).toBeLessThan(layout(doc).items.flatMap((i) => i.figures).length);
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(false);
  });

  test('a point on a figure or a line finds its chain', () => {
    const { items } = layout(HouseDocument.parse(HOUSE));
    const i = items.find((x) => x.key === 'overall:s')!;
    const f = i.figures[0];
    expect(dimAt(items, f.x, f.y, 6)?.key).toBe('overall:s');
    expect(dimAt(items, i.lines[0][0] + 30, i.lines[0][1] + 2, 6)?.key).toBe('overall:s');
    expect(dimAt(items, -5000, -5000, 6)).toBeNull();
  });

  test('hide, move, reset and show again are written through floor.set, keeping the rest of the block', () => {
    const doc = HouseDocument.parse(HOUSE);
    set(doc, { linked: [{ id: 'd1', a: { room: 'studio', side: 'w' }, b: { room: 'studio', side: 'e' }, offset: 0.4 }] });
    const block = () => (doc.raw() as any).floors[0].dimensions;
    const change = (c: Parameters<typeof changeDimensions>[2]) => set(doc, changeDimensions(block(), ids(doc), c));
    change({ move: 'open:walls.0', patch: { offset: 0.5 } });
    expect(block().adjust).toEqual({ 'open:south': { offset: 0.5 } });
    expect(floorOf(doc).dimensions!.adjust['open:walls.0']).toEqual({ offset: 0.5 });
    change({ hide: 'open:walls.0', dropped: layout(doc).plan.dropped });
    expect(layout(doc).plan.chains.some((c) => c.key === 'open:walls.0')).toBe(false);
    change({ showAll: true });
    change({ reset: 'open:walls.0' });
    expect(block().hide).toBeUndefined();
    expect(block().adjust).toBeUndefined();
    expect(block().linked.length).toBe(1);
  });

  test('hiding a chain also hides the copies of it that were left out', () => {
    const doc = HouseDocument.parse(HOUSE);
    const { dropped } = layout(doc).plan;
    expect(dropped['ext:n']).toBe('overall:n');
    set(doc, changeDimensions(undefined, ids(doc), { hide: 'overall:n', dropped }));
    expect(layout(doc).plan.chains.filter((c) => c.side === 'n')).toEqual([]);
  });

  test('an inside chain moved gets its own place, without an offset on top', () => {
    expect(changeDimensions({ adjust: { 'room:studio:w': { offset: 1 } } }, [], { move: 'room:studio:w', patch: { at: 2 } }))
      .toEqual({ adjust: { 'room:studio:w': { at: 2 } } });
  });
});
