import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { HouseDocument } from '../src/core/document.ts';
import { floorId, floorWalls } from '../src/app/edits.ts';
import { GuideLayer } from '../src/app/guide-layer.ts';
import { alongWall, axisOnGuide, cross, guideAt, guideBase, guideCandidates, guideLine, GuideSet, guidesOf, parallel, pull, snapName, squareBase, toLine, wallOnGuide, type Guide, type GuideSpec } from '../src/app/guides.ts';
import { SNAP_KIND_ORDER } from '../src/app/snap.ts';
import { words as sv } from '../src/app/lang/sv.ts';
import { bestSnap, buildSnapContext, dist, project, type P, type SnapItem, type WallLine } from '../src/app/snap.ts';
import { footprintToGuides, snapFootprint } from '../src/app/tool-item-snap.ts';

const wall = (src: string, from: P, to: P, thickness = 0.2): WallLine => ({ src, index: 0, from, to, thickness, outer: false });
const south = wall('s', [0, 0], [6, 0]);
const west = wall('w', [0, 0], [0, 4]);
const slope = wall('a', [0, 0], [3, 4]);            // length 5, direction (0.6, 0.8)
const guide = (w: WallLine, side: 1 | -1, offset: number, id = 'guide-1', from: GuideSpec['from'] = 'face'): Guide => ({ id, wall: w, side, offset, from });
const near = (p: P, q: P) => { expect(p[0]).toBeCloseTo(q[0], 9); expect(p[1]).toBeCloseTo(q[1], 9); };

describe('guide geometry', () => {
  test('a guide lies at its distance from the wall face or centre line', () => {
    expect(guideLine(guide(south, 1, 1.5)).o[1]).toBeCloseTo(1.6, 9);
    expect(guideLine(guide(south, -1, 1.5)).o[1]).toBeCloseTo(-1.6, 9);
    expect(guideLine(guide(south, 1, 1.5, 'guide-1', 'centre')).o[1]).toBeCloseTo(1.5, 9);
  });

  test('an angled wall: parallel to it, at the exact perpendicular distance', () => {
    const l = guideLine(guide(slope, 1, 1));
    near(l.u, [0.6, 0.8]);
    for (const end of [slope.from, slope.to]) expect(Math.abs(toLine(end, l).d)).toBeCloseTo(1.1, 9);
    near(l.o, [-0.88, 0.66]);
  });

  test('pulling follows the pointer: its side, the grid step, and never a negative distance', () => {
    expect(pull([2, 1.33], south, 'face', 0.05)).toMatchObject({ side: 1, offset: 1.25 });
    expect(pull([2, -1.3337], south, 'face')).toMatchObject({ side: -1, offset: 1.234 });
    expect(pull([2, 0.05], south, 'face')).toMatchObject({ side: 1, offset: 0 });
    // 2 m square off the middle of the angled wall, to its left
    expect(pull([1.5 - 1.6, 2 + 1.2], slope, 'centre')).toMatchObject({ side: 1, offset: 2 });
  });

  test('crossings; parallel lines have none', () => {
    near(cross(guideLine(guide(south, 1, 1, '', 'centre')), guideLine(guide(west, -1, 2, '', 'centre')))!, [2, 1]);
    expect(cross(guideLine(guide(south, 1, 1)), guideLine(guide(south, 1, 2)))).toBeNull();
    expect(cross(guideLine(guide(slope, 1, 1)), parallel(wall('b', [3, 4], [0, 0]), 2))).toBeNull();
  });
});

