// The roof level in the editor (#423): paths and src of roofs in both forms of a file, what the roof
// plan picks, and hiding a roof.
import { expect, test } from 'bun:test';
import { ObjectStates } from '../src/app/object-states.ts';
import { roofPick } from '../src/app/plan-roof.ts';
import { HouseDocument } from '../src/core/document.ts';
import { roofAt, roofIndexOfSrc, roofRef } from '../src/core/roof-level.ts';

const floor = `  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [7, 0], outer: true}
      - {from: [7, 0], to: [7, 7], outer: true}
      - {from: [7, 7], to: [0, 7], outer: true}
      - {from: [0, 7], to: [0, 0], outer: true}
`;
const roof = '{name: Main, type: gable, pitch: 35, dormers: [{side: s, at: 2, width: 1.4}], windows: [{side: n, at: 5, up: 0.6, width: 0.8, height: 1}]}';
const forms = {
  'site.roofs': `house: A\nsite:\n  roofs:\n    - ${roof}\nfloors:\n${floor}`,
  'roof.roofs': `house: B\nfloors:\n${floor}  - id: roof\n    kind: roof\n    roofs:\n      - ${roof}\n`,
};

test('a roof path or src of either form names the same roof and part', () => {
  expect(roofAt(['site', 'roof'])).toEqual({ i: 0 });
  expect(roofAt(['site', 'roofs', 1, 'dormers', 2])).toEqual({ i: 1, k: 2 });
  expect(roofAt(['floors', 3, 'roofs', 1, 'windows', 0])).toEqual({ i: 1, w: 0 });
  expect(roofAt(['floors', 0, 'walls', 1])).toBeNull();
  expect(['site.roof', 'site.roofs[2]', 'roof.roofs[1].windows[0]', 'main.walls[0]', 'site.outdoor[0]'].map(roofIndexOfSrc)).toEqual([0, 2, 1, null, null]);
});

for (const [prefix, text] of Object.entries(forms)) {
  test(`${prefix}: the roof plan picks the parts, then the roof; a hidden roof is not shown`, () => {
    const doc = HouseDocument.parse(text), house = doc.house();
    expect(roofRef(house, 0)).toBe(`${prefix}[0]`);
    expect(roofPick(house, [6.5, 2])).toBe(`${prefix}[0]`);
    expect(roofPick(house, [2, 1.5])).toBe(`${prefix}[0].dormers[0]`);
    expect(roofPick(house, [5, 6.1])).toBe(`${prefix}[0].windows[0]`);
    expect(roofPick(house, [20, 2])).toBeNull();
    const states = new ObjectStates(), path = doc.pathOf(`${prefix}[0]`);
    states.hide(doc.raw(), [{ kind: 'roof', path, src: `${prefix}[0]`, label: 'Roof' }]);
    expect(states.shown(house).site.roofs).toEqual([]);
  });
}
