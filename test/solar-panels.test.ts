// Solar panels on roof slopes (#878; test/fixtures/model/solar.yaml): on every kind of slope a little above the covering,
// clear of the edges and of what stands on the roof, going along with it; the solar.* commands; the plan and the façades.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bounds, buildModel, hitsAt, loadModel, materials, MODEL, triangles } from './model-helpers.ts';
import { build, structureErrors } from '../src/build.ts';
import { BuildKeep } from '../src/geom/keep.ts';
import { validate } from '../src/core/validate.ts';
import { HouseDocument } from '../src/core/document.ts';
import { stageCommands } from '../src/app/commands.ts';
import { roofShapes, roofPick } from '../src/app/plan-roof.ts';
import { gripCommand, roofGrips } from '../src/app/roof-grips.ts';
import { plainRefusal } from '../src/app/refusals.ts';
import { roofPart } from '../src/core/roof-level.ts';
import { solarSize, solarSum } from '../src/core/solar-panels.ts';
import { houseToBatch } from '../src/core/house-batch.ts';
import { facadeShell } from '../src/export/facade-model.ts';
import { facadeSvg } from '../src/export/facade.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { hashWire, toWire } from '../src/app/wire.ts';
import { solarAuto, solarCorners, solarFrame, solarProblem, solarSlope, type SolarSite } from '../src/geom/solar.ts';
import type { SolarPanels } from '../src/core/spec.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const TEXT = readFileSync(join(MODEL, 'solar.yaml'), 'utf8');
const stage = (cmds: unknown[], text = TEXT) => stageCommands(text, cmds as any);
const refused = (cmds: unknown[], text = TEXT): string => { try { stage(cmds, text); } catch (e) { return (e as Error).message; } return ''; };
const roofsIn = (d: { raw(): any }) => d.raw().floors.at(-1).roofs;
const solar = (nodes: SceneNode[]) => nodes.filter((n) => n.extras?.part === 'solar');
const b = await buildModel('solar.yaml');
const node = (src: string) => b.nodes.find((n) => n.extras?.src === src && (n.mesh?.triangles() ?? 0) > 0)!;

