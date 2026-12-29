// A lean-to that continues the roof it leans on (#858): the file keeps the relation, the pitch and eaves are worked out.
import { describe, expect, test } from 'bun:test';
import { applyCommands, type EditCommand } from '../src/app/commands.ts';
import { roofDeletion } from '../src/app/roof-actions.ts';
import { roofGrips } from '../src/app/roof-grips.ts';
import { plainRefusal } from '../src/app/refusals.ts';
import { HouseDocument } from '../src/core/document.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { inherited } from '../src/core/inherit.ts';
import { leansOn } from '../src/core/lean-to.ts';
import { validate } from '../src/core/validate.ts';
import { topAt } from '../src/geom/roof-faces.ts';
import { buildRoofs, roofFaces } from '../src/geom/roof.ts';
import { Materials } from '../src/geom/materials.ts';

/** A made-up house, 8 x 6 m, 5 m high in two floors, with a lean-to drawn on its north side. */
const text = (main: string, lean = '{name: Lean, floor: ground, type: shed, rect: [0, 6, 8, 8]}') => `house: Made up
floors:
${['ground', 'upper'].map((id, k) => `  - id: ${id}
    z: ${k * 2.6}
    height: 2.4
    walls:
      - {from: [0.1, 0.1], to: [7.9, 0.1], outer: true, thickness: 0.2}
      - {from: [7.9, 0.1], to: [7.9, 5.9], outer: true, thickness: 0.2}
      - {from: [7.9, 5.9], to: [0.1, 5.9], outer: true, thickness: 0.2}
      - {from: [0.1, 5.9], to: [0.1, 0.1], outer: true, thickness: 0.2}
`).join('')}  - id: roof
    kind: roof
    roofs:
      - ${main}   # the big one
      - ${lean}   # over the store
`;
const GABLE = '{name: Main, type: gable, pitch: 30}';
const open = (main = GABLE, lean?: string) => HouseDocument.parse(text(main, lean));
const run = (d: HouseDocument, ...c: Record<string, unknown>[]) => applyCommands(d, c as EditCommand[]);
const tick = (d: HouseDocument, v: unknown = 'Main') => run(d, { op: 'roof.set', roof: 'Lean', continues: v });
const lean = (d: HouseDocument) => d.house().site.roofs.find((r) => r.name === 'Lean')!;
/** The covering's top at y on x = 4, of the main roof's and the lean-to's slopes there (z absolute). */
const tops = (d: HouseDocument, y: number, x = 4): number[] => roofFaces(d.house()).filter((f) => {
  const xs = f.poly.map((p) => p[0]), ys = f.poly.map((p) => p[1]);
  return x >= Math.min(...xs) && x <= Math.max(...xs) && y >= Math.min(...ys) - 1e-9 && y <= Math.max(...ys) + 1e-9;
}).map((f) => topAt(f, x, y));

describe('one plane', () => {
  for (const [name, main, slope] of [
    ['gable', GABLE, 30], ['hip', '{name: Main, type: hip, pitch: 25}', 25],
    ['gambrel', '{name: Main, type: gambrel, pitch: 25, lower_pitch: 40}', 40], ['shed', '{name: Main, type: shed, low: n, pitch: 12}', 12],
  ] as const) {
    test(`a ${name} roof is continued, and followed`, () => {
      const d = open(main);
      tick(d);
      const check = (deg: number) => {
        const s = Math.tan((deg * Math.PI) / 180);
        expect(lean(d).pitch).toBeCloseTo(deg, 5);
        const at = tops(d, 6);
        expect(at.length).toBe(2);
        expect(at[0]!).toBeCloseTo(at[1]!, 6);                                   // they meet at the wall
        expect(tops(d, 7.5)[0]!).toBeCloseTo(at[0]! - 1.5 * s, 6);               // and go on down as steeply
        expect(tops(d, 5.5)[0]!).toBeCloseTo(at[0]! + 0.5 * s, 6);
      };
      check(slope);
      run(d, { op: 'roof.set', roof: 'Main', [name === 'gambrel' ? 'lower_pitch' : 'pitch']: slope + 5 });
      check(slope + 5);
      run(d, { op: 'roof.set', roof: 'Main', eave: 2.7 });
      check(slope + 5);
      const raw = d.raw().floors[2].roofs[1];
      expect(raw).toEqual({ name: 'Lean', floor: 'ground', type: 'shed', rect: [0, 6, 8, 8], low: 'n', continues: 'Main' });
      expect(validate(d.raw())).toEqual([]);
      expect(d.toString()).toContain('# over the store');
    });
  }
  test('a knee wall, and an edit of the file by hand', () => {
    const d = HouseDocument.parse(text(GABLE, '{name: Lean, floor: ground, type: shed, rect: [2, 6, 5, 7], low: n, continues: Main}').replace('    z: 2.6\n', '    z: 2.6\n    ceiling: {knee: 1}\n'));
    expect(lean(d).eave).toBeCloseTo(2.6 + 1 - Math.tan(Math.PI / 6), 6);
    expect(tops(d, 6)[0]!).toBeCloseTo(tops(d, 6)[1]!, 6);
  });
  test('along the whole side the main roof stops at its wall; beside a shorter one it keeps its overhang', () => {
    const d = open();
    tick(d);
    expect(d.house().site.roofs.map((r) => r.against)).toEqual([['n'], ['s']]);
    run(d, { op: 'roof.set', roof: 'Lean', rect: [2, 6, 5, 8] });
    expect(d.house().site.roofs.map((r) => r.against)).toEqual([undefined, ['s']]);
    expect(d.raw().floors[2].roofs[0].against).toBeUndefined();
  });
});

