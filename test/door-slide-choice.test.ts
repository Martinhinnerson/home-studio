import { describe, expect, test } from 'bun:test';
import { doorAdvice, fittingFlips, wayOf, wayStyle } from '../src/core/door-slide-choice.ts';
import { resolveInlineStyle, resolveStyles } from '../src/geom/opening-styles.ts';
import { HouseDocument, normalize } from '../src/core/index.ts';
import { setOpening } from '../src/core/edit-ops.ts';

// A short inner wall between two walls that run on past it, a door filling nearly all of it (#778).
const house = (opening: string, walls = '') => `house: T
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [6.79, 1], to: [6.79, 6], thickness: 0.15}
      - {from: [8.77, 1], to: [8.77, 6], thickness: 0.15}
      - {from: [8.77, 3.65], to: [6.79, 3.65], thickness: 0.15, openings: [${opening}]}
${walls}`;
const SRC = 'main.walls[2].openings[0]';
const floor = (yaml: string) => normalize(HouseDocument.parse(yaml).raw()).floors[0]!;
const WIDE = 'type: door, offset: 0.06, width: 1.8, head: 1.94';

/** A door on a long wall from x 0 to 6, hinged at `offset`. */
const long = (opening: string) => `house: T
floors:
  - id: main
    name: Main
    z: 0
    walls:
      - {from: [0, 0], to: [6, 0], thickness: 0.15, openings: [${opening}]}
`;
const LONG = 'main.walls[0].openings[0]';

describe('which way a sliding leaf fits', () => {
  test('towards the jamb with wall beside it, by itself', () => {
    expect(fittingFlips(floor(long('{type: door, offset: 0.2, width: 0.9}')), LONG, 'sliding')).toEqual(['hinge']);
    expect(fittingFlips(floor(long('{type: door, offset: 3, width: 0.9}')), LONG, 'sliding')).toEqual([]);
    expect(fittingFlips(floor(long('{type: door, offset: 0.2, width: 0.9}')), LONG, 'pocket')).toEqual(['hinge']);
  });
  test('no way for a door filling its wall', () => {
    const f = floor(house(`{${WIDE}}`));
    expect(fittingFlips(f, SRC, 'sliding')).toBeNull();
    expect(fittingFlips(f, SRC, 'pocket')).toBeNull();
    expect(fittingFlips(f, SRC, 'bypass')).toEqual([]);
  });
});

describe('advice', () => {
  test('a wide door with no wall to park on is offered two leaves', () => {
    for (const style of ['sliding', 'pocket']) {
      const [a, ...more] = doorAdvice(floor(house(`{${WIDE}, style: ${style}}`)), SRC);
      expect(more).toEqual([]);
      expect(a!.fixes).toEqual([{ way: 'bypass' }]);
    }
  });
  test('turned the wrong way: slide the other way first', () => {
    const [a] = doorAdvice(floor(long('{type: door, offset: 0.2, width: 1.4, style: sliding}')), LONG);
    expect(a!.fixes[0]).toEqual({ flip: ['hinge'] });
    expect(a!.fixes[1]).toEqual({ way: 'bypass' });
  });
  test('a narrow door is not offered two leaves', () => {
    const [a] = doorAdvice(floor(house('{type: door, offset: 0.6, width: 0.8, style: sliding}')), SRC);
    expect(a!.fixes).toEqual([{ way: 'hinged' }]);
  });
  test('nothing to say about a bypass or a plain door', () => {
    expect(doorAdvice(floor(house(`{${WIDE}, style: bypass}`)), SRC)).toEqual([]);
    expect(doorAdvice(floor(house(`{${WIDE}}`)), SRC)).toEqual([]);
  });
});

