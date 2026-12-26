// #590: walls from a picture of a plan. Made-up plans whose walls are known (test/fixtures/trace/draw.ts): what is
// found, missed and invented is counted, clean, turned, noisy, coarse, with text, dimensions and furniture.
import { afterAll, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { parse } from 'yaml';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { runCapture } from '../src/cli/capture.ts';
import { allOps } from '../src/core/capture-suggest.ts';
import { HouseDocument } from '../src/core/document.ts';
import { TRACE_LIKELY, TraceError, tracePlan } from '../src/core/trace-plan.ts';
import { greyOf, tracedPart, tracedScale, traceSuggestions } from '../src/core/trace-suggest.ts';
import { readPng } from '../src/io/png-read.ts';
import { compare, draw, PLANS, png, type Draw } from './fixtures/trace/draw.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

// a few looks in the everyday run; every look, with the counts printed: TRACE_TALLY=1 bun test --timeout 120000 test/trace-plan.test.ts
const FULL = !!process.env.TRACE_TALLY;
const LOOKS: Partial<Draw>[] = [
  { mpp: 0.02 }, { mpp: 0.02, turn: -1.3, noise: 22, shade: true },
  ...(FULL ? [{ text: false, dims: false, furniture: false }, {}, { turn: 0.8 }, { turn: -7 }, { turn: -1.3, noise: 22, shade: true }, { mpp: 0.025 }, { mpp: 0.0075, noise: 12 }] : []),
];
const tally: string[] = [];
/** Traces a plan in every look; the counts of the suggestions ticked at first. */
function count(plan: string, style: Draw['style']) {
  const sum = { walls: 0, found: 0, false: 0, unticked: 0, offBy: 0 };
  for (const look of LOOKS) {
    const o = { plan: PLANS[plan], style, mpp: 0.015, ...look }, d = draw(o), r = tracePlan(d, o.mpp);
    const c = compare(d.truth, r.walls.filter((w) => w.confidence >= TRACE_LIKELY), o.mpp);
    sum.walls += c.walls; sum.found += c.found; sum.false += c.false; sum.offBy = Math.max(sum.offBy, c.offBy);
    sum.unticked += compare(d.truth, r.walls, o.mpp).false - c.false;
    expect(Math.abs(r.turned - (o.turn ?? 0))).toBeLessThanOrEqual(0.15);
  }
  tally.push(`${plan}, ${style}: ${sum.found} of ${sum.walls} walls found, ${sum.false} false, ${sum.unticked} more false but unticked, at most ${(sum.offBy * 100).toFixed(1)} cm off`);
  return sum;
}
afterAll(() => { if (FULL) console.log(tally.join('\n')); });

for (const plan of Object.keys(PLANS)) {
  test(`${plan}: solid walls are found, and nothing else is ticked`, () => {
    const c = count(plan, 'solid');
    expect(c.found / c.walls).toBeGreaterThanOrEqual(0.94);
    expect(c.false).toBe(0);
    expect(c.offBy).toBeLessThan(0.03);
  }, 60000);
  test(`${plan}: walls drawn with two lines are mostly found`, () => {
    const c = count(plan, 'lines');
    expect(c.found / c.walls).toBeGreaterThanOrEqual(0.8);
    expect(c.false / c.walls).toBeLessThanOrEqual(0.08);
  }, 60000);
}

test('the same picture gives the same walls; an empty one gives none; a coarse or unscaled one is refused', () => {
  const d = draw({ plan: PLANS.cottage, style: 'solid', mpp: 0.02 });
  expect(tracePlan(d, 0.02)).toEqual(tracePlan(d, 0.02));
  expect(tracePlan({ width: 300, height: 200, data: new Uint8Array(60000).fill(255) }, 0.02)).toEqual({ walls: [], gaps: 0, turned: 0 });
  expect(tracePlan({ width: 1, height: 1, data: new Uint8Array(1) }, 0.02).walls).toEqual([]);
  expect(() => tracePlan(d, 0.06)).toThrow(TraceError);
  expect(() => tracePlan(d, 0)).toThrow(TraceError);
});

test('white lines on a dark sheet are traced too', () => {
  const d = draw({ plan: PLANS.cottage, style: 'solid', mpp: 0.015 }), r = tracePlan({ ...d, data: d.data.map((v) => 255 - v) }, 0.015);
  expect(compare(d.truth, r.walls, 0.015).missed).toBe(0);
});

// ---- into the house ----------------------------------------------------------------------------------------------

const EMPTY = 'house: T\nfloors:\n  - id: main\n    z: 0\n    walls: []\n';
const mpp = 0.015, picture = draw({ plan: PLANS.cottage, style: 'solid', mpp, dims: false, text: false, furniture: false });
const whole = { width: picture.width, height: picture.height, aspect: picture.height / picture.width };
// the plan's own corner (0, 0) is its top left; in the house y points up
const place = { at: [5, 4] as [number, number], width: picture.width * mpp, rot: 0 };
const lines = (doc: HouseDocument) => doc.raw().floors[0].walls as any[];
const near = (p: number[], q: number[], by = 0.03) => Math.hypot(p[0] - q[0], p[1] - q[1]) < by;

test('through the calibration into metres, as guessed walls added with the wall command', () => {
  const doc = HouseDocument.parse(EMPTY), set = traceSuggestions(doc.raw(), 'main', tracePlan(picture, mpp), place, whole, 'references/plan.png', { openings: false });
  expect(set.trace).toEqual({ gaps: 8, existing: 0, turned: 0 });
  expect(set.suggestions.length).toBe(15);
  applyCommands(doc, allOps(set, doc.raw()) as EditCommand[]);
  const walls = lines(doc), west = walls.find((w) => near(w.from, [0, 8]) && near(w.to, [0, 0]));
  expect(west).toBeTruthy();
  expect(Math.abs(west.thickness - 0.3)).toBeLessThan(0.02);
  expect(west.guessed.sort()).toEqual(['angle', 'length', 'position', 'thickness']);
  expect(west.confirmed).toBeUndefined();
  expect(JSON.stringify(west.provenance)).toContain('estimated');
  // a free end stops 15 cm short, for the house runs a wall on by half its thickness: the opening keeps its 1.4 m
  const north = walls.filter((w) => Math.abs(w.from[1] - 8) < 0.02 && Math.abs(w.to[1] - 8) < 0.02).sort((a, b) => a.from[0] - b.from[0]);
  expect(Math.abs((north[1].from[0] - north[1].thickness / 2) - (north[0].to[0] + north[0].thickness / 2) - 1.4)).toBeLessThan(0.04);
  // corners share their point exactly, and every wall is straight
  for (const w of walls) expect(w.from[0] === w.to[0] || w.from[1] === w.to[1]).toBe(true);
  expect(walls.filter((w) => [w.from, w.to].some((p) => p[0] === west.to[0] && p[1] === west.to[1])).length).toBe(2);
});

test('scale, turn, crop and a slightly turned scan are followed', () => {
  const turnedPic = draw({ plan: PLANS.cottage, style: 'solid', mpp, turn: 1.2, dims: false, text: false, furniture: false });
  const doc = HouseDocument.parse(EMPTY), pic = { width: turnedPic.width, height: turnedPic.height, aspect: turnedPic.height / turnedPic.width };
  // drawn at twice the size, a quarter turn round
  const set = traceSuggestions(doc.raw(), 'main', tracePlan(turnedPic, mpp), { at: [0, 0], width: turnedPic.width * mpp, rot: 90 }, pic, 'p.png', { openings: false });
  expect(Math.abs(set.trace.turned + 1.2)).toBeLessThan(0.1);
  for (const s of set.suggestions) expect(s.data.from[0] === s.data.to[0] || s.data.from[1] === s.data.to[1]).toBe(true);
  const xs = set.suggestions.flatMap((s) => [s.data.from[0], s.data.to[0]]), ys = set.suggestions.flatMap((s) => [s.data.from[1], s.data.to[1]]);
  expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(8, 1);
  expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(10, 1);
  // cropped to the left part: the same walls in the same places
  const crop: [number, number, number, number] = [0, 0, 0.5, 0], part = tracedPart(picture.width, picture.height, crop);
  const data = new Uint8Array(part.w * part.h);
  for (let y = 0; y < part.h; y++) data.set(picture.data.subarray(y * picture.width, y * picture.width + part.w), y * part.w);
  const kept = { width: part.width, height: part.height, aspect: whole.aspect, crop };
  expect(tracedScale(place, kept)).toBeCloseTo(mpp, 4);
  const left = traceSuggestions(doc.raw(), 'main', tracePlan({ width: part.w, height: part.h, data }, mpp), place, kept, 'p.png', { openings: false }).suggestions;
  expect(left.some((s) => near(s.data.from, [0, 8]) && near(s.data.to, [0, 0]))).toBe(true);
  expect(left.every((s) => s.data.to[0] < 5.2)).toBe(true);
});

test('walls the house has are left alone, never doubled, also where they are only partly there', () => {
  const yaml = 'house: T\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - {id: w-west, from: [0.04, 0], to: [0.04, 8], confirmed: [length]}\n      - [0, 8, 10, 8]\n      - {id: half, from: [10, 0], to: [10, 2]}\n';
  const doc = HouseDocument.parse(yaml), before = JSON.stringify(lines(doc)), set = traceSuggestions(doc.raw(), 'main', tracePlan(picture, mpp), place, whole, 'p.png');
  expect(set.trace.existing).toBe(4);              // the west wall and the three pieces of the north one
  expect(set.suggestions.every((s) => s.action === 'new')).toBe(true);
  const rest = set.suggestions.find((s) => s.data.from[0] > 9.9 && s.data.to[0] > 9.9 && Math.min(s.data.from[1], s.data.to[1]) < 3)!;
  expect(Math.min(rest.data.from[1], rest.data.to[1])).toBeCloseTo(2, 1);
  applyCommands(doc, allOps(set, doc.raw()) as EditCommand[]);
  expect(JSON.stringify(lines(doc).slice(0, 3))).toBe(before);
  // once they are all added, tracing again suggests nothing
  expect(traceSuggestions(doc.raw(), 'main', tracePlan(picture, mpp), place, whole, 'p.png').suggestions).toEqual([]);
});

// ---- the command line --------------------------------------------------------------------------------------------

const run = async (...a: string[]) => {
  const out: string[] = [], log = console.log, err = console.error;
  console.log = console.error = (...x) => { out.push(x.join(' ')); };
  try { const code = await runCapture(a); return { code, out: out.join('\n') }; } finally { console.log = log; console.error = err; }
};
test('capture trace: asks for the scale, lists without writing, leaves out what is skipped, and adopts as guesses', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'trace-')), house = join(dir, 'house.yaml');
  mkdirSync(join(dir, 'references'));
  writeFileSync(join(dir, 'references/plan.png'), png(picture.width, picture.height, picture.data));
  const text = (more: string) => `house: T\nfloors:\n  - id: main\n    z: 0\n    underlay: {image: references/plan.png, at: [5, 4], width: ${place.width}${more}}\n    walls: []\n    rooms: []\n    furniture: []\n`;
  writeFileSync(house, text(''));
  const asks = await run(house, 'trace');
  expect(asks.code).toBe(2);
  expect(asks.out).toContain('is the scale right');
  writeFileSync(house, text(', locked: true'));
  const dry = await run(house, 'trace', '--no-openings', '--json');
  expect(dry.code).toBe(0);
  const listed = JSON.parse(dry.out);
  expect([listed.dryRun, listed.suggestions.length, listed.trace.gaps]).toEqual([true, 15, 8]);
  expect(readFileSync(house, 'utf8')).toBe(text(', locked: true'));
  expect((await run(house, 'trace', '--no-openings', '--skip', 'c99')).code).toBe(2);
  expect((await run(house, 'trace', '--no-openings', '--skip', 'c1,c2', '--write')).out).toContain('alternative trace-main');
  expect((await run(house, 'confirm', 'c3.length', '3.61', '--alt', 'trace-main')).code).toBe(0);
  const done = await run(house, 'adopt', '--alt', 'trace-main');
  expect(done.out).not.toContain('NOT');
  expect(done.code).toBe(0);
  const walls = parse(readFileSync(house, 'utf8')).floors[0].walls;
  expect(walls.length).toBe(13);
  expect(walls.filter((w: any) => w.confirmed).map((w: any) => [w.confirmed, w.guessed.sort()])).toEqual([[['length'], ['angle', 'position', 'thickness']]]);
  writeFileSync(house, text(', locked: true').replace('plan.png', 'plan.jpg'));
  expect((await run(house, 'trace')).out).toContain('only a PNG');
});