describe('the command', () => {
  test('true finds the roof; null keeps the lean-to where it is; the values are out of the file while it is on', () => {
    const d = open(GABLE, '{name: Lean, floor: ground, type: shed, rect: [0, 6, 8, 8], pitch: 8, eave: 2.1}');
    expect(leansOn(d.house(), 1)).toBe(0);
    tick(d, true);
    const was = lean(d);
    expect(d.raw().floors[2].roofs[1]).toMatchObject({ continues: 'Main', low: 'n' });
    expect(d.raw().floors[2].roofs[1].pitch).toBeUndefined();
    tick(d, null);
    expect(d.raw().floors[2].roofs[1].continues).toBeUndefined();
    expect(lean(d).pitch).toBeCloseTo(was.pitch, 3);
    expect(lean(d).eave!).toBeCloseTo(was.eave!, 3);
  });
  test('add with it; rename, copy, delete, another type', () => {
    const d = open();
    run(d, { op: 'roof.delete', roof: 'Lean' }, { op: 'roof.add', name: 'Lean', floor: 'ground', type: 'shed', rect: [1, -2, 7, 0], continues: 'Main' });
    expect(lean(d).pitch).toBe(30);
    run(d, { op: 'roof.set', roof: 'Main', name: 'Big' });
    expect(lean(d).continues).toBe('Big');
    run(d, { op: 'roof.copy', roof: 'Lean' });
    expect(d.raw().floors[2].roofs[2]).toMatchObject({ name: 'Lean 2', pitch: 30 });
    expect(d.raw().floors[2].roofs[2].continues).toBeUndefined();
    expect(() => run(d, { op: 'roof.delete', roof: 'Big' })).toThrow(/continues it/);
    const gone = HouseDocument.parse(d.toString());
    run(gone, ...roofDeletion(gone.house(), gone.raw(), { path: ['floors', 2, 'roofs', 0] })! as any);
    expect(gone.house().site.roofs.map((r) => r.name)).toEqual(['Lean', 'Lean 2']);
    expect(lean(gone).pitch).toBe(30);
    run(d, { op: 'roof.set', roof: 'Lean', type: 'gable' });
    expect(lean(d).continues).toBeUndefined();
  });
  test('the way from one house to the other as commands', () => {
    const a = open(), b = open();
    tick(b);
    for (const [from, to] of [[a, b], [b, a]] as const) {
      const r = houseToBatch(from.toString(), to.toString());
      expect(r.whole).toBe(true);
      const d = HouseDocument.parse(from.toString());
      for (const ops of r.batches) run(d, ...ops);
      expect(d.raw()).toEqual(to.raw());
    }
  });
  test('its pitch has no handle and nothing to go back to', () => {
    const d = open();
    expect(roofGrips(d.house(), 1).some((g) => g.kind === 'pitch')).toBe(true);
    tick(d);
    expect(roofGrips(d.house(), 1).some((g) => g.kind === 'pitch')).toBe(false);
    expect(inherited(d.raw(), ['floors', 2, 'roofs', 1], 'pitch')).toBeNull();
  });
});

