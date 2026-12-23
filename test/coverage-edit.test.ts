// #392: fov, range, facing and kind of motion sensors and cameras are set with the device and sensor commands,
// checked, and leave comments, ids, entity bindings and the Home Assistant export alone.
import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { loadHouse } from '../src/core/index.ts';
import { houseCoverage } from '../src/core/coverage.ts';
import { validate } from '../src/core/validate.ts';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';

const YAML = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [4, 0]}
    rooms:
      - {key: room, name: Room, rects: [[0, 0, 4, 4]]}
    motion:
      - {room: room, at: [1, 1], entity: binary_sensor.hall}   # by the door
    leaks:
      - {at: [2, 2]}
    devices:
      - {type: box, kind: camera, at: [3, 3], entity: camera.hall}   # the porch camera
      - {type: tv, kind: screen, at: [2, 0.3]}
`;
const run = (doc: HouseDocument, ...c: Record<string, unknown>[]) => applyCommands(doc, c as EditCommand[]);
const floor = (doc: HouseDocument) => (doc.raw() as any).floors[0];
const camera = (doc: HouseDocument) => loadHouse(doc.toString(), { lenient: true }).house.floors[0].devices[0].uid!;

test('set, keep and remove the view of a motion sensor', () => {
  const doc = HouseDocument.parse(YAML);
  run(doc, { op: 'sensor.set', sensor: 'main.motion[0]', kind: 'mmwave', fov: 150, range: '550 cm', facing: -90 });
  expect(floor(doc).motion[0]).toEqual({ room: 'room', at: [1, 1], entity: 'binary_sensor.hall', kind: 'mmwave', fov: 150, range: 5.5, facing: 270 });
  expect(doc.toString()).toContain('# by the door');
  expect(validate(doc.raw())).toEqual([]);
  expect(houseCoverage(loadHouse(doc.toString(), { lenient: true }).house)[0].sensors[0]).toMatchObject({ kind: 'mmwave', fov: 150, range: 5.5, facing: 270, assumed: [] });
  run(doc, { op: 'sensor.set', sensor: 'main.motion[0]', kind: null, fov: null, range: null, facing: null });
  expect(floor(doc).motion[0]).toEqual({ room: 'room', at: [1, 1], entity: 'binary_sensor.hall' });
});

test('set the view of a camera, and add devices and sensors with one', () => {
  const doc = HouseDocument.parse(YAML);
  run(doc, { op: 'device.set', id: camera(doc), fov: 80, range: 12, facing: 225 });
  expect(floor(doc).devices[0]).toMatchObject({ fov: 80, range: 12, facing: 225, entity: 'camera.hall' });
  expect(doc.toString()).toContain('# the porch camera');
  run(doc, { op: 'device.add', floor: 'main', kind: 'camera', at: [1, 3], fov: 90, facing: 0 },
    { op: 'sensor.add', floor: 'main', kind: 'motion', at: [3, 1], fov: 90, range: 4, facing: 135 });
  expect(floor(doc).devices[2]).toMatchObject({ fov: 90, facing: 0 });
  expect(floor(doc).motion[1]).toMatchObject({ fov: 90, range: 4, facing: 135 });
  expect(validate(doc.raw())).toEqual([]);
});

test('bad values and the wrong things are refused, and nothing changes', () => {
  const doc = HouseDocument.parse(YAML), before = doc.toString();
  const bad: Record<string, unknown>[] = [
    { op: 'sensor.set', sensor: 'main.motion[0]', fov: 0 },
    { op: 'sensor.set', sensor: 'main.motion[0]', fov: 361 },
    { op: 'sensor.set', sensor: 'main.motion[0]', range: -1 },
    { op: 'sensor.set', sensor: 'main.motion[0]', facing: 'north' },
    { op: 'sensor.set', sensor: 'main.motion[0]', kind: 'radar' },
    { op: 'sensor.set', sensor: 'main.leaks[0]', fov: 90 },
    { op: 'sensor.add', floor: 'main', kind: 'leak', at: [1, 1], range: 3 },
    { op: 'device.set', id: camera(doc), fov: 'wide' },
    { op: 'device.set', id: camera(doc), facing: 'up' },
    { op: 'device.set', id: loadHouse(YAML, { lenient: true }).house.floors[0].devices[1].uid, fov: 90 },
  ];
  for (const c of bad) {
    expect(() => run(HouseDocument.parse(YAML), c)).toThrow();
  }
  expect(doc.toString()).toBe(before);
});

test('a model is still turned with facing n, s, e or w', () => {
  const doc = HouseDocument.parse(YAML);
  run(doc, { op: 'device.set', id: loadHouse(YAML, { lenient: true }).house.floors[0].devices[1].uid, facing: 'e' });
  expect(floor(doc).devices[1].facing).toBe('e');
  expect(validate(doc.raw())).toEqual([]);
});
