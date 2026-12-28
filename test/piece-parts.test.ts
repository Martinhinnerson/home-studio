// The piece editor's pure half (#856): changing parts, and putting the piece back in the house for one or for all.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import type { ModelPart, ModelSpec, P3 } from '../src/core/model-spec.ts';
import { parseModelSpec } from '../src/core/model-spec-parse.ts';
import { addItem } from '../src/core/ops/item.ts';
import { alike, pieceOf, things } from '../src/core/piece-from-item.ts';
import { asShape, copiesOf, finished, full, movedBy, newPart, painted, partCentre, partHeights, partPlace, partSize, scaled, separated, withCopies, withMirror, withPlace, withSize, withTurn } from '../src/core/piece-parts.ts';
import { savePiece, type PieceSave } from '../src/core/piece-save.ts';
import { buildModel } from '../src/geom/model-build.ts';
import { FAKE_SPEC } from './fixtures/pieces/ai-shelf.ts';

const spec = (...parts: Partial<ModelPart>[]): ModelSpec => ({ name: 'T', category: 'Other', size: [1, 1, 1], materials: { a: { color: '#336699', role: 'frame' } }, parts: parts.map((p) => ({ material: 'a', at: [0, 0, 0], ...p }) as ModelPart) });
const bounds = (...p: ModelPart[]) => buildModel(spec(...p)).bounds()!;
const near = (a: readonly number[], b: readonly number[], digits = 2) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
/** Where the surface lies: by area, so how a face is cut into triangles does not count. */
function surface(pos: ArrayLike<number>): number[] {
  const out = [0, 0, 0, 0, 0];
  let area = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => [pos[i + k]!, pos[i + k + 1]!, pos[i + k + 2]!]) as [P3, P3, P3];
    const u = b.map((v, k) => v - a[k]!), w = c.map((v, k) => v - a[k]!), s = Math.hypot(u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!) / 2;
    const mids = [[a, b], [b, c], [c, a]].map(([p, q]) => p!.map((v, k) => (v + q![k]!) / 2));      // exact for squares and products
    for (const m of mids) [m[0]!, m[1]!, m[2]!, m[0]! ** 2 + m[1]! ** 2 + m[2]! ** 2, m[0]! * m[1]!].forEach((v, k) => { out[k]! += (v * s) / 3; });
    area += s;
  }
  return [area, ...out.map((v) => v / area)];
}
const box = (over: object = {}): ModelPart => ({ shape: 'box', material: 'a', at: [0.3, 0.2, 0.1], size: [0.4, 0.2, 0.6], ...over }) as ModelPart;
const cyl: ModelPart = { shape: 'cylinder', material: 'a', at: [0.3, 0.2, 0.1], size: [0.4, 0.4, 0.6] };
const ball: ModelPart = { shape: 'ellipsoid', material: 'a', at: [0.3, 0.2, 0.1], size: [0.4, 0.2, 0.6] };
const lathe: ModelPart = { shape: 'turned', material: 'a', at: [0.3, 0.2, 0.1], profile: [[0.2, 0], [0.05, 0.1], [0.1, 0.5]] };
const panel = (plane: 'xy' | 'xz' | 'yz'): ModelPart => ({ shape: 'panel', material: 'a', at: [0.3, 0.2, 0.5], plane, points: [[0, 0], [0.4, 0], [0.1, 0.3]], thick: 0.04 });
const ALL: [string, ModelPart][] = [['box', box()], ['cylinder', cyl], ['ball', ball], ['turned', lathe], ['panel xy', panel('xy')], ['panel xz', panel('xz')], ['panel yz', panel('yz')]];

