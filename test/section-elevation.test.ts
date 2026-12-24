// Measured sections and wall elevations (A8, #221): what the cut passes through, heights that follow edits,
// the scale on the sheet, and the optional pages in the drawing set.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { stageCommands } from '../src/app/commands.ts';
import { sectionSvg } from '../src/export/section.ts';
import { elevationSvg } from '../src/export/elevation.ts';
import { drawingSet } from '../src/export/drawing-set.ts';
import { History } from '../src/app/history.ts';

const hillside = loadHouse(readFileSync(join(import.meta.dir, '../examples/hillside-house/house.yaml'), 'utf8'), { lenient: true }).house;
const elecText = readFileSync(join(import.meta.dir, 'fixtures/electrical/house.yaml'), 'utf8')
  .replace('    lamps:\n', '    furniture:\n      - {id: cab, type: sideboard, name: Hall cabinet, at: [3.0, 0.38], z: 0.1}\n    lamps:\n');
const load = (t: string) => { const l = loadHouse(t, { lenient: true }); return { house: l.house, raw: l.document.raw() }; };

test('sections load from the file; a bad one is refused with its place', () => {
  expect(hillside.sections!.map((s) => [s.id, s.look, s.depth])).toEqual([['a', 'left', 4], ['b', 'left', 4]]);
  expect(() => loadHouse(elecText + 'sections: [{id: a, from: [0, 0], to: [0, 0]}]\n')).toThrow(/sections\[0\]/);
});

test('a Hillside section cuts the walls of both floors, the slabs, the roof, the ground and the ramp', () => {
  const b = hillside.sections!.find((s) => s.id === 'b')!;
  const d = sectionSvg(hillside, b, { date: '2026-12-24' });
  const walls = d.pieces.filter((p) => p.kind === 'wall');
  expect(new Set(walls.map((p) => p.floor))).toEqual(new Set(['garden', 'entry']));
  expect(d.pieces.some((p) => p.kind === 'slab' && p.floor === 'entry' && Math.abs(p.z1) < 1e-6)).toBe(true);
  expect(d.pieces.some((p) => p.kind === 'roof')).toBe(true);
  expect(d.pieces.filter((p) => p.kind === 'ramp-wall').length).toBeGreaterThan(0);
  expect(d.ramps.length).toBe(1);
  expect(d.ground.length).toBeGreaterThan(10);
  expect(d.levels.map((l) => l.z)).toEqual(expect.arrayContaining([-2.7, 0, 2.55]));
  expect(d.svg).toContain('data-cut="wall"');
  expect(d.svg).toContain('data-ground=""');
  // a cut through the south window: the wall under the sill and over the head, not through the glass
  const a = sectionSvg(hillside, hillside.sections![0], { date: '2026-12-24' });
  const south = a.pieces.filter((p) => p.id === 'garden.walls[0]').map((p) => [p.z0, p.z1]);
  expect(south).toEqual([[-2.7, -1.8], [-0.6, -0.2]]);
});

test('scale: 1:50 puts a metre on 20 mm of the sheet; a scale that does not fit is refused', () => {
  const cut = { id: 'x', name: 'x', from: [0, 4] as [number, number], to: [10, 4] as [number, number], look: 'right' as const, depth: 4, src: '' };
  const d = sectionSvg(hillside, cut, { scale: 50 });
  expect(d.scale).toBe(50);
  expect(d.toSheet(0, 0)[0] - d.toSheet(1, 0)[0]).toBeCloseTo(20);   // looking right: s runs leftwards
  expect(d.toSheet(0, 0)[1] - d.toSheet(0, 1)[1]).toBeCloseTo(20);
  expect(d.svg).toContain('data-scalebar-mm="20"');
  expect(() => sectionSvg(hillside, hillside.sections![0], { scale: 50 })).toThrow(/1:100 fits/);
});

