// The House tab's "Worth a look" (#584): which of the tour's findings count, and leaving one out.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { applyCommands } from '../src/app/commands.ts';
import { worthALook } from '../src/app/layout-health.ts';

const TEXT = `house: T  # mine
floors:
  - id: ground
    z: 0
    height: 2.5
    rooms:
      - {key: a, name: A, rects: [[0, 0, 5, 4]], floor: oak}
    walls:
      - {from: [0, -0.1], to: [5, -0.1], thickness: 0.2, outer: true, openings: [{type: door, id: front, name: Front door, offset: 2, width: 0.9}]}
      - {from: [0, 4.1], to: [5, 4.1], thickness: 0.2, outer: true}
      - {from: [-0.1, -0.2], to: [-0.1, 4.2], thickness: 0.2, outer: true}
      - {from: [5.1, -0.2], to: [5.1, 4.2], thickness: 0.2, outer: true}
    furniture:
      - {type: table, id: desk, at: [2.4, 0.4], size: [1.2, 0.6, 0.7]}
      - {type: table, id: other, at: [4.5, 3.6], size: [0.8, 0.6, 0.7]}
`;
const list = (doc: HouseDocument) => worthALook(inspectHouse(loadHouse(doc.toString(), { lenient: true }).house).findings, (doc.raw() as any).inspect?.ignore);

test('a blocked front door counts, open sky over a house without a roof does not', () => {
  const doc = HouseDocument.parse(TEXT), found = list(doc);
  expect(found.some((f) => f.detector === 'doors' && f.ids.includes('desk'))).toBe(true);
  expect(found.some((f) => f.detector === 'surfaces')).toBe(false);
  expect(found.every((f) => f.severity !== 'low')).toBe(true);
});

test('one that is left out stays out, and comes back; the rest of the file is as it was', () => {
  const doc = HouseDocument.parse(TEXT), n = list(doc).length, key = list(doc).find((f) => f.detector === 'doors')!.key;
  applyCommands(doc, [{ op: 'inspect.ignore', key }]);
  applyCommands(doc, [{ op: 'inspect.ignore', key }, { op: 'inspect.ignore', key: 'floating' }]);
  expect((doc.raw() as any).inspect.ignore).toEqual([key, 'floating']);
  expect(doc.toString()).toContain('house: T  # mine');
  expect(list(doc).length).toBeLessThan(n);
  applyCommands(doc, [{ op: 'inspect.ignore', key: 'floating', on: false }]);
  applyCommands(doc, [{ op: 'inspect.ignore', key, on: false }]);
  expect(list(doc).length).toBe(n);
  expect(doc.house()).toBeTruthy();
  expect(() => applyCommands(doc, [{ op: 'inspect.ignore' } as any])).toThrow(/key/);
});
