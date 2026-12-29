// The lights of a film's rooms, chosen once for a scene, and the warning where its camera goes through things (#936). No renderer.
import { describe, expect, test } from 'bun:test';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { doorsOnTheWay, openDoors } from '../src/film/doors.ts';
import { atMost, eyesOf, lightsAlong, stagesOf } from '../src/film/lights.ts';
import { filmSeconds, pathMoments, scenesOf, tourMoments, workOf, type Moment } from '../src/film/plan.ts';
import { goesThrough, throughText } from '../src/film/through.ts';
import { indoors } from '../src/geom/camera-place.ts';
import type { V3 } from '../src/geom/mesh.ts';
import { litScene, type Light, type Lights } from '../src/photo/lights.ts';
import { gather } from '../src/photo/scene.ts';

const HOUSE = `
house: Two rooms and a store
site: {ground: false}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [12, 0], outer: true}
      - {from: [12, 0], to: [12, 4], outer: true}
      - {from: [12, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true, openings: [{type: door, offset: 1.5, width: 1, door: {name: Front door, hinge: start, opens: e}}]}
      - {from: [4, 0], to: [4, 4], openings: [{type: door, offset: 1.5, width: 1, door: {name: Middle door, hinge: start, opens: e}}]}
      - {from: [8, 0], to: [8, 4]}
    rooms:
      - {key: hall, name: Hall, rects: [[0, 0, 4, 4]]}
      - {key: den, name: Den, rects: [[4, 0, 8, 4]]}
      - {key: store, name: Store, rects: [[8, 0, 12, 4]]}
    lamps:
      - {name: Den lamp, at: [6, 1], kind: ceiling}
views:
  - {id: far, name: Far off, floor: all, camera: {position: [-9, 2, 1.6], target: [0, 2, 1.6], fov: 50}}
  - {id: out, name: Outside, floor: all, camera: {position: [-6, 2, 1.6], target: [0, 2, 1.6], fov: 50}}
  - {id: den, name: The den, floor: ground, camera: {position: [6, 2, 1.6], target: [7, 2, 1.6], fov: 60}}
  - {id: store, name: The store, floor: ground, camera: {position: [10, 2, 1.6], target: [11, 2, 1.6], fov: 60}}
  - {id: top, name: From above, floor: ground, camera: {position: [4, -6, 9], target: [4, 2, 0]}}
paths:
  - {id: in, duration: 10, views: [out, den]}
  - {id: past, duration: 4, views: [far, out]}
  - {id: wall, duration: 10, views: [den, store]}
`;
const { house } = loadHouse(HOUSE), { nodes: built } = await build(house, { readFile: async () => { throw new Error('no models'); }, lenient: true, modelOnly: true });
const way = (id: string, fps = 10) => pathMoments(house, house.paths!.find((p) => p.id === id)!, fps);
const stage = (m: Moment[], want: Lights = 'auto') => { const nodes = openDoors(built, doorsOnTheWay(house, m)), scenes = scenesOf(house, m); return { nodes, scenes, stages: stagesOf(house, nodes, scenes, m, want) }; };
const rooms = (l: readonly Light[]) => [...new Set(l.map((x) => indoors(house, x.at)?.room?.key))].sort(), power = (l: readonly Light[]) => l.reduce((n, x) => n + x.power[1], 0);

