import { describe, expect, test } from 'bun:test';
import { editFree, freeDims, FREE } from '../src/app/free-dims.ts';
import { dimAt, isSaved, layoutDims } from '../src/app/plan-autodims-layout.ts';
import { planDimensions } from '../src/core/auto-dims.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';

const HOUSE = `house: Test
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    plan_dimensions:
      - {a: [1, 1], b: [5, 1], offset: 0.6}
      - {a: [2, 2], b: [2, 2], offset: 0}
      - {a: [3, 0.5], b: [3, 3.5], offset: -0.4}
`;
const list = (doc: HouseDocument) => (doc.raw() as any).floors[0].plan_dimensions;
const layout = (doc: HouseDocument, mpp = 0.01) => {
  const f = normalize(doc.raw()).floors[0], plan = planDimensions(f);
  return layoutDims({ ...plan, chains: [] }, plan.ext!, freeDims(list(doc)), { mpp, width: (s) => s.length * 6 });
};

describe('fixed plan dimensions in the drawn plan (#920)', () => {
  test('each drawable one is laid out with its place in the list, its length as the figure and its offset', () => {
    const doc = HouseDocument.parse(HOUSE), items = layout(doc);
    expect(items.map((i) => i.key)).toEqual([FREE + 0, FREE + 2]);         // the one with both ends on one point is left out
    const [a, b] = items;
    expect(a.kind).toBe('free');
    expect(isSaved(a)).toBe(true);
    expect(a.length).toBe(4);
    expect(a.offset).toBe(0.6);
    expect(a.figures[0].text).toContain('4');
    expect(b.length).toBe(3);
    // the line stands offset to the left of a→b: north of the first (screen y is down)
    expect(a.lines[0][1]).toBeCloseTo(-(1 + 0.6) / 0.01);
  });

  test('a point on the line or the figure finds it', () => {
    const items = layout(HouseDocument.parse(HOUSE));
    expect(dimAt(items, 300, -160, 6)?.key).toBe(FREE + 0);
    const f = items[1].figures[0];
    expect(dimAt(items, f.x, f.y, 6)?.key).toBe(FREE + 2);
    expect(dimAt(items, 300, -300, 6)).toBeNull();
  });

  test('its offset is set to the millimetre and it is deleted, the list with the last one', () => {
    const doc = HouseDocument.parse(HOUSE);
    expect(editFree(doc, 0, FREE + 2, { offset: -1.23456 })).toBe(true);
    expect(list(doc)[2]).toEqual({ a: [3, 0.5], b: [3, 3.5], offset: -1.235 });
    expect(editFree(doc, 0, FREE + 1, { offset: 1 })).toBe(false);          // not one that can be drawn
    expect(editFree(doc, 0, FREE + 9, { remove: true })).toBe(false);
    expect(editFree(doc, 0, 'd1', { remove: true })).toBe(false);
    expect(editFree(doc, 0, FREE + 0, { remove: true })).toBe(true);
    expect(list(doc).length).toBe(2);
    const one = HouseDocument.parse(HOUSE.replace(/    plan_dimensions:[\s\S]*$/, '    plan_dimensions: [{a: [0, 0], b: [1, 0], offset: 0.5}]\n'));
    expect(editFree(one, 0, FREE + 0, { remove: true })).toBe(true);
    expect(list(one)).toBeUndefined();
    expect(one.toString()).not.toContain('plan_dimensions');
  });

  test('a list that is not one gives nothing', () => {
    expect(freeDims(undefined)).toEqual([]);
    expect(freeDims({ a: [0, 0] })).toEqual([]);
    expect(freeDims([{ a: [0, 0], b: [1, 0] }])).toEqual([]);
  });
});
