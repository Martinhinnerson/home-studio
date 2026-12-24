// Automatic plan dimensions (#229): chains, tiers, labels clear of each other, manual changes kept
// across a wall move.
import { expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { planDimensions } from '../src/core/auto-dims.ts';
import { HouseDocument } from '../src/core/document.ts';
import { setFloor } from '../src/core/ops/settings.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import type { Rect } from '../src/core/spec.ts';

const YAML = (east = 8, dims = '') => `house: Box house
floors:
  - id: main
    z: 0
    walls:
      - {id: south, from: [0, 0], to: [${east}, 0], openings: [{type: door, offset: 1, width: 0.9}, {type: window, offset: 4, width: 1.5}]}
      - {id: east, from: [${east}, 0], to: [${east}, 6], openings: [{type: window, offset: 2, width: 1.2}]}
      - {id: north, from: [${east}, 6], to: [0, 6], openings: [{type: window, offset: 1.5, width: 1.2}, {type: window, offset: 5, width: 1.2}]}
      - {id: west, from: [0, 6], to: [0, 0]}
      - {from: [4, 0], to: [4, 6], openings: [{type: door, offset: 2, width: 0.8}]}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 4, 6]]}
      - {key: bed, name: Bedroom, rects: [[4, 0, ${east}, 6]]}
${dims}`;
const floor = (east?: number, dims?: string) => loadHouse(YAML(east, dims), { lenient: true }).house.floors[0];
const chain = (pd: ReturnType<typeof planDimensions>, key: string) => pd.chains.find((c) => c.key === key);
const mm = (pts: number[]) => pts.slice(1).map((t, i) => Math.round((t - pts[i]) * 1000));

test('a rectangular house: overall, opening and room chains with stable keys', () => {
  const pd = planDimensions(floor());
  const keys = pd.chains.map((c) => c.key);
  for (const s of ['s', 'n', 'e', 'w']) expect(keys).toContain(`overall:${s}`);
  // a plain box: the segments chain would only repeat the overall length, so it goes
  expect(keys).not.toContain('ext:s');
  expect(pd.dropped['ext:s']).toBe('overall:s');
  expect(keys).toContain('open:walls.0');
  expect(keys).not.toContain('open:walls.3');                 // the west wall has no openings
  expect(keys).toContain('room:living:w');
  expect(keys).toContain('room:bed:d');
  const south = chain(pd, 'open:walls.0')!;
  expect(south.side).toBe('s');
  expect(south.tier).toBe(0);
  expect(chain(pd, 'overall:s')!.tier).toBe(1);
  expect(mm(south.pts)).toContain(900);
  expect(mm(south.pts)).toContain(1500);
  expect(mm(chain(pd, 'overall:s')!.pts)[0]).toBeGreaterThanOrEqual(8000);
  expect(pd.chained.has('main.walls[0]')).toBe(true);
});

test('chains on one side that overlap stand in different tiers', () => {
  const f = floor(8, `    dimensions:
      chains: [{key: mine, points: [[1, 0], [3, 0]], side: s}]
      adjust: {overall:s: {tier: 0}}
`);
  const pd = planDimensions(f);
  const south = pd.chains.filter((c) => c.side === 's');
  for (const a of south) for (const b of south) {
    if (a === b || a.tier !== b.tier) continue;
    expect(a.pts[a.pts.length - 1] <= b.pts[0] + 1e-6 || b.pts[b.pts.length - 1] <= a.pts[0] + 1e-6).toBe(true);
  }
  expect(chain(pd, 'overall:s')!.tier).toBe(0);
  expect(chain(pd, 'open:walls.0')!.tier).toBeGreaterThan(0);
  expect(chain(pd, 'mine')!.tier).toBeGreaterThan(chain(pd, 'open:walls.0')!.tier!);
});

const overlapping = (boxes: { what: string; box: Rect }[]) => {
  const out: string[] = [];
  const text = boxes.filter((b) => !b.what.startsWith('line '));
  for (let i = 0; i < text.length; i++) for (let j = i + 1; j < text.length; j++) {
    const a = text[i].box, b = text[j].box;
    if (a[0] < b[2] - 1e-6 && b[0] < a[2] - 1e-6 && a[1] < b[3] - 1e-6 && b[1] < a[3] - 1e-6) out.push(`${text[i].what} / ${text[j].what}`);
  }
  return out;
};

test('the drawing: every chain drawn, no two figures or labels overlap', () => {
  const house = loadHouse(YAML(), { lenient: true }).house;
  for (const scale of [50, 100] as const) {
    const d = drawingSvg(house, { scale, date: '2026-12-24' });
    expect(d.svg).toMatch(/data-dim="chain" data-key="open:walls.0" data-tier="0" data-side="s"[\s\S]*?data-len="900"/);
    expect(d.svg).toMatch(/data-dim="room" data-key="room:living:w"[\s\S]*?data-len="\d+"/);
    expect(overlapping(d.boxes)).toEqual([]);
    expect(d.dimsDropped).toEqual([]);
  }
  expect(drawingSvg(house, { layers: ['walls', 'rooms'] }).svg).not.toContain('data-dim');
});

test('a hidden chain stays hidden after a wall move, and the figures follow the wall', () => {
  const dims = `    dimensions:
      hide: [open:south, room:bed:d]
      adjust: {overall:n: {offset: 0.4}}
`;
  const before = planDimensions(floor(8, dims));
  expect(before.hidden.sort()).toEqual(['open:walls.0', 'room:bed:d']);   // open:<wall id> -> the wall's place
  expect(chain(before, 'open:walls.0')).toBeUndefined();
  // the east wall moves out a metre (the south and north walls stretch with it)
  const after = planDimensions(floor(9, dims));
  expect(chain(after, 'open:walls.0')).toBeUndefined();
  expect(chain(after, 'room:bed:d')).toBeUndefined();
  expect(chain(after, 'overall:n')!.offset).toBe(0.4);
  const span = (pd: typeof before, k: string) => { const c = chain(pd, k)!; return Math.round((c.pts[c.pts.length - 1] - c.pts[0]) * 1000); };
  expect(span(after, 'overall:s') - span(before, 'overall:s')).toBe(1000);
  expect(span(after, 'room:bed:w') - span(before, 'room:bed:w')).toBe(1000);
  expect(after.unknown).toEqual([]);
  // a key for a wall that is gone is reported, not guessed
  expect(planDimensions(floor(8, `    dimensions: {hide: [open:walls.9]}\n`)).unknown).toEqual(['open:walls.9']);
});

test('floor.set writes a checked dimensions block', () => {
  const doc = HouseDocument.parse(YAML());
  setFloor(doc, 'main', { dimensions: { hide: ['room:bed:d'], adjust: { 'overall:s': { tier: 2 } } } });
  const f = loadHouse(doc.toString(), { lenient: true }).house.floors[0];
  expect(f.dimensions!.hide).toEqual(['room:bed:d']);
  expect(planDimensions(f).chains.find((c) => c.key === 'overall:s')!.tier).toBe(2);
  expect(() => setFloor(doc, 'main', { dimensions: { adjust: { 'overall:s': { tier: 'far' } } } })).toThrow(/tier is a number/);
  expect(() => loadHouse(YAML(8, '    dimensions: {hidden: [x]}\n'), { lenient: true })).toThrow(/dimensions.hidden/);
});
