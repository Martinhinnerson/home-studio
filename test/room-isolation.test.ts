import { expect, test } from 'bun:test';
import { HouseDocument } from '../src/app/document.ts';
import { ObjectStates } from '../src/app/object-states.ts';
import { boundsRoom, outsideRoom, roomsToIsolate } from '../src/app/room-isolation.ts';

const TEXT = `house: Rooms
site:
  outdoor:
    - {id: bench, type: sofa, at: [20, 2], rot: 0}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2}]}
      - {from: [5, 3], to: [6, 3]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 5, 6]]}
      - {key: hall, name: Hall, rects: [[5, 0, 8, 6]]}
    furniture:
      - {id: sofa, type: sofa, at: [2, 2], rot: 0}
      - {id: coats, type: box, at: [7, 1], rot: 0}
    lamps:
      - {id: hall_lamp, kind: ceiling, at: [6.5, 3]}
      - {id: kitchen_lamp, kind: ceiling, at: [2, 3]}
    motion:
      - {room: kitchen, entity: binary_sensor.a}
      - {room: hall, entity: binary_sensor.b}
  - id: upper
    z: 2.8
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
`;
const doc = HouseDocument.parse(TEXT), raw = doc.raw(), house = doc.house({ dir: '.' });
const hidden = (room: string) => outsideRoom(raw, house.floors[0]!, 0, `ground.rooms[${room === 'kitchen' ? 0 : 1}]`)!.map((p) => p.join('.'));

test('the room keeps its walls, their openings and what stands in it', () => {
  const out = hidden('kitchen');
  // the three outer walls along it and the wall to the hall; not the hall's far wall, nor the partition in the hall
  expect(out.filter((p) => p.startsWith('floors.0.walls'))).toEqual(['floors.0.walls.1', 'floors.0.walls.5']);
  expect(out).toContain('floors.0.rooms.1');
  expect(out).not.toContain('floors.0.rooms.0');
  expect(out).toContain('floors.0.furniture.1');
  expect(out).not.toContain('floors.0.furniture.0');
  expect(out).toContain('floors.0.lamps.0');
  expect(out).not.toContain('floors.0.lamps.1');
  expect(out).toContain('floors.0.motion.1');
  expect(out).not.toContain('floors.0.motion.0');
  expect(out).toContain('floors.1.walls.0');
  expect(out).toContain('site.outdoor.0');
});
test('a partition standing in the room belongs to it', () => {
  expect(hidden('hall')).not.toContain('floors.0.walls.5');
});
test('a wall that only touches a corner, or runs beside the room at a distance, does not bound it', () => {
  const room = [[[0, 0], [5, 0], [5, 6], [0, 6]] as [number, number][]];
  expect(boundsRoom({ from: [5, 6], to: [9, 6], thickness: 0.3 }, room)).toBe(false);
  expect(boundsRoom({ from: [6, 0], to: [6, 6], thickness: 0.1 }, room)).toBe(false);
  expect(boundsRoom({ from: [5.15, 0], to: [5.15, 6], thickness: 0.3 }, room)).toBe(true);
});
test('no such room', () => expect(outsideRoom(raw, house.floors[0]!, 0, 'ground.rooms[9]')).toBeNull());

test('leaving brings back exactly what was hidden before, whatever was hidden meanwhile', () => {
  const states = new ObjectStates();
  const sel = (path: (string | number)[]) => ({ kind: 'item' as const, path, label: '' });
  states.hide(raw, [sel(['floors', 0, 'furniture', 0])]);
  states.isolateRoom(raw, outsideRoom(raw, house.floors[0]!, 0, 'ground.rooms[1]')!, { src: 'ground.rooms[1]', name: 'Hall' });
  expect(states.hidden).toBe(1);                                  // the room is not counted as hidden objects
  expect(states.hides('sofa')).toBe(true);
  expect(states.hides('ground.rooms[0]')).toBe(true);
  expect(states.hides('coats')).toBe(false);
  states.hide(raw, [sel(['floors', 0, 'furniture', 1])]);
  states.showAll();                                              // the person's hides, not the isolation
  expect(states.hides('ground.rooms[0]')).toBe(true);
  expect(states.hidden).toBe(0);                                  // the sofa stays out of sight, as the room is shown
  states.showHouse();
  expect(states.room).toBeNull();
  expect(states.hidden).toBe(1);
  expect(states.hides('sofa')).toBe(true);
  expect(states.hides('ground.rooms[0]')).toBe(false);
  expect(states.hides('coats')).toBe(false);
});
test('another room while isolated: the way back is still the first view', () => {
  const states = new ObjectStates();
  for (const i of [0, 1]) states.isolateRoom(raw, outsideRoom(raw, house.floors[0]!, 0, `ground.rooms[${i}]`)!, { src: `ground.rooms[${i}]`, name: String(i) });
  expect(states.hides('sofa')).toBe(true);
  expect(states.hides('coats')).toBe(false);
  states.showHouse();
  expect(states.hides('sofa')).toBe(false);
});

test('the action search: "isolate" and a room, or a room named exactly', () => {
  const rooms = [{ name: 'Kitchen' }, { name: 'Kids room' }, { name: 'Hall' }];
  expect(roomsToIsolate('isolate ki', rooms)).toEqual({ asked: true, rooms: [{ name: 'Kitchen' }, { name: 'Kids room' }] });
  expect(roomsToIsolate('Isolera rummet hall', rooms).rooms).toEqual([{ name: 'Hall' }]);
  expect(roomsToIsolate('kitchen', rooms)).toEqual({ asked: false, rooms: [{ name: 'Kitchen' }] });
  expect(roomsToIsolate('ki', rooms).rooms).toEqual([]);
  expect(roomsToIsolate('isolate', rooms).rooms).toHaveLength(3);
});