describe('the lights of a scene', () => {
  test('a way from outside into a room has one scene with the rooms it comes to lit from the first frame on, each light once', () => {
    const { nodes, stages } = stage(way('in')), { lights } = stages[0]!;
    expect(stages.length).toBe(1); expect(rooms(lights)).toEqual(['den', 'hall']);              // the store is behind a wall
    expect(new Set(lights.map((l) => l.at.join())).size).toBe(lights.length);
    // as strong as one photo has them: a room seen from many places is not lit many times over
    const one = litScene(house, nodes, gather(nodes), [6, 2, 1.6]).lights, inDen = (l: Light) => indoors(house, l.at)?.room?.key === 'den';
    expect(power(lights.filter(inDen))).toBeCloseTo(power(one.filter(inDen)), 6);
    expect(lights.some((l) => l.shine === 1 && inDen(l))).toBe(true);
  });
  test('each floor gets its plain ceiling once', () => {
    const { nodes, stages } = stage(way('in')), lids = (p: { material: { key?: string } }[]) => p.filter((x) => x.material.key === 'photo:ceiling').length;
    expect(lids(stages[0]!.g.pieces as never)).toBe(lids(litScene(house, nodes, gather(nodes), [6, 2, 1.6]).g.pieces as never));
  });
  test('a film that stays outside, one without lights and a floor seen open from above are as they were', () => {
    expect(stage(way('past')).stages[0]!.lights).toEqual([]); expect(stage(way('in'), 'off').stages[0]!.lights).toEqual([]);
    const g = gather(built), out: V3[] = [[-6, 2, 1.6]]; expect(lightsAlong(house, built, g, out).g).toBe(g);
    const { scenes, stages } = stage(tourMoments(house, 4)), k = scenes.findIndex((s) => s.open); expect(k).toBeGreaterThan(-1); expect(stages[k]!.lights).toEqual([]);
    expect(rooms(stage(way('past'), 'on').stages[0]!.lights)).toEqual(['den', 'hall', 'store']);
  });
  test('the way is asked in each room and now and then, not at every frame', () => {
    const m = way('in', 30), eyes = eyesOf(house, m); expect(eyes.length).toBeLessThan(30);
    for (const k of ['hall', 'den']) expect(eyes.some((e) => indoors(house, e)?.room?.key === k)).toBe(true);
  });
  test('where no room is drawn a soft light stays in its place, and a doorway gets none', () => {
    const bare = { ...house, floors: house.floors.map((f) => ({ ...f, rooms: f.rooms.filter((r) => r.key !== 'den') })) }, eyes = eyesOf(bare, way('in', 30)), g = gather(built);
    const soft = lightsAlong(bare, built, g, eyes).lights.filter((l) => !indoors(bare, l.at)?.room);
    expect(soft.length).toBe(1); expect(soft[0]!.at[0]).toBeGreaterThan(4.5);
  });
});

describe('too many lights', () => {
  const light = (x: number, y: number, p = 1): Light => ({ at: [x, y, 2], power: [p, p, p], aim: [0, 0, -1], inner: 1, outer: -1, soft: 1, shine: 0 });
  const hall = [light(1, 1), light(3, 1), light(1, 3), light(3, 3)], den = [light(5, 1), light(5.5, 1, 2), light(7, 3)], store = [light(9, 1), light(11, 3)], all = [...store, ...den, ...hall];
  test('whole rooms the camera does not come to are left out, the farthest first', () => {
    expect(atMost(house, all, [[2, 2, 1.6]], 9).length).toBe(9);
    for (const n of [8, 7]) expect(rooms(atMost(house, all, [[2, 2, 1.6]], n))).toEqual(['den', 'hall']);
    expect(atMost(house, all, [[2, 2, 1.6]], 6)).toEqual(hall);
  });
  test('rooms it comes to keep their level: lights beside each other become one', () => {
    const got = atMost(house, all, [[2, 2, 1.6], [6, 2, 1.6]], 4); expect(got.length).toBe(4); expect(rooms(got)).toEqual(['den', 'hall']);
    expect(power(got)).toBeCloseTo(power([...hall, ...den])); for (const l of got) expect(all.some((x) => x.at.join() === l.at.join())).toBe(true);
  });
});

test('lights that cost time are in the estimate', () => {
  const m = way('in'), s = scenesOf(house, m), one = m.map(() => 1), dark = workOf(s, m, one, [0]), lit = workOf(s, m, one, [40]);
  expect(lit.lights).toBe(lit.pictures * 40); expect(filmSeconds(lit, 1280, 720, 8, false)).toBeGreaterThan(filmSeconds(dark, 1280, 720, 8, false));
  expect(filmSeconds(lit, 1280, 720, 8, false, 10)).toBe(filmSeconds(dark, 1280, 720, 8, false, 10));          // measured in this very film: they are in it
});

describe('the camera inside something', () => {
  const found = (id: string, fps: number) => { const m = way(id, fps), { scenes, stages } = stage(m); return goesThrough(house, stages, scenes, m); };
  test('a wall between two views is told once, with its time, at any number of frames a second', () => {
    for (const fps of [1, 30]) { const t = found('wall', fps); expect(t.map((x) => x.what)).toEqual(['a wall of the house']); expect(t[0]!.from).toBeGreaterThan(4); expect(t[0]!.to).toBeLessThan(6); }
  });
  test('open doors, rooms and the garden are nothing to warn of', () => { expect(found('in', 30)).toEqual([]); expect(found('past', 30)).toEqual([]); });
  test('the words, with the seconds of the title card', () => {
    expect(throughText({ from: 3.21, to: 3.23, what: 'a wall of the house' }, 3)).toBe('at 6.2 s the camera goes through a wall of the house');
    expect(throughText({ from: 1, to: 2.04, what: "'Oak stairs'" })).toBe("at 1 to 2 s the camera goes through 'Oak stairs'");
  });
});
