// Three-pane windows, glazing bars, side lights and folding doors (#883), and the shapes of windows and passages
// (#884): the parts in 3D, the free width, the refusals, the plan, the elevation, the schedule, what a pick makes of the
// look before it, and that houses without them build as before. Made-up houses.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { applyCommands, stageCommands, type EditCommand } from '../src/app/commands.ts';
import { wallSvg } from '../src/app/plan-walls.ts';
import { shapeCommands } from '../src/app/opening-looks.ts';
import { lookOf, pickLook, sideLightShort, withKey } from '../src/core/opening-look.ts';
import { wayStyle } from '../src/core/door-slide-choice.ts';
import { openingsSchedule } from '../src/core/schedules.ts';
import { validate } from '../src/core/validate.ts';
import { doorZone } from '../src/geom/clearance.ts';
import { foldPoints, freeWidth, hasSwing } from '../src/geom/door-forms.ts';
import { floorBlockers } from '../src/geom/light-blocking.ts';
import { openingLines } from '../src/geom/opening-lines.ts';
import { OPENING_STYLES, resolveStyles, sideLightNeeds, styleText, windowBoxes, type WindowStyle } from '../src/geom/opening-styles.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { drawingDxf } from '../src/export/dxf.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { triangles } from './model-helpers.ts';

const yaml = (opening: string, head = '') => `house: Looks
${head}floors:
  - id: ground
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.3, outer: true, openings: [${opening}]}
      - {from: [6, 0], to: [6, 4], outer: true}
      - {from: [6, 4], to: [0, 4], outer: true}
      - {from: [0, 4], to: [0, 0], outer: true}
    rooms: [{key: room, name: Room, rects: [[0.15, 0.15, 5.85, 3.85]]}]
`;
const house = (text: string) => normalize(HouseDocument.parse(text).raw());
const make = (h: ReturnType<typeof house>) => build(h, { readFile: async () => { throw new Error('no models'); }, now: new Date(0) });
const door = (style: string, width = 1.4, hinge = 'start') => `{id: d, type: door, offset: 2, width: ${width}, style: ${style}, door: {name: Front, hinge: ${hinge}, opens: n, entity: binary_sensor.front}}`;
const flat = (nodes: SceneNode[]): SceneNode[] => nodes.flatMap((n) => [n, ...flat(n.children ?? [])]);

describe('windows', () => {
  const boxes = (st: WindowStyle, w = 1.8) => windowBoxes(st, 1, 1 + w, 0.9, 2.1);
  test('three panes side by side, and bars that split each pane of any of them', () => {
    const three = boxes(OPENING_STYLES['three-pane'] as WindowStyle);
    expect(three.filter((q) => q.part === 'glass').length).toBe(3);
    for (const [like, panes] of [['casement', 1], ['two-pane', 2], ['three-pane', 3]] as const) {
      const { styles } = resolveStyles({ x: { like, bars: { cols: 2, rows: 3 } } }), got = boxes(styles.x as WindowStyle);
      expect(got.filter((q) => q.part === 'glass').length).toBe(panes);
      expect(got.filter((q) => q.part === 'bar').length).toBe(panes * (1 + 2 * 2));   // one upright, two level ones in two pieces
    }
  });
  test('bars leave squares one can see through: a small window has fewer', () => {
    const st = resolveStyles({ x: { like: 'casement', bars: { cols: 8, rows: 1 } } }).styles.x as WindowStyle;
    expect(boxes(st, 0.5).filter((q) => q.part === 'bar').length).toBeLessThan(5);
  });
  test('they are in the window parts the facade drawing reads, and in the elevation', async () => {
    const h = house(yaml('{type: window, offset: 2, width: 1.8, style: {like: three-pane, bars: {cols: 2, rows: 2}}}'));
    const names = flat((await make(h)).nodes).map((n) => n.name);
    expect(names.some((n) => n.startsWith('Window frames'))).toBe(true);
    const op = h.floors[0].walls[0].ops[0], lines = openingLines(op, 0.9, 2.1, h.openingStyles)!;
    expect([lines.glass.length, lines.bars.length]).toEqual([3, 9]);
  });
  test('an ordinary window has nothing more to draw', () => {
    expect(openingLines({ a: 0, b: 1, kind: 'window', style: 'casement' }, 0.9, 2.1)).toBeNull();
    expect(openingLines({ a: 0, b: 1, kind: 'window' }, 0.9, 2.1)).toBeNull();
  });
  test('bad bars are refused with their place', () => {
    expect(resolveStyles({ x: { like: 'casement', bars: { cols: 9 } } }).problems.join()).toContain('opening_styles.x.bars');
    expect(resolveStyles({ x: { like: 'flush', bars: { cols: 2 } } }).problems.join()).toContain('bars');
  });
});

