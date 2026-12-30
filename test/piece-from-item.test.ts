// A thing of the house as a piece made of parts (#856): every built-in type it is offered for draws the same as before,
// and what the house file keeps when a thing gets a piece of its own.
import { describe, expect, test } from 'bun:test';
import { HouseDocument } from '../src/core/document.ts';
import { alike, pieceOf, recorded, things, unpaint, useModel, writeModel } from '../src/core/piece-from-item.ts';
import { finished } from '../src/core/piece-parts.ts';
import { addModel, setModel } from '../src/core/ops/model.ts';
import { parseModelSpec } from '../src/core/model-spec-parse.ts';
import { buildThing } from '../src/geom/furniture.ts';
import { B, TYPES } from '../src/geom/furniture-shapes.ts';
import { Materials } from '../src/geom/materials.ts';
import { Mesh, type V3 } from '../src/geom/mesh.ts';
import { buildModel } from '../src/geom/model-build.ts';
import type { ModelSpec } from '../src/core/model-spec.ts';
import type { Item } from '../src/core/spec.ts';

const mats = () => new Materials({}, true);
const item = (type: string, over: object = {}) => ({ uid: 'x', src: 'g.furniture[0]', type, at: [1, 2], ...over }) as Item;

type Tri = [V3, V3, V3];
const tris = (m: Mesh): { colour: string; t: Tri }[] => [...m.groups.values()].flatMap((g) => Array.from({ length: g.pos.length / 9 }, (_, i) => ({ colour: g.material.color, t: [0, 3, 6].map((k) => g.pos.slice(i * 9 + k, i * 9 + k + 3)) as Tri })));
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const area = (t: Tri) => { const u = sub(t[1], t[0]), v = sub(t[2], t[0]); return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; };
/** Distance from a point to a triangle. */
function away(p: V3, [a, b, c]: Tri): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  const to = (u: number, v: number) => Math.hypot(...([0, 1, 2].map((k) => p[k]! - a[k]! - u * ab[k]! - v * ac[k]!) as V3));
  if (d1 <= 0 && d2 <= 0) return to(0, 0);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return to(1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return to(d1 / (d1 - d3), 0);
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return to(0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return to(0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + d5 - d6); return to(1 - w, w); }
  const n = va + vb + vc;
  return to(vb / n, vc / n);
}
/** The farthest a corner of `from` is from the surface of `to` in the same colour. */
function worst(from: Mesh, to: Mesh): number {
  const surface = new Map<string, { t: Tri }[]>();
  for (const x of tris(to)) surface.set(x.colour, [...(surface.get(x.colour) ?? []), x]);
  let most = 0;
  const seen = new Set<string>();
  for (const { colour, t } of tris(from)) for (const p of t) {
    const k = colour + p.map((v) => v.toFixed(3));
    if (seen.has(k)) continue;
    seen.add(k);
    let least = Infinity;
    for (const s of surface.get(colour) ?? []) { least = Math.min(least, away(p, s.t)); if (least < 0.002) break; }
    most = Math.max(most, least);
  }
  return most;
}

const SIZES: Record<string, object[]> = {
  box: [{}, { size: [1.2, 0.4, 0.7], material: '#336699' }], cylinder: [{ r: 0.25, h: 0.6 }], sofa: [{}, { size: [2.8, 0.95, 0.8], material: '#336699' }],
  parts: [{ parts: [{ box: [-0.5, -0.3, 0.5, 0.3, 0.7, 0.74], material: 'oak' }, { cyl: [0.4, 0.2, 0.03, 0, 0.7] }, { ball: [0, 0, 0.9, 0.1], squash: 0.8, material: 'brass' }] }],
  bed: [{}, { size: [0.9, 2, 0.75] }], table: [{}, { size: [2.4, 1, 0.75], material: 'walnut' }], bookcase: [{}, { size: [0.8, 0.3, 1.8] }], wardrobe: [{}, { size: [2, 0.6, 2.3] }],
  closet: [{}, { size: [1.8, 0.6, 2.2], doors: 3, door_style: 'hinged' }], kitchen: [{}, { size: [3.6, 0.62, 2.2], handle: 'bar', units: [0.6, { w: 0.6, kind: 'drawers' }, 0.8, { w: 0.6, kind: 'tall' }], hob: 'right', sink: false }],
  radiator: [{}, { size: [1.6, 0.1, 0.5] }], pergola: [{}, { roof: 'solid', open: 'n' }, { roof: 'glass', size: [4, 3] }], shed: [{}, { size: [1.6, 1.4, 2] }], tv: [{}, { size: [1.45, 0.06] }],
};
const NEVER = ['tree', 'bush', 'hedge', 'paving', 'water', 'flowerbed', 'planter', 'stones', 'parasol', 'sport_boat', 'small_motorboat', 'kitchen_unit'];

