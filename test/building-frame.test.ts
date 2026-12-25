// #603: a detached building with a place of its own (`buildings: [{name, at, rot}]`). The guard (docs/design/buildings.md):
// a cottage turned a quarter by rewriting its numbers (building.turn) and the same cottage turned by its frame
// (building.place) must give the same thing in every output. One row per output; a place that forgets the frame fails.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { build, structureErrors } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { toOwn, toSite, type SiteFrame } from '../src/core/frame.ts';
import { HouseDocument } from '../src/core/document.ts';
import { normalize } from '../src/core/normalize.ts';
import type { House } from '../src/core/spec.ts';
import { validate } from '../src/core/validate.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { groundAt, solveTerrain } from '../src/geom/terrain.ts';
import { lawnPieces } from '../src/geom/site-features.ts';
import { buildingHoles } from '../src/geom/terrain-mesh.ts';
import { highestGround, soilWarnings } from '../src/geom/settle.ts';
import { encroachments, houseFootprints } from '../src/geom/setbacks.ts';
import { obstacles } from '../src/geom/planting.ts';
import { runoffBarriers } from '../src/geom/runoff-barriers.ts';
import { exteriorDoors } from '../src/geom/runoff.ts';
import { terrainProfile } from '../src/geom/terrain-profile.ts';
import { studyDay } from '../src/core/sun-study.ts';
import { houseElements, runFilter } from '../src/core/spatial-filter.ts';
import { houseChecks } from '../src/core/house-checks.ts';
import { terrainFindings } from '../src/core/inspect/terrain.ts';
import { analyseFoundation, buildingAlone } from '../src/geom/foundation.ts';
import { sectionSvg } from '../src/export/section.ts';
import { writeIfc } from '../src/export/ifc.ts';
import { ifcPlaces } from './ifc-places.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { COTTAGE } from './fixtures/building/cottage-text.ts';

type P = [number, number];
const readFile = async (p: string) => new Uint8Array(await Bun.file(join(import.meta.dir, '..', p.startsWith('library:') ? `library/${p.slice(8)}` : p)).arrayBuffer());
const run = (text: string, ...cmds: unknown[]) => stageCommands(text, cmds as any).document.toString();
const read = (text: string): House => normalize(HouseDocument.parse(text).raw());
const SLOPE = COTTAGE.replace('  plot: [-30, -20, 40, 30]\n', '  plot: [-30, -20, 40, 30]\n  terrain: {corners: [-0.5, 0.6, 1.5, 0]}\n  features:\n    - {type: lawn, name: Lawn, points: [[-20, -15], [35, -15], [35, 25], [-20, 25]]}\n');
const LAWN = COTTAGE.replace('  plot: [-30, -20, 40, 30]\n', '  plot: [-30, -20, 40, 30]\n  features:\n    - {type: lawn, name: Lawn, points: [[-20, -15], [35, -15], [35, 25], [-20, 25]]}\n');

/** What a build is made of, where it stands on the site: per material the volume and its first moments. How a face is
 *  split into triangles, a floor into strips (the builder cuts along x) or which node a thing hangs under makes no difference. */