describe('a side light', () => {
  test('narrows the leaf, never the opening, at the hinge, the handle or both; on either hinge', () => {
    for (const [side, hinge, low, high, lit] of [
      ['handle', 'start', 2, 3, { b: 0.35 }], ['hinge', 'start', 2.4, 3.4, { a: 0.35 }],
      ['handle', 'end', 2.4, 3.4, { a: 0.35 }], ['hinge', 'end', 2, 3, { b: 0.35 }],
    ] as const) {
      const f = house(yaml(door(`{like: flush, side_light: {side: ${side}}}`, 1.4, hinge))).floors[0], d = f.doors[0], op = f.walls[0].ops[0];
      expect([op.a, op.b]).toEqual([2, 3.4]);
      expect([Math.min(d.hinge[0], d.free[0]), Math.max(d.hinge[0], d.free[0]), d.width]).toEqual([low, high, 1]);
      expect(op.side_lights).toEqual({ ...lit, bar: 0.05 });
    }
    const both = house(yaml(door('{like: flush, side_light: {side: both}}', 1.8))).floors[0].doors[0];
    expect([both.hinge[0], both.free[0], both.width]).toEqual([2.4, 3, 1].map((v, i) => (i === 1 ? 3.4 : v)));
  });
  test('the free width is the leaf\'s, also for the passage kept clear', () => {
    const d = house(yaml(door('side-light'))).floors[0].doors[0], z = doorZone(d)!;
    expect(freeWidth(d)).toBe(1);
    const xs = z.passage.map((p) => p[0]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([2, 3]);
  });
  test('too narrow is refused with the reason and the width that would do; that width does', () => {
    expect(() => house(yaml(door('side-light', 1)))).toThrow(/0\.60 m left for the door.*needs 0\.80 m.*1\.20 m wide/);
    expect(house(yaml(door('side-light', 1.2))).floors[0].doors[0].width).toBe(0.8);
    const short = sideLightShort('side-light', 1)!;
    expect([Number(short.left.toFixed(6)), short.least, short.width]).toEqual([0.6, 0.8, 1.2]);
    expect(sideLightShort('side-light', 1.2)).toBeNull();
    expect(sideLightNeeds({ side: 'both' })).toBe(1.6);
    // narrowing the opening of a door that has one is refused too
    expect(() => stageCommands(yaml(door('side-light')), [{ op: 'opening.set', opening: 'ground.walls[0].openings[0]', width: 1 } as EditCommand])).toThrow(/0\.80 m/);
  });
  test('its frame and glass are in the window parts, floor to head; the leaf and its sensor are the door\'s', async () => {
    const h = house(yaml(door('side-light'))), r = await make(h), nodes = flat(r.nodes);
    const points = (name: string) => nodes.filter((n) => n.name.startsWith(name) && n.mesh).flatMap((n) => triangles(n).flatMap((t: any) => t.p as number[][]));
    const glass = points('Window glass'), frames = points('Window frames');
    expect(glass.length).toBeGreaterThan(0);
    // both below the cut (shown with lowered walls) and above it, up to the head
    for (const name of ['Window glass', 'Window glass upper', 'Window frames', 'Window frames upper']) expect(nodes.filter((n) => n.name === name && n.mesh).length).toBe(1);
    expect(Math.min(...glass.map((p) => p[2]))).toBeLessThan(0.3);
    expect(Math.max(...glass.map((p) => p[2]))).toBeGreaterThan(1.9);
    // the post and the light beside the leaf; over the leaf only the piece that closes the hole down to it (#900)
    expect(Math.min(...frames.filter((p) => p[2] < 2).map((p) => p[0]))).toBeCloseTo(3, 6);
    expect(Math.min(...frames.map((p) => p[0]))).toBeCloseTo(2, 6);
    expect(Math.max(...frames.map((p) => p[0]))).toBeCloseTo(3.4, 6);
    expect(Math.min(...glass.map((p) => p[0]))).toBeGreaterThan(3.05);
    expect(Math.max(...glass.map((p) => p[0]))).toBeLessThan(3.4);
    const leaf = nodes.filter((n) => n.extras?.kind === 'door');
    expect(leaf.map((n) => [n.extras!.entity_id, n.loc![0]])).toEqual([['binary_sensor.front', 2]]);
    expect(writeHouseGlb(r).length).toBeGreaterThan(1000);
  });
  test('light passes the glass whether the door is open or not', () => {
    const at = (x: number) => floorBlockers(house(yaml(door('side-light'))).floors[0]).find((b) => b.box[1] < 0 && b.box[0] <= x && b.box[2] >= x)!.pass;
    expect(at(2.5)).toBeNull();
    expect(at(3.2)).toEqual([0, 2.1]);
  });
  test('not beside a sliding or garage door', () => {
    expect(resolveStyles({ x: { like: 'sliding', side_light: { side: 'both' } } }).problems.join()).toContain('not a sliding door');
    expect(resolveStyles({ x: { like: 'sectional', side_light: {} } }).problems.join()).toContain('not a garage door');
  });
  test('drawn in plan, DXF and the elevation, also in a curved and an angled wall', () => {
    const h = house(yaml(door('side-light')));
    expect(wallSvg(h.floors[0])).toContain('plan-side-light');
    const inDxf = (style: string) => drawingDxf(house(yaml(door(style))), {}).dxf.split('\nWINDOWS\n').length;
    expect(inDxf('side-light')).toBeGreaterThan(inDxf('flush'));
    expect(drawingSvg(h).svg).toContain('plan-side-light');
    const lines = openingLines(h.floors[0].walls[0].ops[0], 0, 2.1, h.openingStyles)!;
    expect([lines.leaf, lines.glass.length]).toEqual([[2, 3], 1]);
    for (const wall of ['{from: [0, 0], to: [6, 0], bulge: 0.8', '{from: [0, 0], to: [6, 2]']) {
      const f = house(`house: C\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - ${wall}, openings: [{type: door, offset: 2, width: 1.4, style: side-light}]}\n`).floors[0];
      expect(f.doors[0].width).toBe(1);
      expect(Math.hypot(f.doors[0].free[0] - f.doors[0].hinge[0], f.doors[0].free[1] - f.doors[0].hinge[1])).toBeCloseTo(1, 1);
      expect(wallSvg(f)).toContain('plan-side-light');
    }
  });
  test('built in 3D in a curved and an angled wall too', async () => {
    for (const wall of ['{from: [0, 0], to: [6, 0], bulge: 0.8', '{from: [0, 0], to: [6, 2]']) {
      const r = await make(house(`house: C\nfloors:\n  - id: g\n    z: 0\n    walls:\n      - ${wall}, openings: [{type: door, offset: 2, width: 1.4, style: side-light}]}\n`));
      expect(flat(r.nodes).filter((n) => n.name.startsWith('Window glass') && n.mesh).length).toBe(2);
    }
  });
});

describe('a folding door', () => {
  const text = (fold = 2) => yaml(door(fold === 2 ? 'folding' : `{like: folding, fold: ${fold}}`, 1.6));
  test('panels hang in each other on one entity: shut they fill the hole, open they fold up at the hinge', async () => {
    for (const fold of [2, 4]) {
      const nodes = flat((await make(house(text(fold)))).nodes).filter((n) => n.extras?.kind === 'door');
      expect(nodes.length).toBe(fold);
      expect(new Set(nodes.map((n) => n.extras!.entity_id))).toEqual(new Set(['binary_sensor.front']));
      expect(nodes.filter((n) => n.extras!.stretch !== undefined).length).toBe(1);   // the viewer scales each node that has one
      // walk the chain as the viewer turns it: shut in line to the far jamb, open back near the hinge
      const end = (open: boolean) => { let a = 0, x = nodes[0].loc![0], y = nodes[0].loc![1]; nodes.forEach((n, i) => {
        if (i) { x += n.loc![0] * Math.cos(a); y += n.loc![0] * Math.sin(a); }
        a += ((n.rot ?? 0) + (open ? Number(n.extras!.swing) : 0)) * Math.PI / 180;
        if (i === nodes.length - 1) { const w = nodes[1].loc![0]; x += w * Math.cos(a); y += w * Math.sin(a); }
      }); return [x, y]; };
      expect(end(false)[0]).toBeCloseTo(3.58, 3);
      expect(end(true)[0]).toBeCloseTo(2.02 + 1.56 * Math.cos(80 * Math.PI / 180), 3);
      expect(end(true)[1]).toBeCloseTo(0, 6);
    }
  });
  test('a plan symbol of its own, no swing arc; the free width is what the folded panels leave', () => {
    const f = house(text()).floors[0], d = f.doors[0];
    expect(d.form).toBe('folding');
    expect(hasSwing(d)).toBe(false);
    expect(wallSvg(f)).toContain('plan-door-fold');
    expect(foldPoints(d, 0).at(-1)![0]).toBeCloseTo(1.58, 6);
    expect(freeWidth(d)).toBeGreaterThan(1.2);
    expect(freeWidth(d)).toBeLessThan(1.4);
    // it needs less floor than a leaf on hinges as wide
    expect(Math.max(...doorZone(d)!.swing.map((p) => p[1]))).toBeLessThan(0.8);
  });
  test('not together with other ways to open, and back to hinges keeps the look', () => {
    expect(resolveStyles({ x: { like: 'folding', leaves: 2 } }).problems.join()).toContain('fold');
    expect(wayStyle(undefined, 'folding', {})).toBe('folding');
    expect(wayStyle('folding', 'hinged', {})).toBeNull();
    expect(wayStyle('panel', 'folding', {})).toEqual({ like: 'panel', fold: 2 });
    expect(wayStyle({ like: 'panel', side_light: { side: 'both' } }, 'sliding', {})).toEqual({ like: 'panel', slide: 'surface' });
    expect(wayStyle('side-light', 'pocket', {})).toBe('pocket');
  });
});

describe('picking a look', () => {
  test('bars and side lights go onto the look there is, stay when it changes, and come off again', () => {
    expect(pickLook(undefined, 'glazing-bars', 'window')).toBe('glazing-bars');
    expect(pickLook('two-pane', 'glazing-bars', 'window')).toEqual({ like: 'two-pane', bars: { cols: 2, rows: 3 } });
    expect(pickLook('glazing-bars', 'three-pane', 'window')).toEqual({ like: 'three-pane', bars: { cols: 2, rows: 3 } });
    expect(pickLook({ like: 'two-pane', bars: { cols: 2, rows: 3 } }, 'glazing-bars', 'window')).toBe('two-pane');
    expect(pickLook('glazing-bars', 'glazing-bars', 'window')).toBe('casement');
    expect(pickLook({ like: 'two-pane', bars: { cols: 3, rows: 3 } }, '', 'window')).toBeNull();
    expect(pickLook(undefined, 'side-light', 'door')).toBe('side-light');
    expect(pickLook({ like: 'panel', side_light: { side: 'both' } }, 'half-glass', 'door')).toEqual({ like: 'half-glass', side_light: { side: 'both' } });
    expect(pickLook({ like: 'panel', side_light: { side: 'both' } }, 'pocket', 'door')).toBe('pocket');   // none beside a leaf that slides
    expect(pickLook({ like: 'panel', stile: 0.2, casing: false }, 'half-glass', 'door')).toEqual({ like: 'half-glass', casing: false });
  });
  test('a house style that has bars gives them up with a null', () => {
    const local = resolveStyles({ old: { like: 'casement', bars: { cols: 2, rows: 2 } } }).styles;
    expect(pickLook('old', 'glazing-bars', 'window', local)).toEqual({ like: 'old', bars: null });
    expect(lookOf('old', local).added).toBe('glazing-bars');
  });
  test('a key set and taken off', () => {
    expect(withKey('casement', 'casing', { width: 0.1 }, 'window')).toEqual({ like: 'casement', casing: { width: 0.1 } });
    expect(withKey({ like: 'casement', casing: { width: 0.1 } }, 'casing', null, 'window')).toBe('casement');
  });
});

test('the schedule names the looks, the way in and the shapes', () => {
  const rows = (o: string) => { const raw = HouseDocument.parse(yaml(o)).raw(); return openingsSchedule(raw, normalize(raw)).rows.map((r) => r.map((x) => String(x.v))); };
  expect(rows(door('{like: panel, side_light: {side: handle}}'))[0]!.join('|')).toMatch(/panel \+ side light.*1\.00 m free/);
  expect(rows(door('folding', 1.6))[0]!.join('|')).toMatch(/folding.*folds, to the n side.*free/);
  expect(rows('{type: window, offset: 2, width: 1.8, style: {like: two-pane, bars: {cols: 2, rows: 3}}}')[0]!.join('|')).toContain('two-pane + glazing bars 2 × 3');
  expect(rows('{type: window, offset: 2, width: 1, shape: round}')[0]!.join('|')).toContain('round');
  expect(styleText({ like: 'casement', casing: false })).toBe('casement + casing');
});

describe('shapes (#884)', () => {
  const ref = 'ground.walls[0].openings[0]';
  const set = (text: string, ...cmds: object[]) => { const d = HouseDocument.parse(text); applyCommands(d, cmds as EditCommand[]); return { o: (d.raw() as any).floors[0].walls[0].openings.map(({ id: _, ...o }: any) => o), h: d.house() }; };
  test('a passage keeps standing on the floor, and is as before without its shape', () => {
    const arch = set(yaml('{type: open, offset: 2, width: 1.2}'), { op: 'opening.set', opening: ref, shape: 'arch' });
    expect(arch.o[0]).toEqual({ type: 'open', offset: 2, width: 1.2, shape: 'arch', sill: 0 });
    expect(arch.h.floors[0].walls[0].ops[0].sill).toBe(0);
    const back = set(yaml('{type: open, offset: 2, width: 1.2, shape: arch, sill: 0}'), { op: 'opening.set', opening: ref, shape: null });
    expect(back.o[0]).toEqual({ type: 'open', offset: 2, width: 1.2 });
    const added = set(yaml('{type: open, offset: 0.5, width: 1}'), { op: 'opening.add', wall: 'ground.walls[0]', kind: 'open', centre: 4, width: 1.2, shape: 'arch', head: 2.3 });
    expect([added.o[1].sill, added.o[1].head]).toEqual([0, 2.3]);
  });
  test('a look, a covering and a door are refused in words', () => {
    expect(() => set(yaml('{type: window, offset: 2, width: 1, style: casement}'), { op: 'opening.set', opening: ref, shape: 'round' })).toThrow(/look fits only a rectangular window/);
    expect(() => set(yaml('{type: window, offset: 2, width: 1, covering: {type: roller}}'), { op: 'opening.set', opening: ref, shape: 'hex' })).toThrow(/fits only a rectangular window/);
    expect(() => set(yaml(door('flush')), { op: 'opening.set', opening: ref, shape: 'round' })).toThrow(/a door has no shape/);
  });
  test('several at once, what does not fit taken off when asked', () => {
    const text = yaml('{type: window, offset: 1, width: 1, style: two-pane, covering: {type: roller}}, {type: open, offset: 3, width: 1}');
    const raw = HouseDocument.parse(text).raw() as any, sels = raw.floors[0].walls[0].openings.map((value: any, index: number) => ({ wall: 'ground.walls[0]', index, value }));
    expect(set(text, ...shapeCommands(raw, sels, 'arch', true)).o).toEqual([{ type: 'window', offset: 1, width: 1, shape: 'arch' }, { type: 'open', offset: 3, width: 1, shape: 'arch', sill: 0 }]);
  });
});

test('the schema takes the new keys', () => {
  const doc = HouseDocument.parse(yaml(door('{like: folding, fold: 4, side_light: {side: both, width: 0.3}}', 2), 'opening_styles:\n  cottage: {like: two-pane, bars: {cols: 2, rows: 3, width: 0.03}}\n  entry: {like: panel, side_light: {side: both}}\n'));
  expect(validate(doc.raw())).toEqual([]);
});

// What the leaves, windows and lights of the looks from before #883 were made of, box by box: a hash of them all, taken
// from the code before it. A house with those looks builds byte for byte as it did.
test('the looks from before are made of the same boxes, and houses without the new ones get no new fields', async () => {
  const { doorLeaf, transomBoxes } = await import('../src/geom/opening-styles.ts');
  const { slidePanels } = await import('../src/geom/door-forms.ts');
  const OLD = ['flush', 'half-glass', 'full-glass', 'panel', 'glass-strip', 'transom-door', 'sectional', 'sectional-windows', 'up-and-over', 'double', 'sliding', 'pocket', 'patio', 'bypass', 'fixed', 'casement', 'two-pane', 'transom'];
  const parts = OLD.map((id) => { const st = OPENING_STYLES[id]!; return st.kind === 'window' ? windowBoxes(st, 0.3, 1.7, 0.9, 2.1) : [doorLeaf(st, 0.9, 2.05), doorLeaf(st, 2.4, 2.1), st.transom ? transomBoxes(st.transom, 0, 0.9, 2.1) : 0, st.slide ? slidePanels(st.slide === 'surface' ? 'sliding' : st.slide, 1.4, 0.15) : 0]; });
  expect(Bun.hash(JSON.stringify(parts)).toString(16)).toBe('eccee79cab23cd7e');
  for await (const file of new Bun.Glob('{examples,test/fixtures}/**/*.yaml').scan(import.meta.dir + '/..')) {
    const text = readFileSync(`${import.meta.dir}/../${file}`, 'utf8');
    if (!/^floors:/m.test(text) || /side_light|bars:|fold/.test(text)) continue;
    let h; try { h = house(text); } catch { continue; }
    for (const f of h.floors) {
      expect(f.walls.some((w) => w.ops.some((o) => 'side_lights' in o))).toBe(false);
      expect(f.doors.some((d) => 'fold' in d || d.form === 'folding')).toBe(false);
      expect(wallSvg(f)).not.toContain('plan-side');
    }
  }
}, 120_000);   // a limit for a loaded machine, not for the work (#760, #943)
