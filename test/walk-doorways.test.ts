// Walk mode's map (src/viewer/nav-map.ts) through glass doors (#1024): a made-up house with thick outer walls whose
// room ends at the walls' inner faces, so a doorway has no floor of its own. The walker goes through a sliding patio
// door (its open half), a full-glass door and a narrow one, and is stopped by the patio door's fixed panel, by a fixed
// glass panel down to the floor and by the wall.
import { beforeAll, describe, expect, test } from 'bun:test';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { build, writeHouseGlb } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { BODY, buildNav, fillDoorways, navAt, navSources } from '../src/viewer/nav-map.ts';
import { setNamesSayRole } from '../src/viewer/roles.ts';
import { siteFrom } from '../src/viewer/site.ts';

const HOUSE = `house: Glass doors
floors:
  - id: ground
    name: Ground floor
    z: 0
    height: 2.5
    walls:
      - from: [0, 0]
        to: [9, 0]
        outer: true
        thickness: 0.5
        openings:
          - {type: door, offset: 1, width: 2, style: patio, door: {opens: s}}
          - {type: door, offset: 4, width: 1, style: full-glass, door: {opens: s}}
          - {type: window, offset: 6, width: 1, style: fixed, sill: 0}
          - {type: door, offset: 7.5, width: 0.9, style: full-glass, door: {opens: s, hinge: end}}
      - {from: [9, 0], to: [9, 4], outer: true, thickness: 0.5}
      - {from: [9, 4], to: [0, 4], outer: true, thickness: 0.5}
      - {from: [0, 4], to: [0, 0], outer: true, thickness: 0.5}
    rooms:
      - {key: living, name: Living room, rects: [[0.25, 0.25, 8.75, 3.75]]}
`;

let nav: any;
beforeAll(async () => {
  const { house } = loadHouse(HOUSE, { lenient: true });
  const r = await build(house, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
  const bytes = writeHouseGlb(r), twin = JSON.parse(JSON.stringify(r.twin));
  const gltf: any = await new Promise((ok, fail) => new GLTFLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, '', ok, fail));
  const model = gltf.scene;
  model.updateMatrixWorld(true);
  setNamesSayRole(false);                                // the model carries roles, as the viewer finds when it loads it
  const floors: Record<string, any> = {};
  model.traverse((o: any) => { if (o.userData.floor) floors[o.userData.floor] = { node: o, z: o.userData.floor_z || 0, of: '' }; });
  nav = buildNav('ground', floors, navSources(model), siteFrom(twin));
});

/** Walk north to south at house x from y = 2 (in the room) to y = -2 (the garden), as game mode steps (6 cm, a step
 *  of at most 0.3 m): how far south one gets. Stopped by the door's plane (y = 0) is more than 0.1. */
function walkOut(x: number): number {
  let y = 2, h = navAt(nav, x, -y, null, 0.3, null);
  expect(h).not.toBeNull();
  while (y > -2) {
    const next = navAt(nav, x, -(y - 0.06), h, 0.3, null);
    if (next == null) break;
    y -= 0.06; h = next;
  }
  return y;
}

describe('walking through glass doors (#1024)', () => {
  test('the body is a sensible size', () => {
    expect(BODY).toBeGreaterThanOrEqual(0.15);
    expect(BODY).toBeLessThanOrEqual(0.25);
  });
  test('out through the open half of a sliding patio door', () => expect(walkOut(2.5)).toBeLessThan(-1.9));
  test('out through a full-glass door, 1 m and 0.9 m wide', () => {
    expect(walkOut(4.5)).toBeLessThan(-1.9);
    expect(walkOut(7.95)).toBeLessThan(-1.9);
  });
  test('a full-glass door is wide enough for more than one exact line', () => {
    const through = [4.3, 4.4, 4.5, 4.6, 4.7].filter((x) => walkOut(x) < -1.9);
    expect(through.length).toBeGreaterThanOrEqual(4);
  });
  test('the body keeps clear of the door frame', () => {
    expect(walkOut(4.05)).toBeGreaterThan(0.1);
    expect(walkOut(4.95)).toBeGreaterThan(0.1);
  });
  test("the patio door's fixed panel, a fixed glass panel and the wall stop the walker", () => {
    expect(walkOut(1.5)).toBeGreaterThan(0.1);
    expect(walkOut(6.5)).toBeGreaterThan(0.1);
    expect(walkOut(3.5)).toBeGreaterThan(0.1);
  });
});

describe('fillDoorways', () => {
  const N = -1e9;
  test('a short gap between two floors gets the lower floor; a wall top, a wide hole or a big step none', () => {
    // one row of 12 cells: floor, a 3-cell gap, floor 0.07 higher, an 8-cell hole... and a wall top in the second row
    const row = [0, 0, N, N, N, 0.07, 0.07, N, N, N, N, N, N, N, 0, 0];
    const H = Float32Array.from([...row, 0, 0, N, N, N, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const topped = new Uint8Array(32);
    topped[16 + 3] = 1;
    fillDoorways(H, 16, 2, topped);
    expect(Array.from(H.slice(2, 5))).toEqual([0, 0, 0]);
    expect(Array.from(H.slice(7, 14)).every((v) => v < -1e8)).toBe(true);
    expect(H[16 + 3]).toBeLessThan(-1e8);
    expect(H[16 + 2]).toBeLessThan(-1e8);   // 0 against 0.5: a step too high
  });
});
