// Facade drawings (#874): a whole side of a building, measured against the house file (test/fixtures/facade/house.yaml,
// made up: knee walls, a dormer, a chimney, a porch, a slope, a garage at an angle) and against what src/build.ts makes.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from '../src/build.ts';
import { loadHouse } from '../src/core/index.ts';
import { forOthers } from '../src/core/house-parts.ts';
import type { House } from '../src/core/spec.ts';
import { DrawingFitError } from '../src/export/drawing.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { facadeDxf } from '../src/export/dxf.ts';
import { FACADE_SIDES, facadeChoices, facadeSvg, parseFacade, sideOfFacade, type FacadeDrawing } from '../src/export/facade.ts';
import { facadeShell } from '../src/export/facade-model.ts';
import { visibleLines, type SeenLine, type SeenTriangle } from '../src/export/hidden-lines.ts';
import { composeSheet } from '../src/export/sheets.ts';
import { siteSurface } from '../src/geom/cut-fill.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { boundsOf } from './site-ref.ts';
import { stageCommands } from '../src/app/commands.ts';
import { rank } from '../src/app/command-search.ts';
import { WORDS } from '../src/app/command-list.ts';

const read = (p: string) => readFileSync(join(import.meta.dir, p), 'utf8');
const load = (text: string) => { const l = loadHouse(text, { lenient: true }); return { house: l.house, raw: l.document.raw() }; };
const TEXT = read('fixtures/facade/house.yaml');
const { house, raw } = load(TEXT), villa = load(read('../examples/small-villa/house.yaml'));
const tan = (d: number) => Math.tan(d * Math.PI / 180), cos = (d: number) => Math.cos(d * Math.PI / 180);
const draw = (h: House, side: 'north' | 'east' | 'south' | 'west', building?: string) => facadeSvg(h, side, { building, date: '2026-01-01' });

/** How far a point is from the nearest line drawn. */
const off = (lines: readonly SeenLine[], x: number, z: number) => Math.min(...lines.map(({ a, b }) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
}));
const on = (d: FacadeDrawing, ...pts: [number, number][]) => { for (const [x, z] of pts) { const o = off(d.lines, x, z); if (o > 0.01) throw new Error(`${d.name}: the nearest line to ${x}, ${z} is ${o.toFixed(3)} m away`); } };   // within 1 cm
const clear = (d: FacadeDrawing, x: number, z: number, by = 0.03) => expect(off(d.lines, x, z)).toBeGreaterThan(by);

// the outer walls run 0..10 and 0..7 in their middle: half the wall and the 4 cm of boards or render outside it
const OUT = 0.15 + 0.04;
const EAVES = 2.75 + 1.0 - 0.4 * tan(40) + 0.12 / cos(40), RIDGE = 2.75 + 1.0 + 3.65 * tan(40) + 0.12 / cos(40);

test('widths and levels are the house file\'s, within a centimetre', () => {
  for (const side of ['north', 'south'] as const) expect(draw(house, side).length).toBeCloseTo(10 + 2 * OUT, 2);
  for (const side of ['east', 'west'] as const) {
    const d = draw(house, side), z = (k: string) => d.levels.filter((l) => l.kind === k).map((l) => l.z);
    expect(d.length).toBeCloseTo(7 + 2 * OUT, 2);
    expect(z('floor')).toEqual([0, 2.75]);
    expect(z('eaves')[0]).toBeCloseTo(EAVES, 2);
    expect(z('ridge')[0]).toBeCloseTo(RIDGE, 2);
    expect(d.pitches).toEqual([40]);
    on(d, [d.length / 2, RIDGE], [0, 1.2], [d.length, 1.2]);
  }
});

