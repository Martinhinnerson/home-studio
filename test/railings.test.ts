// Task #762: railings of their own (site.features type railing): normalize, the railing.* ops, railing.free (Make
// editable) from a deck and a balcony, and the plan, 3D and IFC that come of them.
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { buildFeatures, levels } from '../src/geom/site-features.ts';
import { Materials } from '../src/geom/materials.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { planDrawing } from '../src/app/plan.ts';
import { build } from '../src/build.ts';
import { railingRest, railTargets, snapRail } from '../src/app/railing-snap.ts';
import { writeIfc } from '../src/export/ifc.ts';

const box = `house: Box
site: {ground: false, plot: [-5, -5, 20, 15]}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
  - id: upper
    z: 2.7
    height: 2.5
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
    balconies:
      - {rect: [2, 6, 5, 7.5], against: s, railing: {style: bars, height: 1.1, material: steel}}
`;
const deck = { op: 'feature.add', type: 'deck', name: 'Deck', points: [[8, 0], [12, 0], [12, 4], [8, 4]], height: 0.5, railing: { style: 'glass', height: 1.0 } };
const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
const raw = (r: { document: { raw(): any } }) => r.document.raw();
const house = (r: { document: { toString(): string } }) => HouseDocument.parse(r.document.toString()).house();
const fails = (cmds: unknown[], re: RegExp, text = box) => {
  let err: any;
  try { stage(cmds, text); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};
const line = { op: 'railing.add', name: 'Edge', points: [[0, -1], [4, -1], [4, -3]] };

describe('normalize', () => {
  test('a railing takes its defaults by style', () => {
    const h = house(stage([line, { ...line, name: 'Glass', style: 'glass' }, { ...line, name: 'Rail', style: 'rail', handrail: true }]));
    const [a, b, c] = h.site.features!;
    expect(a).toMatchObject({ type: 'railing', shape: 'line', style: 'bars', height: 1, material: 'steel', spacing: 2, handrail: false });
    expect(b).toMatchObject({ style: 'glass', material: 'glass' });
    expect(c).toMatchObject({ style: 'rail', spacing: 1.5, handrail: true });
  });
  test('bad keys are refused with the place', () => {
    fails([{ ...line, style: 'wire' }], /style (must be|is) one of bars, glass/);
    fails([{ ...line, on: 'Nowhere' }], /on: no deck or terrace 'Nowhere'/);
    fails([deck, { ...line, on: 'Deck', level: 'ground' }], /on.*or level.*not both/);
    fails([{ op: 'feature.add', type: 'fence', points: [[0, 0], [1, 0]], handrail: true }], /'handrail' is only for railing/);
  });
  test('on a deck it stands on the deck\'s top; with level on that floor', () => {
    const h = house(stage([deck, { ...line, on: 'Deck', z: 0.05 }, { ...line, name: 'Up', level: 'upper' }]));
    const [, on, up] = h.site.features!;
    expect(levels(on, h).base).toBeCloseTo(0.55);
    expect(levels(up, h).base).toBeCloseTo(2.7);
    expect(h.floors[1].railings?.map((x) => x.name)).toEqual(['Up']);
  });
});

describe('railing ops', () => {
  test('add, set and delete', () => {
    let r = stage([{ ...line, as: 'r' }, { op: 'railing.set', railing: '@r', style: 'panel', height: '110 cm' }]);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'railing', style: 'panel', height: 1.1 });
    r = stage([line, { op: 'railing.delete', railing: 'Edge' }]);
    expect(raw(r).site.features).toBeUndefined();
    fails([deck, { op: 'railing.set', railing: 'Deck', height: 1 }], /not a railing.*railing\.free/);
  });
  test('split at a point and at a place; join them back', () => {
    const r = stage([line, { op: 'railing.split', railing: 'Edge', point: 1, as: 'b' }, { op: 'railing.set', railing: '@b', name: 'Other' }]);
    const fs = raw(r).site.features;
    expect(fs.map((f: any) => f.points)).toEqual([[[0, -1], [4, -1]], [[4, -1], [4, -3]]]);
    expect(fs[1].name).toBe('Other');
    const j = stage([{ op: 'railing.join', railing: 'Edge', with: 'Other' }], r.document.toString());
    expect(raw(j).site.features).toEqual([{ type: 'railing', name: 'Edge', points: [[0, -1], [4, -1], [4, -3]] }]);
    const at = stage([line, { op: 'railing.split', railing: 'Edge', at: [2, -1.1] }]);
    expect(raw(at).site.features.map((f: any) => f.points)).toEqual([[[0, -1], [2, -1]], [[2, -1], [4, -1], [4, -3]]]);
    fails([line, { op: 'railing.split', railing: 'Edge', point: 0 }], /is an end/);
    fails([line, { ...line, name: 'Far', points: [[10, 10], [11, 10]] }, { op: 'railing.join', railing: 'Edge', with: 'Far' }], /m apart/);
  });
  test('joining both ends closes it; splitting a closed one opens it', () => {
    const r = stage([line, { ...line, name: 'B', points: [[4, -3], [0, -3], [0, -1]] }, { op: 'railing.join', railing: 'Edge', with: 'B' }]);
    expect(raw(r).site.features[0]).toMatchObject({ closed: true, points: [[0, -1], [4, -1], [4, -3], [0, -3]] });
    const o = stage([{ op: 'railing.split', railing: 'Edge', point: 2 }], r.document.toString());
    expect(raw(o).site.features[0].points).toEqual([[4, -3], [0, -3], [0, -1], [4, -1], [4, -3]]);
    expect(raw(o).site.features[0].closed).toBeUndefined();
  });
  test('points move, go and come', () => {
    const r = stage([line, { op: 'railing.point', railing: 'Edge', point: 0, to: [0, -2] }, { op: 'railing.point', railing: 'Edge', after: 0, at: [2, -2] },
      { op: 'railing.point', railing: 'Edge', point: 3, remove: true }]);
    expect(raw(r).site.features[0].points).toEqual([[0, -2], [2, -2], [4, -1]]);
  });
});