async function solids(house: House): Promise<Record<string, number[]>> {
  const r = await build(house, { readFile, now: new Date(0) }), out: Record<string, number[]> = {};
  const walk = (n: SceneNode, up: (p: number[]) => number[]) => {
    const a = ((n.rot ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), l = n.loc ?? [0, 0, 0], k = n.scale ?? [1, 1, 1];
    const at = (p: number[]) => { const x = p[0]! * k[0]!, y = p[1]! * k[1]!; return up([l[0]! + x * c - y * s, l[1]! + x * s + y * c, l[2]! + p[2]! * k[2]!]); };
    for (const [m, g] of n.mesh?.groups ?? []) for (let i = 0; i < g.pos.length; i += 9) {
      const [p, q, t] = [0, 3, 6].map((o) => at([g.pos[i + o]!, g.pos[i + o + 1]!, g.pos[i + o + 2]!])) as [number[], number[], number[]];
      // the tetrahedron from the origin: over a closed solid these add up to its volume and its first moments
      const vol = (p[0]! * (q[1]! * t[2]! - q[2]! * t[1]!) - p[1]! * (q[0]! * t[2]! - q[2]! * t[0]!) + p[2]! * (q[0]! * t[1]! - q[1]! * t[0]!)) / 6;
      const sum = (out[m.name] ??= [0, 0, 0, 0]);
      sum[0]! += vol;
      for (const e of [0, 1, 2]) sum[1 + e]! += (vol * (p[e]! + q[e]! + t[e]!)) / 4;
    }
    for (const ch of n.children ?? []) walk(ch, at);
  };
  for (const n of r.nodes) walk(n, (p) => p);
  return out;
}
const area = (ps: P[][]) => ps.reduce((t, p) => t + Math.abs(p.reduce((s, q, i) => { const n = p[(i + 1) % p.length]!; return s + q[0] * n[1] - n[0] * q[1]; }, 0)) / 2, 0);
const inside = (p: P, q: P[]) => { let c = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if ((q[i]![1] > p[1]) !== (q[j]![1] > p[1]) && p[0] < ((q[j]![0] - q[i]![0]) * (p[1] - q[i]![1])) / (q[j]![1] - q[i]![1]) + q[i]![0]) c = !c; return c; };
/** Which points of a grid over the cottage lie in a set of areas. */
const cover = (ps: P[][]) => { let out = ''; for (let y = -6.03; y < 12; y += 0.37) for (let x = 6.01; x < 24; x += 0.37) out += ps.some((q) => inside([x, y], q)) ? 1 : 0; return out; };

// on the slope it stands on the highest ground, so its façade runs down to the ground on the other sides; and it has a
// shed's empty space (no room) that is cut out of the ground too
const SETTLED = run(SLOPE, { op: 'building.settle', building: 'Cottage' });
const BARE = LAWN.replace(/      - \{key: kitchen.*\n/, '').replace(/^constraints:\n.*\n?/m, '').replace(/^    dimensions:\n(      .*\n)+/m, '');
for (const [ground, text] of [['flat', LAWN], ['sloping', SLOPE], ['sloping, settled', SETTLED], ['flat, no kitchen', BARE]] as const) {
  describe(`rewritten numbers and a frame agree on ${ground} ground`, () => {
    for (const deg of [90, 180, -90]) {
      const texts = [run(text, { op: 'building.turn', building: 'Cottage', deg }), run(text, { op: 'building.place', building: 'Cottage', rot: deg })];
      const [A, B] = texts.map(read) as [House, House], raws = new Map([[A, texts[0]!], [B, texts[1]!]]);
      const row = (name: string, f: (h: House) => unknown) => test(`${name}, ${deg}`, async () => expect(await f(B)).toEqual(await f(A)));
      row('the floors\' levels', (h) => h.floors.map((f) => f.z));
      test(`the model, ${deg}`, async () => {
        const [a, b] = [await solids(A), await solids(B)], off: string[] = [];
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
          const [p, q] = [a[k] ?? [0], b[k] ?? [0]], d = Math.max(...Array.from({ length: 4 }, (_, i) => Math.abs((p[i] ?? 0) - (q[i] ?? 0)) / Math.max(1, Math.abs(p[i] ?? 0))));
          if (d > 0.01) off.push(`${k}: ${p.slice(0, 4).map((v) => v.toFixed(3))} / ${q.slice(0, 4).map((v) => v.toFixed(3))}`);
        }
        expect(off).toEqual([]);
      });
      row('what the ground is cut out for', (h) => cover(buildingHoles(h) as P[][]));
      row('the lawn', (h) => cover(lawnPieces(h, h.site.features![0]!) as P[][]));
      row('the lawn\'s area', (h) => Math.round(area(lawnPieces(h, h.site.features![0]!) as P[][]) * 10));
      // slice 4: checks and figures
      const PARCEL = { outline: [[-30, -20], [24, -20], [24, 30], [-30, 30]] as P[], setbacks: { default: 4, edges: {}, count_eaves: true } };
      const round = (v: unknown, n = 100): unknown => (typeof v === 'number' ? Math.round((v + 0.0137) * n) / n + 0 : Array.isArray(v) ? v.map((x) => round(x, n)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, round(x, n)])) : v);
      row('setbacks', (h) => encroachments(PARCEL as any, houseFootprints(h, { eaves: true })).map((e: any) => round({ building: e.building, area: area([e.poly]), edges: e.edges, status: e.status })));
      row('the footprint', (h) => cover(houseFootprints(h).map((f) => f.poly as P[])));
      row('where plants keep off', (h) => cover(obstacles(h).house as P[][]));
      row('run-off barriers', (h) => cover(runoffBarriers(h).solid as P[][]));
      row('outer doors and which way they face', (h) => round(exteriorDoors(h).map((d) => [d.id.split('.ops')[0], d.at, d.normal, d.facing]), 20));
      row('a ground profile through it', (h) => round(terrainProfile(h, [[6, 2.2], [25, 3.9]]).crossings.filter((c: any) => c.kind === 'building').map((c: any) => [c.id, c.from, c.to, c.z0]), 20));
      row('sun hours per window', (h) => studyDay({ ...h, floors: h.floors }, '2026-06-21', { latitude: 59, longitude: 18, north: 20, tz: 2 }, 30).windows.map((w) => [w.id.split('.walls')[0], w.bearing, w.hours, w.unobstructedHours]));
      row('west-facing windows and doors', (h) => { const raw = HouseDocument.parse(raws.get(h)!).raw(); return houseElements(h, raw).filter((e) => e.facing !== undefined).map((e) => [e.id, e.facing]).sort(); });
      row('what is near a thing in the garden', (h) => { const raw = HouseDocument.parse(raws.get(h)!).raw(), els = houseElements(h, raw); const sofa = els.find((e) => e.id === 'cottage-sofa')!; const post = { ...sofa, id: 'post', frame: undefined, at: [15.5, 3] as P }; return runFilter({ near: { target: 'post', distance: 3 } }, h, raw, undefined, [...els, post]).rows.map((m) => m.id).sort(); });
      row('far off the plot', (h) => houseChecks({ ...h, site: { ...h.site, plot: [-30, -20, 7, 7] } } as House).map((c: any) => [c.code, c.floor, c.kind]).sort());
      row('ground through a floor', (h) => terrainFindings(h).map((x: any) => [x.floor, x.what ?? x.kind, x.severity]).sort());
      // slice 5: exports
      for (const [name, from, to, look] of [['along', [5, 2.2], [24, 3.9], 'left'], ['across', [14, -4], [15.5, 9], 'right'], ['in front of', [6, -5], [24, -4], 'left']] as [string, P, P, 'left' | 'right'][])
        row(`a section ${name} it`, (h) => {
          const d = sectionSvg(h, { id: 'a', name: 'A', from, to, look, depth: 12 } as any, { sheet: 'A1' });
          const list = (v: unknown[]) => v.map((x) => JSON.stringify(round(x, 50))).sort();
          return { cut: list(d.pieces.map((p) => [p.kind, p.floor, p.s0, p.s1, p.z0, p.z1])), beyond: list(d.beyond.map((b) => [b.floor, b.distance])), ceilings: d.ceilings.length, seen: list(d.seen.map((x) => [x.kind, x.cut])), levels: round(d.levels), ground: round(d.ground.length) };
        });
      row('IFC: where each kind of thing stands', async (h) => ifcPlaces(writeIfc(h, await build(h, { readFile, now: new Date(0) }), { name: 't', now: new Date(0) })));
      row('its own foundation', (h) => { const b = buildingAlone(h, 'Cottage'), r = analyseFoundation(b.house, { type: 'piers' }, b.ground)!; return round([r.exposed, r.cut, r.fill, r.holes, r.piers, r.doors.map((d) => [d.id.split('.ops')[0], d.kind, d.rise])], 20); });
      row('doors under the soil', (h) => soilWarnings(h).map((w) => w.replace(/at [\d.]+ m:/, 'at its place:')));   // along the wall in the building's own metres
    }
  });
}

