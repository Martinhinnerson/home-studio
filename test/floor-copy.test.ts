// floor.copy (#630): a storey with the walls of another one, on a made-up house and on the small villa.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { houseChecks } from '../src/core/house-checks.ts';

const VILLA = readFileSync(join(import.meta.dir, '../examples/small-villa/house.yaml'), 'utf8');
const TEXT = `house: Test   # mine
floors:
  - id: ground
    z: 0
    height: 2.6
    walls:
      - {id: south, from: [0, 0], to: [8, 0], outer: true, openings: [{type: door, offset: 1, width: 0.9, door: {name: Front, entity: binary_sensor.front}}, {type: window, offset: 4, width: 1.2}]}
      - {from: [8, 0], to: [8, 6], outer: true, confirmed: [length]}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [4, 0], to: [4, 6], openings: [{type: door, offset: 2, width: 0.8, door: {name: Inner}}]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 6]], area: hall}
      - {key: den, name: Den, rects: [[4, 0, 8, 6]]}
    stairs:
      - {rect: [1, 1, 2, 4.5], up: n}
    furniture:
      - {id: sofa, type: sofa, at: [6, 3], room: ground/den}
    lamps:
      - {id: lamp, kind: ceiling, at: [6, 3], entity: light.den}
  - id: roof
    kind: roof
    roofs:
      - {name: Main, floor: ground, type: gable, ridge: x, pitch: 35}
      - {name: Porch, floor: ground, type: shed, rect: [2, -1.4, 5, -0.1], low: s, pitch: 12}
`;
const run = (c: Record<string, unknown>, text = TEXT) => {
  const r = stageCommands(text, [{ op: 'floor.copy', ...c }] as any), raw = r.document.raw() as any;
  return { r, raw, change: r.changes[0] as any, floor: raw.floors.find((f: any) => f.id === (r.changes[0] as any).id) };
};

test('outer walls: they stand on those below, plain, with one room, and the roof goes up', () => {
  const { r, raw, change, floor } = run({ from: 'ground', id: 'upper', name: 'Upper' });
  expect(raw.floors.map((f: any) => f.id)).toEqual(['ground', 'upper', 'roof']);
  expect(floor).toMatchObject({ name: 'Upper', z: 2.6, height: 2.6 });
  expect(floor.walls.map((w: any) => [w.from, w.to])).toEqual(raw.floors[0].walls.slice(0, 4).map((w: any) => [w.from, w.to]));
  expect(floor.walls.some((w: any) => w.openings || w.confirmed || w.id === 'south')).toBe(false);
  expect(floor.rooms.length).toBe(1);
  expect(r.document.house().floors[1]!.rooms[0]!.rects).toEqual([[0, 0, 8, 6]]);
  expect(raw.floors[2].roofs.map((x: any) => x.floor)).toEqual(['upper', 'ground']);       // the porch stays
  expect(change).toMatchObject({ roofs: ['Main'], rooms: 1, walls: 4, not_copied: ['stairs'], dropped: { certainty_marks: 1 } });
  expect(r.document.toString()).toStartWith('house: Test   # mine');
});

test('everything: new ids and names, nothing bound, references on the new floor', () => {
  const { floor, change, r } = run({ from: 'ground', id: 'Up2', what: 'all' });
  expect(floor.walls.length).toBe(5);
  expect(floor.walls[0].openings.map((o: any) => o.type)).toEqual(['window']);              // no front door in the air
  expect(floor.walls[4].openings[0].door.name).toBe('Inner 2');
  expect(floor.furniture[0].id).not.toBe('sofa');
  expect(floor.furniture[0].room).toBe(`Up2/${floor.rooms[1].key}`);
  expect(JSON.stringify(floor)).not.toMatch(/light\.|binary_sensor|"area"/);
  expect(change.dropped).toMatchObject({ entities: ['light.den'], areas: ['hall'] });
  expect(r.document.house().floors[1]!.building ?? null).toBe(null);
});

test('below: a basement, the house and its roof stay', () => {
  const { raw, floor } = run({ from: 'ground', below: 'ground', id: 'cellar', height: 2.2, gap: 0.3 });
  expect([floor.z, raw.floors[1].z]).toEqual([-2.5, 0]);
  expect(raw.floors[2].roofs[0].floor).toBe('ground');
});

test('refusals say why', () => {
  const no = (c: any, re: RegExp) => expect(() => run(c)).toThrow(re);
  no({ from: 'roof' }, /roof level/);
  no({ from: 'attic' }, /attic/);
  no({ from: 'ground', id: 'ground' }, /already exists/);
  no({ from: 'ground', what: 'some' }, /what is outer/);
});

test('small villa: a third storey over the upper floor, and no new warnings', () => {
  const { r, raw, floor, change } = run({ from: 'upper', id: 'top' }, VILLA);
  expect(raw.floors.map((f: any) => f.id)).toEqual(['ground', 'upper', 'top', 'garage', 'roof']);
  expect(floor.z).toBe(5.3);                       // the slab of the floor below: 0.2 m
  expect(floor.ceiling).toEqual({ knee: 1 });
  expect(raw.floors[1].ceiling).toBeUndefined();
  expect(change.roofs).toEqual(['Roof']);
  const h = r.document.house(), was = HouseDocument.parse(VILLA).house();
  expect(h.floors[2]!.walls.map((w) => w.rect)).toEqual(h.floors[1]!.walls.filter((w) => w.outer).map((w) => w.rect));
  const old = new Set(houseChecks(was).map((x) => x.message));
  expect(houseChecks(h).map((x) => x.message).filter((w) => !old.has(w))).toEqual([]);
});
