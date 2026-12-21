import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { planPick, planPicks, planScene } from '../src/app/plan-pick.ts';

const yaml = `house: Pick
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.2, openings: [{type: door, offset: 1, width: 0.9}]}
      - {from: [6, 0], to: [6, 4], thickness: 0.2}
      - {from: [6, 4], to: [0, 4], thickness: 0.2}
      - {from: [0, 4], to: [0, 0], thickness: 0.2}
    rooms:
      - {key: studio, name: Studio, rects: [[0, 0, 6, 4]]}
    stairs:
      - {rect: [4, 2.5, 5, 3.8], up: n}
    furniture:
      - {id: cabinet, type: box, at: [3, 2], size: [1, 0.6, 0.8]}
      - {id: turned, type: box, at: [1.5, 2.5], size: [1, 0.2, 0.8], rot: 90}
`;

function scene() {
  const doc = HouseDocument.parse(yaml);
  const house = doc.house({ dir: '.' });
  return planScene(doc.raw(), house.floors[0], 0);
}

test('an opening wins over its host wall, the wall over the room beside it', () => {
  const s = scene();
  expect(planPick(s, [1.4, 0.02], { tol: 0.05 })).toMatchObject({ layer: 'openings', wall: 'main.walls[0]', index: 0 });
  expect(planPick(s, [3, 0.02], { tol: 0.05 })).toMatchObject({ layer: 'walls', src: 'main.walls[0]' });
  // A near miss inside the room, within the screen tolerance, still finds the wall face.
  const near = planPick(s, [3, 0.13], { tol: 0.05 })!;
  expect(near).toMatchObject({ layer: 'walls', src: 'main.walls[0]' });
  expect(near.side).toBeGreaterThan(0);
  expect(planPick(s, [3, 0.3], { tol: 0.05 })).toMatchObject({ layer: 'rooms', src: 'main.rooms[0]' });
});

test('items before the room, the room through items when rooms are active or items hidden', () => {
  const s = scene();
  expect(planPick(s, [3, 2], { tol: 0.05 })).toMatchObject({ layer: 'items', uid: 'cabinet' });
  expect(planPick(s, [3, 2], { tol: 0.05, active: 'rooms' })).toMatchObject({ layer: 'rooms' });
  expect(planPick(s, [3, 2], { tol: 0.05, hidden: ['items'] })).toMatchObject({ layer: 'rooms' });
  // Rotated footprint: 1 m along y after a quarter turn.
  expect(planPick(s, [1.5, 2.95], { tol: 0.02 })).toMatchObject({ uid: 'turned' });
  expect(planPick(s, [1.9, 2.5], { tol: 0.02 })).toMatchObject({ layer: 'rooms' });
  expect(planPick(s, [4.5, 3], { tol: 0.02 })).toMatchObject({ layer: 'stairs', src: 'main.stairs[0]' });
});

test('handles first, hidden layers never, only limits the layers', () => {
  const s = scene();
  expect(planPick(s, [0.05, 0.05], { tol: 0.1, handles: ['main.walls[0]'] })).toMatchObject({ handle: 'from', src: 'main.walls[0]' });
  expect(planPick(s, [3, 0], { tol: 0.05, hidden: ['walls', 'openings'] })).toMatchObject({ layer: 'rooms' });
  expect(planPick(s, [1.4, 0], { tol: 0.05, only: ['walls'] })).toMatchObject({ layer: 'walls', src: 'main.walls[0]' });
  expect(planPick(s, [9, 9], { tol: 0.05 })).toBeNull();
  expect(planPicks(s, [1.4, 0], { tol: 0.05 }).map(h => h.layer)).toEqual(['openings', 'walls', 'rooms']);
});

test('the active layer goes first', () => {
  const s = scene();
  expect(planPick(s, [3, 0.13], { tol: 0.05, active: 'rooms' })).toMatchObject({ layer: 'rooms' });
  expect(planPick(s, [3, 2.0], { tol: 0.05, active: 'walls' })).toMatchObject({ layer: 'items' });
});
