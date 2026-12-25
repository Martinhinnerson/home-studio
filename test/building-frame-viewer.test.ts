// #603, slice 2: the twin and the viewer for a building with a place of its own. Guard 1 of docs/design/buildings.md,
// as in building-frame.test.ts: the cottage turned by rewritten numbers (building.turn) and by its frame
// (building.place) must give the same positions on the site, in twin.json as the viewer reads it and in what the
// viewer works out from it.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import * as THREE from 'three';
import { build } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { boxOnSite, toOwn, toSite } from '../src/core/frame.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import { HouseCore, internals } from '../src/viewer/core.ts';
import { frameOfFloor, siteTwin } from '../src/viewer/frames.ts';
import { COTTAGE } from './fixtures/building/cottage-text.ts';

const readFile = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '..', p.startsWith('library:') ? `library/${p.slice(8)}` : p)).arrayBuffer());
const run = (text: string, ...cmds: unknown[]) => stageCommands(text, cmds as any).document.toString();
const twinOf = async (text: string) => JSON.parse(JSON.stringify((await build(normalize(HouseDocument.parse(text).raw()), { readFile, now: new Date(0) })).twin)) as any;
// Without the cottage's one wall at an angle: twin.walls gives such a wall a rectangle in the wall's own frame, turned
// about the building or not, so two written forms cannot be compared by it.
const POWER = COTTAGE.replace('      - {from: [14, 1], to: [15.5, 5]}\n', '').replace("      - {entity: light.cottage_spots, kind: spots, points: [[13, 2], [13, 4]]}\n", "      - {entity: light.cottage_spots, kind: spots, points: [[13, 2], [13, 4]]}\n    power: [{sensor: sensor.cottage_heater, at: [18, 1.5]}]\n    leaks: [{entity: binary_sensor.cottage_leak, at: [13, 1.6]}]\n");

const r = (v: number) => Math.round((v + 1e-7) * 100) / 100 || 0;
const round = (v: unknown): unknown => (typeof v === 'number' ? r(v) : Array.isArray(v) ? v.map(round) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x)])) : v);
/** A list without its order. */
const set = (v: unknown[]) => v.map((x) => JSON.stringify(round(x))).sort();
const boxes = (t: any, floor: string) => t.walls[floor].map((w: any) => ({ box: boxOnSite(frameOfFloor(t, floor), w.rect), h: w.h }));

/** The viewer's core without a scene: enough for what it works out from the twin's numbers. */
function core(t: any, floor: string): any {
  const c = Object.create(HouseCore.prototype);
  const floors = Object.fromEntries(Object.entries(t.floors as Record<string, any>).map(([k, f]) => [k, { node: {}, z: f.z, lift: 0, of: f.building ?? '', frame: frameOfFloor(t, k) }]));
  Object.defineProperties(c, Object.fromEntries(Object.entries({
    _twin: t, _floors: floors, _site: internals.siteFrom(t), _base: 'ground', _floor: floor, _stack: '',
    _camera: { aspect: 1.6, fov: 35, position: new THREE.Vector3() }, _controls: { target: new THREE.Vector3() },
  }).map(([k, value]) => [k, { value, writable: true }])));
  return c;
}
/** Which points of the cottage's walls are cut away, seen from a camera at `from` degrees round it. */
function cutAt(t: any, from: number): string {
  const c = core(t, 'cottage'), centre = c._centerOf('cottage'), a = (from * Math.PI) / 180, z = t.floors.cottage.z;
  c._camera.position.set(centre.x + Math.sin(a) * 14, 12, centre.z + Math.cos(a) * 14);
  c._controls.target.set(centre.x, z, centre.z);
  c._fullWalls = true; c._smartWalls = true; c._pins = []; c._wallGone = []; c._wallPaint = []; c._stretch = []; c._wallRects = t.walls; c._game = null;
  const v = () => Array.from({ length: 64 }, () => new THREE.Vector4());
  c._cut = { uCutCam: { value: new THREE.Vector3() }, uCutOn: { value: 0 }, uCutIn: { value: 0 }, uCutFull: { value: 0 }, uCutOut: { value: v() }, uCutOutY: { value: v() }, uCutOutN: { value: 0 },
    uCutPin: { value: v() }, uCutPinY: { value: v() }, uCutPinN: { value: 0 }, uCutLow: { value: v() }, uCutLowY: { value: v() }, uCutLowN: { value: 0 },
    uCutGone: { value: v() }, uCutGoneY: { value: v() }, uCutGoneN: { value: 0 }, uPaint: { value: v() }, uPaintY: { value: v() }, uPaintN: { value: 0 }, uPaintC: { value: [] } };
  for (let i = 0; i < 20; i++) c._cutFrame(0.1);
  let out = '';
  for (const y of [z + 0.6, z + 1.9]) for (let x = 6.0137; x < 24; x += 0.23) for (let py = -6.0471; py < 12; py += 0.23) out += c._cutAt(new THREE.Vector3(x, y, -py), false) > 0.5 ? 1 : 0;
  return out;
}

