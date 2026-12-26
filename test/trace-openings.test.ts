// #612: doors, windows and passages in the gaps of a traced plan. Made-up plans in several drawing styles
// (test/fixtures/trace/) with the openings found, missed and wrongly suggested counted.
import { afterAll, expect, test, setDefaultTimeout } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { runCapture } from '../src/cli/capture.ts';
import { allOps, type Suggestion } from '../src/core/capture-suggest.ts';
import { HouseDocument } from '../src/core/document.ts';
import { assetRefs } from '../src/io/asset-inventory.ts';
import { referencedFiles } from '../src/io/project-deps.ts';
import { openingsThatDoNotFit } from '../src/core/trace-fit.ts';
import { openingWord, tracePlan } from '../src/core/trace-plan.ts';
import { lookAtGap, type InkGrid } from '../src/core/trace-openings.ts';
import { traceSuggestions } from '../src/core/trace-suggest.ts';
import { draw, png, type Draw } from './fixtures/trace/draw.ts';
import { compareOpenings, openingPlan, type OpeningCount } from './fixtures/trace/openings.ts';

setDefaultTimeout(120_000);   // heavy under the parallel landing run (#760); a test's own limit still wins

// a few styles in the everyday run; all of them, with the table printed: TRACE_TALLY=1 bun test --timeout 600000 test/trace-openings.test.ts
const FULL = !!process.env.TRACE_TALLY;
type Style = { name: string; style?: Draw['style']; lines?: 2 | 3 | 4; inset?: boolean } & Partial<Draw>;
const EVERY: Style[] = [
  { name: 'thick black walls, 3-line windows' },
  { name: 'hollow double-line walls', style: 'lines' },
  { name: 'noise and shade', noise: 18, shade: true },
  { name: 'turned 1.4°', turn: 1.4 },
];
const MORE: Style[] = [
  { name: 'grey filled walls', style: 'grey' }, { name: 'hatched walls', style: 'hatched' },
  { name: '2-line windows', lines: 2 }, { name: '4-line windows', lines: 4 }, { name: '2-line windows inset', lines: 2, inset: true },
  { name: 'double-line, 4-line windows', style: 'lines', lines: 4 }, { name: 'double-line, 2-line windows inset', style: 'lines', lines: 2, inset: true },
  { name: 'turned -7°', turn: -7 }, { name: 'lower resolution (2.5 cm a pixel)', mpp: 0.025 },
  { name: 'text and boxes near the gaps', clutter: true }, { name: 'double-line with text and boxes', style: 'lines', clutter: true },
];
const table: string[] = [];
const traced = ({ name: _n, lines, inset, ...o }: Style) => {
  const mpp = o.mpp ?? 0.0125, d = draw({ plan: openingPlan(lines ?? 3, inset), style: 'solid', dims: false, ...o, mpp });
  return { d, mpp, trace: tracePlan(d, mpp) };
};
const row = (name: string, c: OpeningCount) => `| ${name} | ${c.openings} | ${c.found} | ${c.missed} | ${c.wrong} | ${c.hinge}/${c.hinges} |`;
afterAll(() => { if (FULL) console.log(['| style | openings | found | missed | wrong | hinge right/named |', '|---|---|---|---|---|---|', ...table].join('\n')); });

for (const style of FULL ? [...EVERY, ...MORE] : EVERY) {
  test(`${style.name}: every door, window and passage is found, with the right swing`, () => {
    const { d, mpp, trace } = traced(style), c = compareOpenings(d.openings, trace, mpp);
    table.push(row(style.name, c));
    expect([c.openings, c.found, c.missed, c.wrong]).toEqual([17, 17, 0, 0]);
    expect([c.hinge, c.hinges]).toEqual([7, 7]);
  }, 120000);
}

test('a 2-line window flush with the faces of a double-line wall cannot be told from the wall: it is missed, not invented', () => {
  const { d, mpp, trace } = traced({ name: '', style: 'lines', lines: 2 }), c = compareOpenings(d.openings, trace, mpp);
  table.push(row('double-line, 2-line windows at the faces (indistinguishable)', c));
  expect([c.found, c.missed, c.wrong]).toEqual([10, 7, 0]);
}, 120000);