describe('built on every kind of slope', () => {
  test('the file is valid; one object a group, with the count of its panels', () => {
    expect(validate(loadModel('solar.yaml'))).toEqual([]);
    expect(solar(b.nodes).map((n) => n.name)).toEqual(['Gable solar panels 1', 'Hip solar panels 1', 'Hip solar panels 2', 'Gambrel solar panels 1', 'Gambrel solar panels 2', 'Lean-to solar panels 1']);
    expect(materials(node('roof.roofs[0].solar[0]')).sort()).toEqual(['black', 'solar_panel', 'steel']);
  });

  // [group, its roof, the slope's pitch there]
  for (const [src, pitch] of [['roof.roofs[0].solar[0]', 35], ['roof.roofs[1].solar[0]', 30], ['roof.roofs[1].solar[1]', 30], ['roof.roofs[2].solar[0]', 60], ['roof.roofs[2].solar[1]', 25], ['roof.roofs[3].solar[0]', 15]] as const) {
    test(`${src}: flat on the slope at ${pitch}°, 8 cm clear of the covering all over`, () => {
      const top = triangles(node(src)).filter((t) => t.material === 'solar_panel'), roof = node(src.replace(/\.solar.*/, ''));
      expect(top.length).toBeGreaterThan(0);
      for (const { p } of top) {
        const u = p[1].map((v, i) => v - p[0][i]!), v = p[2].map((x, i) => x - p[0][i]!);
        const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!], l = Math.hypot(...n);
        expect(n[2]! / l).toBeCloseTo(Math.cos((pitch * Math.PI) / 180), 6);        // facing out, along the slope
        const mid = [0, 1, 2].map((i) => (p[0][i]! + p[1][i]! + p[2][i]!) / 3), under = Math.max(...hitsAt(roof, mid[0]!, mid[1]!));
        expect((mid[2]! - under) * Math.cos((pitch * Math.PI) / 180)).toBeCloseTo(0.08 + 0.03, 3);
      }
    });
  }

  test('`up` runs up the slope from the wall line, `at` is their middle, and the size is rows and columns with gaps', () => {
    const q = bounds(node('roof.roofs[0].solar[0]'));
    expect((q.min[0] + q.max[0]) / 2).toBeCloseTo(6, 6);
    expect(q.max[0] - q.min[0]).toBeCloseTo(5 * 1.134 + 4 * 0.02, 6);
    expect(solarSize({ rows: 1, columns: 3, lay: 'landscape' })).toEqual({ w: 1.722, h: 1.134, width: 3 * 1.722 + 0.04, height: 1.134 });
    expect(solarSum([{ rows: 2, columns: 5, lay: 'portrait' }, { rows: 1, columns: 2, lay: 'landscape', panel: [1, 2] }])).toEqual({ count: 12, area: expect.closeTo(10 * 1.134 * 1.722 + 4, 6) });
  });

  test('the entity makes them a device in the twin; without one there is none', () => {
    const devices = (b.result.twin as any).devices as any[];
    expect(devices.filter((d) => /solar/.test(d.object))).toEqual([expect.objectContaining({ entity: 'sensor.solar_power', kind: 'meter', object: 'Gable solar panels 1' })]);
  });

  test('a rebuild with kept parts is a fresh build, also when only a chimney through the floors changes', async () => {
    const keep = new BuildKeep(), at = { readFile: async () => new Uint8Array(), now: new Date(0) };
    const plain = (r: Awaited<ReturnType<typeof build>>) => r.nodes.map((n) => `${n.name} ${hashWire(toWire(n))}`);
    let doc = stage([{ op: 'chimney.add', floor: 'ground', at: [1.2, 2] }]).document;
    for (const cmds of [[], [{ op: 'solar.set', solar: 'Gable.solar[0]', columns: 4 }], [{ op: 'chimney.set', chimney: 'ground.chimneys[0]', at: [1.4, 2] }], [{ op: 'roof.set', roof: 'Hip', pitch: 33 }], [{ op: 'solar.remove', solar: 'Hip.solar[0]' }]]) {
      if (cmds.length) doc = stage(cmds, doc.toString()).document;
      expect(plain(await build(doc.house(), { ...at, keep }))).toEqual(plain(await build(doc.house(), at)));
    }
    // the chimney is among what a kept roof is compared by: moved into the panels, the kept build refuses as a fresh one does
    const into = doc.house();
    into.floors[0]!.chimneys![0]!.at = [6, 2];
    await expect(build(into, { ...at, keep })).rejects.toThrow(/too near a chimney/);
  });
});

