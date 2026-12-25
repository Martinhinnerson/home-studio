// The map on the ground (#406): what `map.opacity` does (#637). Drawn with tiles: bun test/browser/map.ts.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { groundMap } from '../src/viewer/ground-map.ts';

const g = globalThis as any, had = { document: g.document, Image: g.Image };
let images = 0;
beforeAll(() => {
  g.document = { createElement: () => ({ style: {}, getContext: () => ({ fillRect() {}, drawImage() {} }) }) };
  g.Image = class { constructor() { images++; } };
});
afterAll(() => { g.document = had.document; g.Image = had.Image; });

/** The map made with this opacity: its strongest alpha (null: no map), and what it put on the page. */
function draw(opacity?: unknown) {
  const added: unknown[] = [], labels: unknown[] = [], before = images;
  const map = groundMap({ lat: 59.3, lon: 18, north: 0, anchor: [0, 0] },
    { tiles: 'https://tiles.example.org/{z}/{x}/{y}.png', ...(opacity !== undefined && { opacity }) },
    { site: { plot: { x0: -5, x1: 5, z0: -5, z1: 5 }, ground: () => 0 }, low: true, renderer: null,
      labels: { appendChild: (el: unknown) => labels.push(el) }, add: (m: unknown) => added.push(m), gone: () => false, redraw() {} });
  const col = map?.mesh.geometry.getAttribute('color');
  const alpha = col ? Math.max(...Array.from({ length: col.count }, (_, i) => col.getW(i))) : null;
  return { alpha, added: added.length, labels: labels.length, fetched: images - before };
}

describe('map opacity', () => {
  test('0 hides the map: nothing is added, credited or fetched', () => {
    for (const zero of [0, '0', '0.0']) expect(draw(zero)).toEqual({ alpha: null, added: 0, labels: 0, fetched: 0 });
  });
  test('absent means 1, a number is used as it is', () => {
    expect(draw().alpha).toBe(1);
    expect(draw(0.5).alpha).toBe(0.5);
    expect(draw('0.25').alpha).toBe(0.25);
    expect(draw().fetched).toBeGreaterThan(0);
  });
  test('what is not a number still means 1', () => {
    for (const bad of [null, '', ' ', false, [], {}, 'none', NaN]) expect(draw(bad).alpha).toBe(1);
  });
});