test('two arcs are a double door with the side they swing to; two sliding lines are two sliding leaves (#357)', () => {
  const s = 0.01, g: InkGrid = { w: 400, h: 200, ink: new Uint8Array(400 * 200) };
  const dot = (u: number, v: number) => { const x = Math.floor(u / s), y = Math.floor(v / s); g.ink[y * g.w + x] = 1; g.ink[y * g.w + x + 1] = 1; };
  for (let k = 0; k <= 200; k++) {   // a 1.6 m gap from 1.0 to 2.6 in a wall along y = 0.5, both leaves open downwards
    const a = (k / 200) * Math.PI / 2;
    dot(1 + 0.8 * Math.cos(a), 0.5 + 0.8 * Math.sin(a));
    dot(2.6 - 0.8 * Math.cos(a), 0.5 + 0.8 * Math.sin(a));
  }
  const two = lookAtGap(g, s, 0.5, 0.12, 1, 2.6)!;
  expect([two.kind, two.leaves, two.hinge, two.swing![1] > 1]).toEqual(['door', 'double', [1, 0.5], true]);
  g.ink.fill(0);
  for (let u = 1; u < 1.85; u += s) dot(u, 0.48);
  for (let u = 1.75; u < 2.6; u += s) dot(u, 0.52);
  expect(lookAtGap(g, s, 0.5, 0.12, 1, 2.6)).toEqual({ kind: 'door', confidence: 0.7, leaves: 'sliding' });
});

// ---- into the house ----------------------------------------------------------------------------------------------

const mpp = 0.0125, picture = draw({ plan: openingPlan(), style: 'solid', mpp, dims: false, text: false });
const trace = tracePlan(picture, mpp);
const whole = { width: picture.width, height: picture.height, aspect: picture.height / picture.width };
const place = { at: [6, 4.5] as [number, number], width: picture.width * mpp, rot: 0 };
const EMPTY = 'house: T\nfloors:\n  - id: main\n    z: 0\n    walls: []\n';
const suggest = (yaml = EMPTY, o: { openings?: boolean } = {}) => traceSuggestions(HouseDocument.parse(yaml).raw(), 'main', trace, place, whole, 'references/plan.png', o);
const of = (s: Suggestion[], kind: string) => s.filter((x) => x.kind === kind);
const apply = (yaml: string, set: ReturnType<typeof suggest>) => {
  const doc = HouseDocument.parse(yaml), ops = allOps(set, doc.raw()) as EditCommand[];
  applyCommands(doc, ops, false, { maxOps: ops.length });
  return (doc.raw().floors[0].walls as any[]);
};

test('one wall with openings, the house defaults for heights, a swing only where an arc shows it, all marked guessed', () => {
  const bare = suggest(EMPTY, { openings: false }), set = suggest();
  expect(of(bare.suggestions, 'opening')).toEqual([]);
  expect(set.suggestions.filter((s) => s.kind === 'wall').length).toBeLessThan(bare.suggestions.length - 12);
  const walls = apply(EMPTY, set), openings = walls.flatMap((w) => w.openings ?? []);
  expect(openings.length).toBe(of(set.suggestions, 'opening').length);
  for (const o of openings) {
    expect(o.guessed.sort()).toEqual(['offset', 'width']);
    expect([o.sill, o.head, o.door?.height]).toEqual([undefined, undefined, undefined]);
    if (o.type !== 'door') expect(o.door).toBeUndefined();
  }
  expect(JSON.stringify(openings[0].provenance)).toContain('estimated');
  expect(openings.filter((o) => o.door?.hinge && o.door?.opens).length).toBe(7);
  // the drawn sliding door (in the outer wall) gets a patio style; no other opening gets one (#357)
  expect(openings.filter((o) => o.style).map((o) => [o.type, o.style, Math.round(o.width * 10) / 10])).toEqual([['door', 'patio', 2.4]]);
  // the north wall is one, with its three windows where they were drawn (its west end is the house's x 0)
  const north = walls.find((w) => Math.abs(w.from[1] - 9) < 0.03 && Math.abs(w.to[1] - 9) < 0.03)!;
  expect(Math.abs(north.to[0] - north.from[0])).toBeCloseTo(12, 1);
  expect(north.openings.map((o: any) => [o.type, Math.round(o.offset * 10) / 10, Math.round(o.width * 10) / 10])).toEqual([['window', 1.3, 1.4], ['window', 5.5, 1], ['window', 8.6, 2.2]]);
  expect(openingWord(of(set.suggestions, 'opening')[0]!.confidence)).toBe('clear');
});