describe('clear of the edges and of what is on the roof', () => {
  const add = (more: Record<string, unknown>) => refused([{ op: 'solar.remove', solar: 'Gable.solar[0]' }, { op: 'solar.add', roof: 'Gable', rows: 1, columns: 2, ...more }]);
  test('says what is in the way', () => {
    expect(add({ side: 's', at: 6, up: 3.4 })).toMatch(/reach 5\.12 m up it, and there is room to 4\.68 m below the ridge/);
    expect(add({ side: 's', at: 0.5, up: 1 })).toMatch(/there is room from -0\.20 to 12\.20/);
    expect(add({ side: 'e', at: 4, up: 1 })).toMatch(/no slope facing e for solar panels \(its slopes face n and s\)/);
    expect(add({ side: 'n', at: 3, up: 1 })).toMatch(/too near a roof window/);
    expect(add({ side: 'n', at: 6, up: 1 })).toMatch(/too near a dormer/);
    expect(add({ side: 'n', at: 10, up: 2 })).toMatch(/too near a chimney/);
    expect(refused([{ op: 'solar.add', roof: 'Gable', side: 's', at: 9, up: 0.6, rows: 1, columns: 2 }])).toMatch(/over other solar panels/);
    expect(refused([{ op: 'solar.set', solar: 'Hip.solar[0]', at: 17, up: 0.5 }])).toMatch(/too near a hip/);
    expect(refused([{ op: 'solar.add', roof: 'Gambrel', side: 'n', at: 32, up: 1.5, rows: 1, columns: 1 }])).toMatch(/below the break/);
    expect(refused([{ op: 'roof.set', roof: 'Lean-to', type: 'flat', low: null }])).toMatch(/flat roof has no slope for solar panels/);
  });
  test('a chimney through the floors counts, whichever of the two comes last', () => {
    expect(refused([{ op: 'chimney.add', floor: 'ground', at: [6, 2] }])).toMatch(/too near a chimney/);
    expect(refused([{ op: 'chimney.add', floor: 'ground', at: [31, 6] }, { op: 'solar.add', roof: 'Gambrel', side: 'n', at: 31, up: 3.05, rows: 1, columns: 1 }])).toMatch(/too near a chimney/);
  });
  test('a roof that runs into the slope is in the way; beside it there is room', () => {
    const wing = { op: 'roof.add', floor: 'ground', type: 'gable', name: 'Wing', rect: [4, -4, 8, -0.1], ridge: 'y', joins: 'Gable', pitch: 35 };
    expect(refused([wing])).toMatch(/another roof is in the way/);
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[0]', columns: 1, at: 1.5 }, wing])).toBe('');
  });
  test('the same is said in short words in the editor, and `check` names the group', () => {
    const why = add({ side: 'n', at: 6, up: 1 });
    expect(plainRefusal(`roof.roofs[0].solar[0]: ${why}`, true)).not.toMatch(/roof\.roofs/);
    const h = b.house, bad = { ...h, site: { ...h.site, roofs: h.site.roofs.map((r, i) => (i ? r : { ...r, solar: [{ ...r.solar![0]!, up: 3 }] })) } };
    expect(structureErrors(bad)).toEqual([expect.stringMatching(/^roof\.roofs\[0\]\.solar\[0\]: the solar panels do not fit/)]);
  });
});

describe('slopes of any shape: only the faces are read', () => {
  // over [0, 0, 12, 8]: south at 45 degrees up to a ridge at y = 3, north flatter, its eaves higher; a hip on the west from 2 m in
  const s = 1, n = 0.4, top = 3 + 3 * s, face = (poly: [number, number][], a: number, b: number, c: number, side: 'n' | 's' | 'e' | 'w') => ({ poly, top: { a, b, c }, side, k: Math.hypot(1, a, b) });
  const site = { roof: { ...b.house.site.roofs[0]!, solar: [] }, rect: [0, 0, 12, 8], things: [], others: [], faces: [
    face([[0, 0], [12, 0], [12, 3], [2, 3], [0, 1]], 0, s, top - 3 * s, 's'),
    face([[2, 3], [12, 3], [12, 8], [0, 8], [0, 3.8]], 0, -n, top + 3 * n, 'n'),
    face([[0, 1], [2, 3], [0, 3.8]], 0.8, 0, top - 1.6, 'w')] } as unknown as SolarSite;
  const p = (more: object) => ({ side: 's', at: 7, up: 0.4, rows: 1, columns: 2, lay: 'portrait', src: '', ...more }) as SolarPanels;
  test('the ridge is where the faces meet, and each side has its own pitch', () => {
    const f = solarFrame(site, p({}))!, g = solarFrame(site, p({ side: 'n' }))!;
    expect(f.foot[1]).toBeCloseTo(0.4 / Math.SQRT2, 9);
    expect(f.foot[3] - f.foot[1]).toBeCloseTo(1.722 / Math.SQRT2, 9);
    expect(g.foot[3]).toBeCloseTo(8 - 0.4 / Math.hypot(1, n), 9);
    expect(solarProblem(site, p({ up: 2.2 }))).toBeNull();                  // to 3.92 m of the 4.24 to the ridge
    expect(solarProblem(site, p({ up: 2.4 }))?.text).toMatch(/room to 4\.04 m below the ridge/);
    expect(solarProblem(site, p({ side: 'n', up: 3.3 }))).toBeNull();       // to 5.02 m of the 5.39
    const c = solarCorners(site, p({ side: 'n' }));
    for (const [x, y, z] of c) expect(z - (top + 3 * n - n * y)).toBeCloseTo(0.11 * Math.hypot(1, n), 9);
    expect(c).toHaveLength(4);
  });
  test('a point says which slope it is on; what is worked out fits there', () => {
    expect(solarSlope(site, [7, 2.8])!.side).toBe('s');
    expect(solarSlope(site, [7, 3.2])!.side).toBe('n');
    expect(solarSlope(site, [0.5, 2.5])!.side).toBe('w');
    for (const side of ['s', 'n'] as const) { const q = solarAuto(site, { side }, [])!; expect(solarProblem(site, q)).toBeNull(); expect(q.rows * q.columns).toBe(8); }
    expect(solarAuto(site, { side: 'w' }, [])).toBeNull();                  // too small a hip for even one
    expect(solarProblem(site, p({ side: 'e' }))?.why).toBe('slope');
  });
});