describe('square to a wall, and from another guide (#376)', () => {
  test('through the nearer end, square to the wall, into the wall on its left', () => {
    for (const [t, end] of [[1, [0, 0]], [4, [3, 4]]] as [number, P][]) {
      const g: GuideSpec = { ...squareBase(slope, t), side: 1, from: 'centre', offset: 0 }, l = guideLine(g);
      expect(Math.abs(toLine(end, l).d)).toBeCloseTo(0, 9);
      expect(l.u[0] * 0.6 + l.u[1] * 0.8).toBeCloseTo(0, 9);
      const into = guideLine({ ...g, offset: 1 });
      const at = cross(into, parallel(slope, 0))!;
      expect(dist(at, end)).toBeCloseTo(1, 9);
      expect(project(at, slope).t).toBeCloseTo(t < 2.5 ? 1 : 4, 9);       // in the wall, not past its end
    }
  });

  test('pulled along the wall it measures from that end, past the end too', () => {
    const base = squareBase(south, 5);
    expect({ ...base, ...pull([4.52, 0.03], base.wall, 'centre', 0.05) }).toMatchObject({ of: 'end', side: 1, offset: 1.5 });
    expect(pull([6.4, 0], base.wall, 'centre', 0.05)).toMatchObject({ side: -1, offset: 0.4 });
  });

  test('a guide from a guide: its distance to that one, and it stays when that one moves', () => {
    const s = new GuideSet(), a = s.add('main', guide(slope, 1, 1)), base = guideBase(a);
    const b = s.add('main', { ...base, side: a.side, from: 'centre', offset: 0.75 });
    expect(Math.abs(toLine(guideLine(b).o, guideLine(a)).d)).toBeCloseTo(0.75, 9);
    expect(toLine(slope.from, guideLine(b)).d).toBeCloseTo(-(1.1 + 0.75), 9);
    const line = guideLine(b);
    s.update('main', a.id, guide(slope, 1, 2));
    expect(guideLine(s.list('main')[1]!)).toEqual(line);
    // no distance: the guide itself, not a second one on top of it
    expect(s.add('main', { ...guideBase(b), side: 1, from: 'centre', offset: 0 }).id).toBe(b.id);
  });
});

