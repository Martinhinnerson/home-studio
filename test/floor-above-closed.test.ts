// `above: closed` on a floor (#629): someone else's slab lies over it (a flat), so it is never open to the sky.

import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runHeatloss } from '../src/cli/heatloss.ts';
import { heatLoss, heatText, type HeatElement } from '../src/core/heatloss.ts';
import { HouseDocument, HouseError, loadHouse, normalize } from '../src/core/index.ts';
import { inspectHouse } from '../src/core/inspect/index.ts';
import { makeHouse } from '../src/core/templates.ts';

const sky = (raw: any) => inspectHouse(normalize(raw)).findings.filter((f) => f.reason.includes('open to the sky'));
const flat = () => HouseDocument.parse(makeHouse('apartment', {})).raw();

test('the apartment template has no open-sky findings', () => {
  const raw = flat();
  expect(raw.floors[0].above).toBe('closed');
  expect(sky(raw)).toEqual([]);
});

test('without the key a floor with no roof is still open to the sky', () => {
  const raw = flat();
  delete raw.floors[0].above;
  expect(sky(raw).length).toBeGreaterThan(0);
});

test('a bad value is refused', () => {
  const raw = flat();
  raw.floors[0].above = 'open';
  expect(() => normalize(raw)).toThrow(HouseError);
  expect(() => normalize(raw)).toThrow(/above must be 'closed'/);
});

// The heat-loss estimate (#676): that ceiling borders a heated neighbour and is counted as no loss.
const loss = (raw: any) => heatLoss(normalize(raw));
const notCeiling = (els: HeatElement[]) => els.filter((x) => x.type !== 'roof');

test('heat loss: no loss through the ceiling of the flat, everything else unchanged', () => {
  const raw = flat(), open = flat();
  delete raw.floors[0].below; delete open.floors[0].below;   // the ceiling alone (#689 has its own below)
  delete open.floors[0].above;
  const a = loss(raw), b = loss(open);
  expect(b.byType.roof).toBeGreaterThan(0);
  expect(a.byType.roof).toBe(0);
  for (const k of ['wall', 'window', 'door', 'floor', 'ventilation'] as const) expect(a.byType[k]).toBe(b.byType[k]);
  a.rooms.forEach((r, i) => {
    const o = b.rooms[i];
    expect(r.ref).toBe(o.ref);
    expect(r.elements).toEqual(notCeiling(o.elements));
    expect([r.area, r.volume, r.ventilation]).toEqual([o.area, o.volume, o.ventilation]);
    expect(r.neighbourCeiling!).toBeCloseTo(o.elements.filter((x) => x.type === 'roof').reduce((s, x) => s + x.area, 0), 1);
    expect(o.neighbourCeiling).toBeUndefined();
  });
  expect(a.total.watts).toBeLessThan(b.total.watts);
  expect(a.neighbourCeiling!.area).toBe(88);   // a heat-loss surface: the rooms' outlines, not the listed inside area (#712)
  expect(a.neighbourCeiling!.note).toContain('heated neighbour');
  expect(a.assumed.some((x) => x.startsWith('roof'))).toBe(false);
  expect(heatText(a)).toContain('ceiling borders a heated neighbour');
  expect(heatText(a)).toContain('ceiling to a heated neighbour');
  expect(b.neighbourCeiling).toBeUndefined();
  expect(heatText(b)).not.toContain('neighbour');
});

const twoFloors = (top: string) => loadHouse(`house: two
site: {ground: false, grade: 0}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls: &walls
      - {from: [0, 0], to: [6, 0], outer: true, thickness: 0.2}
      - {from: [6, 0], to: [6, 4], outer: true, thickness: 0.2}
      - {from: [6, 4], to: [0, 4], outer: true, thickness: 0.2}
      - {from: [0, 4], to: [0, 0], outer: true, thickness: 0.2}
    rooms:
      - {key: living, name: Living room, rects: [[0, 0, 6, 4]]}
  - id: upper
    z: 2.8
    height: 2.5${top}
    walls: *walls
    rooms:
      - {key: bed, name: Bedroom, rects: [[0, 0, 3, 4]]}
`, { lenient: true }).house;

