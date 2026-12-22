// Roof windows as part of the roof format (#202; test/fixtures/model/roof-windows.yaml): the cut in a
// gable and a hip roof, the hole in the sloping ceiling under them, flashing and frame material, the
// twin's device for a window with an entity, and the roof_window.add/set/remove ops.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildModel, bounds, hitsAt, loadModel, materials, MODEL } from './model-helpers.ts';
import { validate } from '../src/core/validate.ts';
import { stageCommands } from '../src/app/commands.ts';

const cos = (d: number) => Math.cos((d * Math.PI) / 180);
const TEXT = readFileSync(join(MODEL, 'roof-windows.yaml'), 'utf8');
const stage = (cmds: unknown[]) => stageCommands(TEXT, cmds as any);
const fails = (cmds: unknown[], re: RegExp) => {
  let err: any;
  try { stage(cmds); } catch (e) { err = e; }
  expect(err).toBeDefined();
  expect(String(err.message)).toMatch(re);
};

describe('roof windows in the roof format', async () => {
  const b = await buildModel('roof-windows.yaml');
  const node = (src: string, role: string) => b.nodes.find((n) => n.extras?.src === src && n.extras?.role === role)!;
  const main = node('site.roofs[0]', 'roof'), wing = node('site.roofs[1]', 'roof');
  const mid = (src: string): [number, number] => { const q = bounds(node(src, 'window')); return [(q.min[0] + q.max[0]) / 2, (q.min[1] + q.max[1]) / 2]; };

  test('the file is valid and every window is built', () => {
    expect(validate(loadModel('roof-windows.yaml'))).toEqual([]);
    for (const s of ['site.roofs[0].windows[0]', 'site.roofs[0].windows[1]', 'site.roofs[0].windows[2]', 'site.roofs[1].windows[0]'])
      expect(node(s, 'window')).toBeDefined();
  });

  test('gable: placed `up` the slope from the wall line, at `at` along the ridge, and the slope is cut there', () => {
    const [x, y] = mid('site.roofs[0].windows[0]');
    expect(x).toBeCloseTo(3, 2);
    const y0 = b.house.site.roofs[0].rect?.[1] ?? Math.min(...b.house.floors[1].walls.filter((w) => w.outer).map((w) => w.rect[1]));
    expect(y - y0).toBeCloseTo((1.2 + 1.4 / 2) * cos(40), 2);
    expect(hitsAt(main, x, y)).toEqual([]);                    // the hole
    expect(hitsAt(main, x + 1, y).length).toBeGreaterThan(0);  // beside it, whole
    const [xn, yn] = mid('site.roofs[0].windows[2]');          // the north slope's
    expect(xn).toBeCloseTo(6, 2);
    expect(yn).toBeGreaterThan(4);
    expect(hitsAt(main, xn, yn)).toEqual([]);
  });

  test('hip: on the long slope, clear of the hips, the slope cut', () => {
    const [x, y] = mid('site.roofs[1].windows[0]');
    expect(x).toBeCloseTo(16, 2);
    expect(y - 1).toBeCloseTo((0.8 + 0.5) * cos(30), 2);
    expect(hitsAt(wing, x, y)).toEqual([]);
    expect(hitsAt(wing, x + 1.5, y).length).toBeGreaterThan(0);
  });

  test('the attic\'s sloping ceiling has a hole under each window, lined up to the roof where it runs flat', () => {
    const ceil = b.nodes.find((n) => n.name === 'Ceiling')!;
    for (const s of ['site.roofs[0].windows[0]', 'site.roofs[0].windows[2]']) {
      const [x, y] = mid(s);
      expect(hitsAt(ceil, x, y)).toEqual([]);
      expect(hitsAt(ceil, x + 1, y).length).toBeGreaterThan(0);
    }
    // the first window reaches past the ceiling's flat part (2.4 m): the lining rises above it
    expect(bounds(ceil).max[2]).toBeGreaterThan(b.house.floors[1].z + 2.4 + 0.05);
  });

  test('flashing (roof metal) round the frame; frame takes its material', () => {
    expect(materials(node('site.roofs[0].windows[0]', 'window')).sort()).toEqual(['frame', 'glass', 'roof_metal']);
    expect(materials(node('site.roofs[0].windows[1]', 'window')).sort()).toEqual(['glass', 'roof_metal']);
    const q = bounds(node('site.roofs[0].windows[0]', 'window'));
    expect(q.max[0] - q.min[0]).toBeCloseTo(0.78 + 0.14, 2);
  });

  test('a window with an entity is a device in the twin', () => {
    const devs = (b.result as any).twin.devices as any[];
    expect(devs).toContainEqual(expect.objectContaining({ entity: 'binary_sensor.attic_roof_window', kind: 'window', object: 'Main window 1' }));
    expect(devs.filter((d) => d.kind === 'window')).toHaveLength(1);
  });
});