describe('furniture, openings and whole walls on guides (#376)', () => {
  const item = (at: P, size: P = [1, 0.6], rot = 0): SnapItem => ({ id: 'me', at, size, rot });
  /** As the Select tool does it: the snap without guides, then the guides. */
  const drop = (it: SnapItem, guides: Guide[], walls: WallLine[] = [], o: { tolerance?: number; axis?: 'x' | 'y' } = {}) => {
    const tolerance = o.tolerance ?? 0.1, base = snapFootprint(it, buildSnapContext({ walls, grid: 0.05 }), { tolerance });
    return { base, g: footprintToGuides(it, base, guides, { tolerance, axis: o.axis }) };
  };
  const level = guide(south, 1, 2, 'guide-1', 'centre'), upright = guide(west, -1, 3, 'guide-2', 'centre');     // y = 2, x = 3

  test('a side or the middle goes on the guide, whichever is nearest; the rest keeps to the grid', () => {
    const side = drop(item([1.02, 1.66]), [level]).g!;                       // its far side at 1.96
    near(side.at, [1, 1.7]);
    expect(side.guides.map((x) => x.id)).toEqual(['guide-1']);
    near(drop(item([1.02, 2.04]), [level]).g!.at, [1, 2]);                   // its middle
    expect(drop(item([1.02, 1.55]), [level]).g).toBeNull();                  // out of reach: as without guides
  });

  test('two guides: the corner on their crossing', () => {
    const r = drop(item([2.46, 1.66]), [level, upright]).g!;
    near(r.at, [2.5, 1.7]);
    expect(r.guides.map((x) => x.id).sort()).toEqual(['guide-1', 'guide-2']);
  });

  test('a nearer wall keeps the item; a guide across it is met as well', () => {
    const w = wall('n', [0, 2.15], [6, 2.15]);                                // face at y = 2.05, 5 cm past the guide
    const wins = drop(item([1, 1.74]), [level], [w]);                         // side at 2.04: wall 1 cm, guide 4 cm
    expect(wins.g).toBeNull();
    near(wins.base.at, [1, 1.75]);
    near(drop(item([1, 1.71]), [level], [w]).g!.at, [1, 1.7]);                // side at 2.01: the guide is nearer
    const both = drop(item([2.46, 1.74]), [level, upright], [w]).g!;
    near(both.at, [2.5, 1.75]);
    expect(both.guides.map((x) => x.id)).toEqual(['guide-2']);
    expect(both.y).toBeDefined();
    expect(both.x).toBeUndefined();
  });

  test('a guide on a wall face changes nothing: the wall has it', () => {
    expect(drop(item([2, 0.42]), [guide(south, 1, 0)], [south]).g).toBeNull();
  });

  test('a guide at an angle: exactly on it, and flush with a wall on the way', () => {
    const g = guide(slope, -1, 1, 'guide-1', 'centre'), it = item([2.9, 2.1], [0.4, 0.4]);
    const free = drop(it, [g], [], { tolerance: 0.3 }).g!;
    expect(toLine(free.guides[0]!.at, guideLine(g)).d).toBeCloseTo(0, 9);
    const flush = item([1.6, 0.31], [0.4, 0.4]), r = drop(flush, [g], [south], { tolerance: 0.2 }).g!;
    expect(r.at[1]).toBeCloseTo(0.3, 9);
    expect(toLine(r.guides[0]!.at, guideLine(g)).d).toBeCloseTo(0, 9);
    expect(r.y).toBeDefined();
  });

  test('kept to an axis it slides along it to the guide, and never off it', () => {
    const g = guide(slope, -1, 1, 'guide-1', 'centre'), it = item([2.55, 1.5], [0.4, 0.4]);
    const base = { at: [2.55, 1.5] as P }, r = footprintToGuides(it, base, [g], { tolerance: 0.4, axis: 'x' })!;
    expect(r.at[1]).toBe(1.5);
    expect(toLine(r.guides[0]!.at, guideLine(g)).d).toBeCloseTo(0, 9);
    expect(footprintToGuides(item([1, 1.66]), { at: [1, 1.66] }, [level], { tolerance: 0.1, axis: 'x' })).toBeNull();
  });

  test('a turned item: its nearest corner', () => {
    const r = drop(item([1, 2.45], [0.6, 0.6], 45), [level]).g!;              // its corner at 2.45 - 0.424
    expect(r.at[1]).toBeCloseTo(2 + 0.3 * Math.SQRT2, 6);
  });

  test('a whole wall: its centre line or a face, the nearest; not a guide across it', () => {
    const n: P = [0, 1], to = (k: number, g = [level]) => wallOnGuide(south, n, k, g, 0.08);
    expect(to(1.97)).toMatchObject({ k: 2, id: 'guide-1' });
    expect(to(1.88)!.k).toBeCloseTo(1.9, 9);
    expect(to(2.12)!.k).toBeCloseTo(2.1, 9);
    expect(to(1.8)).toBeNull();
    expect(to(2, [upright])).toBeNull();
    // at an angle
    const g = guide(slope, 1, 1, 'guide-1', 'centre');
    expect(wallOnGuide(slope, [-0.8, 0.6], 0.96, [g], 0.08)!.k).toBeCloseTo(1, 9);
  });

  test('where a guide crosses a wall, for its doors and windows', () => {
    expect(alongWall(upright, south)).toBeCloseTo(3, 9);
    expect(alongWall(guide(slope, -1, 1, 'guide-1', 'centre'), south)).toBeCloseTo(1.25, 9);
    expect(alongWall(level, south)).toBeNull();
  });
});

