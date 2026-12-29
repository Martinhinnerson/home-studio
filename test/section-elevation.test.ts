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

const hillside = loadHouse(readFileSync(join(import.meta.dir, 'fixtures/terrain/hillside-walkout.yaml'), 'utf8'), { lenient: true }).house;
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
  expect(e.pages.filter((p) => p.kind === 'facade').length).toBe(4);   // the whole sides (#874)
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

// #512: a made-up one-and-a-half-storey house: a void over the west half of the ground floor, a stair up the east
// half, the upper floor under the roof on 1 m knee walls, a gable dormer on the south slope
const loft = loadHouse(`house: Loft test
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: living, name: Living, rects: [[0, 0, 8, 6]]}
    stairs:
      - {rect: [5, 1, 6, 5], up: n, rise: 2.7}
  - id: upper
    z: 2.7
    height: 2.4
    ceiling: {knee: 1.0}
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    voids:
      - {rect: [0.15, 0.15, 3, 5.85]}
    rooms:
      - {key: gallery, name: Gallery, rects: [[0, 0, 8, 6]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Roof, type: gable, ridge: x, pitch: 40, overhang: 0.4, dormers: [{type: gable, side: s, at: 6.5, width: 1.4, setback: 0.2, eave: 2.4, window: {width: 0.9}}]}
`, { lenient: true }).house;
const across = (x: number) => ({ id: 'x', name: 'X–X', from: [x, -1] as [number, number], to: [x, 7] as [number, number], look: 'left' as const, depth: 4, src: '' });

test('#512 the upper slab is open over the void; the sloping ceiling follows the roof\'s underside down to the knee walls', () => {
  const d = sectionSvg(loft, across(1.5), { date: '2026-12-24' });
  const slab = d.pieces.filter((p) => p.kind === 'slab' && p.floor === 'upper');
  const s = (y: number) => y + 1;                        // the cut runs north from y = -1
  // no upper slab over the void's middle, but slab under the outer walls on both sides of it
  expect(slab.some((p) => p.s0 < s(3) && p.s1 > s(3))).toBe(false);
  expect(slab.some((p) => p.s1 <= s(0.2))).toBe(true);
  expect(slab.some((p) => p.s0 >= s(5.8))).toBe(true);
  // the ceiling: the roof's underside (eaves 1 m over the floor at the outer faces, rising at tan 40°) up to 2.4 m
  const c = d.ceilings.find((x) => x.floor === 'upper')!;
  const zAt = (y: number) => { const pts = c.points, i = pts.findIndex((p) => p[0] >= s(y)); const [a, b] = [pts[i - 1] ?? pts[i], pts[i]]; return a[1] + (b[1] - a[1]) * (s(y) - a[0]) / Math.max(1e-9, b[0] - a[0]); };
  const roofUnder = (y: number) => 2.7 + 1.0 + (y + 0.15) * Math.tan(40 * Math.PI / 180);
  expect(zAt(0.6)).toBeCloseTo(roofUnder(0.6), 2);
  expect(zAt(5.4)).toBeCloseTo(2.7 + 1.0 + (6.15 - 5.4) * Math.tan(40 * Math.PI / 180), 2);
  expect(zAt(3)).toBeCloseTo(5.1, 2);
  // the knee walls end under the slope, not at the flat ceiling's height
  const knee = d.pieces.filter((p) => p.kind === 'wall' && p.floor === 'upper' && p.s1 < s(0.5));
  expect(Math.max(...knee.map((p) => p.z1))).toBeLessThan(2.7 + 1.4);
  expect(d.notes.join(' ')).not.toMatch(/stairs not drawn|drawn flat/);
});

