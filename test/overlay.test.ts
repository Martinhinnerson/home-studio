// Adjacent-floor overlay (B2, #226): reference segments, read-only, drawing option, stairwell alignment.
import { describe, expect, test } from 'bun:test';
import { parse } from 'yaml';
import { normalize } from '../src/core/index.ts';
import { overlayGeometry, parseOverlay, stairwellProblems } from '../src/core/overlay.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import { healthReport } from '../src/core/health.ts';

const walls = (w: number, d: number) => `      - {from: [0, 0], to: [${w}, 0], outer: true}
      - {from: [${w}, 0], to: [${w}, ${d}], outer: true}
      - {from: [${w}, ${d}], to: [0, ${d}], outer: true}
      - {from: [0, ${d}], to: [0, 0], outer: true}`;
const make = (upperRooms: string) => `house: Test
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
${walls(8, 6)}
    rooms:
      - {key: hall, rects: [[0, 0, 8, 6]]}
    stairs:
      - {rect: [1, 1, 2, 5], up: n, steps: 15}
  - id: upper
    z: 2.7
    height: 2.4
    walls:
${walls(8, 6)}
      - {from: [4, 0], to: [4, 6], ops: []}
    rooms:
${upperRooms}
`;
const house = (rooms: string) => normalize(parse(make(rooms)));
const COVERED = '      - {key: landing, rects: [[0, 0, 8, 6]]}';
const well = (h: ReturnType<typeof house>) => h.floors[1].wells![0].rects[0];
/** Upper rooms with a rectangular hole [hx0, hy0, hx1, hy1]. */
const holed = (h: [number, number, number, number]) => [
  `[0, 0, ${h[0]}, 6]`, `[${h[2]}, 0, 8, 6]`, `[${h[0]}, 0, ${h[2]}, ${h[1]}]`, `[${h[0]}, ${h[3]}, ${h[2]}, 6]`,
].map((r, i) => `      - {key: r${i}, rects: [${r}]}`).join('\n');

describe('overlayGeometry', () => {
  const h = house(COVERED);
  test('the upper floor seen from the ground floor: walls, stair outline, snap targets', () => {
    const g = overlayGeometry(h, 'ground', 'above')!;
    expect(g.floor).toBe('upper');
    expect(g.label).toBe('Reference: upper floor');
    expect(g.segments.filter((s) => s.kind === 'wall').length).toBe(5);
    expect(g.snapTargets.corners.length).toBeGreaterThan(8);
    expect(g.snapTargets.faces.length).toBe(10);
    // the stairwell of the stair below is the opening in the upper floor
    expect(g.snapTargets.stairwell.length).toBe(4);
  });
  test('below shows the ground floor stair outline; the top floor has nothing above', () => {
    const g = overlayGeometry(h, 'upper', 'below')!;
    expect(g.floor).toBe('ground');
    expect(g.segments.filter((s) => s.kind === 'stair').length).toBe(4);
    expect(overlayGeometry(h, 'upper', 'above')).toBeNull();
    expect(overlayGeometry(h, 'ground', 'ground')).toBeNull();
    expect(overlayGeometry(h, 'ground', 'upper')!.floor).toBe('upper');
  });
  test('read-only: frozen all the way down', () => {
    const g = overlayGeometry(h, 'ground', 'above')!;
    expect(Object.isFrozen(g) && Object.isFrozen(g.segments) && Object.isFrozen(g.segments[0]) && Object.isFrozen(g.segments[0].a)).toBe(true);
    expect(() => { 'use strict'; (g.segments[0].a as number[])[0] = 99; }).toThrow();
    expect(() => { 'use strict'; (g.segments as unknown[]).push(1); }).toThrow();
    // and the house itself is untouched by asking
    expect(h.floors[1].walls.length).toBe(5);
  });
  test('parseOverlay', () => {
    expect(parseOverlay('above:0.3,below')).toEqual([{ floor: 'above', opacity: 0.3 }, { floor: 'below', opacity: 0.3 }]);
    expect(() => parseOverlay('above:2')).toThrow();
  });
});