test('openings, dormer and chimney are where the house has them, as seen from outside', () => {
  const s = draw(house, 'south'), n = draw(house, 'north'), w = draw(house, 'west');
  // from the south x runs with the plan's: a window 1.2..2.8, sill 0.8, head 2.1; its casing is 6 cm wide
  on(s, [1.2 + OUT, 1.5], [2.8 + OUT, 1.5], [2 + OUT, 0.8], [2 + OUT, 2.1], [7 + OUT, 1.5], [8.2 + OUT, 1.5]);
  // from the west x runs against y: the attic window starts 2.5 from the wall's north end, 0.9 to 2.0 over its floor
  on(w, [2.5 + OUT, 2.75 + 1.4], [3.5 + OUT, 2.75 + 1.4], [3 + OUT, 2.75 + 0.9], [3 + OUT, 2.75 + 2.0]);
  // the dormer in the middle of the south slope, 1.8 m wide, with its window; the north side has none of it
  on(s, [5 - 0.9 + OUT, 4.9], [5 + 0.9 + OUT, 4.9], [5 - 0.55 + OUT, 4.6], [5 + 0.55 + OUT, 4.6]);
  clear(n, 5 - 0.9 + OUT, 4.9);
  // the chimney stands north of the ridge: whole from the north, only its top from the south
  on(n, [10 + OUT - 2.2, RIDGE - 0.4], [10 + OUT - 2.8, RIDGE - 0.4], [10 + OUT - 2.2, RIDGE + 0.1]);
  on(s, [2.2 + OUT, RIDGE + 0.1], [2.8 + OUT, RIDGE + 0.1]);
  clear(s, 2.2 + OUT, RIDGE - 0.4, 0.2);
  // the porch door, 4.5 from the north wall's east end, is on the north only
  on(n, [4.5 + OUT, 1.8], [5.5 + OUT, 1.8]);
  clear(s, 5.5 + OUT, 1.8);
});

test('what is behind is hidden, what is in front is drawn: two boxes', () => {
  const box = (x0: number, x1: number, z0: number, z1: number, d: number, part: number): SeenTriangle[] => [[[x0, z0, d], [x1, z0, d], [x1, z1, d]], [[x0, z0, d], [x1, z1, d], [x0, z1, d]]]
    .map((p) => ({ p: p as SeenTriangle['p'], mat: 'a', part }));
  const near = box(0, 2, 0, 2, 1, 0), lines = visibleLines([...near, ...box(1, 3, 1, 3, 2, 1)]);
  expect(off(lines, 1, 1.5)).toBeGreaterThan(0.4);            // the far one's left side is behind the near one
  expect(off(lines, 1.5, 1)).toBeGreaterThan(0.4);
  for (const [x, z] of [[1, 2.5], [3, 2], [2, 1.5], [1.5, 2], [2.5, 1], [0, 1]] as const) expect(off(lines, x, z)).toBeLessThan(1e-3);
  expect(off(visibleLines(near), 1, 1)).toBeGreaterThan(0.9); // no line where a flat face's two triangles meet
  // of its lines the near one's right side is a step in depth where the far one is behind it, else against the sky
  const kind = (x: number, z: number) => lines.find((l) => off([l], x, z) < 1e-3)!.kind;
  expect([kind(2, 0.5), kind(2, 1.5)]).toEqual(['outline', 'edge']);
});

test('the ground line follows the slope along the foot of the wall', () => {
  const surface = siteSurface(house.site), s = draw(house, 'south'), z = (x: number) => {
    const i = s.ground.findIndex((p, k) => k > 0 && p[0] >= x), [a, b] = [s.ground[i - 1]!, s.ground[i]!];
    return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  };
  for (const x of [0.5, 3, 6, 9.8]) expect(z(x)).toBeCloseTo(surface(x - OUT, -OUT), 2);
  expect(z(9.8)).toBeLessThan(z(0.5) - 0.1);
  expect(s.ground[0]![0]).toBeLessThan(-1);
  // the model goes on under the ground; the drawing does not
  for (const l of s.lines) for (const [x, y] of [l.a, l.b]) if (x > 0.05 && x < 10.3) expect(y).toBeGreaterThan(z(x) - 0.12);
});

