import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { loadHouse } from '../src/core/index.ts';
import { areaAt, areas, insideBoxes, litRects, panes, MAX_INSIDE, MAX_RECTS, type ZBox } from '../src/app/realistic-rooms.ts';
import { MAX_BOXES, reachOf, roomUniforms, setBounds, withRoomShaders } from '../src/app/realistic-shader.ts';

const floorOf = (rooms: string, extra = '') => loadHouse(`house: R
floors:
  - id: main
    z: 1
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, openings: [{type: window, offset: 1, width: 1.5}, {type: window, offset: 5.5, width: 1}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
${extra}
    rooms:
${rooms}
`, { dir: '.' }).house.floors[0]!;
const TWO = `      - {key: a, name: A, rects: [[0, 0, 5, 6]]}
      - {key: b, name: B, rects: [[5, 0, 8, 6]]}`;

describe('which room a lamp lights', () => {
  test('a wall between keeps two rooms apart, its door too; no wall makes them one', () => {
    const walled = areas(floorOf(TWO, '      - {from: [5, 0], to: [5, 6], openings: [{type: door, offset: 2, width: 0.9}]}'));
    expect(walled[0]!.group).not.toBe(walled[1]!.group);
    const open = areas(floorOf(TWO));
    expect(open[0]!.group).toBe(open[1]!.group);
    expect(litRects(open, open[1]!)).toHaveLength(2);
    expect(litRects(walled, walled[1]!)).toEqual([[4.95, -0.05, 8.05, 6.05]]);
  });
  test('a lamp outdoors is in no room; one on the wall\'s face finds its room', () => {
    const list = areas(floorOf(TWO, '      - {from: [5, 0], to: [5, 6]}'));
    expect(areaAt(list, [-0.4, 3], 0.25)).toBeNull();
    expect(areaAt(list, [-0.1, 3], 0.25)!.room.key).toBe('a');
    expect(areaAt(list, [6, 3])!.room.key).toBe('b');
  });
  test('an outline is cut into a few rectangles that leave its notch out', () => {
    const list = areas(floorOf('      - {key: l, name: L, points: [[0, 0], [8, 0], [8, 3], [4, 3], [4, 6], [0, 6]]}'));
    const rects = list[0]!.rects;
    expect(rects.length).toBeGreaterThan(1);
    expect(litRects(list, list[0]!).length).toBeLessThanOrEqual(MAX_RECTS);
    expect(areaAt(list, [6, 5])).toBeNull();
    expect(areaAt(list, [2, 5])).not.toBeNull();
  });
});

const within = (boxes: ZBox[], x: number, y: number, z: number) => boxes.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3] && z > b[4] && z < b[5]);

describe('the inside a lamp outdoors is kept out of', () => {
  // rooms to the walls' inner faces, round walls on the lines 0, 5 and 8
  const INNER = `      - {key: a, name: A, rects: [[0.15, 0.15, 4.94, 5.85]]}
      - {key: b, name: B, rects: [[5.06, 0.15, 7.85, 5.85]]}`;
  const floor = floorOf(INNER, '      - {from: [5, 0], to: [5, 6]}');
  const inside = insideBoxes([{ floor, list: areas(floor) }]);
  test('the rooms and the inner walls between them, as one box; the outer walls\' faces are not in it', () => {
    expect(inside).toHaveLength(1);
    expect(within(inside, 1, 3, 1)).toBe(true);               // the floor in a room
    expect(within(inside, 5, 3, 1)).toBe(true);               // under the inner wall, its doorways too
    expect(within(inside, 0.15, 3, 2)).toBe(true);            // the inner face of the outer wall
    expect(within(inside, -0.15, 3, 2)).toBe(false);          // its outer face
    expect(within(inside, -1, 3, 1)).toBe(false);             // the ground, and what a porch roof covers
    expect(within(inside, 1, 3, 4.5)).toBe(false);            // above the floor's height: its roof
  });
  test('floors with one outline share a box; a smaller one above leaves the roof beside it lit', () => {
    const list = areas(floor), up = { ...floor, z: floor.z + floor.height + 0.3 };
    expect(insideBoxes([{ floor, list }, { floor: up, list }])).toHaveLength(1);
    const small = insideBoxes([{ floor, list }, { floor: up, list: list.slice(0, 1) }]);
    expect(within(small, 1, 3, up.z + 1)).toBe(true);
    expect(within(small, 7, 3, up.z + 1)).toBe(false);
  });
  test('a very broken-up house keeps to its number of boxes', () => {
    const rooms = Array.from({ length: 30 }, (_, i) => ({ rects: [[i, i, i + 0.8, i + 0.8]], group: i, room: {} })) as never;
    expect(insideBoxes([{ floor: { ...floor, walls: [] }, list: rooms }]).length).toBeLessThanOrEqual(MAX_INSIDE);
  });
});