describe('snapping to guides', () => {
  test('the reach is the same number of screen pixels at every zoom', () => {
    const g = [guide(south, 1, 1, 'guide-1', 'centre')], px = 12;
    for (const mpp of [0.0005, 0.004, 0.02, 0.2]) {
      const at = (pixels: number) => guideCandidates([3, 1 + pixels * mpp], g, { tolerance: px * mpp });
      expect(at(11.5).map((c) => c.kind)).toEqual(['guide']);
      expect(at(12.5)).toEqual([]);
      expect(guideAt([3, 1 + 7 * mpp], g, 8 * mpp)?.id).toBe('guide-1');
      expect(guideAt([3, 1 + 9 * mpp], g, 8 * mpp)).toBeNull();
    }
  });

  test('two guides: their crossing wins over either guide', () => {
    const g = [guide(south, 1, 1, 'guide-1', 'centre'), guide(west, -1, 2, 'guide-2', 'centre')];
    const c = bestSnap([2.06, 1.05], buildSnapContext({ grid: 0.05 }), { tolerance: 0.1, extra: guideCandidates([2.06, 1.05], g, { tolerance: 0.1 }) })!;
    expect(c.kind).toBe('guide-intersection');
    near(c.point, [2, 1]);
    expect(guidesOf(c)).toEqual(['guide-1', 'guide-2']);
    expect(snapName(c)).toBe('guide × guide');
  });

  test('a guide off an angled wall crosses another wall at its faces and centre line, within the wall only', () => {
    const g = guide(slope, -1, 1, 'guide-1', 'centre');     // meets y = 0 at x = 1.25
    const find = (p: P, toCentre = false) => guideCandidates(p, [g], { tolerance: 0.05, walls: [south], toCentre }).find((c) => c.kind === 'guide-intersection');
    near(find([1.25, 0])!.point, [1.25, 0]);
    expect(find([1.25, 0])!.detail).toBe('line');
    near(find([1.33, 0.1])!.point, [1.325, 0.1]);
    expect(find([1.33, 0.1])!.detail).toBe('left');
    near(find([1.33, 0.1], true)!.point, [1.25, 0]);         // the wall tool: on to the centre line, still on the guide
    expect(guideCandidates([1.25, 0], [g], { tolerance: 0.05, walls: [wall('short', [3, 0], [6, 0])] }).map((c) => c.kind)).toEqual(['guide']);
    expect(guideCandidates([1.25, 0], [g], { tolerance: 0.05, walls: [south], exclude: ['s'] }).map((c) => c.kind)).toEqual(['guide']);
  });

  test('guides parallel to each other or to a wall give no crossing, only the nearest line', () => {
    const g = [guide(south, 1, 1, 'guide-1', 'centre'), guide(south, 1, 1.05, 'guide-2', 'centre')];
    const all = guideCandidates([3, 1.04], g, { tolerance: 0.1, walls: [wall('p', [0, 1], [6, 1])] });
    expect(all.map((c) => c.kind)).toEqual(['guide', 'guide']);
    expect(bestSnap([3, 1.04], buildSnapContext({}), { tolerance: 0.1, extra: all })!.target).toBe('guide-2');
  });

  test('a guide and a wall line compete by distance; a wall end wins over both', () => {
    const ctx = buildSnapContext({ walls: [south] }), g = [guide(south, 1, 0.1, 'guide-1')];      // y = 0.2, face y = 0.1
    const best = (p: P) => bestSnap(p, ctx, { tolerance: 0.15, extra: guideCandidates(p, g, { tolerance: 0.15 }) })!.kind;
    expect(best([2, 0.19])).toBe('guide');
    expect(best([2, 0.11])).toBe('on-wall-face');
    expect(best([0.02, 0.05])).toBe('endpoint');
  });

  test('along a level guide the point keeps to the grid; along an angled one it stays on the line', () => {
    near(guideCandidates([2.512, 1.03], [guide(south, 1, 0.987, 'guide-1', 'centre')], { tolerance: 0.1, grid: 0.05 })[0].point, [2.5, 0.987]);
    const g = guide(slope, 1, 1), c = guideCandidates([0.01, 1.8], [g], { tolerance: 0.5, grid: 0.05 })[0];
    expect(toLine(c.point, guideLine(g)).d).toBeCloseTo(0, 9);
  });

  test('a wall drawn square from an angled wall stops exactly on a guide', () => {
    const g = guide(slope, -1, 2, 'guide-1', 'centre'), anchor: P = [1.5, 2];
    const c = guideCandidates([3.12, 0.83], [g], { tolerance: 0.1, walls: [slope], anchor }).find((x) => x.detail === 'square')!;
    near(c.point, [3.1, 0.8]);
    expect(dist(anchor, c.point)).toBeCloseTo(2, 9);
  });

  test('a nearly level segment ends level on the guide', () => {
    near(axisOnGuide([1, 1], [4, 1.1], guide(west, -1, 4, '', 'centre'))!, [4, 1]);
    near(axisOnGuide([0, 3], [2.95, 3.1], guide(slope, -1, 0.5, '', 'centre'))!, [0.5 / 0.8 + 3 * 0.75, 3]);
    expect(axisOnGuide([1, 1], [4, 2.5], guide(west, -1, 4))).toBeNull();        // not nearly level
    expect(axisOnGuide([0, 1], [4, 1.1], guide(south, 1, 1))).toBeNull();        // the guide runs that way itself
  });

  test('hysteresis: the guide snapped to holds a little past its reach', () => {
    const g = [guide(south, 1, 1, 'guide-1', 'centre')], p: P = [3, 1.11];
    expect(guideCandidates(p, g, { tolerance: 0.1 })).toEqual([]);
    expect(guideCandidates(p, g, { tolerance: 0.1, previous: { target: 'guide-1', kind: 'guide' } })).toHaveLength(1);
  });
});