describe('the style for a way to open', () => {
  test('the plain styles by name', () => {
    expect(wayStyle(undefined, 'sliding', {})).toBe('sliding');
    expect(wayStyle('sliding', 'bypass', {})).toBe('bypass');
    expect(wayStyle('pocket', 'double', {})).toBe('double');
    expect(wayStyle('bypass', 'hinged', {})).toBeNull();
    expect(wayOf('patio')).toBe('bypass');
  });
  test("the door's own look and colours stay", () => {
    expect(wayStyle('half-glass', 'sliding', {})).toEqual({ like: 'half-glass', slide: 'surface' });
    expect(wayStyle({ like: 'half-glass', slide: 'surface' }, 'hinged', {})).toBe('half-glass');
    expect(wayStyle({ like: 'half-glass', leaves: 2 }, 'bypass', {})).toEqual({ like: 'half-glass', slide: 'bypass' });
    const own = resolveStyles({ barn: { like: 'panel', slide: 'surface' } }).styles;
    expect(wayStyle('barn', 'hinged', own)).toEqual({ like: 'barn', slide: null });
    expect(wayStyle({ like: 'barn', slide: null }, 'sliding', own)).toEqual({ like: 'barn', slide: 'surface' });
  });
  test('every result resolves to a door that opens that way', () => {
    const own = resolveStyles({ barn: { like: 'panel', slide: 'surface' } }).styles;
    const froms = [undefined, 'half-glass', 'double', 'sliding', 'pocket', 'patio', 'bypass', 'sectional', 'barn', { like: 'full-glass', leaves: 2 }];
    for (const from of froms) for (const way of ['hinged', 'sliding', 'pocket', 'bypass', 'double'] as const) {
      const style = wayStyle(from, way, own);
      if (style === null) { expect(way).toBe('hinged'); continue; }
      const r = typeof style === 'string' ? { style: own[style] ?? resolveStyles({ x: { like: style } }).styles.x, problems: [] as string[] } : resolveInlineStyle(style, 'style', own);
      expect([from, way, r.problems]).toEqual([from, way, []]);
      const st = r.style as { slide?: string; leaves?: number };
      expect([from, way, st.slide ?? (st.leaves === 2 ? 'double' : 'hinged')]).toEqual([from, way, way === 'sliding' ? 'surface' : way]);
    }
  });
});

describe('a door tight against a crossing wall can still be changed', () => {
  const at = { fi: 0, wi: 2, j: 0 };
  const tight = (opening = `{${WIDE}, style: sliding}`, walls = '') => HouseDocument.parse(house(opening, walls));
  const read = (d: HouseDocument) => d.raw().floors[0].walls[2].openings[0];
  test('flip and rename go through, growing into the wall does not', () => {
    const doc = tight();
    expect(() => setOpening(doc, at, { flip: ['hinge'] })).not.toThrow();
    expect(() => setOpening(doc, at, {})).not.toThrow();
    expect(() => setOpening(doc, at, { width: 1.9 })).toThrow();
    expect(read(doc).width).toBe(1.8);
  });
  test('narrowing goes through while it stays within the wall it had, also when still tight', () => {
    for (const anchor of ['centre', 'start', 'end'] as const) {
      const doc = tight();
      expect(() => setOpening(doc, at, { width: 1.78, anchor })).not.toThrow();
      expect(read(doc).width).toBe(1.78);
    }
    const preset = tight();
    expect(() => setOpening(preset, at, { width: 1.6 })).not.toThrow();     // the Double door preset: centred
    expect([read(preset).offset, read(preset).width]).toEqual([0.16, 1.6]);
  });
  test('but not below the least width', () => {
    expect(() => setOpening(tight(), at, { width: 0.4 })).toThrow();
  });
  test('an edit that leaves the old stretch is checked as before', () => {
    expect(() => setOpening(tight(), at, { width: 1.7, anchor: 'start' })).not.toThrow();
    const doc = tight('{type: door, offset: 0.06, width: 1.8}');
    // anchored at the far end of a wider door the near edge moves towards the start: outside the old stretch
    expect(() => setOpening(doc, at, { width: 1.85, anchor: 'end' })).toThrow();
  });
});