describe('roof_window ops', () => {
  test('add with frame and entity on a gable and a hip roof; set; remove; one key each', () => {
    const r = stage([
      { op: 'roof_window.add', roof: 'Main', side: 's', at: 6, up: 0.5, frame: 'roof_metal', entity: 'cover.loft_window', as: 'a' },
      { op: 'roof_window.add', roof: 'Wing', side: 'n', at: 15, up: 0.5, height: 0.9, as: 'b' },
      { op: 'roof_window.set', window: '@a', at: 6.5, entity: null },
      { op: 'roof_window.set', window: '@b', width: '90 cm' },
    ]);
    const roofs = r.document.raw().site.roofs;
    expect(roofs[0].windows[3]).toEqual({ side: 's', at: 6.5, up: 0.5, width: 0.78, height: 1.18, frame: 'roof_metal' });
    expect(roofs[1].windows[1]).toEqual({ side: 'n', at: 15, up: 0.5, width: 0.9, height: 0.9 });
    expect(r.changes.map((c: any) => c.op)).toEqual(['roof_window.add', 'roof_window.add', 'roof_window.set', 'roof_window.set']);
    const d = stage([{ op: 'roof_window.remove', window: 'Wing.windows[0]' }]);
    expect(d.document.raw().site.roofs[1].windows).toBeUndefined();
  });

  test('placement is checked on gable and hip: past the ridge, into a hip, a bad entity', () => {
    fails([{ op: 'roof_window.add', roof: 'Main', side: 's', at: 6, up: 4, height: 1.4 }], /past the ridge/);
    fails([{ op: 'roof_window.add', roof: 'Wing', side: 's', at: 12.8, up: 0.5 }], /clear of the hips/);
    fails([{ op: 'roof_window.add', roof: 'Wing', side: 'e', at: 4 }], /ridge runs along x/);
    fails([{ op: 'roof_window.add', roof: 'Main', at: 6, entity: 'nope' }], /entity/);
  });

  test('a file without roof windows builds as before: no ceiling holes, no window nodes', async () => {
    const plain = await buildModel('roof-windows.yaml', (raw) => { for (const r of raw.site.roofs) delete r.windows; });
    expect(plain.nodes.some((n) => /window \d/.test(n.name))).toBe(false);
    const ceil = plain.nodes.find((n) => n.name === 'Ceiling')!;
    expect(hitsAt(ceil, 3, 1.4).length).toBeGreaterThan(0);
  });
});

describe('the Openings tool\'s roof window spot', () => {
  test('centred on the pointer in the slope it is over, on gable and hip roofs; accepted by roof_window.add', async () => {
    const { roofWindowSpot } = await import('../src/app/tool-roofwin.ts');
    const { loadHouse } = await import('../src/core/index.ts');
    const { house } = loadHouse(TEXT, { dir: MODEL });
    const a = roofWindowSpot(house, 0, [6.02, 1.5])!;
    expect(a).toMatchObject({ side: 's', at: 6 });
    expect(a.up).toBeCloseTo(Math.round((1.65 / cos(40) - 0.59) * 20) / 20, 5);
    expect(roofWindowSpot(house, 0, [5, 7])!.side).toBe('n');
    const h = roofWindowSpot(house, 1, [16, 2])!;
    expect(h).toMatchObject({ side: 's', at: 16 });
    expect(roofWindowSpot(house, 1, [25, 2])).toBeNull();     // outside its walls
    const r = stage([a.cmd, h.cmd]);
    expect(r.document.raw().site.roofs[1].windows).toHaveLength(2);
  });
});
