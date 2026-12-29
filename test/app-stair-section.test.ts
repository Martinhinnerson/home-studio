// #733: the Stairs section's figures and the stair.set fields its controls send.
import { afterEach, describe, expect, test } from 'bun:test';
import { setDisplayUnits } from '../src/core/display-units.ts';
import type { Stair } from '../src/core/spec.ts';
import { stairChecks, stairLayout, stairProblems } from '../src/geom/stair-layout.ts';
import { flightCounts, flightFields, kindFields, railingFields, treadText, turnFields, upFields, widthFields, widthLimit } from '../src/app/stair-section.ts';
import { underCommands, underOf } from '../src/app/stair-under.ts';
import { problemText, stepSize } from '../src/app/stair-words.ts';

const stair = (s: object = {}) => ({ rect: [1, 1, 2, 5], up: 'n', rise: 2.7, src: 'g.stairs[0]', ...s }) as Stair;
const layout = (s: Stair) => stairLayout(s, 2.5);
afterEach(() => setDisplayUnits('m'));

describe('the figures', () => {
  test('steps, rise and tread depth are the layout\'s', () => {
    const L = layout(stair({ steps: 15 }));
    expect([L.steps, stepSize(L.riser), treadText(L)]).toEqual([15, '18 cm', '26.7 cm']);
  });
  test('flights with different treads show each; a landing is the first flight\'s last step', () => {
    const L = layout(stair({ rect: [0, 0, 3, 3.2], shape: 'l', turn: 'right', width: 1, steps: 15 }));
    expect(flightCounts(L).reduce((a, c) => a + c, 0)).toBe(15);
    expect(treadText(L)).toContain(', ');
    expect(flightCounts(layout(stair({ landing: 1, flights: [6, 7] })))).toEqual([6, 7]);
  });
  test('feet and inches', () => {
    setDisplayUnits('ft-in');
    const L = layout(stair({ steps: 15 }));
    expect(stepSize(L.riser)).toMatch(/″|"/);
    expect(treadText(L)).not.toContain('cm');
    for (const p of stairProblems(stair({ rect: [0, 0, 1, 2], steps: 10 }), 2.5)) expect(problemText(p)).not.toContain('cm');
  });
  test('each warning has words, as many as the command line gives', () => {
    const cases = [stair({ rect: [0, 0, 1, 2], steps: 10 }), stair({ rect: [0, 0, 1, 9], steps: 30 }), stair({ steps: 15, rise: 1.36 }),
      stair({ rect: [0, 0, 3, 3.2], shape: 'l', turn: 'right', width: 1, steps: 15 }), stair({ landing: 1, flights: [1, 14] })];
    for (const s of cases) {
      const found = stairProblems(s, 2.5, { id: 'upper', gap: 2.7 });
      expect(found.length).toBe(stairChecks(s, 2.5, { id: 'upper', gap: 2.7 }).length);
      for (const p of found) expect(problemText(p)).not.toMatch(/\{|undefined|NaN/);
    }
    expect(problemText(stairProblems(stair({ rect: [0, 0, 1, 2], steps: 10 }), 2.5)[0])).toStartWith('Steep:');
  });
});

describe('the fields of one stair.set', () => {
  test('kind: the foot, width and direction stay', () => {
    const s = stair(), L = layout(s);
    expect(kindFields(s, L, 'straight')).toEqual({});
    expect(kindFields(s, L, 'landing')).toEqual({ landing: 1 });
    expect(kindFields(s, L, 'u')).toEqual({ rect: [1, 1, 3, 5], shape: 'u', turn: 'right', width: 1, landing: 1 });
    expect(kindFields(s, L, 'l')).toEqual({ rect: [1, 1, 4, 5], shape: 'l', turn: 'right', width: 1 });
    const u = stair({ rect: [1, 1, 3, 5], shape: 'u', turn: 'right', width: 1, landing: 1, flights: [8, 7] });
    expect(kindFields(u, layout(u), 'straight')).toEqual({ rect: [1, 1, 2, 5], shape: 'straight', turn: null, width: null, landing: null, flights: null, steps: 15 });
  });
  test('turn keeps the first flight; direction turns about the middle', () => {
    const u = stair({ rect: [1, 1, 3, 5], shape: 'u', turn: 'right', width: 1 });
    expect(turnFields(u, 'left')).toEqual({ turn: 'left', rect: [0, 1, 2, 5] });
    expect(turnFields(stair(), 'left')).toEqual({});
    expect(upFields(stair(), 's')).toEqual({ up: 's' });
    expect(upFields(stair(), 'e')).toEqual({ up: 'e', rect: [-0.5, 2.5, 3.5, 3.5] });
    expect(upFields(stair(), 'n')).toEqual({});
  });
  test('width and its limit', () => {
    expect(widthFields(stair(), 1.2)).toEqual({ rect: [0.9, 1, 2.1, 5] });
    expect(widthFields(stair({ up: 'e', rect: [1, 1, 5, 2] }), 1.2)).toEqual({ rect: [1, 0.9, 5, 2.1] });
    const u = stair({ rect: [1, 1, 3, 5], shape: 'u', turn: 'right', width: 0.9 });
    expect(widthFields(u, 1)).toEqual({ width: 1 });
    expect([widthLimit(u), widthLimit(stair())]).toEqual([1, undefined]);
  });
  test('steps per flight', () => {
    const s = stair(), two = stair({ landing: 1, flights: [6, 7] });
    expect(flightFields(s, layout(s), [15])).toEqual({ flights: [15] });
    expect(flightFields(s, layout(s), undefined)).toEqual({});
    expect(flightFields(two, layout(two), undefined)).toEqual({ flights: null, steps: 13 });
    expect(flightFields(two, layout(two), [6, 7])).toEqual({});
    for (const bad of [[13], null]) expect(typeof flightFields(two, layout(two), bad)).toBe('string');
    expect(typeof flightFields(s, layout(s), [1])).toBe('string');
  });
  test('railing keeps a railing component', () => {
    expect(railingFields(undefined, 'left')).toEqual({ railing: 'left' });
    expect(railingFields({ component: 'steel', side: 'left' }, 'both')).toEqual({ railing: { component: 'steel', side: 'both' } });
    expect(railingFields('both', 'none')).toEqual({ railing: null });
  });
});

describe('wedge steps and spirals (#875, #876)', () => {
  const spiral = (s: object = {}) => stair({ rect: [1, 1, 3, 3], shape: 'spiral', turn: 'left', steps: 15, ...s });
  test('kind: to and from wedge steps and a spiral', () => {
    const s = stair({ steps: 15 }), l = stair({ rect: [1, 1, 4, 5], shape: 'l', turn: 'right', width: 1, flights: [8, 7] });
    expect(kindFields(s, layout(s), 'uw')).toEqual({ rect: [1, 1, 3, 5], shape: 'u', turn: 'right', width: 1, winders: 6 });
    expect(kindFields(l, layout(l), 'lw')).toEqual({ winders: 3, flights: null, steps: 15 });
    expect(kindFields(s, layout(s), 'spiral')).toEqual({ rect: [0.45, 1.95, 2.55, 4.05], shape: 'spiral', turn: 'right' });
    expect(kindFields(spiral({ degrees: 300 }), layout(spiral()), 'straight')).toEqual({ rect: [1.525, 0.05, 2.475, 3.95], shape: 'straight', turn: null, degrees: null });
  });
  test('turn, direction and diameter of a spiral keep its middle', () => {
    expect(turnFields(spiral(), 'right')).toEqual({ turn: 'right' });
    expect(upFields(spiral(), 'e')).toEqual({ up: 'e' });
    expect(widthFields(spiral(), 1.8)).toEqual({ rect: [1.1, 1.1, 2.9, 2.9] });
  });
  test('its steps, and the straight steps beside wedges', () => {
    const l = stair({ rect: [0, 0, 2.4, 3], shape: 'l', turn: 'right', width: 0.8, winders: 3 });
    expect(flightCounts(layout(l)).reduce((a, c) => a + c, 0)).toBe(12);
    expect(flightFields(l, layout(l), [0, 12])).toEqual({ flights: [0, 12] });
    expect(flightCounts(layout(spiral()))).toEqual([15]);
    expect(flightFields(spiral(), layout(spiral()), [16])).toEqual({ steps: 16 });
    expect(flightFields(spiral(), layout(spiral()), undefined)).toEqual({ steps: null });
    expect(treadText(layout(spiral()))).toBe('22 cm');
  });
  test('every warning has words', () => {
    for (const s of [spiral({ rect: [0, 0, 1.4, 1.4] }), spiral({ degrees: 900 }), stair({ rect: [0, 0, 1.8, 2], shape: 'u', turn: 'left', width: 0.9, winders: 6 }), stair({ rect: [0, 0, 1.4, 1.6], shape: 'l', turn: 'left', width: 0.7, winders: 6 })]) {
      const found = stairProblems(s, 2.5);
      expect(found.length).toBeGreaterThan(0);
      for (const p of found) expect(problemText(p)).not.toMatch(/\{|undefined|NaN/);
    }
  });
});

test('under the steps (#893): only the stairs that change are written', () => {
  expect([undefined, 0.35, 'solid' as const].map(underOf)).toEqual(['open', 'closed', 'solid']);
  const all = [{ src: 'a', now: 'open' as const }, { src: 'b', now: 'closed' as const }];
  expect(underCommands(all, 'closed')).toEqual([{ op: 'stair.set', stair: 'a', under: 0.2 }] as any);
  expect(underCommands(all, 'open')).toEqual([{ op: 'stair.set', stair: 'b', under: null }] as any);
});