test('a building at an angle has its own four sides, seen straight on and named by where they look', () => {
  const names = facadeChoices(house).map((c) => c.name);
  expect(names.slice(0, 4)).toEqual(['North facade', 'East facade', 'South facade', 'West facade']);
  expect(names.slice(4)).toEqual(['Northwest facade · Garage', 'Northeast facade · Garage', 'Southeast facade · Garage', 'Southwest facade · Garage']);
  const d = draw(house, 'south', 'Garage'), half = 0.1 + 0.04;
  expect([d.length, draw(house, 'east', 'Garage').length]).toEqual([expect.closeTo(6 + 2 * half, 2), expect.closeTo(4 + 2 * half, 2)]);
  on(d, [1.5 + half, 0.5], [4 + half, 0.5], [2.75 + half, -0.3 + 2.1]);
  expect(d.pitches).toEqual([25]);
  // the house beside it is not in it, nor it in the house's
  expect(Math.max(...d.lines.flatMap((l) => [l.a[1], l.b[1]]))).toBeLessThan(4);
  expect(d.notes.join()).toContain('other buildings');
  // each of the four words, and each between, gives one side; the four are four different ones wherever north is
  for (const north of [0, 20, 45, 100, 200, 315]) {
    const h = load(TEXT.replace('north_deg: 0', `north_deg: ${north}`)).house;
    for (const b of [null, 'Garage']) expect(new Set(FACADE_SIDES.slice(0, 4).map((s) => sideOfFacade(h, s, b))).size).toBe(4);
  }
  expect(parseFacade(house, 'Garage:east')).toEqual({ side: 'east', building: 'Garage' });
  expect(() => parseFacade(house, 'up')).toThrow(/north, east, south, west/);
  expect(() => parseFacade(house, 'Barn:east')).toThrow(/Garage/);
  // with no north the sides are the plan's, and the sheet says so
  const bare = draw(load(TEXT.replace(/ {2}geo:.*\n/, '')).house, 'north');
  expect([bare.name, bare.notes[0]]).toEqual(['Facade, top side', 'sides as on the plan']);
});

test('planned parts are drawn only when asked for', () => {
  const without = draw(house, 'south'), withThem = facadeSvg(house, 'south', { planned: true });
  const left = (d: FacadeDrawing) => Math.min(...d.lines.flatMap((l) => [l.a[0], l.b[0]]));
  expect(left(without)).toBeGreaterThan(-0.6);
  expect(left(withThem)).toBeCloseTo(-3.5 + OUT, 1);          // the carport west of the house
  expect(withThem.length).toBeCloseTo(without.length, 6);
});

test('it is the built house: every part has the size src/build.ts gives it', async () => {
  const built = await build(forOthers(house), { readFile: async () => { throw new Error('no models here'); }, now: new Date(0) });
  const nodes = new Map<string, SceneNode[]>();
  const walk = (n: SceneNode) => { if (n.mesh) nodes.set(`${n.name}|${n.extras?.src ?? ''}`, [...(nodes.get(`${n.name}|${n.extras?.src ?? ''}`) ?? []), n]); n.children?.forEach(walk); };
  built.nodes.forEach(walk);
  const shell = facadeShell(forOthers(house), null), roles = new Set<string>();
  for (const [i, p] of shell.parts.entries()) {
    const same = nodes.get(`${p.name}|${p.src ?? ''}`);
    if (!same || !p.src || !['roof', 'facade', 'window', 'balcony'].includes(p.role)) continue;
    const pts = shell.triangles.filter((t) => t.part === i).flatMap((t) => t.p), size = same.map(boundsOf);
    const mine = [0, 1, 2].flatMap((k) => [Math.min(...pts.map((v) => v[k]!)), Math.max(...pts.map((v) => v[k]!))]);
    const off = Math.min(...size.map((b) => Math.max(...[0, 1, 2].flatMap((k) => [Math.abs(b.min[k]! - mine[2 * k]!), Math.abs(b.max[k]! - mine[2 * k + 1]!)]))));
    expect({ part: p.name, off }).toEqual({ part: p.name, off: expect.closeTo(0, 3) });
    roles.add(p.role);
  }
  expect([...roles]).toEqual(expect.arrayContaining(['roof', 'facade', 'window']));
  // and no roof of the house is left out
  for (const [key, [n]] of nodes) if (n!.extras?.role === 'roof' && /^roof\.roofs\[[01]\]/.test(String(n!.extras.src))) expect(shell.parts.some((p) => `${p.name}|${p.src ?? ''}` === key)).toBe(true);
});

