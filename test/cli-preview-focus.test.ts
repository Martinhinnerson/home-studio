import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { focusBox3 } from '../src/cli/render-plan.ts';

const load = (name: string) => loadHouse(readFileSync(join(import.meta.dir, name), 'utf8'), { lenient: true }).house;

test('iso focus frames a stair by its plan box and its own rise', () => {
  const house = load('fixtures/model/stairs.yaml');
  const ground = house.floors.find(f => f.id === 'ground')!;
  const st = ground.stairs[0];
  expect(st.src).toBe('ground.stairs[0]');
  expect(focusBox3(ground, st.src)).toEqual([st.rect[0], st.rect[1], 0, st.rect[2], st.rect[3], Number(st.rise ?? ground.height + 0.2)]);
  // a stair that starts at half height: from its z up to its rise
  const high = ground.stairs[4];
  const box = focusBox3(ground, high.src)!;
  expect(box[2]).toBeCloseTo(1.35);
  expect(box[5]).toBeCloseTo(2.7);
});

test('iso focus frames a wall over the floor height, on its own floor', () => {
  const house = load('fixtures/model/stairs.yaml');
  const upper = house.floors.find(f => f.id === 'upper')!;
  const wall = upper.walls.find(w => w.src)!;
  expect(focusBox3(upper, wall.src)).toEqual([wall.rect[0], wall.rect[1], upper.z, wall.rect[2], wall.rect[3], upper.z + upper.height]);
  expect(focusBox3(upper, 'nothing-here')).toBeUndefined();
});

test('iso focus frames an item in its own height', () => {
  const house = load('fixtures/editor/house.yaml');
  const floor = house.floors[0];
  const item = floor.furniture.find(i => i.at && i.size)!;
  const box = focusBox3(floor, item.uid)!;
  expect(box[0]).toBeLessThan(item.at![0]);
  expect(box[3]).toBeGreaterThan(item.at![0]);
  expect(box[2]).toBeCloseTo(floor.z + Number(item.z ?? 0));
  expect(box[5] - box[2]).toBeCloseTo(typeof item.height === 'number' ? item.height : 1);
});

test('--floor all is the whole-house outside view: iso only, no focus or marks (#509)', async () => {
  const { runPreview } = await import('../src/cli/preview.ts');
  const file = join(import.meta.dir, 'fixtures/model/stairs.yaml');
  const out = join(import.meta.dir, 'never-written.png');
  await expect(runPreview([file, '--floor', 'all', '--focus', 'x', '--out', out])).rejects.toThrow(/whole house/);
  await expect(runPreview([file, '--view', 'plan', '--floor', 'all', '--out', out])).rejects.toThrow(/Choose a floor/);
});