test('a wall elevation shows the outlet at its height and the cabinet against the face', () => {
  const { house, raw } = load(elecText);
  const d = elevationSvg(house, raw, 'ground.walls[0]', { date: '2026-12-24', scale: 50 });
  expect(d.face).toBe('inner');
  expect(d.points.find((p) => p.id === 'o-kitchen1')!.z).toBe(1.1);
  expect(d.points.some((p) => p.id === 'o-porch')).toBe(false);       // outdoor: on the other face
  expect(d.items).toEqual([{ id: 'cab', name: 'Hall cabinet', x0: 4.2, x1: 5.8, z0: 0.1, z1: 0.7 }]);
  expect(d.openings.map((o) => [o.kind, o.z0, o.z1])).toEqual([['door', 0, 2.1], ['window', 0.9, 2.1]]);
  const y = (z: number) => d.toSheet(0, z)[1];
  expect(y(0) - y(1)).toBeCloseTo(20);
  expect(d.svg).toContain('data-point="o-kitchen1" data-height="1.1"');
  const out = elevationSvg(house, raw, 'ground.walls[0]', { face: 'outer' });
  expect(out.points.map((p) => p.id)).toEqual(['o-porch']);
  expect(() => elevationSvg(house, raw, 'ground.walls[4]', { face: 'inner' })).toThrow(/left or right/);
});

test('item.set {z} and electrical.set {height} move them in the elevation', () => {
  const r = stageCommands(elecText, [{ op: 'item.set', id: 'cab', z: 0.4 }, { op: 'electrical.set', id: 'o-kitchen1', height: 0.3 }] as any);
  const { house, raw } = load(r.document.toString());
  const d = elevationSvg(house, raw, 'ground.walls[0]');
  expect(d.items[0]).toMatchObject({ z0: 0.4, z1: 1 });
  expect(d.points.find((p) => p.id === 'o-kitchen1')!.z).toBe(0.3);
  expect(d.svg).toContain('data-point="o-kitchen1" data-height="0.3"');
});

test('drawings --sections: a page per cut and per face with points or things; none by default', () => {
  const plain = drawingSet(hillside, { date: '2026-12-24' });
  expect(plain.pages.some((p) => p.kind === 'section')).toBe(false);
  const set = drawingSet(hillside, { date: '2026-12-24', sections: true });
  expect(set.pages.filter((p) => p.kind === 'section').map((p) => p.name)).toEqual(['Section A–A', 'Section B–B']);
  expect(set.pages.find((p) => p.kind === 'section')!.reason).toMatch(/Drawn at 1:100/);
  const { house, raw } = load(elecText);
  const e = drawingSet(house, { date: '2026-12-24', sections: true, raw });
  expect(e.pages.filter((p) => p.kind === 'elevation').length).toBeGreaterThan(3);
  expect(Buffer.from(e.pdf).toString('latin1').startsWith('%PDF')).toBe(true);
});

test('section.add, section.set and section.delete edit the cuts; one undo takes an add back', () => {
  const h = new History();
  h.push(elecText);
  const r = stageCommands(elecText, [{ op: 'section.add', name: 'Hall cut', from: [2, -1], to: [2, 7] }] as any);
  expect(r.changes[0]).toMatchObject({ section: 'hall-cut', added: true });
  let house = load(r.document.toString()).house;
  expect(house.sections!.map((s) => [s.id, s.look])).toEqual([['hall-cut', 'left']]);
  expect(sectionSvg(house, house.sections![0]).pieces.some((p) => p.kind === 'wall')).toBe(true);
  const set = stageCommands(r.document.toString(), [{ op: 'section.set', id: 'hall-cut', look: 'right', depth: 2 }] as any);
  house = load(set.document.toString()).house;
  expect(house.sections![0]).toMatchObject({ look: 'right', depth: 2 });
  expect(() => stageCommands(set.document.toString(), [{ op: 'section.set', id: 'hall-cut', to: [2, -1] }] as any)).toThrow(/less than 0.1 m/);
  expect(() => stageCommands(set.document.toString(), [{ op: 'section.add', id: 'hall-cut', from: [0, 0], to: [1, 1] }] as any)).toThrow(/already/);
  const del = stageCommands(set.document.toString(), [{ op: 'section.delete', id: 'hall-cut' }] as any);
  expect(del.document.toString()).not.toContain('sections');
  expect(h.undo(r.document.toString())).toBe(elecText);
});