describe('a part', () => {
  for (const [name, p] of ALL) test(`${name}: its size, middle and heights are those of its mesh`, () => {
    const b = bounds(p);
    near(partSize(p), b.max.map((v, k) => v - b.min[k]!));
    near(partCentre(p), b.max.map((v, k) => (v + b.min[k]!) / 2));
    near(partHeights(p), [b.min[2], b.max[2]]);
    near(partPlace(p), [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, b.min[2]]);
    if (p.shape !== 'panel') for (const rot of [[30, 0, 0], [0, 90, 0], [20, 40, 70]] as P3[]) { const t = bounds({ ...p, rot }); near(partHeights({ ...p, rot }), [t.min[2], t.max[2]], p.shape === 'turned' ? 0 : 2); }
  });
  for (const [name, p] of ALL) test(`${name}: another size keeps the other side where it is, turned or not`, () => {
    for (const axis of [0, 1, 2] as const) {
      const wide = withSize(p, axis, partSize(p)[axis] * 1.5, -1), a = bounds(p), b = bounds(wide);
      expect(b.min[axis]).toBeCloseTo(a.min[axis]!, 2);
      expect(partSize(wide)[axis]).toBeCloseTo(partSize(p)[axis] * 1.5, 2);
    }
    const r = { ...p, rot: [0, 0, 90] as P3 }, long = withSize(r, 0, partSize(p)[0] + 0.2, -1);      // its width lies along y
    expect(bounds(long).min[1]).toBeCloseTo(bounds(r).min[1]!, 2);
    expect(parseModelSpec(spec(long)).ok).toBe(true);
  });
  for (const [name, p] of ALL) test(`${name}: separated copies look the same`, () => {
    const many = { ...p, rot: [0, 0, 25] as P3, mirror: 'xy' as const, repeat: { count: 3, step: [0.5, 0.1, 0] as P3 } }, one = separated(many);
    expect(one).toHaveLength(copiesOf(many));
    expect(one.every((x) => !x.mirror && !x.repeat)).toBe(true);
    const a = buildModel(spec(many)), b = buildModel(spec(...one)), sum = (m: typeof a) => surface([...m.groups.values()][0]!.pos);
    near(a.bounds()!.min, b.bounds()!.min);
    near(a.bounds()!.max, b.bounds()!.max);
    near(sum(a), sum(b), 3);
  });
  test('moving, turning, mirroring and copies', () => {
    expect(withPlace(box(), 2, 0).at).toEqual([0.3, 0.2, 0]);
    expect(movedBy(box(), [0.1, 0, 0]).at).toEqual([0.4, 0.2, 0.1]);
    expect(withTurn(box(), 2, 370).rot).toEqual([0, 0, 10]);
    expect(withTurn(box({ rot: [0, 0, 10] }), 2, 0)).not.toHaveProperty('rot');
    expect(withMirror(box({ mirror: 'x' }), '')).not.toHaveProperty('mirror');
    expect(withCopies(box(), 3, [0.5, 0, 0])).toMatchObject({ repeat: { count: 3, step: [0.5, 0, 0] } });
    expect(withCopies(box({ repeat: { count: 3, step: [1, 0, 0] } }), 1)).not.toHaveProperty('repeat');
    near(partCentre(asShape(lathe, 'box')), partCentre(lathe));
    expect(asShape(box({ round: 0.02, mirror: 'x' }), 'cylinder')).toEqual({ shape: 'cylinder', material: 'a', at: [0.3, 0.2, 0.1], size: [0.4, 0.2, 0.6], mirror: 'x' });
  });
  test('a new part stands on the piece and passes the format', () => {
    for (const s of ['box', 'cylinder', 'ellipsoid'] as const) { const p = newPart(spec(box()), s); expect(partPlace(p)[2]).toBeCloseTo(0.7, 3); expect(parseModelSpec(spec(box(), p)).ok).toBe(true); }
  });
  test('the limits', () => {
    expect(full(Array.from({ length: 80 }, () => box()))).toBeNull();
    expect(full(Array.from({ length: 81 }, () => box()))).toBe('parts');
    expect(full([withCopies(box({ mirror: 'xy' }), 101)])).toBe('solids');
  });
});

test('a colour for one part makes a material of its own; for all it changes the one they share; the thirteenth is refused', () => {
  const s = spec(box(), box(), box()), red = { color: '#cc0000', role: 'fabric' as const };
  const one = painted(s, [1], red)!;
  expect(one.parts.map((p) => p.material)).toEqual(['a', 'a-2', 'a']);
  expect(painted(one, [0, 2], red)!.materials).toEqual({ 'a-2': red });
  expect(painted(s, [0, 1, 2], red)!.materials).toEqual({ a: red });
  let many = spec(...Array.from({ length: 13 }, () => box()));
  for (let i = 1; i < 12; i++) many = painted(many, [i], { color: `#0000${String(10 + i)}`, role: 'frame' })!;
  expect(Object.keys(many.materials)).toHaveLength(12);
  expect(painted(many, [12], red)).toBeNull();
});

test('a stretched piece worked out in its parts is the stretched picture, or is not tried', () => {
  const s = spec(box(), cyl, ball, panel('xz'), { ...cyl, rot: [0, 90, 0] }, withCopies(box(), 3, [0.5, 0, 0])), k: P3 = [2, 1.5, 0.5], out = scaled(s, k)!;
  const a = buildModel(s).bounds()!, b = buildModel(out).bounds()!;
  near(b.min, a.min.map((v, i) => v * k[i]!));
  near(b.max, a.max.map((v, i) => v * k[i]!));
  expect(scaled(spec(box({ rot: [0, 0, 30] })), k)).toBeNull();
  expect(scaled(spec(lathe), k)).toBeNull();
  expect(scaled(spec(box({ rot: [0, 0, 30], round: 0.02 })), [2, 2, 2])!.parts[0]).toMatchObject({ round: 0.04, size: [0.8, 0.4, 1.2] });
});