test('PNG files: grey, palette, 1 bit and opacity are read; others are refused', () => {
  const grey = readPng(png(3, 2, new Uint8Array([0, 128, 255, 10, 20, 30])));
  expect([grey.width, grey.height, ...greyOf(grey.rgba, 3, 2).data]).toEqual([3, 2, 0, 128, 255, 10, 20, 30]);
  const make = (w: number, h: number, depth: number, type: number, raw: number[], extra: [string, number[]][] = [], interlace = 0) => {
    const chunk = (t: string, d: Uint8Array) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4); o.set(d, 8); return o; };
    const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = depth; head[9] = type; head[12] = interlace;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...extra.map(([t, d]) => chunk(t, Uint8Array.from(d))), chunk('IDAT', deflateSync(Uint8Array.from(raw))), chunk('IEND', new Uint8Array())]);
  };
  expect([...greyOf(readPng(make(3, 1, 1, 0, [0, 0b10100000])).rgba, 3, 1).data]).toEqual([255, 0, 255]);
  expect([...readPng(make(2, 1, 8, 3, [0, 1, 0], [['PLTE', [1, 2, 3, 4, 5, 6]], ['tRNS', [9]]])).rgba]).toEqual([4, 5, 6, 255, 1, 2, 3, 9]);
  expect([...greyOf(readPng(make(2, 1, 8, 4, [0, 0, 0, 0, 255])).rgba, 2, 1).data]).toEqual([255, 0]);      // see-through is paper
  expect([...readPng(make(2, 2, 8, 0, [1, 10, 5, 4, 10, 5])).rgba.filter((_, i) => i % 4 === 0)]).toEqual([10, 15, 20, 25]);
  expect(() => readPng(make(2, 1, 8, 0, [0, 1, 2], [], 1))).toThrow('interlaced');
  expect(() => readPng(make(9000, 9000, 8, 0, [0]))).toThrow('million');
  expect(() => readPng(make(4, 4, 8, 0, [0, 1]))).toThrow('cut short');
  expect(() => readPng(new Uint8Array(60))).toThrow('not a PNG');
});