describe('railing.cut', () => {
  test('a middle segment out makes two; an end segment shortens it; the only one deletes it; a closed one opens', () => {
    const two = stage([line, { ...line, name: 'Long', points: [[0, -5], [2, -5], [4, -5], [6, -5]] }, { op: 'railing.cut', railing: 'Long', segment: 1 }]);
    expect(raw(two).site.features.slice(1).map((f: any) => f.points)).toEqual([[[0, -5], [2, -5]], [[4, -5], [6, -5]]]);
    expect(raw(stage([line, { op: 'railing.cut', railing: 'Edge', segment: 1 }])).site.features[0].points).toEqual([[0, -1], [4, -1]]);
    expect(raw(stage([{ ...line, points: [[0, 0], [1, 0]] }, { op: 'railing.cut', railing: 'Edge', segment: 0 }])).site.features).toBeUndefined();
    const loop = stage([{ ...line, points: [[0, -1], [4, -1], [4, -3], [0, -3]], closed: true }, { op: 'railing.cut', railing: 'Edge', segment: 3 }]);
    expect(raw(loop).site.features[0]).toEqual({ type: 'railing', name: 'Edge', points: [[0, -1], [4, -1], [4, -3], [0, -3]] });
  });
});

describe('the Railing tool\'s snapping and footing', () => {
  const h = house(stage([deck]));
  test('a deck\'s and a balcony\'s corners and edges are targets', () => {
    const tg = railTargets(h, 'upper');
    expect(snapRail([12.05, 0.04], tg, 0.1)).toEqual([12, 0]);
    expect(snapRail([3.3, 7.55], tg, 0.1)).toEqual([3.3, 7.5]);
    expect(snapRail([20, 20], tg, 0.1)).toBeNull();
  });
  test('drawn on a deck it stands on it; on a balcony at its slab; elsewhere at the floor or on the garden', () => {
    expect(railingRest(h, [[8, 0], [12, 0], [12, 4]], 'ground')).toEqual({ on: 'site:deck:deck' });
    expect(railingRest(h, [[2, 7.5], [5, 7.5]], 'upper')).toEqual({ level: 'upper', z: -0.02 });
    expect(railingRest(h, [[1, 1], [3, 1]], 'upper')).toEqual({ level: 'upper' });
    expect(railingRest(h, [[-3, -3], [-1, -3]], null)).toEqual({});
  });
});