test('an opening too near a joining wall stays a gap, and so does one a house wall runs through', () => {
  const set = suggest();
  // the window 4 cm from an inner wall's face (east side) is what the house's own 10 cm rule refuses
  expect([of(set.suggestions, 'opening').length, set.trace.gaps]).toEqual([16, 1]);
  expect(openingsThatDoNotFit(HouseDocument.parse(EMPTY).raw(), set).size).toBe(0);
  // the house already has a stretch in the north wall's first window: nothing is put there
  const have = suggest('house: T\nfloors:\n  - id: main\n    z: 0\n    walls:\n      - {id: mine, from: [1.4, 9], to: [2.6, 9], thickness: 0.3}\n');
  expect(of(have.suggestions, 'opening').length).toBe(15);
});

test('what does not fit the house is left out, never written', () => {
  const set = suggest(), o = of(set.suggestions, 'opening')[0]!;
  const wide = { ...set, suggestions: set.suggestions.map((s) => (s === o ? { ...s, dims: [{ ...s.dims[0]!, value: 40 }] } : s)) };
  expect([...openingsThatDoNotFit(HouseDocument.parse(EMPTY).raw(), wide)]).toEqual([o.source[0]!.index]);
});

test('capture trace: openings in the JSON and the text, left out by id, with their wall or all at once; more than 100 edits adopt', async () => {
  const run = async (...a: string[]) => {
    const out: string[] = [], log = console.log, err = console.error;
    console.log = console.error = (...x) => { out.push(x.join(' ')); };
    try { const code = await runCapture(a); return { code, out: out.join('\n') }; } finally { console.log = log; console.error = err; }
  };
  const dir = mkdtempSync(join(tmpdir(), 'trace-op-')), house = join(dir, 'house.yaml');
  mkdirSync(join(dir, 'references'));
  writeFileSync(join(dir, 'references/plan.png'), png(picture.width, picture.height, picture.data));
  writeFileSync(house, `house: T\nfloors:\n  - id: main\n    z: 0\n    underlay: {image: references/plan.png, at: [6, 4.5], width: ${place.width}, locked: true}\n    walls: []\n    rooms: []\n    furniture: []\n`);
  const listed = JSON.parse((await run(house, 'trace', '--json')).out);
  const walls = of(listed.suggestions, 'wall'), openings = of(listed.suggestions, 'opening');
  expect([openings.length, listed.trace.gaps]).toEqual([16, 1]);
  const text = (await run(house, 'trace')).out;
  expect(text).toContain('16 opening(s) in them, 16 kept');
  expect(text).toMatch(/\+ c\d+ +door .* wide in c\d+, middle .*, hinge (start|end), opens [nsew], confidence 0\.92 \(clear\)/);
  expect(text).toMatch(/\+ c\d+ +door .*, hinge and side not read, confidence/);   // a door the picture gives no swing says so (#396)
  const door = openings.find((o) => o.data.swing)!, host = walls.find((w) => w.id === door.data.on)!;
  const without = JSON.parse((await run(house, 'trace', '--json', '--skip', door.id)).out);
  expect(without.suggestions.filter((s: any) => s.kept).length).toBe(listed.suggestions.length - 1);
  const noWall = JSON.parse((await run(house, 'trace', '--json', '--skip', host.id)).out);
  expect(noWall.suggestions.filter((s: any) => s.kept).length).toBe(listed.suggestions.length - 1 - openings.filter((o) => o.data.on === host.id).length);
  expect(JSON.parse((await run(house, 'trace', '--json', '--no-openings')).out).suggestions.every((s: any) => s.kind === 'wall')).toBe(true);
  const written = await run(house, 'trace', '--skip', door.id, '--write');
  expect(written.code).toBe(0);
  const done = await run(house, 'adopt', '--alt', 'trace-main');
  expect(done.code).toBe(0);
  // the traced marks name the picture as their source: a note, not a file the house needs (#396)
  const added = parse(readFileSync(house, 'utf8'));
  expect(added.floors[0].walls[0].provenance.length.source).toBe('plan.png');
  expect(assetRefs(added).map((r) => r.value)).toEqual(['references/plan.png']);
  expect(referencedFiles(added).map((r) => r.path)).toEqual(['references/plan.png']);
  const after = added.floors[0].walls as any[];
  expect([after.length, after.flatMap((w) => w.openings ?? []).length]).toEqual([walls.length, 15]);
  // the wall of the door left out is whole where it was
  expect(after.length).toBe(walls.length);
  // once added, nothing is suggested again
  expect(JSON.parse((await run(house, 'trace', '--json')).out).suggestions).toEqual([]);
}, 60000);
