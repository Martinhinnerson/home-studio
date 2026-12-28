// Task #158: buildings and the ground: building.add on a slope, building.settle, building.pad and the soil-over-opening warnings.
import { soilLines } from '../src/app/soil-words.ts';
import { expect, test, describe } from 'bun:test';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';

const wall = (a: number[], b: number[]) => `      - {from: [${a}], to: [${b}], outer: true, thickness: 0.2}`;
const house = (site: string, extra = '') => `house: Slope
${site}
floors:
  - id: ground
    z: 0
    height: 2.5
    walls:
${wall([0, 0], [8, 0])}
${wall([8, 0], [8, 6])}
${wall([8, 6], [0, 6])}
${wall([0, 6], [0, 0])}
${extra}`;
// the ground rises 0..1 m from west to east over a 40 m plot: x = 20 is +0.5
const sloped = `site: {grade: 0, plot: [-20, -15, 20, 15], terrain: {corners: [0, 1, 1, 0]}}`;
const flat = `site: {grade: -0.3, plot: [-20, -15, 20, 15]}`;
const stage = (cmds: unknown[], text: string) => stageCommands(text, cmds as any);
const floorsOf = (d: any) => normalize(d.raw()).floors;
const garage = { op: 'building.add', building: 'Garage', rect: [10, -4, 15, 0], height: 2.4 };

describe('building.add on terrain', () => {
  test('z is the highest ground under the rectangle', () => {
    const { document, changes } = stage([garage], house(sloped));
    const g = floorsOf(document).find((f) => f.building === 'Garage')!;
    // x from 10 to 15 on a 0..1 m slope over 40 m: highest at x = 15, about 0.875
    expect(g.z).toBeGreaterThan(0.8);
    expect(g.z).toBeLessThan(0.95);
    expect(changes.length).toBe(1);
  });
  test('flat sites keep the garden level', () => {
    const { document } = stage([garage], house(flat));
    expect(floorsOf(document).find((f) => f.building === 'Garage')!.z).toBe(-0.3);
  });
  test('an explicit z wins', () => {
    const { document } = stage([{ ...garage, z: 0.1 }], house(sloped));
    expect(floorsOf(document).find((f) => f.building === 'Garage')!.z).toBe(0.1);
  });
});

describe('building.settle', () => {
  test('moves every floor of the building by the same amount', () => {
    const t = stage([{ ...garage, z: 0 }], house(sloped));
    // a second garage floor, by hand
    const raw = t.document.raw();
    t.document.insert(['floors'], raw.floors.length, { id: 'g2', name: 'G2', building: 'Garage', z: 2.6, height: 2.4, walls: [{ from: [10, -4], to: [15, -4], outer: true, thickness: 0.2 }] });
    const text = t.document.toString();
    const before = floorsOf(HouseDocument.parse(text)).filter((f) => f.building === 'Garage');
    const { document } = stage([{ op: 'building.settle', building: 'Garage' }], text);
    const after = floorsOf(document).filter((f) => f.building === 'Garage');
    const dz = after[0].z - before[0].z;
    expect(dz).toBeGreaterThan(0.85);
    for (let i = 0; i < before.length; i++) expect(after[i].z - before[i].z).toBeCloseTo(dz, 6);
    expect(after.find((f) => f.id === 'g2')!.z).toBeCloseTo(2.6 + dz, 6);
    // the house did not move
    expect(floorsOf(document).find((f) => f.id === 'ground')!.z).toBe(0);
  });
  test('clearance and the house itself', () => {
    const { document, changes } = stage([{ op: 'building.settle', clearance: 0.1 }], house(sloped));
    const g = floorsOf(document).find((f) => f.id === 'ground')!;
    // the house spans x 0..8: highest ground 0.5 + 0.2 = about 0.7, plus 0.1
    expect(g.z).toBeGreaterThan(0.75);
    expect(g.z).toBeLessThan(0.85);
    expect(changes.length).toBe(1);
  });
  test('flat ground: settles to grade plus clearance', () => {
    const { document } = stage([{ op: 'building.settle', clearance: 0 }], house(flat));
    expect(floorsOf(document)[0].z).toBe(-0.3);
  });
  test('an unknown building is refused with the list', () => {
    expect(() => stage([{ op: 'building.settle', building: 'Shed' }], house(sloped))).toThrow(/no detached building 'Shed'/);
  });
});

describe('building.pad', () => {
  test('adds a flat closed line round the footprint at the base level', () => {
    const { document } = stage([{ ...garage, z: 0.9 }, { op: 'building.pad', building: 'Garage', margin: 1 }], house(sloped));
    const t = normalize(document.raw()).site.terrain!;
    const pad = t.lines.find((l) => l.name === 'Pad Garage')!;
    expect(pad.closed).toBe(true);
    expect(pad.flat).toBe(true);
    expect(pad.h).toBe(0.9);
    const xs = pad.points.map((p) => p[0]), ys = pad.points.map((p) => p[1]);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([9, 16, -5, 1]);
  });
});

describe('soil over an opening', () => {
  const withDoor = (site: string) => stageCommands(house(site), [{ op: 'opening.add', wall: 'ground.walls[0]', kind: 'door', width: 1, centre: 3 }] as any).document.toString();
  const warnings = (text: string) => { const w: string[] = []; normalize(HouseDocument.parse(text).raw(), { warnings: w }); return w; };
  test('fires when the ground outside is above the threshold', () => {
    const w = warnings(withDoor(`site: {grade: 0, plot: [-20, -15, 20, 15], terrain: {corners: [0.4, 0.4, 0.4, 0.4]}}`));
    expect(w.some((m) => /soil covers the door on ground.walls\[0\]/.test(m))).toBe(true);
  });
  test('quiet when the ground is below it, and on flat sites', () => {
    expect(warnings(withDoor(`site: {grade: 0, plot: [-20, -15, 20, 15], terrain: {corners: [-0.5, -0.5, -0.5, -0.5]}}`))).toEqual([]);
    expect(warnings(withDoor(`site: {grade: 1, plot: [-20, -15, 20, 15]}`))).toEqual([]);
  });
});

describe('soil over an opening, in the panel', () => {
  test('one plain line per floor, wall and kind, with no wall ids', () => {
    const c = (over: number, kind: 'door' | 'window' = 'window') => ({ floor: 'ground', wall: 'ground.walls[0]', side: 's' as const, kind, at: 1, over });
    const lines = soilLines([c(0.2), c(0.42), c(0.1, 'door')], () => 'Ground');
    expect(lines).toEqual([
      'Ground, south wall: the ground outside covers the bottom of 2 windows, by up to 0.42 m.',
      'Ground, south wall: the ground outside is 0.10 m above the threshold of a door.',
    ]);
  });
});