test('small-villa: four sides of the house, right against its file', () => {
  const s = draw(villa.house, 'south'), e = draw(villa.house, 'east');
  const f = villa.house.floors.find((x) => x.id === 'upper') ?? villa.house.floors[1]!;
  expect(s.length).toBeCloseTo(10 + 2 * OUT, 2);
  expect(s.levels.filter((l) => l.kind === 'floor').map((l) => l.z)).toEqual([0, f.z]);
  const r = villa.house.site.roofs![0]!;
  expect(s.pitches[0]).toBeCloseTo(Number(r.pitch), 1);
  expect(e.levels.find((l) => l.kind === 'ridge')!.z).toBeCloseTo(s.levels.find((l) => l.kind === 'ridge')!.z, 6);
  // openings, from the file: the kitchen's window and door in the south wall, an attic window in the west, two in the east
  // (whose left end is the bay's, further out than the wall)
  on(s, [0.6 + OUT, 1.2], [3.2 + OUT, 1.2], [1.9 + OUT, 0.25], [1.9 + OUT, 2.2], [4.7 + OUT, 1], [5.6 + OUT, 1]);
  on(draw(villa.house, 'west'), [8 - 3.4 + OUT, 2.7 + 1.3], [8 - 1.6 + OUT, 2.7 + 1.3], [8 - 2.5 + OUT, 2.7 + 0.4], [8 - 2.5 + OUT, 2.7 + 2.3]);
  const bay = e.length - 8 - OUT;
  on(e, [bay + 1.5, 1.6], [bay + 2.7, 1.6], [bay + 5.8, 1.6], [bay + 6.6, 1.6]);
  expect(s.svg.length).toBeLessThan(40_000);
});

test('sheets: scale, title, notes, weights, both languages; one that does not fit is refused', () => {
  const d = facadeSvg(house, 'north', { scale: 100, sheet: 'A4', language: 'sv', date: '2026-01-01' });
  expect([d.name, d.scale, d.sheet, d.fileName]).toEqual(['Fasad mot norr', 100, 'A4', 'slope-house-facade-north-1-100-a4']);
  const [a, b] = [d.toSheet(0, 0), d.toSheet(1, 1)];
  expect([b[0] - a[0], a[1] - b[1]]).toEqual([expect.closeTo(10, 6), expect.closeTo(10, 6)]);
  for (const text of ['Fasad mot norr', 'Skala 1:100', 'takfot +3.57', 'nock +6.97', '40°', 'visas inte: trädgård, andra byggnader', 'Kontrollera måtten på plats']) expect(d.svg).toContain(text);
  expect(d.svg).not.toContain('gavelspetsar');
  expect(d.svg).toContain('stroke-width="0.7"');
  expect(() => facadeSvg(house, 'north', { scale: 50, sheet: 'A4' })).toThrow(DrawingFitError);
  expect(facadeSvg(load(TEXT.replace('Slope house', '"<b>&"')).house, 'north').svg).not.toContain('<b>');
});

test('the drawing set has four pages for each building at one scale; a sheet and the CAD file have them too', () => {
  const set = drawingSet(house, { raw, facades: true, electrical: false, paper: 'A4', date: '2026-01-01' }), pages = set.pages.filter((p) => p.kind === 'facade');
  expect(pages.map((p) => p.name)).toEqual(facadeChoices(house).map((c) => c.name));
  expect(new Set(pages.slice(0, 4).map((p) => p.scale)).size).toBe(1);
  expect(pages[0]!.reason).toMatch(/Drawn at 1:100/);
  expect(set.svgs.join('')).not.toContain('gables not drawn');

  const edit = (o: object) => stageCommands(TEXT, [{ op: 'sheet.add', id: 's1' }, { op: 'sheet.view.add', sheet: 's1', view: 'facade', scale: 100, ...o }] as never);
  const own = load(edit({ side: 'south', building: 'Garage' }).document.toString());
  const c = composeSheet(own.house, own.raw, own.house.sheets![0]!, { date: '2026-01-01' });
  expect([c.problems, c.views[0]!.name, c.views[0]!.kind]).toEqual([[], 'Southeast facade · Garage', 'facade']);
  expect(() => edit({ side: 'up' })).toThrow(/side/);
  expect(() => edit({})).toThrow(/side/);
  expect(() => edit({ side: 'south', building: 'Barn' })).toThrow(/Barn/);

  const x = facadeDxf(house, 'south'), d = draw(house, 'south');
  expect(x.layers['FACADE-OUTLINE']! + x.layers['FACADE-EDGE']! + x.layers['FACADE-DETAIL']!).toBe(d.lines.length);
  expect(x.dxf).toContain('ridge +6.97');
  expect(x.dxf.endsWith('0\nEOF\n')).toBe(true);
});