test('heat loss: only the top floor has the key', () => {
  const a = heatLoss(twoFloors('\n    above: closed')), b = heatLoss(twoFloors(''));
  // downstairs: the half under the bedroom lost nothing before, the other half is under the roof and unchanged
  expect(a.rooms[0]).toEqual(b.rooms[0]);
  expect(a.rooms[0].elements.some((x) => x.type === 'roof')).toBe(true);
  expect(b.rooms[1].elements.some((x) => x.type === 'roof')).toBe(true);
  expect(a.rooms[1].elements).toEqual(notCeiling(b.rooms[1].elements));
  expect(a.rooms[1].neighbourCeiling).toBeCloseTo(12, 1);
  expect(a.neighbourCeiling!.area).toBeCloseTo(12, 1);
});

test('heat loss: --room for a flat still explains it, and the CLI says it in text and --json', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'heat-closed-'));
  const file = join(dir, 'flat.yaml');
  writeFileSync(file, makeHouse('apartment', {}));
  const log = console.log, out: string[] = [];
  console.log = (s: unknown) => { out.push(String(s)); };
  try {
    expect(await runHeatloss([file, '--room', 'bath'])).toBe(0);
    expect(await runHeatloss([file, '--json'])).toBe(0);
  } finally { console.log = log; rmSync(dir, { recursive: true, force: true }); }
  expect(out[0]).toContain('ceiling borders a heated neighbour');
  expect(JSON.parse(out[1]).neighbourCeiling.note).toContain('counted as no heat loss');
});

// `below: closed` (#689): someone else's flat lies under it, so no heat goes through the floor to the ground.
const notGround = (els: HeatElement[]) => els.filter((x) => x.type !== 'floor');

test('below: the apartment template sets it, a bad value is refused, the key alone warns nothing', () => {
  const raw = flat();
  expect(raw.floors[0].below).toBe('closed');
  expect(loadHouse(makeHouse('apartment', {})).warnings).toEqual([]);
  raw.floors[0].below = 'open';
  expect(() => normalize(raw)).toThrow(/below must be 'closed'/);
});

test('below: heat loss counts nothing through the floor, everything else unchanged', () => {
  const raw = flat(), ground = flat();
  delete ground.floors[0].below;
  const a = loss(raw), b = loss(ground);
  expect(b.byType.floor).toBeGreaterThan(0);
  expect(a.byType.floor).toBe(0);
  for (const k of ['wall', 'window', 'door', 'roof', 'ventilation'] as const) expect(a.byType[k]).toBe(b.byType[k]);
  a.rooms.forEach((r, i) => {
    const o = b.rooms[i];
    expect(r.elements).toEqual(notGround(o.elements));
    expect(r.neighbourFloor!).toBeCloseTo(o.elements.filter((x) => x.type === 'floor').reduce((s, x) => s + x.area, 0), 1);
    expect(o.neighbourFloor).toBeUndefined();
  });
  expect(a.neighbourFloor!.note).toContain('floor borders a heated neighbour');
  expect(a.assumed.some((x) => x.startsWith('ground floor'))).toBe(false);
  expect(heatText(a)).toContain('floor to a heated neighbour');
  expect(heatText(a)).toContain('floor borders a heated neighbour');
  expect(b.neighbourFloor).toBeUndefined();
  expect(heatText(b)).not.toContain('floor to a heated');
});

test('below: only on the lowest floor of a building; elsewhere a warning, and the numbers do not change', () => {
  const upper = (key: string) => loadHouse(`house: two
site: {ground: false, grade: 0}
floors:
  - {id: ground, z: 0, height: 2.5, walls: [{from: [0, 0], to: [6, 0], outer: true}], rooms: [{key: living, rects: [[0, 0, 6, 4]]}]}
  - {id: upper, z: 2.8, height: 2.5${key}, walls: [{from: [0, 0], to: [6, 0], outer: true}], rooms: [{key: bed, rects: [[0, 0, 6, 4]]}]}
  - {id: shed, building: Shed, z: 0, height: 2.5${key}, walls: [{from: [10, 0], to: [14, 0], outer: true}], rooms: [{key: studio, rects: [[10, 0, 14, 4]]}]}
`);
  const a = upper(', below: closed'), b = upper('');
  expect(a.warnings.filter((w) => w.includes('below: closed'))).toEqual(['floor upper: below: closed is for the lowest floor of a building only (another floor lies under this one): it is ignored']);
  expect(b.warnings.filter((w) => w.includes('below: closed'))).toEqual([]);
  const x = heatLoss(a.house), y = heatLoss(b.house);
  expect(x.rooms.filter((r) => r.floor !== 'shed')).toEqual(y.rooms.filter((r) => r.floor !== 'shed'));
  expect(x.rooms.find((r) => r.floor === 'shed')!.neighbourFloor).toBeCloseTo(16, 1);   // a building's own lowest floor
});