describe('overlay in the drawing', () => {
  const h = house(COVERED);
  const svg = (o: Parameters<typeof drawingSvg>[1]) => drawingSvg(h, { floor: 'ground', ...o }).svg;
  test('a faint dashed group with its own opacity, labelled in the legend, outside the room fill', () => {
    const s = svg({ overlay: [{ floor: 'above', opacity: 0.3 }] });
    expect(s).toContain('data-layer="overlay" data-overlay-floor="upper" data-overlay-opacity="0.3" opacity="0.3"');
    expect(s).toContain('stroke-dasharray');
    expect(s).toContain('Reference: upper floor');
    expect(s).toContain('data-overlay-wall=');
    expect(drawingSvg(h, { floor: 'upper', overlay: [{ floor: 'below', opacity: .3 }] }).svg).toContain('data-overlay-stair=');
    const g = /<g data-layer="overlay"[^>]*>(.*?)<\/g><\/g>/s.exec(s)![1];
    expect(g).not.toContain('fill="#');
    const rooms = /<g data-layer="rooms">(.*?)<\/g>/s.exec(s)![1];
    expect(rooms).not.toContain('overlay');
  });
  test('independent opacity per level; none without the option; bare views have no legend', () => {
    const s = drawingSvg(h, { floor: 'upper', overlay: [{ floor: 'below', opacity: 0.6 }] }).svg;
    expect(s).toContain('data-overlay-opacity="0.6"');
    expect(s).toContain('Reference: lower floor');
    expect(svg({})).not.toContain('data-overlay');
    const b = svg({ overlay: [{ floor: 'above', opacity: 0.3 }], bare: true, scale: 100 });
    expect(b).toContain('data-layer="overlay"');
    expect(b).not.toContain('Reference:');
  });
  test('an unknown floor is an error; above on the top floor is skipped', () => {
    expect(() => svg({ overlay: [{ floor: 'cellar', opacity: .3 }] })).toThrow(/no floor 'cellar'/);
    expect(drawingSvg(h, { floor: 'upper', overlay: [{ floor: 'above', opacity: .3 }] }).svg).not.toContain('data-overlay');
  });
});

describe('stair into a closed floor', () => {
  test('well: false under covering rooms is the error; with the opening it is fine', () => {
    const closed = normalize(parse(make(COVERED).replace('up: n, steps: 15}', 'up: n, steps: 15, well: false}')));
    const p = stairwellProblems(closed);
    expect(p.length).toBe(1);
    expect(p[0].message).toBe("No opening in 'upper' above stair ground.stairs[0]; the stair runs into the floor");
    expect(stairwellProblems(house(COVERED))).toEqual([]);
  });
});

describe('overlay openings', () => {
  test('opening bars are in the reference group with real length', () => {
    const h2 = normalize(parse(make(COVERED).replace('{from: [4, 0], to: [4, 6], ops: []}', '{from: [4, 0], to: [4, 6], openings: [{type: door, offset: 2, width: 0.9}]}')));
    const g = overlayGeometry(h2, 'ground', 'above')!;
    const op = g.segments.filter((s) => s.kind === 'opening');
    expect(op.length).toBe(1);
    expect(Math.hypot(op[0].b[0] - op[0].a[0], op[0].b[1] - op[0].a[1])).toBeCloseTo(0.9, 2);
    expect(drawingSvg(h2, { floor: 'ground', overlay: [{ floor: 'above', opacity: .5 }] }).svg).toMatch(/data-overlay-opening="upper\.walls\[4\]:0" d="M4 2 L4 2\.9" stroke-width="0\.084"/);
  });
});

describe('stairwell alignment', () => {
  test('a stair the floor above cuts itself is aligned', () => {
    expect(stairwellProblems(house(COVERED))).toEqual([]);
  });
  test('a hole in the rooms that matches the well is aligned', () => {
    const w = well(house(COVERED));
    expect(stairwellProblems(house(holed(w as [number, number, number, number])))).toEqual([]);
  });
  test('a hole 20 cm off is warned, naming both floors, and health carries it', () => {
    const w = well(house(COVERED)), off = [w[0] + .2, w[1], w[2] + .2, w[3]] as [number, number, number, number];
    const p = stairwellProblems(house(holed(off)));
    expect(p.length).toBe(1);
    expect(p[0]).toMatchObject({ stair: 'ground.stairs[0]', floor: 'ground', upper: 'upper' });
    expect(Math.round(p[0].offset * 100)).toBe(20);
    expect(p[0].message).toContain("'ground'");
    expect(p[0].message).toContain("'upper'");
    const r = healthReport({ stairwells: p });
    expect(r.issues[0]).toMatchObject({ code: 'stairwell-misaligned', severity: 'warning' });
  });
  test('3 cm off is within the 5 cm tolerance', () => {
    const w = well(house(COVERED));
    expect(stairwellProblems(house(holed([w[0] + .03, w[1], w[2] + .03, w[3]])))).toEqual([]);
  });
});
