// #889: a roof of an L- or T-shaped house runs into another (joins), also a hip wing, set in Properties ("Runs into",
// offered when the roofs overlap) and "Against a wall" (against). The fixture: test/fixtures/model/roofs.yaml.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildModel, bounds, hitsAt, MODEL } from './model-helpers.ts';
import { stageCommands } from '../src/app/commands.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/index.ts';
import { joinChoices, joinedEnds, joinFields } from '../src/core/roof-joins.ts';
import { roofShapes } from '../src/app/plan-roof.ts';

const text = readFileSync(join(MODEL, 'roofs.yaml'), 'utf8');
const hipWing = (r: any) => { Object.assign(r.site.roofs[1], { type: 'hip', ridge_cap: 'roof_metal' }); delete r.site.roofs[1].gable_facade; };
const top = (hs: number[]) => Math.max(...hs, -Infinity);

describe('a hip wing runs into the main roof', async () => {
  const b = await buildModel('roofs.yaml', hipWing);
  const main = b.get('Main'), wing = b.get('Wing');

  test('it reaches in under the main roof and meets it with no gap: one roof or the other covers the way along its ridge', () => {
    expect(bounds(wing).max[1]).toBeGreaterThan(-0.15);          // past the main wall
    expect(bounds(wing).max[1]).toBeLessThan(1.5);
    for (let y = -1.2; y <= 1.2; y += 0.05) {
      const wt = top(hitsAt(wing, 5, y)), mt = top(hitsAt(main, 5, y));
      expect(wt > -Infinity || mt > -Infinity).toBe(true);
      if (wt > -Infinity && mt > -Infinity) expect(wt).toBeGreaterThanOrEqual(mt - 0.2);   // on top where it shows, never through
    }
  });

  test('nothing of it stands above the main roof inside it', () => {
    for (const [x, y] of [[4, 0.5], [5, 1], [6, 0.3], [3.5, 0.2]]) {
      const wt = top(hitsAt(wing, x, y)), mt = top(hitsAt(main, x, y));
      if (wt > -Infinity) expect(wt).toBeLessThanOrEqual(mt + 0.01);
    }
  });

  test('its free end is hipped and its own ridge stays under the main ridge', () => {
    expect(top(hitsAt(wing, 5, -5.2))).toBeLessThan(top(hitsAt(wing, 5, -3)) - 0.5);
    expect(hitsAt(wing, 5, -5.2).length).toBeGreaterThan(0);
    expect(bounds(wing).max[2]).toBeLessThan(bounds(main).max[2]);
    expect(b.nodes.some((n) => n.name === 'Facade gable Wing')).toBe(false);
    // the main roof's south gutter still stops at the wing
    expect(hitsAt(main, 5, -0.15 - 0.5 - 0.07)).toEqual([]);
  });

  test('the roof plan draws its ridge on to the main roof, the hip only at its free end', () => {
    const raw = HouseDocument.parse(text).raw();
    hipWing(raw);
    const h = normalize(raw);
    expect(joinedEnds(h, 1)).toEqual([false, true]);
    const s = roofShapes(h).find((x) => x.i === 1)!;
    expect(s.lines.length).toBe(3);                                 // the eaves, the ridge, one hip
    expect(Math.max(...s.lines.flat().map((p) => p[1]))).toBeCloseTo(-0.15, 3);
  });
});

test('a hip wing runs into a hip main roof too, meeting it with no gap', async () => {
  const b = await buildModel('roofs.yaml', (r) => { hipWing(r); Object.assign(r.site.roofs[0], { type: 'hip' }); delete r.site.roofs[0].dormers; });
  const main = b.get('Main'), wing = b.get('Wing');
  expect(bounds(wing).max[1]).toBeGreaterThan(-0.15);
  for (let y = -1.2; y <= 1.2; y += 0.05) {
    const wt = top(hitsAt(wing, 5, y)), mt = top(hitsAt(main, 5, y));
    expect(wt > -Infinity || mt > -Infinity).toBe(true);
    if (wt > -Infinity && mt > -Infinity) expect(wt).toBeGreaterThanOrEqual(mt - 0.2);
  }
});

describe('Properties: runs into, against a wall', () => {
  const house = (edit?: (r: any) => void) => { const r = HouseDocument.parse(text).raw(); edit?.(r); return normalize(r); };

  test('offered only where the roofs overlap, and never the roof that runs into this one', () => {
    expect(joinChoices(house(), 1)).toEqual(['Main']);
    expect(joinChoices(house(), 0)).toEqual([]);                    // the wing runs into Main
    expect(joinChoices(house((r) => { r.site.roofs[1].rect = [3, -9, 7, -6]; }), 1)).toEqual([]);   // apart
    expect(joinChoices(house(), 2)).toEqual(['Main']);              // the lean-to stands under Main's eaves
  });

  test('the Properties change sets joins, turning the ridge towards that roof; null frees it', () => {
    const free = (r: any) => { delete r.site.roofs[1].joins; delete r.site.roofs[1].ridge; r.site.roofs[1].type = 'hip'; r.site.roofs[1].rect = [3, -3, 7, -0.15]; };
    const h = house(free);
    expect(h.site.roofs[1].ridge).toBeUndefined();
    const f = joinFields(h, 1, 'Main');
    expect(f).toEqual({ joins: 'Main', ridge: 'y' });               // 4 m wide, 2.85 deep: it ran along x
    const start = stageCommands(text, [{ op: 'roof.set', roof: 'Wing', joins: null, ridge: null, type: 'hip', rect: [3, -3, 7, -0.15] } as any]).document.toString();
    const out = stageCommands(start, [{ op: 'roof.set', roof: 'Wing', ...f } as any]).document;
    expect(out.raw().site.roofs[1]).toMatchObject({ type: 'hip', joins: 'Main', ridge: 'y' });
    const back = stageCommands(out.toString(), [{ op: 'roof.set', roof: 'Wing', joins: null } as any]).document;
    expect(back.raw().site.roofs[1].joins).toBeUndefined();
  });

  test('against a wall: one side or several', () => {
    const one = stageCommands(text, [{ op: 'roof.set', roof: 'Lean-to', against: ['w', 'n'] } as any]).document;
    expect(one.raw().site.roofs[2].against).toEqual(['w', 'n']);
    const none = stageCommands(one.toString(), [{ op: 'roof.set', roof: 'Lean-to', against: null } as any]).document;
    expect(none.raw().site.roofs[2].against).toBeUndefined();
  });

  test('a hip roof that cannot reach the other roof is refused with the reason', () => {
    expect(() => stageCommands(text, [{ op: 'roof.set', roof: 'Wing', type: 'hip', rect: [3, -9, 7, -6] } as any])).toThrow(/neither end of it lies under 'Main'/);
  });
});