describe('windows that glow', () => {
  test('each window faces out of its own room, just off the wall\'s middle', () => {
    const floor = floorOf(TWO, '      - {from: [5, 0], to: [5, 6]}'), list = areas(floor), out = panes(floor, list);
    expect(out.map((p) => p.group)).toEqual([list[0]!.group, list[1]!.group]);
    const [a, b, c] = [0, 3, 6].map((i) => new THREE.Vector3(...out[0]!.triangles.slice(i, i + 3) as [number, number, number]));
    const normal = b!.sub(a!).cross(c!.sub(a!)).normalize();
    expect(normal.y).toBeCloseTo(-1, 5);                     // the wall along y = 0 has the house to its north
    expect(a!.y).toBeLessThan(0);
    const zs = out[0]!.triangles.filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeGreaterThan(1.5);            // floor z 1 and a sill
  });
  test('a lowered wall cuts it off, and a window with no room behind gives none', () => {
    const floor = floorOf(TWO, '      - {from: [5, 0], to: [5, 6]}');
    const zs = panes(floor, areas(floor), 1.25)[0]!.triangles.filter((_, i) => i % 3 === 2);
    expect(Math.max(...zs)).toBeLessThanOrEqual(2.25);
    expect(panes({ ...floor, rooms: [] } as never, [])).toEqual([]);
  });
});

describe('the shaders', () => {
  const copy = THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms) as typeof roomUniforms;
  const chunks = () => [THREE.ShaderChunk.lights_fragment_begin, THREE.ShaderChunk.lights_pars_begin];
  const asImported = chunks();
  test('the chunks are patched only during a realistic draw, one that throws too', () => {
    expect(asImported.join()).not.toContain('uHouse');
    expect(asImported.join()).not.toContain('houseLampReaches');
    const during = withRoomShaders(() => withRoomShaders(chunks));
    expect(during[0]).toContain('houseLampReaches');
    expect(during[1]!.match(/uniform vec4 uHouseLight/g)).toHaveLength(1);
    expect(chunks()).toEqual(asImported);
    expect(() => withRoomShaders(() => { throw new Error('lost context'); })).toThrow('lost context');
    expect(chunks()).toEqual(asImported);
  });
  const box = (x: number): ZBox => [x, 2, x + 1, 4, 0, 2.5], to: [number, number, number, number] = [1, 0, 0, 0];
  test('every lit material\'s copy of the uniforms shares the vectors, so bounds reach them', () => {
    setBounds([null, { boxes: [box(1), box(7)], to }, { boxes: [box(1), box(7)], to }, { boxes: [box(3)], to, out: true }]);
    expect(copy.uHouseLight.value.slice(0, 4).map((v) => v.toArray().slice(0, 3))).toEqual([[0, 0, 0], [1, 2, 1], [1, 2, 1], [0, 1, -1]]);
    expect(copy.uHouseBox.value[1]!.toArray()).toEqual([1, 2, 2, 4]);
    expect(copy.uHouseBoxZ.value[0]!.toArray()).toEqual([0, 2.5, 0, 2.5]);
    setBounds([]);
    expect(copy.uHouseLight.value[1]!.z).toBe(0);
    expect(reachOf(0)).toBeCloseTo(6.501, 6);
  });
  test('with no place left, a room\'s lamp goes out and one kept out is placed first', () => {
    const many = (from: number) => ({ boxes: Array.from({ length: MAX_INSIDE }, (_, i) => box(from + i)), to });
    setBounds([many(0), many(100), { boxes: [box(500)], to }, { ...many(200), out: true }]);
    const w = copy.uHouseLight.value;
    expect(w[3]!.toArray().slice(0, 3)).toEqual([0, MAX_INSIDE, -1]);
    expect(w[0]!.y).toBe(MAX_BOXES - MAX_INSIDE);
    expect([w[1]!.y, w[1]!.z, w[2]!.y, w[2]!.z]).toEqual([0, 1, 0, 1]);
    setBounds([]);
  });
  test('what it adds stays far within the 224 fragment vectors every WebGL2 device has', () => {
    const vectors = Object.values(roomUniforms).reduce((n, u) => n + u.value.length, 0);
    expect(vectors).toBe(80);
  });
});