describe('railing.free (Make editable)', () => {
  test('a deck\'s railing becomes railings on it, at the same place, in one step', () => {
    const before = house(stage([deck]));
    const r = stage([deck, { op: 'railing.free', from: 'Deck', as: 'r' }]);
    const fs = raw(r).site.features;
    expect(fs[0].railing).toBeUndefined();
    expect(fs[0].id).toBe('site:deck:deck');
    expect(fs[1]).toMatchObject({ type: 'railing', name: 'Deck railing', style: 'glass', on: 'site:deck:deck' });
    // the free sides: not the side against the house (x = 8)
    expect(fs[1].points).toEqual([[8, 0], [12, 0], [12, 4], [8, 4]]);
    const h = house(r);
    expect(levels(h.site.features![1], h).base).toBeCloseTo(levels(before.site.features![0], before).top);
    expect(r.changes.at(-1)).toMatchObject({ op: 'railing.free', from: 'site:deck:deck', railings: ['site:railing:deck-railing'] });
  });
  test('renaming the deck keeps the railing on it; deleting it leaves the railing where it stood', () => {
    const r = stage([{ ...deck, id: undefined }, { op: 'railing.free', from: 'Deck' }, { op: 'feature.set', feature: 'Deck', name: 'Terrace deck' }]);
    expect(raw(r).site.features[1].on).toBe('site:deck:deck');
    const d = stage([deck, { op: 'railing.free', from: 'Deck' }, { op: 'feature.delete', feature: 'Deck' }]);
    expect(raw(d).site.features[0]).toMatchObject({ type: 'railing', z: 0.5 });
    expect(raw(d).site.features[0].on).toBeUndefined();
  });
  test('a balcony\'s railing becomes one railing round its three free sides on its floor', () => {
    const r = stage([{ op: 'railing.free', from: 'upper.balconies[0]' }]);
    expect(raw(r).floors[1].balconies[0].railing).toBe(false);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'railing', style: 'bars', height: 1.1, level: 'upper', z: -0.02, points: [[5, 6], [5, 7.5], [2, 7.5], [2, 6]] });
    fails([{ op: 'railing.free', from: 'upper.balconies[0]' }], /no railing to make editable/, r.document.toString());
  });
  test('from: all takes every deck, terrace and balcony with a railing (a rebuild batch)', () => {
    const r = stage([deck, { op: 'railing.free', from: 'all' }]);
    expect(r.changes.at(-1)).toMatchObject({ op: 'railing.free', from: ['site:deck:deck', 'upper.balconies[0]'] });
    expect(raw(r).site.features.filter((f: any) => f.type === 'railing').length).toBe(2);
    fails([{ op: 'railing.free', from: 'all' }], /no deck, terrace, balcony or stair has a railing/, r.document.toString());
  });
  test('only decks, terraces and balconies', () => {
    fails([line, { op: 'railing.free', from: 'Edge' }], /takes a deck, a terrace, a balcony/);
  });
});