describe('solar.add, solar.set, solar.remove', () => {
  const bare = TEXT.replace(/^ {8}solar:\n( {10}- .*\n)+/gm, '');
  test('what is left out is worked out: the sunny slope, 2 × 4 in its middle, fewer where that is too many', () => {
    const r = stage([{ op: 'solar.add', roof: 'Gable', as: 'a' }, { op: 'solar.add', roof: 'Gambrel' }, { op: 'solar.add', roof: 'Lean-to' }, { op: 'solar.set', solar: '@a', entity: 'sensor.pv' }], bare), roofs = roofsIn(r.document);
    expect(roofs[0].solar).toEqual([{ side: 's', at: 6, up: 0.71, rows: 2, columns: 4, lay: 'portrait', entity: 'sensor.pv' }]);
    expect(r.changes[0]).toMatchObject({ op: 'solar.add', roof: 'Gable', panels: 8, area: 15.62 });
    expect(roofs[2].solar[0]).toMatchObject({ side: 's', rows: 1, columns: 4 });
    expect(roofs[3].solar[0]).toMatchObject({ side: 'n', rows: 1, columns: 4 });
    const north = stage([{ op: 'solar.add', roof: 'Gable' }], bare.replace('  grade: -0.2', '  grade: -0.2\n  geo: {lat: 59, lon: 18, north_deg: 180}'));
    expect(roofsIn(north.document)[0].solar[0].side).toBe('n');
  });
  test('more rows stay where they are when they fit, else move as little as it takes; what is given is kept', () => {
    const r = stage([{ op: 'solar.add', roof: 'Gable', rows: 1, columns: 2, at: 6, up: 2.5 }, { op: 'solar.set', solar: 'Gable.solar[0]', rows: 2 }], bare);
    expect(roofsIn(r.document)[0].solar[0]).toMatchObject({ at: 6, up: 1.21, rows: 2 });
    expect(r.changes[1]).toMatchObject({ moved: { up: 1.21 } });
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[0]', rows: 2, up: 2.5 }])).toMatch(/do not fit on the slope/);
  });
  test('lengths in feet, a panel of its own, null for the usual one, bad values named, the last one removed', () => {
    const r = stage([{ op: 'solar.set', solar: 'Lean-to.solar[0]', at: '10\'', panel: ['100 cm', '1.6 m'] }]);
    expect(roofsIn(r.document)[3].solar[0]).toMatchObject({ at: 3.048, panel: [1, 1.6] });
    expect(roofsIn(stage([{ op: 'solar.set', solar: 'Lean-to.solar[0]', panel: null }], r.document.toString()).document)[3].solar[0].panel).toBeUndefined();
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[0]', rows: 1.5 }])).toMatch(/rows is a whole number/);
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[3]', rows: 1 }])).toMatch(/there are no solar panels/);
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[0]', side: null }])).toMatch(/keep their side/);
    expect(refused([{ op: 'solar.set', solar: 'Gable.solar[0]', entity: 'nope' }])).toMatch(/entity id/);
    expect(roofsIn(stage([{ op: 'solar.remove', solar: 'Gable.solar[0]' }]).document)[0].solar).toBeUndefined();
    expect(stage([{ op: 'solar.set', solar: 'Gable.solar[0]', at: 6.1 }]).document.toString()).toContain('# the whole south slope');
  });
  test('house-to-batch writes the change between two files as solar commands', () => {
    const after = stage([{ op: 'solar.set', solar: 'Gable.solar[0]', columns: 3 }, { op: 'solar.remove', solar: 'Hip.solar[1]' }, { op: 'solar.add', roof: 'Lean-to', side: 'n', at: 5.4, up: 0.3, rows: 1, columns: 1 }]).document.toString();
    const got = houseToBatch(TEXT, after);
    expect(JSON.stringify(got)).toMatch(/solar\.set.*solar\.remove|solar\.remove.*solar\.set/);
    expect(JSON.stringify(got)).toContain('solar.add');
  });
});

