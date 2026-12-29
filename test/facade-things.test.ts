// What stands and hangs outside a building on its facade drawings (#907): test/fixtures/facade/outside.yaml, made up.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageCommands } from '../src/app/commands.ts';
import { loadHouse } from '../src/core/index.ts';
import type { House } from '../src/core/spec.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { facadeDxf } from '../src/export/dxf.ts';
import { facadeSvg, type FacadeDrawing, type FacadeOptions } from '../src/export/facade.ts';
import { facadeModels, hasLoose } from '../src/export/facade-things.ts';
import { visibleLines, type SeenLine, type SeenTriangle, type ThingKind } from '../src/export/hidden-lines.ts';
import { composeSheet } from '../src/export/sheets.ts';
import { silhouette } from '../src/export/silhouette.ts';

const root = join(import.meta.dir, '..');
const TEXT = readFileSync(join(root, 'test/fixtures/facade/outside.yaml'), 'utf8');
const load = (text: string) => loadHouse(text, { lenient: true });
const house = load(TEXT).house;
const draw = (h: House, side: 'north' | 'east' | 'south' | 'west', o: FacadeOptions = {}) => facadeSvg(h, side, { date: '2026-01-01', loose: true, ...o });
const OUT = 0.15 + 0.04;                      // from the walls' middle to the outside of the render
const of = (d: FacadeDrawing, kind: ThingKind) => d.lines.filter((l) => l.of === kind);
const box = (lines: readonly SeenLine[]) => {
  const x = lines.flatMap((l) => [l.a[0], l.b[0]]), z = lines.flatMap((l) => [l.a[1], l.b[1]]);
  return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)];
};
const within = (lines: readonly SeenLine[], x0: number, x1: number, z0 = -9, z1 = 9) => lines.filter((l) => [l.a, l.b].every((p) => p[0] > x0 && p[0] < x1 && p[1] > z0 && p[1] < z1));
const add = (yaml: string) => load(TEXT.replace('  outdoor:\n', `  outdoor:\n${yaml}\n`)).house;
/** No model file can be read. */
const none = async (): Promise<Uint8Array> => { throw new Error('no files here'); };

test('pieces are drawn as their silhouette where they stand: width, height and shape', () => {
  const s = draw(house, 'south'), out = of(s, 'outdoor');
  // the bench, 7.8..9.4 along the wall and 0.8 high on the ground at -0.2 (its foot is the ground line's)
  const bench = box(within(out, 7.7 + OUT, 9.5 + OUT));
  [7.8 + OUT, 9.4 + OUT, -0.2, 0.6].forEach((v, i) => expect(bench[i]).toBeCloseTo(v, 2));
  // the house's own model on the deck: a seat between two ends of different height, with the wall seen under it
  const own = within(out, 2 + OUT, 4 + OUT), b = box(own);
  [2.1 + OUT, 3.9 + OUT, 0, 0.9].forEach((v, i) => expect(b[i]).toBeCloseTo(v, 2));
  const flat = own.filter((l) => Math.abs(l.a[1] - l.b[1]) < 1e-3).map((l) => Math.round(l.a[1] * 100) / 100);
  for (const z of [0.3, 0.4, 0.9]) expect(flat.some((v) => Math.abs(v - z) < 0.012)).toBe(true);
  expect(own.length).toBeLessThan(14);
});

test('what stands behind the house is hidden, and seen from the other side', () => {
  // the box north of the house: not from the south, whole from the north, beside the house from the east
  expect(within(of(draw(house, 'south'), 'outdoor'), 7.4 + OUT, 7.75 + OUT)).toEqual([]);
  const n = box(of(draw(house, 'north'), 'outdoor'));
  [10 - 8.4 + OUT, 10 - 7.6 + OUT, -0.2, 0.8].forEach((v, i) => expect(n[i]).toBeCloseTo(v, 2));
  // the nearer of two hides the other where they cross
  const two = add('    - {type: box, name: Near, at: [8.6, -1.6], size: [0.6, 0.2, 0.5]}'), l = of(draw(two, 'south'), 'outdoor');
  expect(within(l, 8.32 + OUT, 8.88 + OUT, -0.15, 0.25)).toEqual([]);
  expect(l.some((k) => Math.abs(k.a[1] - 0.3) < 0.01 && Math.abs(k.b[1] - 0.3) < 0.01)).toBe(true);
  expect(box(within(l, 7.7 + OUT, 9.5 + OUT))[3]).toBeCloseTo(0.6, 2);
});