describe('the guides of a session', () => {
  test('add, change, remove and clear, floor by floor; a guide is not doubled', () => {
    const s = new GuideSet(), a = s.add('main', guide(south, 1, 1));
    expect(s.add('main', guide(south, 1, 1.1, '', 'centre')).id).toBe(a.id);   // the same line, measured from the centre
    const b = s.add('main', guide(west, -1, 1)), up = s.add('upper', guide(south, 1, 1));
    expect(new Set([a.id, b.id, up.id]).size).toBe(3);
    s.update('main', b.id, guide(west, -1, 2));
    expect(s.list('main').map((g) => g.offset)).toEqual([1, 2]);
    s.remove('main', a.id);
    expect(s.list('main').map((g) => g.id)).toEqual([b.id]);
    expect(s.count).toBe(2);
    s.clear();
    expect([s.count, s.list('main').length, s.list('upper').length]).toEqual([0, 0, 0]);
  });

  test('making, moving and clearing guides leaves the YAML byte-identical', () => {
    const text = readFileSync('test/fixtures/editor/house.yaml', 'utf8'), doc = HouseDocument.parse(text);
    let drawn = 0;
    const vp = { floor: 0, mode: 'plan', site: false, floorZ: () => 0, metresPerPixel: () => 0.01 };
    const ed = { doc, vp, get raw() { return doc.raw(); }, overlay: { set: (_: string, o: any) => { drawn = o?.children.length ?? 0; } } };
    const layer = new GuideLayer(ed as any);
    for (const w of floorWalls(ed.raw, 0)) layer.guides.add(floorId(ed.raw, 0), pull([3, 2], w, 'face', 0.05));
    layer.draw();
    expect(drawn).toBe(layer.shown().length);
    expect(drawn).toBeGreaterThan(1);
    layer.guides.update(layer.floor, layer.shown()[0].id, { ...layer.shown()[0], offset: 0.7 });
    vp.mode = 'floor';
    expect(layer.shown()).toEqual([]);          // out of sight in 3D, so nothing snaps to them there
    vp.mode = 'plan';
    // hidden: kept, but neither drawn nor there to snap to (#376)
    const n = layer.shown().length;
    layer.hide(true);
    expect([layer.shown().length, drawn, layer.guides.count]).toEqual([0, 0, n]);
    layer.hide(false);
    expect([layer.shown().length, drawn]).toEqual([n, n]);
    layer.clear();
    expect(drawn).toBe(0);
    expect(doc.toString()).toBe(text);
  });
});

test('every snap tag is a plain word with a Swedish one', () => {
  const at = { target: 'w', distance: 0, point: [0, 0] as [number, number] };
  const names = [...SNAP_KIND_ORDER.filter((k) => k !== 'guide-intersection').map((kind) => snapName({ ...at, kind })),
    ...['guide', 'square', 'axis', undefined].map((detail) => snapName({ ...at, kind: 'guide-intersection', detail }))];
  for (const n of names) expect(n).not.toMatch(/on-wall|endpoint|midpoint|perpendicular|extension|\|/);
  expect(snapName({ ...at, kind: 'on-wall-face' })).toBe('wall face');
  for (const k of ['end', 'crossing', 'middle', 'centre', 'square to it', 'wall line', 'wall face', 'in line with', 'grid', 'guide', 'axis']) expect(sv[`${k}|snap`]).toBeTruthy();
});