describe('rewritten numbers and a frame give the viewer the same', () => {
  for (const deg of [90, 180, -90]) {
    const pair = Promise.all(['building.turn', 'building.place'].map((op) => twinOf(run(POWER, { op, building: 'Cottage', [op === 'building.turn' ? 'deg' : 'rot']: deg }, { op: 'building.move', building: 'Cottage', by: [3, -2] }))));   // and moved: at is not [0, 0]
    const row = (name: string, f: (t: any) => unknown) => test(`${name}, ${deg}`, async () => {
      const [A, B] = await pair;
      expect(f(siteTwin(B))).toEqual(f(siteTwin(A)) as any);
    });
    row('lamps', (t) => set(t.lamps.map((l: any) => [l.entity, set(l.points), set(l.halo ?? [])])));
    row('rooms', (t) => set(t.rooms.map((x: any) => [x.key, x.center])));
    row('leaks and power', (t) => [set(t.leaks.map((x: any) => x.point)), set(t.power.map((x: any) => x.point))]);
    row('electrical points', (t) => set(t.electrical.points.map((p: any) => [p.id, p.at, p.normal])));
    row('walls, taken to the site', (t) => [set(boxes(t, 'cottage')), set(boxes(t, 'cottage_up'))]);
    row('doors and windows', (t) => set(t.elements.filter((e: any) => e.box).map((e: any) => e.box)));
    row('the site\'s own numbers', (t) => round([t.site.center, t.site.outdoor_center, t.site.footprint]));
    row('where a view of the cottage looks, and how far off', (t) => { const c = core(t, 'cottage'); const p = c._centerOf('cottage'); return round([p.x, p.z, c._viewDist('cottage')]); });
    // (within a point in twenty-five: a wall's box is 1 cm wider across a wall along x than one along y, so the two differ at edges)
    test(`the walls cut away towards the camera, ${deg}`, async () => {
      const [A, B] = await pair;
      for (const from of [0, 100, 200, 300]) {
        const a = cutAt(siteTwin(A), from), b = cutAt(siteTwin(B), from), ones = [...a].filter((x) => x === '1').length;
        expect(ones).toBeGreaterThan(20);
        expect([...a].filter((x, i) => x !== b[i]).length).toBeLessThanOrEqual(ones * 0.04);
      }
    });
    row('the wall at a point', (t) => {
      const c = core(t, 'cottage'); c._wallRects = t.walls;
      return [[13, -3], [15, 2], [9, 6], [18, 9]].flatMap(([x, y]) => [0, 1, 2, 3, 4, 5, 6].map((i) => { const w = c._wallAt('cottage', new THREE.Vector3(x! + i, 1, -y!)); return w && round(boxOnSite(frameOfFloor(t, 'cottage'), w.rect)); }));
    });
  }
});

describe('a cottage at 336 degrees', () => {
  const text = run(POWER, { op: 'building.turn', building: 'Cottage', deg: -24 });
  const frame = normalize(HouseDocument.parse(text).raw()).floors.find((f) => f.id === 'cottage')!.frame!;

  test('twin.json carries the frame and keeps the building\'s own numbers', async () => {
    const t = await twinOf(text), plain = await twinOf(POWER);
    expect(t.floors.cottage.frame).toEqual(frame);
    expect(t.floors.cottage_up.frame).toEqual(frame);
    expect('frame' in t.floors.ground).toBe(false);
    for (const k of ['lamps', 'rooms', 'leaks', 'power', 'walls', 'elements']) expect(t[k]).toEqual(plain[k]);
  });

  test('the viewer reads each point turned, once, and leaves the twin as it was', async () => {
    const t = await twinOf(text), was = JSON.stringify(t), s = siteTwin(t) as any;
    expect(JSON.stringify(t)).toBe(was);
    const lamp = (x: any) => x.lamps.find((l: any) => l.entity === 'light.cottage_porch').points[0];
    expect(round(lamp(s).slice(0, 2))).toEqual(round(toSite(frame, lamp(t).slice(0, 2))));
    expect(lamp(s)[2]).toBe(lamp(t)[2]);
    const room = s.elements.find((e: any) => e.id === 'floor:cottage:kitchen');
    expect(room.own_rects).toEqual(t.elements.find((e: any) => e.id === room.id).rects);
    expect(s.walls.cottage.every((w: any) => !w.src && !w.line)).toBe(true);   // the card's wall editor leaves them
    expect(s.walls.ground.some((w: any) => w.line)).toBe(true);
  });

  test('a point of the cottage is found in its own walls, one where it stood before is not', async () => {
    const t = await twinOf(text), c = core(siteTwin(t), 'cottage');
    c._wallRects = c._twin.walls;
    const on = toSite(frame, [12, 3]), found = c._wallAt('cottage', new THREE.Vector3(on[0], 1, -on[1]));
    expect(found && toOwn(frame, on)[0]).toBeCloseTo(12, 6);
    expect(found.rect[0]).toBeLessThan(12.2);
    expect(found.rect[2]).toBeGreaterThan(11.8);
    const place = c._buildingPlace('Cottage'), inside = (p: number[]) => place.plan.inside(p[0]!, p[1]!);
    expect(inside(toSite(frame, [12.5, 1.5]))).toBe(true);
    expect(inside(toSite(frame, [18.7, 4.7]))).toBe(true);
    expect(inside([12.2, 1.2])).toBe(false);
  });
});

test('a twin without frames, old or new, is used as it is', async () => {
  const t = await twinOf(POWER);
  expect(siteTwin(t)).toBe(t);
  for (const f of Object.values(t.floors) as any[]) delete f.building;
  expect(siteTwin(t)).toBe(t);
});