test('blinds outside hang as the model has them; one inside is not drawn', () => {
  const s = draw(house, 'south'), blinds = of(s, 'blinds');
  // a roller blind and a shutter; the third window's blind is inside
  expect(within(blinds, 0.4 + OUT, 1.9 + OUT).length).toBeGreaterThan(3);
  expect(within(blinds, 4.9 + OUT, 6.4 + OUT).length).toBeGreaterThan(3);
  expect(within(blinds, 7.5 + OUT, 10 + OUT)).toEqual([]);
  // nearly raised: 15 % of the window is covered
  const [, , low, high] = box(within(blinds, 0.4 + OUT, 1.9 + OUT));
  expect(high).toBeCloseTo(2.1, 1);
  expect(low).toBeGreaterThan(1.75); expect(low).toBeLessThan(2);
  expect(new Set(blinds.map((l) => l.kind))).toEqual(new Set(['detail']));
  const inside = load(TEXT.replace(', covering: {type: venetian}}', '}')).house;
  expect(draw(inside, 'south').svg).toBe(s.svg);
});

test('outdoor lamps are at the height they are mounted; the one in the living room is not there', () => {
  const lamps = of(draw(house, 'south'), 'lamps'), [x0, x1, z0, z1] = box(within(lamps, 3.5 + OUT, 4.5 + OUT));
  expect((x0! + x1!) / 2).toBeCloseTo(4 + OUT, 2);
  expect(z0).toBeCloseTo(1.78, 2); expect(z1).toBeCloseTo(2.04, 2);
  // the path light at the house, not the one eight metres out
  const post = box(within(lamps, -2, 0));
  expect(post[3]).toBeCloseTo(-0.2 + 0.75 + 0.21, 2);
  expect(within(of(draw(house, 'west'), 'lamps'), 12, 20)).toEqual([]);
});

test('the title block names only what is left out', () => {
  expect(draw(house, 'south').notes).toEqual(['not drawn: garden, outdoor lamps, other buildings']);   // the tree and the far shed; the far path light
  const near = load(TEXT.replace(/ {4}- \{type: (box, name: Far shed|tree).*\n/g, '').replace(', [-1, -9]', '')).house;
  expect(draw(near, 'south').notes).toEqual(['not drawn: other buildings']);
  // a plant and what lies flat are garden still
  expect(draw(load(TEXT).house, 'south', { language: 'sv' }).notes).toEqual(['visas inte: trädgård, utelampor, andra byggnader']);
});

test('a model file: its own outline when it is read, a box that is named when it is not', async () => {
  const h = add('    - {type: chair, name: Chair, at: [6, -2], z: 0.2}'), without = draw(h, 'south');
  expect(without.notes[1]).toBe('drawn as a box: Chair');
  expect(draw(h, 'south', { language: 'sv' }).notes[1]).toBe('ritas som en låda: Chair');
  expect((await facadeModels(h, none, true)).size).toBe(1);
  expect(draw(h, 'south', { models: await facadeModels(h, none, true) }).svg).toBe(without.svg);
  const models = await facadeModels(h, async (p) => new Uint8Array(readFileSync(join(root, p.replace('library:', 'library/')))), true), read = draw(h, 'south', { models });
  expect(read.notes).toHaveLength(1);
  const chair = (d: FacadeDrawing) => within(of(d, 'outdoor'), 5.7 + OUT, 6.3 + OUT);
  expect(chair(read).length).toBeGreaterThan(chair(without).length);
  chair(read).length && box(chair(without)).forEach((v, i) => expect(box(chair(read))[i]).toBeCloseTo(v, 1));
  // the same in a set, on a sheet and in the CAD file
  const set = drawingSet(h, { facades: true, electrical: false, models, loose: true, date: '2026-01-01' });
  expect(set.svgs.join('')).not.toContain('drawn as a box');
  expect(facadeDxf(h, 'south', { models, loose: true }).layers['FACADE-OUTDOOR']).toBe(of(read, 'outdoor').length);
  const sheet = { id: 's', number: '1', title: 'S', size: 'A3', orientation: 'landscape', views: [{ view: 'facade', side: 'south', loose: true, scale: 100, src: '' }], src: '' } as never;
  expect(composeSheet(h, {}, sheet, { models }).svg).not.toBe(composeSheet(h, {}, sheet).svg);
});

test('SVG and DXF hold the same things, the DXF on layers of their own', () => {
  const d = draw(house, 'south'), x = facadeDxf(house, 'south', { loose: true });
  for (const kind of ['outdoor', 'blinds', 'lamps'] as const) {
    expect(d.svg).toContain(`data-of="${kind}"`);
    expect(x.layers[`FACADE-${kind.toUpperCase()}`]).toBe(of(d, kind).length);
  }
  expect(x.layers['FACADE-DETAIL']).toBe(d.lines.filter((l) => !l.of && l.kind === 'detail').length);
});

test('a house with nothing outside is drawn as before: no layer, no group, the same lines', () => {
  const plain = load(TEXT.replace(/ {2}outdoor:\n( {4}- .*\n)+/, '').replace(/ {4}lamps:\n( {6}- .*\n)+/, '').replace(/, covering: \{[^}]*\}/g, '')).house;
  const d = draw(plain, 'south');
  expect(d.lines.some((l) => l.of)).toBe(false);
  expect(d.svg).not.toContain('data-of');
  expect(Object.keys(facadeDxf(plain, 'south', { loose: true }).layers).filter((l) => /OUTDOOR|BLINDS|LAMPS/.test(l))).toEqual([]);
  expect(draw(load(TEXT).house, 'south', { building: 'Garage' }).svg).not.toContain('data-of');    // the house's things are not the garage's
});