describe('a built-in type opens as what it draws', () => {
  test('every type is offered or knowingly not', () => {
    const offered = Object.keys(TYPES).filter((type) => typeof recorded(item(type, SIZES[type]?.[0]), mats(), type) !== 'string');
    expect(offered.sort()).toEqual(Object.keys(TYPES).filter((x) => !NEVER.includes(x)).sort());
  });
  for (const type of Object.keys(TYPES).filter((x) => !NEVER.includes(x))) for (const over of SIZES[type] ?? [{}]) test(`${type} ${JSON.stringify(over).slice(0, 70)}`, () => {
    const it = item(type, over), was = new Mesh(), made = recorded(it, mats(), type);
    if (typeof made === 'string') throw new Error(made);
    TYPES[type]!(new B(was, mats()), it);
    expect(parseModelSpec(made.spec).ok).toBe(true);
    const now = buildModel(made.spec), a = was.bounds()!, b = now.bounds()!;
    // bounds within 3 mm (a post of eight sides is a little narrower than one of 24: 5 mm), corners within 15 mm
    for (const k of [0, 1, 2]) { expect(Math.abs(a.min[k]! - b.min[k]!)).toBeLessThan(0.005); expect(Math.abs(a.max[k]! - b.max[k]!)).toBeLessThan(0.005); }
    expect(worst(was, now)).toBeLessThan(0.015);
    expect(worst(now, was)).toBeLessThan(0.015);
    const sum = (m: Mesh) => tris(m).reduce((n, x) => n + area(x.t), 0);
    expect(Math.abs(sum(now) / sum(was) - 1)).toBeLessThan(0.03);
  }, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
});

test('alike parts: four legs are one mirrored part, cushions stay parts of their own, fins repeat', () => {
  const of = (type: string, over = {}) => { const r = recorded(item(type, over), mats(), type); if (typeof r === 'string') throw new Error(r); return r.spec; };
  expect(of('table').parts.map((p) => p.mirror ?? '')).toEqual(['', 'xy']);
  const sofa = of('sofa', { cushions: '#aa3322' });
  expect(sofa.parts.filter((p) => sofa.materials[p.material]!.color === '#aa3322')).toHaveLength(3);
  expect(of('radiator').parts[0]!.repeat).toEqual({ count: 20, step: [0.05, 0, 0] });
  expect(recorded(item('bookcase', { size: [3, 0.4, 2.4] }), mats(), 'Books')).toBe('many');
});

const HOUSE = `house: One room
floors:
  - id: g
    z: 0
    walls: [[0, 0, 8, 0], [8, 0, 8, 5]]
    furniture:
      # the good sofa
      - {id: s, type: sofa, name: Soffan, at: [4, 2.5], rot: 90, z: 0.1, size: [2.2, 0.9, 0.8], entity: media_player.sofa, material: "#aa3322", note: from grandma}   # do not move
      - {id: k, type: sofa, style: simple, at: [1, 1], size: [2.2, 0.9, 0.85]}
      - {id: c1, type: chair, style: simple, name: Chair 1, at: [1.2, 1.5]}
      - {id: c2, type: chair, style: simple, name: Chair 2, at: [2.2, 1.5], rot: 90}
      - {id: c3, type: chair, style: simple, name: Chair 3, at: [3.2, 1.5], legs: black}
      - {id: b, type: box, name: Block, at: [5, 1], size: [1, 0.6], confirmed: [size]}
      - {id: lib, type: box, model: "lib:nothing", at: [5, 1], size: [1, 0.6, 1]}
      - {id: cl, type: closet, at: [5, 3], size: [2.4, 0.6, 2.4], entity: binary_sensor.door, sensor_doors: [1]}
`;
const open = (doc: HouseDocument, uid: string, simple = false) => {
  const house = doc.house(), it = things(house).find((x) => x.uid === uid)!, r = pieceOf(house, it, 'Piece', simple);
  return { it, r, house, piece: r.ok ? r.piece : null };
};
const drawn = async (doc: HouseDocument, uid: string) => {
  const house = doc.house(), it = things(house).find((x) => x.uid === uid)!;
  return (await buildThing(it, { house, floor: house.floors[0]!, z: 0, zBase: 0, ground: false, mats: mats(), readFile: async () => { throw new Error('none'); } })).nodes[0]!;
};

test('what has no parts says why, and whether its simple shape can be opened', () => {
  const doc = HouseDocument.parse(HOUSE);
  expect(open(doc, 's').r).toEqual({ ok: false, why: 'kit', simple: true });
  expect(open(doc, 'lib').r).toEqual({ ok: false, why: 'library' });
  expect(open(doc, 'cl').r).toEqual({ ok: false, why: 'doors' });
  const simple = open(doc, 's', true).piece!;
  expect(simple.spec.size).toEqual([2.2, 0.9, 0.8]);                     // the size it has in the house
  const b = buildModel(simple.spec).bounds()!;
  expect(b.max[2]).toBeCloseTo(0.8, 2);
  expect(simple.spec.materials[simple.spec.parts[0]!.material]).toMatchObject({ color: '#aa3322', role: 'fabric' });
});

test('a converted sofa looks the same and keeps its id, name, place, link and comments', async () => {
  const doc = HouseDocument.parse(HOUSE), before = await drawn(doc, 'k'), { piece } = open(doc, 'k');
  addModel(doc, 'soffa', piece!.spec);
  useModel(doc, 'k', 'soffa', { to: piece!.spec.size }, 'sofa');
  const now = await drawn(doc, 'k');
  expect(worst(before.mesh!, now.mesh!)).toBeLessThan(0.015);
  expect(now.loc).toEqual(before.loc);
  expect(doc.findItem('k')!.item).toEqual({ id: 'k', type: 'sofa', at: [1, 1], size: [2.2, 0.9, 0.85], model: 'house:soffa' });

  useModel(doc, 's', 'soffa', { to: piece!.spec.size }, 'sofa');
  expect(doc.findItem('s')!.item).toEqual({ id: 's', type: 'sofa', name: 'Soffan', at: [4, 2.5], rot: 90, z: 0.1, size: [2.2, 0.9, 0.85], entity: 'media_player.sofa', note: 'from grandma', model: 'house:soffa' });
  expect(doc.toString()).toContain('# the good sofa');
  expect(doc.toString()).toContain('# do not move');
  doc.check();
});

test('a size without a height stays as it is written', () => {
  const doc = HouseDocument.parse(HOUSE), { piece } = open(doc, 'b');
  addModel(doc, 'block', piece!.spec);
  useModel(doc, 'b', 'block', { to: piece!.spec.size });
  expect(doc.findItem('b')!.item).toEqual({ id: 'b', type: 'box', name: 'Block', at: [5, 1], size: [1, 0.6], confirmed: ['size'], model: 'house:block' });
});

test('things alike: the same model, or drawn by code the same way', () => {
  const doc = HouseDocument.parse(HOUSE), house = doc.house(), of = (uid: string) => alike(house, things(house).find((x) => x.uid === uid)!).map((x) => x.uid);
  expect(of('c2')).toEqual(['c2', 'c1']);
  expect(of('c3')).toEqual(['c3']);
});

const MODEL = `house: Two tables
models:
  side:
    name: Side table
    category: Living
    size: [0.5, 0.5, 0.55]
    materials:
      oak: {color: "#b08d62", role: frame}
      black: {color: "#222426", role: metal}
    parts:
      # the top
      - {shape: cylinder, material: oak, at: [0, 0, 0.52], size: [0.5, 0.5, 0.03]}
      - {shape: box, material: oak, at: [0, 0, 0.2], size: [0.3, 0.3, 0.02]}   # a shelf
      # legs
      - {shape: cylinder, material: black, at: [0.15, 0.15, 0], size: [0.03, 0.03, 0.52], mirror: xy}   # thin
floors:
  - id: g
    z: 0
    walls: [[0, 0, 4, 0]]
    furniture:
      - {id: a, type: box, model: "house:side", at: [2, 1], size: [0.5, 0.5, 0.55]}
      - {id: b, type: box, model: "house:side", at: [3, 1], size: [1, 1, 0.55], frame: "#ffffff"}
`;
test('writing a model back changes only what differs, and comments stay with their parts', () => {
  const doc = HouseDocument.parse(MODEL), text = doc.toString(), spec = structuredClone(open(doc, 'a').piece!.spec);
  writeModel(doc, 'side', spec, [0, 1, 2]);
  expect(doc.toString()).toBe(text);
  const next: ModelSpec = { ...spec, parts: [spec.parts[0]!, { ...spec.parts[2]!, at: [0.2, 0.2, 0] }, { shape: 'box', material: 'oak', at: [0, 0, 0.3], size: [0.1, 0.1, 0.1] }] };
  writeModel(doc, 'side', next, [0, 2, null]);
  expect(doc.raw().models.side).toEqual(next as any);
  const out = doc.toString();
  expect(out).toContain('# the top\n');
  expect(out).toMatch(/at: \[0\.2, 0\.2, 0\].*# thin/);
  expect(out).not.toContain('# a shelf');
  doc.check();
  setModel(doc, 'side', next);
});

test('a painted and stretched thing shows its own colours, and can drop them', () => {
  const doc = HouseDocument.parse(MODEL), b = open(doc, 'b').piece!;
  expect(b).toMatchObject({ model: 'side', painted: true, stretch: [2, 2, 1] });
  expect(b.spec.materials.oak!.color).toBe('#ffffff');
  expect(b.spec.materials.black!.color).toBe('#222426');
  unpaint(doc, doc.findItem('b')!.path);
  expect(open(doc, 'b').piece!.painted).toBeUndefined();
  // a thing stretched twice as wide stays so when the piece grows
  useModel(doc, 'b', 'side', { grow: [1.2, 1, 1] });
  expect(doc.findItem('b')!.item.size).toEqual([1.2, 1, 0.55]);
});

test('the size follows the parts, and a piece grown to one side stands round its middle again', () => {
  const doc = HouseDocument.parse(MODEL), spec = open(doc, 'a').piece!.spec, was = buildModel(spec).bounds()!;
  expect(finished(spec, was, spec, was)).toEqual(spec);
  const wide = structuredClone(spec);
  wide.parts.push({ shape: 'box', material: 'oak', at: [0.45, 0, 0.5], size: [0.4, 0.3, 0.05] });
  const now = buildModel(wide).bounds()!, out = finished(spec, was, wide, now), b = buildModel(out).bounds()!;
  expect(out.size).toEqual([0.9, 0.5, 0.55]);
  expect(b.min[0]).toBeCloseTo(-0.45, 3);
  expect(b.max[0]).toBeCloseTo(0.45, 3);
  expect(out.parts).toHaveLength(5);                                    // the four legs moved aside: two mirrored front to back
  expect(buildModel(out).triangles()).toBe(buildModel(wide).triangles());
});