describe('they go with the roof', () => {
  const rel = (t: string, i = 0) => { const r = HouseDocument.parse(t).house().site.roofs[i]!; return r.solar!.map((p) => ({ side: p.side, at: p.at, up: p.up })); };
  test('another pitch: on the new slope; too flat for them: refused', async () => {
    const steep = stage([{ op: 'roof.set', roof: 'Gable', pitch: 45 }]).document;
    const n = solar((await build(steep.house(), { readFile: async () => new Uint8Array(), now: new Date(0) })).nodes.flatMap(function all(x): SceneNode[] { return [x, ...(x.children ?? []).flatMap(all)]; }))[0]!, q = bounds(n);
    expect((q.max[2] - q.min[2]) / (q.max[1] - q.min[1])).toBeCloseTo(1, 1);
    expect(refused([{ op: 'dormer.delete', dormer: 'Gable.dormers[0]' }, { op: 'roof.set', roof: 'Gable', rect: [0, 0, 12, 6] }])).toMatch(/do not fit on the slope/);
  });
  test('moved, turned, copied (the copy without the entity)', () => {
    expect(rel(stage([{ op: 'roof.move', roof: 'Hip', by: [2, 30] }]).document.toString(), 1)).toEqual([{ side: 's', at: 22, up: 0.5 }, { side: 'e', at: 34.5, up: 0.3 }]);
    expect(rel(stage([{ op: 'roof.turn', roof: 'Hip', deg: 90 }]).document.toString(), 1)).toEqual([{ side: 'e', at: 4.5, up: 0.5 }, { side: 'n', at: 20, up: 0.3 }]);
    const c = roofsIn(stage([{ op: 'roof.copy', roof: 'Gable', by: [0, 30] }]).document).at(-1);
    expect(c.solar).toEqual([{ side: 's', at: 6, up: 0.6, rows: 2, columns: 5 }]);
  });
  test('a building moved, turned and copied', () => {
    const shed = TEXT.replace('  - id: roof\n', '  - id: garage\n    building: garage\n    z: 0\n    height: 2.4\n    walls:\n      - {from: [40, 0], to: [48, 0], outer: true}\n      - {from: [48, 0], to: [48, 6], outer: true}\n      - {from: [48, 6], to: [40, 6], outer: true}\n      - {from: [40, 6], to: [40, 0], outer: true}\n  - id: roof\n')
      + '      - {name: Garage, floor: garage, type: gable, ridge: x, pitch: 30, overhang: 0.3, solar: [{side: s, at: 43, up: 0.4, rows: 1, columns: 3, entity: sensor.garage_solar}]}\n';
    const garage = (cmds: unknown[]) => { const h = stage(cmds, shed).document.house(); expect(structureErrors(h)).toEqual([]); return h.site.roofs.filter((r) => /arage/.test(String(r.floor)) && r.solar).map((r) => r.solar![0]!); };
    expect(garage([{ op: 'building.move', building: 'garage', by: [1, 20] }])[0]).toMatchObject({ side: 's', at: 44 });
    expect(garage([{ op: 'building.turn', building: 'garage', deg: 90 }])[0]).toMatchObject({ side: 'e', at: 2 });
    const two = garage([{ op: 'building.copy', building: 'garage', name: 'garage2', by: [0, 20] }]);
    expect(two).toHaveLength(2);
    expect(two[1]!.at).toBe(43);
    expect(two[1]!.entity ?? null).toBeNull();
  });
});

