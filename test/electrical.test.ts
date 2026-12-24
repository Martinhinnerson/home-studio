// Electrical layout (B9, #232): points load and build, the circuit report warns, the plan draws symbols and a legend.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse } from '../src/core/index.ts';
import { circuitReport } from '../src/core/electrical.ts';
import { build } from '../src/build.ts';
import { drawingSvg } from '../src/export/drawing.ts';
import type { SceneNode } from '../src/geom/scene.ts';

const FIX = join(import.meta.dir, 'fixtures/electrical/house.yaml');
const text = readFileSync(FIX, 'utf8');
const load = (t = text) => loadHouse(t, { lenient: true }).house;

test('points load on their wall face at their height, facing the room', () => {
  const h = load(), pts = h.floors[0].electrical!;
  expect(pts.length).toBe(15);
  const sw = pts.find((p) => p.id === 'sw-hall')!;      // south outer wall, out: s -> on the inside (north) face
  expect(sw).toMatchObject({ type: 'switch', gang: 2, height: 1.0, normal: [0, 1] });
  expect(sw.at[0]).toBeCloseTo(2.4); expect(sw.at[1]).toBeCloseTo(0.15);
  const porch = pts.find((p) => p.id === 'o-porch')!;   // outdoor: the outside face
  expect(porch.normal).toEqual([0, -1]);
  expect(porch.at[1]).toBeCloseTo(-0.15);
  expect(pts.find((p) => p.id === 'sw-kitchen')!.normal).toEqual([1, 0]);   // side: e on a north-south wall
  expect(pts.find((p) => p.id === 'o-hall')!.height).toBe(0.2);             // the outlet default
  expect(h.circuits!.map((c) => c.id)).toEqual(['W1', 'W2', 'W3']);
});

test('bad points and duplicate ids are refused with their place', () => {
  expect(() => loadHouse(text.replace('offset: 2.4, gang: 2}', 'offset: 9, gang: 2}'))).toThrow(/walls\[0\]\.electrical\[0\].*off the wall/);
  expect(() => loadHouse(text.replace('id: o-hall,', 'id: o-sofa,'))).toThrow(/given twice/);
  expect(() => loadHouse(text.replace('type: tv,', 'type: toaster,'))).toThrow();
});

test('the circuit report counts points and warns', () => {
  const r = circuitReport(load());
  const w1 = r.circuits.find((c) => c.id === 'W1')!;
  expect(w1.counts.outlet).toBe(5);
  expect(w1.lamps.map((l) => l.uid)).toEqual(['ground:lamp:living-ceiling', 'ground:lamp:hall']);
  expect(r.warnings.map((w) => w.code)).toEqual(['outdoor_no_rcd']);
  expect(r.lowVoltage.map((p) => p.id).sort()).toEqual(['net-living', 'pir-hall', 'tv-living']);
  const loose = circuitReport(load(text.replace('points: [o-sofa, o-tv, o-reading, o-desk, o-hall]', 'points: [o-sofa, o-tv, ghost]')), { maxPoints: 2 });
  const codes: string[] = loose.warnings.map((w) => w.code);
  for (const c of ['no_circuit', 'unknown_point', 'too_many_points']) expect(codes).toContain(c);
  expect(loose.unassigned.map((p) => p.id)).toContain('o-reading');
});

test('build: a plate node per point, and twin entries with circuits', async () => {
  const r = await build(load(), { readFile: async () => { throw new Error('no files'); }, now: new Date(0), lenient: true });
  const nodes: SceneNode[] = [];
  const walk = (n: SceneNode) => { if (n.extras?.role === 'electrical') nodes.push(n); n.children?.forEach(walk); };
  r.nodes.forEach(walk);
  expect(nodes.length).toBe(15);
  const sw = nodes.find((n) => n.extras!.uid === 'sw-kitchen')!;
  expect(sw.mesh!.triangles()).toBeGreaterThan(0);
  expect(sw.loc![2]).toBeCloseTo(1.0);
  const tw = r.twin.electrical as { points: Record<string, unknown>[]; circuits: Record<string, unknown>[] };
  expect(tw.points.find((p) => p.id === 'o-sofa')).toMatchObject({ type: 'outlet', circuit: 'W1', floor: 'ground' });
  expect(tw.circuits[0]).toMatchObject({ id: 'W1', fuse: 10, rcd: true });
  expect((r.twin.devices as unknown[]).length).toBe(0);    // points are not taken for devices
});

test('electrical plan: symbols with heights and circuits, switch links, legend', () => {
  const d = drawingSvg(load(), { electrical: true, layers: ['rooms', 'walls', 'labels'] });
  expect(d.floorName).toBe('Ground · Electrical');
  expect(d.fileName).toContain('electrical');
  expect(d.svg.match(/data-point="/g)!.length).toBe(15);
  expect(d.svg).toContain('data-point="o-porch" data-type="outlet" data-circuit="W3"');
  expect(d.svg).toContain('data-height="1000"');
  expect(d.svg).toContain('data-link="sw-living>ground:lamp:living-ceiling"');
  expect(d.svg).toContain('data-legend="electrical"');
  for (const id of ['W1', 'W2', 'W3']) expect(d.svg).toContain(`data-circuit-row="${id}"`);
  expect(d.svg).toContain('data-fusebox');
  expect(drawingSvg(load(), {}).svg).not.toContain('data-electrical');
});

test('CLI: electrical --json', () => {
  const p = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'electrical', FIX, '--json', '--max-points', '3']);
  expect(p.exitCode).toBe(0);
  const j = JSON.parse(p.stdout.toString());
  expect(j.circuits.length).toBe(3);
  expect(j.warnings.map((w: { code: string }) => w.code)).toContain('too_many_points');
});