test('on a slope: what stands on higher ground behind is not left floating over the ground line, and is named', () => {
  const slope = (z: string) => load(TEXT.replace('  geo:', `  terrain: {corners: ${z}, step: 1}\n  geo:`).replace(/ {4}- \{type: (box, name: Far shed|tree).*\n/g, '').replace(', [-1, -9]', '')).house;
  const d = draw(slope('[-4, -4, 4, 4]'), 'south'), beside = add('    - {type: box, name: Beside, at: [-1, 6.5], size: [1, 1, 1]}');
  expect(d.notes.join()).toContain('other buildings');
  expect(within(of(draw(beside, 'south'), 'outdoor'), -1.6 + OUT, -0.4 + OUT).length).toBeGreaterThan(0);
  const up = load(TEXT.replace('  outdoor:\n', '  outdoor:\n    - {type: box, name: Beside, at: [-1, 6.5], size: [1, 1, 1]}\n').replace('  geo:', '  terrain: {corners: [-4, -4, 4, 4], step: 1}\n  geo:')).house;
  expect(within(of(draw(up, 'south'), 'outdoor'), -1.6 + OUT, -0.4 + OUT)).toEqual([]);
  expect(within(of(draw(up, 'north'), 'outdoor'), 10.4 + OUT, 11.6 + OUT).length).toBeGreaterThan(0);
});

test('a silhouette: exact size, holes, and a limit on its corners', () => {
  type T = [number, number, number][];
  const quad = (x0: number, z0: number, x1: number, z1: number, d: number): T[] => [[[x0, z0, d], [x1, z0, d], [x1, z1, d]], [[x0, z0, d], [x1, z1, d], [x0, z1, d]]];
  const area = (tris: SeenTriangle['p'][]) => tris.reduce((s, [a, b, c]) => s + Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2, 0);
  const ring = silhouette([...quad(0, 0, 1, 0.1, 0), ...quad(0, 0.9, 1, 1, 0), ...quad(0, 0, 0.1, 1, 0.1), ...quad(0.9, 0, 1, 1, 0.1)]);
  expect(Math.abs(area(ring) - 0.36)).toBeLessThan(0.015);          // to half a cell of the grid
  // a ball of very many triangles is a few
  const ball: T[] = [], at = (i: number, j: number): [number, number, number] => { const a = i / 200 * Math.PI, b = j / 200 * 2 * Math.PI; return [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)]; };
  for (let i = 0; i < 200; i++) for (let j = 0; j < 200; j++) ball.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)], [at(i, j), at(i + 1, j + 1), at(i, j + 1)]);
  const round = silhouette(ball);
  expect(ball.length).toBe(80_000);
  expect(round.length).toBeLessThan(500);
  const lines = visibleLines(round.map((p) => ({ p, mat: 'm', part: 0, of: 'outdoor' as const, card: true })));
  expect(lines.length).toBeLessThanOrEqual(60);
  for (const l of lines) expect(Math.abs(Math.hypot(...l.a) - 1)).toBeLessThan(0.04);
  expect(silhouette([])).toEqual([]);
});