describe('drawings and the editor', () => {
  test('the roof plan has each group where it lies, and a click there takes it', () => {
    const parts = roofShapes(b.house).flatMap((s) => s.parts).filter((p) => p.kind === 'solar');
    expect(parts.map((p) => p.src)).toEqual(['roof.roofs[0].solar[0]', 'roof.roofs[1].solar[0]', 'roof.roofs[1].solar[1]', 'roof.roofs[2].solar[0]', 'roof.roofs[2].solar[1]', 'roof.roofs[3].solar[0]']);
    for (const p of parts) {
      const q = bounds(node(p.src)), mid: [number, number] = [(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2];
      expect(Math.abs(mid[0] - (q.min[0] + q.max[0]) / 2)).toBeLessThan(0.11);        // (they stand 8 cm off the slope)
      expect(Math.abs(mid[1] - (q.min[1] + q.max[1]) / 2)).toBeLessThan(0.11);
      expect(roofPick(b.house, mid)).toBe(p.src);
    }
  });
  test('a façade drawing shows them on the side they face', () => {
    const shell = facadeShell(b.house, null);
    expect(shell.triangles.some((t) => t.mat === 'solar_panel')).toBe(true);
    const without = stage([{ op: 'solar.remove', solar: 'Gable.solar[0]' }]).document.house();
    expect(facadeSvg(b.house, 'south').svg.length).toBeGreaterThan(facadeSvg(without, 'south').svg.length);
  });
  test('the handle moves them along the ridge and up the slope as they lie, on a gambrel by the slope it is on', () => {
    const raw = loadModel('solar.yaml'), pull = { up: 0, step: 0, reach: 0 };
    const grip = (i: number, k: number) => roofGrips(b.house, i).filter((g) => g.kind === 'solar')[k]!;
    expect(gripCommand(b.house, raw, 0, grip(0, 0), { ...pull, by: [0.5, 0] })).toEqual({ op: 'solar.set', solar: 'roof.roofs[0].solar[0]', at: 6.5, up: 0.6 } as any);
    expect(gripCommand(b.house, raw, 2, grip(2, 0), { ...pull, by: [0, 0.1] })).toMatchObject({ at: 32, up: 0.6 });       // 60°: twice as far up the slope
    expect(gripCommand(b.house, raw, 0, grip(0, 0), { ...pull, by: [0, 0] })).toBeNull();
    const q = bounds(node('roof.roofs[2].solar[1]')), g = grip(2, 1);
    expect(Math.abs(g.at[2] - (q.min[2] + q.max[2]) / 2)).toBeLessThan(0.12);
  });
  test('a place in the file is a group, not the whole roof', () => {
    expect(roofPart(['floors', 1, 'roofs', 0, 'solar', 0])).toBe('solar');
    expect(roofPart(['floors', 1, 'roofs', 0, 'windows', 0])).toBe('window');
    expect(roofPart(['floors', 1, 'roofs', 0])).toBeNull();
  });
  test('the IFC file has them as solar devices', () => {
    expect(writeIfc(b.house, b.result, { name: 'x', now: new Date(0) } as any)).toMatch(/IFCSOLARDEVICE\(.*\.SOLARPANEL\.\)/);
  });
});
