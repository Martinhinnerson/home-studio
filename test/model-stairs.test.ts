// Stairs between levels (test/fixtures/model/stairs.yaml): an L stair, a U stair, a straight one
// with a landing halfway, and one that starts at half height (z); their treads in building.json;
// and the errors.

import { describe, expect, test } from 'bun:test';
import { buildModel, bounds, loadModel } from './model-helpers.ts';
import { normalize } from '../src/core/index.ts';
import { validate } from '../src/core/validate.ts';

type Tread = { z: number; pts: [number, number][] };
const box = (t: Tread) => {
  const xs = t.pts.map((p) => p[0]), ys = t.pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

describe('stairs: the example', async () => {
  const b = await buildModel('stairs.yaml');
  const st = (b.result.building as any).floors.ground.stairs as { name: string; treads: Tread[] }[];
  const rising = (ts: Tread[]) => ts.every((t, i) => i === 0 || t.z > ts[i - 1].z);

  test('the file is valid', () => expect(validate(loadModel('stairs.yaml'))).toEqual([]));

  test('an L stair: a flight north, a corner landing, a flight east', () => {
    const t = st[0].treads;
    expect(t.length).toBe(15);
    expect(rising(t)).toBe(true);
    expect(t.at(-1)!.z).toBeCloseTo(2.7, 6);                           // up to the floor above (height + 0.2)
    const landing = t.findIndex((x) => box(x)[3] - box(x)[1] > 0.99 && box(x)[2] - box(x)[0] > 0.99);
    expect(box(t[landing])).toEqual([0.5, 2.7, 1.5, 3.7]);              // the north-west corner, 1 m square
    for (const x of t.slice(0, landing)) expect(box(x)[2]).toBeCloseTo(1.5, 6);     // first flight along the west side
    for (const x of t.slice(landing + 1)) { expect(box(x)[0]).toBeGreaterThanOrEqual(1.5 - 1e-6); expect(box(x)[1]).toBeCloseTo(2.7, 6); }
    // each flight's treads march away from the landing's side they start at
    expect(box(t.at(-1)!)[2]).toBeCloseTo(2.9, 6);
  });

  test('a U stair: up the east side, a landing across, back down the west side rising', () => {
    const t = st[1].treads;
    expect(t.length).toBe(16);
    expect(rising(t)).toBe(true);
    const land = t[8];
    expect(box(land)).toEqual([4, 2.5, 6.2, 3.5]);
    for (const x of t.slice(0, 8)) expect(box(x)[0]).toBeCloseTo(5.2, 6);
    const back = t.slice(9);
    for (const x of back) expect(box(x)[2]).toBeCloseTo(5.0, 6);
    expect(back.every((x, i) => i === 0 || box(x)[1] < box(back[i - 1])[1])).toBe(true);    // southwards as it rises
    expect(box(back.at(-1)!)[1]).toBeCloseTo(0.5, 6);
    expect(b.all('Stairs 2')[0].mesh!.groups.keys().next().value!.key).toBe('walnut');
  });

  test('a straight stair with a landing halfway', () => {
    const t = st[2].treads;
    expect(t.length).toBe(16);
    expect(box(t[8])).toEqual([7.5, 2.5, 8.5, 3.5]);
    expect(t[8].z).toBeCloseTo((2.7 * 9) / 16, 3);
  });

  test('a stair that starts at half height', () => {
    const lower = st[3].treads, upper = st[4].treads;
    expect(lower.at(-1)!.z).toBeCloseTo(1.35, 6);
    expect(upper[0].z).toBeCloseTo(1.35 + 1.35 / 8, 3);
    expect(upper.at(-1)!.z).toBeCloseTo(2.7, 6);
    const bb = bounds(b.get('Stairs 5'));
    expect(bb.min[2]).toBeCloseTo(1.35 + 1.35 / 8 - 0.05, 3);           // nothing below its start
    expect(b.get('Stairs 5').extras).toMatchObject({ role: 'stairs', src: 'ground.stairs[4]' });
  });
});

describe('stairs: errors', () => {
  const fails = (s: Record<string, unknown>, msg: RegExp) => {
    const r = loadModel('stairs.yaml');
    r.floors[0].stairs = [s];
    expect(() => normalize(r)).toThrow(msg);
  };
  test('an L stair needs a turn', () => fails({ rect: [0, 0, 2, 3], shape: 'l' }, /needs turn: left or right/));
  test('turn only for l or u', () => fails({ rect: [0, 0, 2, 3], turn: 'left' }, /turn is for a stair that turns/));
  test('unknown shape', () => fails({ rect: [0, 0, 2, 3], shape: 'round' }, /shape must be straight, l, u or spiral/));
  test('flights too wide for a U', () => fails({ rect: [0, 0, 2, 3], shape: 'u', turn: 'left', width: 1.2 }, /do not fit across/));
  test('a landing that leaves no flights', () => fails({ rect: [0, 0, 1, 3], landing: 2.5 }, /leaves less than 1 m/));
  test('steps', () => fails({ rect: [0, 0, 1, 3], steps: 1.5 }, /steps must be a whole number/));
  test('the schema knows the keys', () => {
    const r = loadModel('stairs.yaml');
    r.floors[0].stairs[0].turn = 'around';
    expect(validate(r).map((p) => p.path)).toEqual(['floors[0].stairs[0].turn']);
  });
});