test('three hundred things take no more than a moment', () => {
  const many = add(Array.from({ length: 300 }, (_, i) => `    - {type: box, name: B${i}, at: [${(i % 30) / 3}, ${-0.5 - Math.floor(i / 30) * 0.15}], rot: ${i * 7}, size: [0.4, 0.3, ${0.4 + (i % 7) / 10}]}`).join('\n'));
  const t = performance.now(), d = draw(many, 'south'), ms = performance.now() - t;
  expect(of(d, 'outdoor').length).toBeGreaterThan(100);
  expect(ms).toBeLessThan(5000);                 // well under one second alone; the test machine is shared
  if (process.env.SHOW_TIME) console.log(`${Math.round(ms)} ms`);
});

/** How much of the window's own lines is seen, metres: the wide window in the plain house's south wall. */
const WINDOW = TEXT.replace(/ {2}outdoor:\n( {4}- .*\n)+/, '  outdoor:\n').replace(/ {4}lamps:\n( {6}- .*\n)+/, '').replace(/, covering: \{[^}]*\}/g, '')
  .replace(/ {10}- \{type: window, offset: (0.5|8).*\n/g, '').replace('offset: 5, width: 1.2', 'offset: 3.5, width: 3');
const seenWindow = (item: string, kind: 'detail' | 'through' = 'detail') => {
  const d = draw(load(item ? WINDOW.replace('  outdoor:\n', `  outdoor:\n    - ${item}\n`) : WINDOW.replace('  outdoor:\n', '')).house, 'south');
  const lines = d.lines.filter((l) => !l.of && l.kind === kind && [l.a, l.b].every((p) => p[0] > 3.6 && p[0] < 6.8 && p[1] > 0.8 && p[1] < 2.15));
  return { d, length: lines.reduce((s, l) => s + Math.hypot(l.a[0] - l.b[0], l.a[1] - l.b[1]), 0) };
};

test('holes are seen through: an open pergola before a window leaves the window', () => {
  const whole = seenWindow('').length;
  expect(whole).toBeGreaterThan(12);
  // its posts stand beside the window, its beam above it
  const open = seenWindow('{type: pergola, at: [5, -2.2], size: [3.7, 3], h: 2.4}');
  expect(of(open.d, 'outdoor').length).toBeGreaterThan(20);
  expect(open.length).toBeCloseTo(whole, 2);
  // a long one has more rafters than an outline had corners for: all of them, and the window still
  const long = seenWindow('{type: pergola, at: [5, -2.2], size: [9.6, 3], h: 2.4}');
  expect(of(long.d, 'outdoor').filter((l) => Math.abs(l.a[0] - l.b[0]) < 1e-3 && Math.max(l.a[1], l.b[1]) > 2.5 && Math.min(l.a[1], l.b[1]) > 2.3).length).toBeGreaterThan(60);
  expect(long.length).toBeGreaterThan(whole * 0.8);          // two posts stand before it
  // one with a solid front hides it
  expect(seenWindow('{type: box, at: [5, -1], size: [4.4, 0.4, 2.6]}').length).toBe(0);
});

test('glass hides nothing: what is behind it has the thinnest lines, as behind a railing', () => {
  const spec = (m: string) => WINDOW.replace('models:\n', `models:\n  screen:\n    name: Screen\n    category: Outdoor\n    size: [4.4, 0.05, 2.6]\n    materials: {pane: {role: ${m}, color: "#aabbcc"}}\n    parts:\n      - {shape: box, size: [4.4, 0.05, 2.6], at: [0, 0, 0], material: pane}\n`)
    .replace('  outdoor:\n', '  outdoor:\n    - {type: parts, name: Screen, at: [5, -1], model: "house:screen", size: [4.4, 0.05, 2.6]}\n');
  const through = (text: string) => draw(load(text).house, 'south').lines.filter((l) => !l.of && l.kind === 'through').length;
  expect(through(spec('frame'))).toBe(0);
  expect(through(spec('glass'))).toBeGreaterThan(6);
});

test('a silhouette keeps every hole, however many there are', () => {
  type T = [number, number, number][];
  const quad = (x0: number, z0: number, x1: number, z1: number): T[] => [[[x0, z0, 0], [x1, z0, 0], [x1, z1, 0]], [[x0, z0, 0], [x1, z1, 0], [x0, z1, 0]]];
  const trellis = Array.from({ length: 9 }, (_, i) => [...quad(i * 0.25, 0, i * 0.25 + 0.03, 2.03), ...quad(0, i * 0.25, 2.03, i * 0.25 + 0.03)]).flat();
  const lines = visibleLines(silhouette(trellis).map((p) => ({ p, mat: 'm', part: 0, card: true })));
  expect(lines.reduce((s, l) => s + Math.hypot(l.a[0] - l.b[0], l.a[1] - l.b[1]), 0)).toBeGreaterThan(0.97 * (4 * 2.03 + 64 * 4 * 0.22));
});

test('loose things are drawn only when asked for; what is fixed to the building always is', () => {
  const off = draw(house, 'south', { loose: false }), on = draw(house, 'south');
  expect(facadeSvg(house, 'south', { date: '2026-01-01' }).svg).toBe(off.svg);
  expect(of(off, 'outdoor')).toEqual([]);
  expect(of(on, 'outdoor').length).toBeGreaterThan(0);
  expect(of(off, 'blinds')).toEqual(of(on, 'blinds'));
  // the lantern on the wall, not the post by the path
  expect(within(of(off, 'lamps'), 3.5 + OUT, 4.5 + OUT).length).toBeGreaterThan(0);
  expect(within(of(off, 'lamps'), -2, 0)).toEqual([]);
  expect(off.notes).toEqual(['not drawn: garden, outdoor lamps, other buildings']);
  // the same width and scale as with nothing there at all
  const wide = '    - {type: box, name: Long, at: [-2.5, 1], size: [4.5, 0.5, 1]}', x = (d: FacadeDrawing) => Math.min(...d.lines.map((l) => Math.min(l.a[0], l.b[0])));
  expect(x(draw(add(wide), 'south'))).toBeLessThan(-4);
  expect(draw(add(wide), 'south', { loose: false }).svg).toBe(off.svg);
  // an awning the file says is part of the floor's outside is fixed, the same piece without that is loose
  const awning = (more: string) => load(TEXT.replace('    lamps:\n', `    furniture:\n      - {type: parts, name: Awning, at: [5.5, -0.6], z: 2.2, model: "house:lounger", size: [1.4, 0.8, 0.2]${more}}\n    lamps:\n`)).house;
  expect(of(draw(awning(', exterior: true'), 'south', { loose: false }), 'outdoor').length).toBeGreaterThan(0);
  expect(of(draw(awning(''), 'south', { loose: false }), 'outdoor')).toEqual([]);
  expect([hasLoose(house), hasLoose(load(WINDOW.replace('  outdoor:\n', '')).house)]).toEqual([true, false]);
});

test("a sheet's facade view has the choice for itself, and an edit op sets it", () => {
  const edit = (o: object) => stageCommands(TEXT, [{ op: 'sheet.add', id: 's1' }, { op: 'sheet.view.add', sheet: 's1', view: 'facade', side: 'south', scale: 100 }, { op: 'sheet.view.set', sheet: 's1', index: 0, ...o }] as never);
  const svg = (o: object) => { const h = load(edit(o).document.toString()).house; return composeSheet(h, {}, h.sheets![0]!).svg; };
  expect(svg({ loose: true })).toContain('data-of="outdoor"');
  expect(svg({ loose: null, title: 'S' })).not.toContain('data-of="outdoor"');
  expect(() => edit({ loose: 'yes' })).toThrow(/loose/);
});