test('Search finds it in both languages', () => {
  const list = Object.entries(WORDS).map(([id, words]) => ({ label: id, words, reason: '' }));
  for (const q of ['facade', 'fasad', 'norrfasad', 'north facade', 'bygglov']) expect({ q, first: rank(q, list)[0]?.item.label }).toEqual({ q, first: 'export-drawing' });
});

test('what is behind a glass railing is drawn through it, lighter; a railing that is not glass hides it (#901)', () => {
  const east = draw(house, 'east'), through = east.lines.filter((l) => l.kind === 'through');
  // the balcony door, 3..4 m along the wall and down to 2.75, behind the railing of glass
  for (const x of [3, 4]) expect(through.some((l) => Math.abs(l.a[0] - OUT - x) < 0.06 && Math.abs(l.b[0] - OUT - x) < 0.06 && Math.min(l.a[1], l.b[1]) < 2.8)).toBe(true);
  expect(east.svg).toContain('data-lines="through"');
  expect(facadeDxf(house, 'east').dxf).toContain('FACADE-THROUGH');
  const bars = load(TEXT.replace('balconies: [{rect: [10.15, 2.2, 11.4, 4.8], against: w}]', 'balconies: [{rect: [10.15, 2.2, 11.4, 4.8], against: w, railing: {style: board}}]')).house;
  expect(draw(bars, 'east').lines.some((l) => l.kind === 'through')).toBe(false);
  expect(draw(house, 'north').lines.some((l) => l.kind === 'through')).toBe(false);
});

test('through glass: only what the glass is in front of, and nothing a solid thing hides (#901)', () => {
  const face = (x0: number, z0: number, x1: number, z1: number, d: number, part: number, clear = false): SeenTriangle[] => [[[x0, z0], [x1, z0], [x1, z1]], [[x0, z0], [x1, z1], [x0, z1]]]
    .map((t) => ({ p: t.map(([x, z]) => [x, z, d]) as SeenTriangle['p'], mat: clear ? 'glass' : `m${part}`, part, ...(clear ? { clear } : {}) }));
  const scene = [...face(0, 0, 10, 5, 5, 0), ...face(4, 0, 6, 4, 4, 1), ...face(3, 0, 7, 1, 2, 2, true), ...face(5.5, 0, 6.5, 2, 1, 3)];
  const lines = visibleLines(scene), through = lines.filter((l) => l.kind === 'through');
  expect(through).toHaveLength(1);                        // the near side of the door; the far one is behind the solid thing
  expect(through[0]!.a[0]).toBeCloseTo(4, 3); expect(Math.max(through[0]!.a[1], through[0]!.b[1])).toBeCloseTo(1, 2);
  expect(lines.filter((l) => l.kind !== 'through')).toEqual(visibleLines(scene.map(({ clear: _, ...t }) => t)));
});

test('a line keeps its strength to its end: a dormer foot, a chimney foot, the corner at the ground (#901)', () => {
  const upright = (d: FacadeDrawing, x: number, z0: number, z1: number) => d.lines.filter((l) => Math.abs(l.a[0] - x) < 0.004 && Math.abs(l.b[0] - x) < 0.004 && Math.max(l.a[1], l.b[1]) > z0 && Math.min(l.a[1], l.b[1]) < z1);
  const south = draw(house, 'south'), feet = south.lines.filter((l) => l.kind === 'edge' && Math.abs(l.a[0] - l.b[0]) < 1e-3 && Math.abs(Math.abs(l.a[1] - l.b[1]) - 1.09) < 0.02);
  expect(feet).toHaveLength(2);                          // both sides of the dormer, each one line
  for (const f of feet) expect(upright(south, f.a[0], 4.2, 5).map((l) => l.kind)).toEqual(['edge']);
  const corner = upright(draw(house, 'east'), 0, -0.95, -0.6);
  expect(corner.map((l) => l.kind)).toEqual(['edge']);
  expect(Math.min(corner[0]!.a[1], corner[0]!.b[1])).toBeLessThan(-0.9);
});
