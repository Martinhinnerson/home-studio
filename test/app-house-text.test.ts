// #564: text from a house file never becomes markup in the editor's drawings. Each text and number of a small house is
// replaced in turn by one that closes an attribute and opens an element; whatever the reader accepts is drawn, and an
// HTML parser must find neither the attribute nor the element. The dialogs are in test/browser/house-materials.ts.
import { expect, test } from 'bun:test';
import { electricalMarkup } from '../src/app/electrical-view.ts';
import { planDrawing, planSvg } from '../src/app/plan.ts';
import { roofOutlinesSvg, roofPlanSvg } from '../src/app/plan-roof.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { referenceSvg, underlaySvg } from '../src/app/underlay.ts';
import { normalize } from '../src/core/normalize.ts';
import type { House } from '../src/core/spec.ts';
import { drawingSvg } from '../src/export/drawing.ts';

const HOSTILE = 'x" data-hostile="1"><hostile></hostile>';
const HOUSE = {
  house: 'Mini',
  materials: { stone: { color: '#aabbcc', name: 'Stone' }, wood: { color: '#aa8866' } },
  circuits: [{ id: 'c1', name: 'C1', switches: {} }],
  site: {
    plot: [-10, -10, 20, 20], ground: 'stone',
    outdoor: [{ type: 'tree', id: 't1', name: 'Tree', at: [-3, -3] }, { type: 'box', id: 'b1', name: 'Box', at: [-6, -6], size: [1, 1, 1], material: 'wood' }],
    terrain: { points: [{ id: 'p1', at: [-5, -5], h: 0.2 }], lines: [{ id: 'l1', points: [[-8, -8], [-7, -8], [-7, -7]], h: 0.1, closed: true, flat: true }] },
    features: [
      { id: 'f1', type: 'paving', material: 'stone', points: [[-4, -4], [-1, -4], [-1, -1], [-4, -1]] },
      { id: 'f2', type: 'path', material: 'stone', width: 1, points: [[-9, 0], [-5, 0]] },
      { id: 'f3', type: 'fence', material: 'wood', points: [[-9, 5], [-5, 5]] },
    ],
  },
  floors: [{
    id: 'main', name: 'Main', z: 0, height: 2.5,
    underlay: { image: 'references/a.png', width: 5, at: [0, 0], rot: 0, opacity: 0.5, crop: [0.1, 0, 0, 0] },
    walls: [
      { id: 'w1', from: [0, 0], to: [6, 0], openings: [{ type: 'door', id: 'd1', name: 'Door', offset: 1, width: 0.9 }] },
      { id: 'w2', from: [6, 0], to: [6, 4] }, { from: [6, 4], to: [0, 4] }, { from: [0, 4], to: [0, 0] },
    ],
    voids: [{ id: 'v1', name: 'V', rect: [3, 1, 4, 2] }],
    rooms: [{ key: 'studio', name: 'Studio', rects: [[0, 0, 6, 4]], floor: 'wood_floor' }],
    furniture: [{ id: 'cabinet', type: 'box', name: 'Cabinet', at: [3, 3], size: [1, 0.6, 0.8] }],
    lamps: [{ id: 'lamp', name: 'Lamp', at: [1, 1], entity: 'light.a' }],
    power: [{ label: 'Power', at: [2, 2], entity: 'sensor.a' }],
  }],
};

const picture = { url: 'blob:x', aspect: 1 };
const drawings = (h: House): Record<string, string> => {
  const f = h.floors[0]!, u = f.underlay!;
  return {
    plan: planDrawing(f, true), picture: planSvg(f), roof: roofPlanSvg(h, f), outlines: roofOutlinesSvg(h), electrical: electricalMarkup(h, f),
    site: sitePlanSvg(h), names: sitePlanSvg(h, { ids: true }), missing: underlaySvg(u, 'missing'), underlay: underlaySvg(u, picture, true), reference: referenceSvg(f, u, picture, true),
    sheet: drawingSvg(h, { floor: f.id, bare: true, scale: 50, layers: ['rooms', 'walls', 'furniture', 'labels', 'areas'] }).svg,
  };
};
const injected = (markup: string): boolean => {
  let hit = false;
  new HTMLRewriter().on('hostile, [data-hostile]', { element() { hit = true; } }).transform(markup);
  return hit;
};
type Key = string | number;
const leaves = (v: unknown, at: Key[] = []): Key[][] => v && typeof v === 'object'
  ? Object.entries(v).flatMap(([k, x]) => leaves(x, [...at, Array.isArray(v) ? Number(k) : k])) : [at];

test('text from a house file is never markup in the drawings', () => {
  expect(injected(`<svg><path data-uid="${HOSTILE}"/></svg>`)).toBe(true);        // the check itself
  drawings(normalize(structuredClone(HOUSE)));                                    // the house as it is can be drawn
  const drawn: string[] = [], bad: string[] = [];
  for (const path of leaves(HOUSE)) {
    const raw = structuredClone(HOUSE) as any, last = path.at(-1)!;
    path.slice(0, -1).reduce((o, k) => o[k], raw)[last] = HOSTILE;
    let shown: Record<string, string>;
    try { shown = drawings(normalize(raw)); } catch { continue; }                 // refused: nothing is drawn
    drawn.push(path.join('.'));
    for (const [name, markup] of Object.entries(shown)) if (injected(markup)) bad.push(`${name}: ${path.join('.')}`);
  }
  expect(bad).toEqual([]);
  for (const p of ['materials.stone.color', 'site.features.0.id', 'site.terrain.points.0.id', 'floors.0.id', 'floors.0.rooms.0.name', 'floors.0.power.0.label']) expect(drawn).toContain(p);
});