describe('a cottage at 336 degrees', () => {
  const text = run(LAWN, { op: 'building.turn', building: 'Cottage', deg: -24 }), h = read(text), f = h.floors.find((x) => x.id === 'cottage')!, frame = f.frame!;

  test('its place is written once, turned about its middle, and its floors stay as they were', () => {
    expect(frame.rot).toBe(336);
    const [x, y] = toSite(frame, [15.5, 3]);
    expect([Math.round(x * 100) / 100, Math.round(y * 100) / 100]).toEqual([15.5, 3]);
    expect(text).toContain('- {from: [12, 1], to: [19, 1], outer: true, id: w-south, confirmed: all');
    expect(h.floors.find((x) => x.id === 'cottage_up')!.frame).toEqual(frame);
    expect(h.floors[0]!.frame).toBeUndefined();
    expect(validate(HouseDocument.parse(text).raw())).toEqual([]);
    expect(structureErrors(h)).toEqual([]);
  });

  test('walls, roof, chimney and posts turn as one: the model is the straight one, moved', async () => {
    const r = await build(h, { readFile, now: new Date(0) }), s = await build(read(LAWN), { readFile, now: new Date(0) });
    const root = (b: typeof r, id: string) => b.nodes.find((n) => n.name === `floor_${id}`)!;
    expect(root(r, 'cottage')).toMatchObject({ loc: [frame.at[0], frame.at[1], 0], rot: 336 });
    expect(root(r, 'ground').loc).toBeUndefined();
    const outside = (b: typeof r, id: string) => (root(b, id).children!.find((n) => n.extras?.exterior === id)?.children ?? []).map((n) => String(n.extras?.src ?? ''));
    expect(outside(r, 'cottage_up').filter((x) => x.includes('roofs[1]')).length).toBeGreaterThan(0);
    expect(outside(r, 'cottage')).toContain('roof.roofs[2].posts');
    expect(outside(r, 'ground').some((x) => /roofs\[[12]\]/.test(x))).toBe(false);
    expect(r.stats.triangles).toBeGreaterThan(s.stats.triangles * 0.9);
  });

  test('the ground is cut out under the turned walls and nowhere else', () => {
    const holes = buildingHoles(h) as P[][], hit = (p: P) => holes.some((q) => inside(p, q));
    expect(hit(toSite(frame, [12.5, 1.5]) as P)).toBe(true);
    expect(hit(toSite(frame, [18.7, 4.7]) as P)).toBe(true);
    expect(hit([12.2, 1.2])).toBe(false);                       // a corner of where it stood straight
    expect(hit(toSite(frame, [11.5, 3]) as P)).toBe(false);
  });

  test('the site plan draws it turned, with its name upright', () => {
    const svg = sitePlanSvg(h);
    expect(svg).toContain(`<g transform="translate(${frame.at[0]} ${frame.at[1]}) rotate(336)">`);
    expect(svg).toMatch(/translate\(15\.5 3\) scale\(1 -1\)"[^>]*>Cottage</);
  });
});

describe('the commands of a building with a place', () => {
  const at = (text: string, name = 'Cottage'): SiteFrame | undefined => read(text).floors.find((f) => f.building === name)?.frame;
  const base = run(COTTAGE, { op: 'building.place', building: 'Cottage', rot: 336 }), was = at(base)!;

  test('move and turn change its place only', () => {
    const moved = run(base, { op: 'building.move', building: 'Cottage', by: [2, -1] });
    expect(at(moved)).toEqual({ at: [Math.round((was.at[0] + 2) * 1000) / 1000, Math.round((was.at[1] - 1) * 1000) / 1000], rot: 336 });
    expect(at(run(base, { op: 'building.turn', building: 'Cottage', deg: 90 }))!.rot).toBe(66);
    const rest = (t: string) => { const { buildings: _, ...r } = HouseDocument.parse(t).raw() as any; return r; };
    expect(rest(moved)).toEqual(rest(COTTAGE));
  });
  test('a copy gets a place of its own', () => {
    const t = run(base, { op: 'building.copy', building: 'Cottage', name: 'Guest', by: [0, 12] });
    expect(at(t)).toEqual(was);
    expect(at(t, 'Guest')).toEqual({ at: [was.at[0], Math.round((was.at[1] + 12) * 1000) / 1000], rot: 336 });
  });
  test('a rename and a delete take the entry along', () => {
    expect(at(run(base, { op: 'building.set', building: 'Cottage', name: 'Sauna' }), 'Sauna')).toEqual(was);
    expect((HouseDocument.parse(run(base, { op: 'building.delete', building: 'Cottage', drop_refs: true })).raw() as any).buildings).toBeUndefined();
  });
  test('its floors cannot join the house, whose numbers mean another place', () => {
    expect(() => run(base, { op: 'building.set', building: null, floor: 'cottage_up' })).toThrow(/own metres/);
  });
  test('a pad and the level follow the turned footprint', () => {
    const b = run(SLOPE, { op: 'building.place', building: 'Cottage', rot: 336 }), h = read(b), f = h.floors.find((x) => x.id === 'cottage')!;
    expect(highestGround(h.site, [11.8, 0.8, 19.2, 5.2], f.frame)).not.toBeCloseTo(highestGround(h.site, [11.8, 0.8, 19.2, 5.2]), 3);
    const t = read(run(b, { op: 'building.settle', building: 'Cottage' }, { op: 'building.pad', building: 'Cottage', margin: 0.5 }));
    const floor = t.floors.find((x) => x.id === 'cottage')!, grid = solveTerrain(t.site)!;
    for (const p of [[12, 1], [19, 1], [19, 5], [12, 5], [15, 3]]) expect(Math.abs(groundAt(grid, ...toSite(floor.frame, p)) - floor.z)).toBeLessThan(0.02);
  });
});

test('a wrong place is said', () => {
  const bad = (b: unknown) => () => normalize({ ...(HouseDocument.parse(COTTAGE).raw() as any), buildings: b });
  expect(bad([{ name: 'Shed', rot: 10 }])).toThrow(/no floor has building: Shed/);
  expect(bad([{ name: 'Cottage' }, { name: 'Cottage' }])).toThrow(/twice/);
  expect(bad([{ name: 'Cottage', angle: 10 }])).toThrow(/'angle' is not a key/);
  expect(bad([{ name: 'Cottage', at: [1] }])).toThrow(/at: \[x, y\]/);
  expect(bad([{ name: 'Cottage', at: [0, 0], rot: 360 }])().floors.every((f) => !f.frame)).toBe(true);
});

test('there and back', () => {
  const f = { at: [14.2, -6.5] as P, rot: 336 };
  for (const p of [[0, 0], [8.1, 4], [-3, 7.5]]) { const q = toOwn(f, toSite(f, p)); expect(Math.hypot(q[0] - p[0]!, q[1] - p[1]!)).toBeLessThan(1e-9); }
  expect(toSite({ at: [1, 2], rot: 90 }, [3, 4])).toEqual([-3, 5]);
});

test('things of a building placed far from its own origin are not far off the plot', () => {
  const far = run(COTTAGE.replace('plot: [-30, -20, 40, 30]', 'plot: [290, 290, 340, 330]').replace(/  - id: ground[\s\S]*?(?=  - id: cottage\n)/, ''), { op: 'building.place', building: 'Cottage', at: [300, 300], rot: 336 });
  expect(houseChecks(read(far)).filter((c) => c.code === 'far-off')).toEqual([]);
});
