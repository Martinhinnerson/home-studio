// Task #126: lamp colour, string sag, light-only lamps, two-light fittings, the garden spot.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import { build } from '../src/build.ts';

const source = readFileSync(join(import.meta.dir, 'fixtures/editor/house.yaml'), 'utf8');
const stage = (cmds: unknown[]) => stageCommands(source, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();
const twinOf = async (r: { document: { toString(): string } }) => (await build(loadHouse(r.document.toString()).house, { readFile: () => { throw new Error('no files'); } } as any)).twin as any;

test('colour and sag are written, validated and built', async () => {
  const r = stage([
    { op: 'lamp.add', floor: 'main', kind: 'string', points: [[1, 1], [4, 1]], entity: 'light.fairy', sag: 0.4, color: [1, 0.2, 0.2] },
    { op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [2, 2], entity: 'light.c' },
    { op: 'lamp.set', id: 'main:lamp:c', color: [0.5, 0.5, 1] },
  ]);
  const l = raw(r).floors[0].lamps;
  expect(l[0]).toMatchObject({ kind: 'string', sag: 0.4, color: [1, 0.2, 0.2] });
  expect(l[1].color).toEqual([0.5, 0.5, 1]);
  const t = await twinOf(r);
  expect(t.lamps.find((x: any) => x.entity === 'light.fairy').color).toEqual([1, 0.2, 0.2]);
  expect(() => stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [1, 1], color: [2, 0, 0] }])).toThrow(/color/);
  expect(() => stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [1, 1], sag: 1 }])).toThrow(/sag/);
});

test('a light-only lamp has no fitting: 3-D points, light type, aim; mesh null gives a fitting back', async () => {
  const r = stage([{ op: 'lamp.add', floor: 'main', mesh: false, points: [[2, 2, 1.5]], entity: 'light.hidden', light: 'SPOT', aim: [0, 0, -1], color: [1, 1, 1], as: 'h' }]);
  expect(raw(r).floors[0].lamps.at(-1)).toEqual({ entity: 'light.hidden', mesh: false, points: [[2, 2, 1.5]], color: [1, 1, 1], light: 'SPOT', aim: [0, 0, -1] });
  const t = await twinOf(r);
  const tl = t.lamps.find((x: any) => x.entity === 'light.hidden');
  expect(tl).toMatchObject({ kind: 'SPOT', aim: [0, 0, -1] });
  expect(tl.points[0].length).toBe(3);
  const back = stage([...[{ op: 'lamp.add', floor: 'main', mesh: false, points: [[2, 2, 1.5]], entity: 'light.hidden', as: 'h' }], { op: 'lamp.set', id: '@h', mesh: null, kind: 'ball' }]);
  const b = raw(back).floors[0].lamps.at(-1);
  expect(b.mesh).toBeUndefined();
  expect(b).toMatchObject({ kind: 'ball', at: [2, 2] });
  expect(() => stage([{ op: 'lamp.add', floor: 'main', mesh: false, at: [1, 1] }])).toThrow(/points/);
});

test('a wall light with entity_down is one fitting with two lights', async () => {
  const r = stage([{ op: 'lamp.add', floor: 'main', kind: 'wall', at: [0.06, 2], out: 'e', entity: 'light.up', entity_down: 'light.down', z: 1.8 }]);
  const t = await twinOf(r);
  const up = t.lamps.find((x: any) => x.entity === 'light.up'), down = t.lamps.find((x: any) => x.entity === 'light.down');
  expect(up.points[0][2]).toBeGreaterThan(down.points[0][2]);
  expect(up.points[0][0]).toBe(down.points[0][0]);
  expect(() => stage([{ op: 'lamp.add', floor: 'main', kind: 'ceiling', at: [1, 1], entity_down: 'light.x' }])).toThrow(/two lights/);
});

test('spot is a garden spike spotlight that shines up by default', async () => {
  const r = stage([{ op: 'lamp.add', floor: 'main', kind: 'spot', at: [3, 3], entity: 'light.pool_spot', h: 0.3 }]);
  const t = await twinOf(r);
  expect(t.lamps.find((x: any) => x.entity === 'light.pool_spot')).toMatchObject({ kind: 'SPOT', aim: [0, 0, 1] });
});

test('a house without the new keys builds the same lamps', async () => {
  const t = await twinOf({ document: { toString: () => source } });
  for (const l of t.lamps) { expect(l.aim).toBeUndefined(); }
});