// --- in the house ----------------------------------------------------------------------------------------------------
const HOUSE = `house: One room
floors:
  - id: g
    z: 0
    walls: [[0, 0, 8, 0], [8, 0, 8, 5]]
    furniture:
      - {id: b1, type: box, name: Block, at: [2, 1], rot: 90, size: [1.2, 0.6, 0.75], entity: light.table}   # from the attic
`;
const find = (doc: HouseDocument, uid: string) => { const house = doc.house(); return { house, item: things(house).find((x) => x.uid === uid)! }; };
function save(doc: HouseDocument, uid: string, alone: boolean, change: (s: ModelSpec) => ModelSpec, id = 'own', from?: (number | null)[]) {
  const { house, item } = find(doc, uid), o = pieceOf(house, item, String(item.name ?? 'Piece'));
  if (!o.ok) throw new Error(o.why);
  const first = o.piece.spec, edited = change(structuredClone(first)), same = alike(house, item);
  const s: PieceSave = { first, spec: finished(first, buildModel(first).bounds()!, edited, buildModel(edited).bounds()!), from: from ?? edited.parts.map((_, i) => (i < first.parts.length ? i : null)), model: o.piece.model, id, item, painted: o.piece.painted, things: alone ? [item] : same, alone: alone && same.length > 1 };
  savePiece(doc, s);
  doc.check();
  doc.house();
  return s;
}

test('a table from a box, placed twice: a leg for all, then for one', () => {
  const doc = HouseDocument.parse(HOUSE);
  save(doc, 'b1', true, (s) => {
    const top = withPlace(withSize(s.parts[0]!, 2, 0.04), 2, 0.71);
    return { ...s, name: 'Table', parts: [top, { shape: 'box', material: top.material, at: [0.55, 0.25, 0], size: [0.05, 0.05, 0.71], mirror: 'xy' }] };
  }, 'table');
  expect(doc.findItem('b1')!.item).toEqual({ id: 'b1', type: 'box', name: 'Block', at: [2, 1], rot: 90, size: [1.2, 0.6, 0.75], entity: 'light.table', model: 'house:table' });
  expect(doc.toString()).toContain('# from the attic');
  addItem(doc, 0, { type: 'box', id: 'b2', model: 'house:table', at: [5, 1] });

  // higher legs and top for both: both grow
  const higher = (s: ModelSpec) => ({ ...s, parts: [movedBy(s.parts[0]!, [0, 0, 0.1]), withSize(s.parts[1]!, 2, 0.81)] });
  save(doc, 'b2', false, higher);
  expect([doc.findItem('b1')!.item, doc.findItem('b2')!.item].map((x) => [x.model, x.size])).toEqual([['house:table', [1.2, 0.6, 0.85]], ['house:table', [1.2, 0.6, 0.85]]]);

  // one only: the other keeps its piece
  const other = structuredClone(doc.raw().models.table);
  save(doc, 'b2', true, (s) => painted(s, [1], { color: '#111111', role: 'metal' })!, 'table-2');
  expect(doc.raw().models.table).toEqual(other);
  expect(doc.findItem('b1')!.item.model).toBe('house:table');
  expect(doc.findItem('b2')!.item.model).toBe('house:table-2');
  expect(doc.raw().models['table-2'].materials[doc.raw().models['table-2'].parts[1].material].color).toBe('#111111');
});

test('an AI-made piece comes back as it was when nothing is changed', () => {
  const doc = HouseDocument.parse(HOUSE);
  doc.set(['models'], { shelf: FAKE_SPEC });
  addItem(doc, 0, { type: 'box', id: 's', model: 'house:shelf', at: [5, 1] });
  const text = doc.toString();
  save(doc, 's', false, (s) => s);
  expect(doc.toString()).toBe(text);
});

test("a thing's own colours stay its own until a colour is changed", () => {
  const doc = HouseDocument.parse(HOUSE);
  doc.set(['models'], { cube: { ...spec(box({ at: [0, 0, 0] })), size: [0.4, 0.2, 0.6] } });
  for (const [id, material] of [['p', '#ff0000'], ['q', undefined]] as const) addItem(doc, 0, { type: 'box', id, model: 'house:cube', at: [5, 1], ...(material ? { material } : {}) });
  save(doc, 'p', false, (s) => ({ ...s, parts: [withSize(s.parts[0]!, 2, 0.8)] }));
  expect(doc.raw().models.cube.materials.a.color).toBe('#336699');
  expect(doc.findItem('p')!.item).toMatchObject({ material: '#ff0000', size: [0.4, 0.2, 0.8] });
  save(doc, 'p', false, (s) => painted(s, [0], { color: '#00ff00', role: 'frame' })!);
  expect(doc.raw().models.cube.materials.a.color).toBe('#00ff00');
  expect(doc.findItem('p')!.item).not.toHaveProperty('material');
});