describe('drawn and exported', () => {
  const text = stage([deck, { op: 'railing.free', from: 'Deck' }, { ...line, name: 'Up', level: 'upper', points: [[1, 1], [3, 1]] }]).document.toString();
  test('3D: posts and rails on the deck\'s top', () => {
    const h = HouseDocument.parse(text).house();
    const n = buildFeatures(h, new Materials(h.materials)).find((x) => x.extras?.feature === 'railing')!;
    expect(n.mesh!.bounds()!.max[2] + n.loc![2]).toBeGreaterThan(1.4);
  });
  test('plans: the site plan and the floor plan draw it with post ticks', () => {
    const h = HouseDocument.parse(text).house();
    expect(sitePlanSvg(h)).toContain('data-railing="site:railing:deck-railing"');
    expect(planDrawing(h.floors[1])).toContain('data-railing="site:railing:up"');
    expect(planDrawing(h.floors[0])).not.toContain('data-railing');
  });
  test('IFC: an IfcRailing', async () => {
    const h = HouseDocument.parse(text).house();
    const b = await build(h, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
    const ifc = writeIfc(h, b, { name: 'box', now: new Date(0) });
    expect(ifc).toMatch(/IFCRAILING\([^\n]*Deck railing[^\n]*\.GUARDRAIL\./);
    expect(ifc).toMatch(/IFCRAILING\([^\n]*'Up'/);
  });
});

// Task #764: railings that follow a stair (stair, side, from, to), and railing.free from a stair or a void.
describe('railings on a stair', () => {
  const stairs = (st: string) => box.replace(`      - {from: [0, 6], to: [0, 0], outer: true}
  - id: upper`, `      - {from: [0, 6], to: [0, 0], outer: true}
    stairs:
      - ${st}
  - id: upper`);
  const straight = stairs('{rect: [1, 1, 2, 4.6], up: n, railing: both, railing_material: walnut}');
  const ell = stairs('{id: main, rect: [1, 1, 3.4, 4.2], up: n, shape: l, turn: right, width: 1.0, railing: left}');
  const you = stairs('{rect: [1, 1, 3, 4], up: n, shape: u, turn: right, width: 0.9, railing: right}');
  const bound = (s: string, extra: Record<string, unknown> = {}) => ({ op: 'railing.add', name: 'R', stair: s, side: 'left', ...extra });
  const zsRise = (f: { zs?: number[] }) => f.zs!.every((z, k) => k === 0 || z >= f.zs![k - 1]! - 1e-9);

  test('a straight stair: along its side from the first tread to the top, rising, held at its floor, 0.9 m high', () => {
    const h = house(stage([bound('ground.stairs[0]')], straight));
    const f = h.site.features![0]!;
    expect(f).toMatchObject({ level: 'ground', height: 0.9, side: 'left', from: 0, to: 1 });
    expect(f.points.every((p) => Math.abs(p[0] - 1.04) < 1e-6)).toBe(true);    // the west side, going north
    expect(f.points[0]![1]).toBeLessThan(1.5);
    expect(f.points.at(-1)![1]).toBeGreaterThan(4.3);
    expect(zsRise(f)).toBe(true);
    expect(f.zs!.at(-1)!).toBeGreaterThan(2.5);
    expect(h.floors[0]!.railings!.map((r) => r.name)).toEqual(['R']);
  });
  test('an L stair: the outer side turns the corner on the landing; a U stair\'s inner side crosses the well', () => {
    const l = house(stage([bound('main')], ell)).site.features![0]!;
    const xs = l.points.map((p) => p[0]), ys = l.points.map((p) => p[1]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(2);      // goes east after the turn
    expect(Math.max(...ys)).toBeCloseTo(4.16, 2);                       // round the landing's far edge
    expect(zsRise(l)).toBe(true);
    const u = house(stage([bound('ground.stairs[0]', { side: 'right' })], you)).site.features![0]!;
    // up north on the west half, across, and back south on the east half
    expect(u.points[0]![1]).toBeLessThan(u.points.at(-1)![1] + 3);
    expect(u.points.at(-1)![0]).toBeGreaterThan(u.points[0]![0] + 0.2);
    expect(Math.max(...u.points.map((p) => p[1]))).toBeGreaterThan(3);
    expect(zsRise(u)).toBe(true);
  });
  test('from and to take a stretch of it', () => {
    const whole = house(stage([bound('ground.stairs[0]')], straight)).site.features![0]!;
    const part = house(stage([bound('ground.stairs[0]', { from: 0.25, to: 0.75 })], straight)).site.features![0]!;
    const len = (f: typeof whole) => f.points.reduce((s, p, k) => (k ? s + Math.hypot(p[0] - f.points[k - 1]![0], p[1] - f.points[k - 1]![1]) : 0), 0);
    expect(len(part) / len(whole)).toBeCloseTo(0.5, 3);
    fails([bound('ground.stairs[0]', { from: 0.6, to: 0.5 })], /must be before to/, straight);
    fails([bound('ground.stairs[0]', { points: [[0, 0], [1, 0]] })], /leave points out/, straight);
    fails([bound('nowhere')], /no stair 'nowhere'/, straight);
  });
  test('it follows the stair when the stair moves or changes', () => {
    const r = stage([bound('main'), { op: 'stair.set', stair: 'ground.stairs[0]', rect: [3, 1, 5.4, 4.2] }], ell);
    const f = house(r).site.features![0]!;
    expect(Math.min(...f.points.map((p) => p[0]))).toBeCloseTo(3.04, 3);
    const s = house(stage([{ op: 'stair.set', stair: 'ground.stairs[0]', shape: null, turn: null, width: null }], r.document.toString())).site.features![0]!;
    expect(new Set(s.points.map((p) => p[0])).size).toBe(1);          // straight now: one line
  });
  test('its ends move along the flight; split, cut and join keep it on the stair', () => {
    const r = stage([bound('ground.stairs[0]'), { op: 'railing.point', railing: 'R', point: 0, to: [1.2, 2] }], straight);
    const e = raw(r).site.features[0];
    expect(e.from).toBeGreaterThan(0.2);
    expect(e.points).toBeUndefined();
    fails([{ op: 'railing.point', railing: 'R', point: 1, to: [1, 2] }], /move its ends/, r.document.toString());
    const sp = stage([{ op: 'railing.split', railing: 'R', at: [1.04, 3.5] }], r.document.toString());
    const [a, b] = raw(sp).site.features;
    expect(a.to).toBeCloseTo(b.from, 6);
    expect(b).toMatchObject({ stair: 'ground.stairs[0]', side: 'left' });
    const j = stage([{ op: 'railing.join', railing: 'site.features[0]', with: 'site.features[1]' }], sp.document.toString());
    expect(raw(j).site.features).toEqual([{ type: 'railing', name: 'R', stair: 'ground.stairs[0]', side: 'left', from: e.from }]);
    const c = stage([bound('ground.stairs[0]'), { op: 'railing.cut', railing: 'R', segment: 0 }], straight);
    expect(raw(c).site.features[0].from).toBeGreaterThan(0);
  });
  test('deleting the stair deletes its railings', () => {
    const r = stage([bound('main'), { op: 'stair.delete', stair: 'ground.stairs[0]' }], ell);
    expect(raw(r).site.features).toBeUndefined();
  });

  test('railing.free on a stair: one railing per side on the flight, in one step; the stair\'s railing goes', () => {
    const before = HouseDocument.parse(straight).house();
    const r = stage([{ op: 'railing.free', from: 'ground.stairs[0]' }], straight);
    const st = raw(r).floors[0].stairs[0];
    expect(st.railing).toBeUndefined();
    expect(st.railing_material).toBeUndefined();
    expect(st.id).toBe('stair-1');
    expect(raw(r).site.features).toEqual([
      { type: 'railing', name: 'Stair railing left', material: 'walnut', style: 'rail', stair: 'stair-1', side: 'left' },
      { type: 'railing', name: 'Stair railing right', material: 'walnut', style: 'rail', stair: 'stair-1', side: 'right' },
    ]);
    expect(r.changes.at(-1)).toMatchObject({ op: 'railing.free', from: 'ground.stairs[0]', railings: ['site:railing:stair-railing-left', 'site:railing:stair-railing-right'] });
    expect(before.floors[0]!.stairs[0]!.railing).toBe('both');
    fails([{ op: 'railing.free', from: 'stair-1' }], /no railing to make editable/, r.document.toString());
  });
  test('railing.free from: all takes stairs too', () => {
    const r = stage([deck, { op: 'railing.free', from: 'all' }], ell);
    expect(r.changes.at(-1)).toMatchObject({ op: 'railing.free', from: ['site:deck:deck', 'upper.balconies[0]', 'ground.stairs[0]'] });
    expect(raw(r).site.features.filter((f: any) => f.stair === 'main').map((f: any) => f.side)).toEqual(['left']);
    expect(raw(r).floors[0].stairs[0].id).toBe('main');
  });
  test('a stair\'s railing component stays the railing\'s', () => {
    const comp = `components:\n  steel_rail: {type: railing, style: bars, height: 1.0, material: steel}\n` + stairs('{rect: [1, 1, 2, 4.6], up: n, railing: {component: steel_rail, side: right}}');
    const r = stage([{ op: 'railing.free', from: 'ground.stairs[0]' }], comp);
    expect(raw(r).site.features[0]).toMatchObject({ type: 'railing', component: 'steel_rail', stair: 'stair-1', side: 'right' });
    const f = house(r).site.features![0]!;
    expect(f).toMatchObject({ style: 'bars', height: 1, side: 'right' });
    expect(raw(r).floors[0].stairs[0].railing).toBeUndefined();
  });
  test('a void\'s guard becomes flat railings held at its floor', () => {
    const v = box.replace('    balconies:', '    voids:\n      - {rect: [5, 2, 7, 4], name: Gallery}\n    balconies:');
    const r = stage([{ op: 'railing.free', from: 'upper.voids[0]' }], v);
    expect(raw(r).floors[1].voids[0].guard).toBe(false);
    const fs = raw(r).site.features;
    expect(fs.length).toBeGreaterThan(0);
    expect(fs[0]).toMatchObject({ type: 'railing', style: 'rail', level: 'upper', height: 0.9 });
    expect(fs[0].stair).toBeUndefined();
  });
  test('3D: cut at the floor view like the stair, an IfcRailing; nothing in the site\'s features', async () => {
    const text = stage([{ op: 'railing.free', from: 'ground.stairs[0]' }], straight).document.toString();
    const h = HouseDocument.parse(text).house();
    expect(buildFeatures(h, new Materials(h.materials)).some((x) => x.extras?.feature === 'railing')).toBe(false);
    const b = await build(h, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
    const all: any[] = [];
    const walk = (ns: any[]) => { for (const n of ns) { all.push(n); if (n.children) walk(n.children); } };
    walk(b.nodes as any[]);
    const low = all.find((n) => n.name === 'Stair railing left'), up = all.find((n) => n.name === 'Stair railing left upper');
    expect(low?.extras).toMatchObject({ role: 'stairs', feature: 'railing', uid: 'site:railing:stair-railing-left', src: 'site.features[0]' });
    expect(up?.extras).toMatchObject({ role: 'stairs', upper: 1 });
    const ifc = writeIfc(h, b, { name: 'box', now: new Date(0) });
    expect(ifc).toMatch(/IFCRAILING\([^\n]*'Stair railing left'[^\n]*\.GUARDRAIL\./);
  });
  test('glass on a stair: the fence builder, raked along the flight', async () => {
    const text = stage([bound('ground.stairs[0]', { style: 'glass' })], straight).document.toString();
    const h = HouseDocument.parse(text).house();
    const b = await build(h, { readFile: async () => { throw new Error('no files'); }, now: new Date(0) });
    const all: any[] = [];
    const walk = (ns: any[]) => { for (const n of ns) { all.push(n); if (n.children) walk(n.children); } };
    walk(b.nodes as any[]);
    const up = all.find((n) => n.name === 'R upper');
    expect(up.mesh.bounds().max[2]).toBeGreaterThan(3.2);           // the top's handrail, 0.9 over the top tread
  });
});