describe('refused in plain words, and nothing changed', () => {
  const no = (d: HouseDocument, c: Record<string, unknown>, why: RegExp) => {
    let said = '';
    try { run(HouseDocument.parse(d.toString()), c); } catch (e) { said = (e as Error).message; }
    expect(said).toMatch(why);
    return said;
  };
  test('where it cannot be', () => {
    no(open('{name: Main, type: flat}'), { op: 'roof.set', roof: 'Lean', continues: 'Main' }, /flat/);
    no(open(GABLE, '{name: Lean, floor: ground, type: shed, rect: [8, 0, 10, 6], low: e}'), { op: 'roof.set', roof: 'Lean', continues: 'Main' }, /does not stand against an eaves side/);
    no(open(GABLE, '{name: Lean, floor: ground, type: shed, rect: [0, 7, 8, 9], low: n}'), { op: 'roof.set', roof: 'Lean', continues: true }, /does not stand against an eaves side/);
    no(open(GABLE, '{name: Lean, floor: ground, type: gable, rect: [0, 6, 8, 8]}'), { op: 'roof.set', roof: 'Lean', continues: 'Main' }, /only a shed roof/);
    no(open(), { op: 'roof.set', roof: 'Lean', continues: 'Other' }, /no roof is named/);
    no(open(), { op: 'roof.set', roof: 'Lean', continues: 'Lean' }, /cannot continue itself/);
  });
  test('while it follows', () => {
    const d = open();
    tick(d);
    for (const f of [{ pitch: 20 }, { eave: 2 }, { ridge_height: 4 }]) expect(plainRefusal(no(d, { op: 'roof.set', roof: 'Lean', ...f }, /follow the roof it continues/), true)).toMatch(/Untick that first/);
    no(d, { op: 'roof.set', roof: 'Main', type: 'flat' }, /flat/);
    no(d, { op: 'roof.set', roof: 'Main', pitch: 70 }, /come down to its floor/);
    no(d, { op: 'roof.move', roof: 'Lean', by: [0, 1] }, /does not stand against/);
  });
  test('a confirmed pitch or eaves stays', () => {
    for (const mark of ['[pitch]', 'all']) no(open(GABLE, `{name: Lean, floor: ground, type: shed, rect: [0, 6, 8, 8], low: n, pitch: 9, confirmed: ${mark}}`), { op: 'roof.set', roof: 'Lean', continues: 'Main' }, /marked confirmed/);
  });
  test('typed values beside the relation', () => {
    expect(() => open(GABLE, '{name: Lean, floor: ground, type: shed, rect: [0, 6, 8, 8], low: n, continues: Main, pitch: 9}').house()).toThrow(/leave pitch out/);
  });
});

describe('where the two meet in 3D (#858, #877)', () => {
  const built = (d: HouseDocument) => {
    const h = d.house(), nodes = buildRoofs(h, [], new Materials(h.materials)).nodes;
    const pts = (name: string, mat?: RegExp) => [...nodes.find((n) => n.name === name)!.mesh!.groups.entries()]
      .filter(([k]) => !mat || mat.test((k as { name: string }).name)).flatMap(([, g]) => Array.from({ length: g.pos.length / 3 }, (_, i) => [g.pos[3 * i]!, g.pos[3 * i + 1]!, g.pos[3 * i + 2]!]));
    return { pts, h };
  };
  test('the covering\'s tops meet flush at the joint, on a gable as on a lean-to', () => {
    const d = open();
    tick(d);
    const { pts } = built(d);
    const at = (name: string) => Math.max(...pts(name).filter(([x, y]) => Math.abs(y - 6) < 1e-6 && x > 1 && x < 7).map((p) => p[2]!));
    expect(at('Main')).toBeCloseTo(at('Lean'), 6);
  });
  test('a hip roof\'s gutter stops where the lean-to continues it', () => {
    const d = open('{name: Main, type: hip, pitch: 25}', '{name: Lean, floor: ground, type: shed, rect: [2, 6, 6, 8]}');
    tick(d);
    const { pts } = built(d);
    const gutter = pts('Main', /metal/i);
    const north = (x0: number, x1: number) => gutter.filter(([x, y]) => y > 6 && x > x0 && x < x1).length;
    expect(north(1.7, 6.3)).toBe(0);                    // not across the lean-to (2 to 6, with its overhang)
    expect(north(1.5, 1.7)).toBeGreaterThan(0);         // beside it, as before: a gutter ends there
    expect(north(6.3, 6.5)).toBeGreaterThan(0);
  });
});