test('#512 a cut up the stair shows its treads stepping up and the slab open over it; a cut through the dormer shows its front and roof', () => {
  const d = sectionSvg(loft, across(5.5), { date: '2026-12-24' });
  const treads = d.pieces.filter((p) => p.kind === 'stair').sort((a, b) => a.s0 - b.s0);
  expect(treads.length).toBeGreaterThan(10);
  for (let i = 1; i < treads.length; i++) { expect(treads[i].z1).toBeGreaterThan(treads[i - 1].z1); expect(treads[i].s0).toBeGreaterThan(treads[i - 1].s0); }
  expect(treads.at(-1)!.z1).toBeCloseTo(2.7, 2);
  const slab = d.pieces.filter((p) => p.kind === 'slab' && p.floor === 'upper');
  expect(slab.some((p) => p.s0 < 3 + 1 && p.s1 > 3 + 1)).toBe(false);                // open over the flight
  expect(d.seen).toContainEqual({ kind: 'stair', id: 'ground.stairs[0]', cut: true });
  const dm = sectionSvg(loft, across(6.5), { date: '2026-12-24' });
  const parts = dm.pieces.filter((p) => p.kind === 'dormer');
  expect(parts.length).toBeGreaterThanOrEqual(3);                                   // under the sill, over the head, its roof
  expect(Math.max(...parts.map((p) => p.z1))).toBeGreaterThan(2.7 + 2.4);
  expect(dm.svg).toContain('data-cut="dormer"');
});

test('#522 an interior elevation under the roof slope follows the ceiling; the note is gone; openings stay under it', () => {
  const text = `house: Gable
floors:
  - id: upper
    z: 0
    height: 2.4
    ceiling: {knee: 1.0}
    walls:
      - {from: [0, 0], to: [8, 0], outer: true, ops: [{kind: window, at: 4, width: 1, sill: 0.4, head: 2.0}]}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    rooms:
      - {key: r, name: R, rects: [[0, 0, 8, 6]]}
  - id: roof
    kind: roof
    roofs:
      - {name: Roof, type: gable, ridge: x, pitch: 40, overhang: 0.4}
`;
  const { house, raw: rw } = load(text);
  const side = elevationSvg(house, rw, 'upper.walls[1]', { date: '' });     // the gable end: top follows the slope
  expect(side.notes.join(' ')).not.toMatch(/drawn flat/);
  const ys = side.outline.map((p) => p[1]);
  expect(Math.min(...ys)).toBeCloseTo(1.0 + 0.15 * Math.tan(40 * Math.PI / 180), 1);
  expect(Math.max(...ys)).toBeCloseTo(2.4, 2);
  expect(side.outline.length).toBeGreaterThan(3);
  const south = elevationSvg(house, rw, 'upper.walls[0]', { date: '' });   // the eave wall: low under the slope
  expect(Math.max(...south.outline.map((p) => p[1]))).toBeLessThan(1.3);
  expect(south.openings.every((o) => o.z1 <= 1.3)).toBe(true);
});

test('#522 a section does not draw the lines seen behind a cut wall or slab', () => {
  const cut = { ...across(1.5), look: 'right' as const };
  const d = sectionSvg(loft, cut, { date: '2026-12-24' });
  const body = d.svg.split('data-seen=""')[1].split('</g>')[0];
  const lines = [...body.matchAll(/<line x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)].map((m) => m.slice(1).map(Number));
  expect(lines.length).toBeGreaterThan(0);                                   // the stair's railing and the like are still seen
  const polys = d.pieces.map((p) => ({ p, box: [d.toSheet(p.s0, p.z0), d.toSheet(p.s1, p.z1)] }));
  for (const [x1, y1, x2, y2] of lines) {                                      // no seen line runs through the middle of a cut piece
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    for (const { p, box } of polys) {
      if (p.kind !== 'slab' && p.kind !== 'wall') continue;
      const inX = mx > Math.min(box[0][0], box[1][0]) + 0.3 && mx < Math.max(box[0][0], box[1][0]) - 0.3, inY = my > Math.min(box[0][1], box[1][1]) + 0.3 && my < Math.max(box[0][1], box[1][1]) - 0.3;
      expect(inX && inY).toBe(false);
    }
  }
});
