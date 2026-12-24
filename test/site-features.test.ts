// Garden features (site.features): reading them (defaults, uids, errors), their geometry (paths at
// their width, fence posts, gates, lawns with holes, ponds cut into the ground) and the site plan.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadHouse, validate } from '../src/core/index.ts';
import { HouseDocument } from '../src/core/document.ts';
import type { House, SiteFeature } from '../src/core/spec.ts';
import { Materials } from '../src/geom/materials.ts';
import type { SceneNode } from '../src/geom/scene.ts';
import { buildFeature, fencePosts, railingRuns, footprint, gateFrames, lawnPieces } from '../src/geom/site-features.ts';
import { areaMinus, areaOf, fillet, lengthOf, stripQuads, type P } from '../src/geom/site-shape.ts';
import { build } from '../src/build.ts';
import { applyCommands } from '../src/app/commands.ts';
import { sitePlanSvg } from '../src/app/plan-site.ts';
import { sitePreview } from '../src/cli/render-plan.ts';
import { featureSvg } from '../src/app/plan-site.ts';
import { widthSides } from '../src/geom/site-features.ts';

const FIX = join(import.meta.dir, 'fixtures/site/garden.yaml');
const garden = () => loadHouse(readFileSync(FIX, 'utf8')).house;

const HOUSE = (features: unknown[], extra = '') => `house: T
site:
  grade: -0.3
  plot: [-10, -10, 20, 20]
${extra}  features: ${JSON.stringify(features)}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [6, 0], outer: true}, {from: [6, 0], to: [6, 4], outer: true}, {from: [6, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 6, 4]]}]
`;
const load = (features: unknown[], lenient = false) => loadHouse(HOUSE(features), { lenient }).house;
// normalize's own errors (the schema's come first when not lenient)
const fail = (features: unknown[]) => { try { load(features, true); } catch (e) { return (e as Error).message; } return 'no error'; };
const one = (f: Record<string, unknown>) => load([f]).site.features![0];

function bounds(n: SceneNode) {
  const b = n.mesh!.bounds()!;
  const l = n.loc ?? [0, 0, 0];
  return { min: b.min.map((v, i) => v + l[i]), max: b.max.map((v, i) => v + l[i]) };
}
const tris = (n: SceneNode) => n.mesh!.triangles();

describe('reading site.features', () => {
  test('defaults, uids and the outline counter-clockwise', () => {
    const h = load([
      { type: 'path', points: [[0, -5], [10, -5]] },
      { type: 'fence', id: 'f1', points: [[0, 0], [0, 10]] },
      { type: 'lawn', name: 'Back lawn', points: [[0, 0], [0, 10], [10, 0]] },
      { type: 'paving', pattern: 'gravel', points: [[0, 0], [1, 0], [1, 1]] },
    ]);
    const [p, f, l, pv] = h.site.features!;
    expect(p).toMatchObject({ uid: 'site:path:path', src: 'site.features[0]', shape: 'line', width: 0.9, radius: 0.9, material: 'slabs', z: 0, closed: false });
    expect(f).toMatchObject({ uid: 'f1', style: 'picket', height: 1.2, spacing: 2, radius: 0 });
    expect(l).toMatchObject({ uid: 'site:lawn:back-lawn', name: 'Back lawn', shape: 'area', closed: true, material: 'lawn' });
    expect(l.points).toEqual([[10, 0], [0, 10], [0, 0]]);            // turned counter-clockwise
    expect(pv).toMatchObject({ pattern: 'gravel', material: 'gravel' });
  });

  test('a house without features has no features key (old houses read as before)', () => {
    const h = loadHouse(HOUSE([]).replace('  features: []\n', '')).house;
    expect('features' in h.site).toBe(false);
  });

  test('a line whose last point is its first is closed', () => {
    expect(one({ type: 'hedge', points: [[0, 0], [4, 0], [4, 4], [0, 0]] })).toMatchObject({ closed: true, points: [[0, 0], [4, 0], [4, 4]] });
  });

  test('clear errors', () => {
    expect(fail([{ type: 'sauna', points: [[0, 0], [1, 1]] }])).toContain('site.features[0]: unknown feature type "sauna" (one of path, road');
    expect(fail([{ type: 'path', style: 'picket', points: [[0, 0], [1, 1]] }])).toContain("site.features[0] (path): 'style' is only for fence");
    expect(fail([{ type: 'path', colour: 'red', points: [[0, 0], [1, 1]] }])).toContain("'colour' is not a key of a garden feature");
    expect(fail([{ type: 'lawn', points: [[0, 0], [1, 1]] }])).toContain('points must be a list of at least 3');
    expect(fail([{ type: 'bed', points: [[0, 0], [2, 2], [2, 0], [0, 2]] }])).toContain('its outline crosses itself');
    expect(fail([{ type: 'path', points: [[0, 0], [1, 'a']] }])).toContain('points[1] must be [x, y]');
    expect(fail([{ type: 'path', width: 0, points: [[0, 0], [1, 1]] }])).toContain('width must be more than 0');
    expect(fail([{ type: 'deck', level: 'attic', points: [[0, 0], [1, 0], [1, 1]] }])).toContain("level: no floor 'attic'");
    expect(fail([{ type: 'deck', steps: 'up', points: [[0, 0], [1, 0], [1, 1]] }])).toContain('steps.side must be one of n, s, e, w');
    expect(fail([{ type: 'fence', points: [[0, 0], [5, 0]], gates: [{ at: 4.8 }] }])).toContain('gates[0] (4.30 to 5.30 m along) is not on the line');
    expect(fail([{ type: 'fence', points: [[0, 0], [9, 0]], gates: [{ at: 3 }, { at: 3.5 }] }])).toContain('the gates at 3 and 3.5 m overlap');
    expect(fail([{ type: 'fence', points: [[0, 0], [9, 0]], gates: [{ at: 3, entity: 'Gate' }] }])).toContain('gates[0].entity must be an entity id');
    expect(fail([{ id: 'x', type: 'path', points: [[0, 0], [1, 1]] }, { id: 'x', type: 'path', points: [[0, 0], [1, 1]] }])).toContain("id 'x' is given twice");
  });

  test('the schema knows features and their gates', () => {
    expect(validate(HouseDocument.parse(readFileSync(FIX, 'utf8')).raw())).toEqual([]);
    const bad = HouseDocument.parse(HOUSE([{ type: 'fence', points: [[0, 0], [5, 0]], gates: [{ at: 2, side: 'x' }] }])).raw();
    expect(validate(bad).map((p) => p.path)).toEqual(['site.features[0].gates[0].side']);
  });
});

describe('plane geometry', () => {
  test('areaMinus: a square minus two overlapping squares and a circle', () => {
    const sq = (a: number, b: number, c: number, d: number): P[] => [[a, b], [c, b], [c, d], [a, d]];
    expect(areaOf(areaMinus([sq(0, 0, 10, 10)], [sq(2, 2, 4, 4), sq(3, 3, 6, 6)]))).toBeCloseTo(100 - 4 - 9 + 1, 9);
    const circle = Array.from({ length: 48 }, (_, i) => [5 + 2 * Math.cos((i / 48) * 2 * Math.PI), 5 + 2 * Math.sin((i / 48) * 2 * Math.PI)] as P);
    expect(areaOf(areaMinus([sq(0, 0, 10, 10)], [circle]))).toBeCloseTo(100 - Math.abs(areaOf([circle])), 9);
  });

  test('a rounded path keeps its width: area = length x width', () => {
    const line = fillet([[0, 0], [10, 0], [10, 10]], 2, false);
    expect(areaOf(areaMinus(stripQuads(line, 1, false), []))).toBeCloseTo(lengthOf(line) * 1, 6);
  });
});

describe('building features', () => {
  const mats = new Materials();

  test('a path lies on the garden at its width, just above the grade', () => {
    const h = load([{ type: 'path', points: [[0, -5], [10, -5]], width: 1.2 }]);
    const [n] = buildFeature(h, h.site.features![0], mats);
    const b = bounds(n);
    expect(b.min[0]).toBeCloseTo(0, 6); expect(b.max[0]).toBeCloseTo(10, 6);
    expect(b.max[1] - b.min[1]).toBeCloseTo(1.2, 6);
    expect(b.max[2]).toBeCloseTo(-0.3 + 0.03, 6);
    expect(n.extras).toMatchObject({ role: 'ground_item', src: 'site.features[0]', uid: 'site:path:path', feature: 'path' });
  });

  test('a road draws white centre dashes: along a straight and a curved road, none for centre: none', () => {
    const build = (f: Record<string, unknown>) => { const h = load([{ type: 'road', width: 4, ...f }]); return buildFeature(h, h.site.features![0], mats)[0]; };
    const tris = (n: SceneNode) => [...n.mesh!.groups.values()].map((g) => g.pos.length / 9);
    expect(one({ type: 'road', points: [[0, -8], [10, -8]] }).centre).toBe('dashed');
    const straight = build({ points: [[0, -8], [15, -8]] });         // 15 m: dashes at 0, 3, 6, 9, 12
    const none = build({ points: [[0, -8], [15, -8]], centre: 'none' });
    expect(none.mesh!.groups.size).toBe(1);
    expect(straight.mesh!.groups.size).toBe(2);
    const [roadTris, dashTris] = tris(straight);
    expect(roadTris).toBe(tris(none)[0]);
    expect(dashTris).toBe(5 * 12);                                   // 5 dashes x 12 triangles (a box)
    // they are thin strips 1-4 mm over the road's surface (under a driveway's mouth, #520), 10 cm wide
    const dash = [...straight.mesh!.groups.values()][1].pos;
    const zs = dash.filter((_, i) => i % 3 === 2), ys = dash.filter((_, i) => i % 3 === 1);
    expect(Math.min(...zs)).toBeCloseTo(0.02 + 0.001, 3);
    expect(Math.max(...zs)).toBeCloseTo(0.02 + 0.004, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(0.1, 3);
    // a curved road: the dashes follow the bend, so they leave the straight line
    const curved = build({ points: [[0, -8], [10, -8], [10, 2]], radius: 4 });
    const cd = [...curved.mesh!.groups.values()][1];
    expect(cd.pos.length / 9).toBeGreaterThan(dashTris / 2);
    const [lx, ly] = curved.loc!;
    const curve = cd.pos.some((v, i) => i % 3 === 0 && v + lx > 9.5) && cd.pos.some((v, i) => i % 3 === 1 && v + ly > -7);
    expect(curve).toBe(true);
    // a solid line is one strip
    expect(tris(build({ points: [[0, -8], [15, -8]], centre: 'solid' }))[1]).toBe(12);
    // the key is for roads only
    expect(fail([{ type: 'path', points: [[0, 0], [1, 0]], centre: 'solid' }])).toContain("'centre' is only for road");
    expect(fail([{ type: 'road', points: [[0, 0], [1, 0]], centre: 'double' }])).toContain('centre must be one of');
  });

  test('fence posts: at the ends, the corners and no more than spacing apart; a gate adds its own', () => {
    expect(fencePosts(one({ type: 'fence', points: [[0, 0], [10, 0]] }))).toHaveLength(6);
    expect(fencePosts(one({ type: 'fence', points: [[0, 0], [10, 0], [10, 3]] }))).toHaveLength(6 + 2);
    expect(fencePosts(one({ type: 'fence', points: [[0, 0], [10, 0]], spacing: 2.5 }))).toHaveLength(5);
    // a 1 m gate in the middle: runs of 4.5 m on either side, 3 spans each
    const g = one({ type: 'fence', points: [[0, 0], [10, 0]], gates: [{ at: 5 }] });
    const posts = fencePosts(g);
    expect(posts).toHaveLength(8);
    expect(posts.some(([x]) => Math.abs(x - 4.5) < 1e-6) && posts.some(([x]) => Math.abs(x - 5.5) < 1e-6)).toBe(true);
  });

  test('a gate with an entity is its own node on its hinge that the viewer swings', () => {
    const h = load([{ type: 'fence', name: 'Fence', points: [[0, 0], [10, 0]], gates: [{ at: 5, entity: 'binary_sensor.gate', opens: 'right', swing: 100 }] }]);
    const f = h.site.features![0];
    const nodes = buildFeature(h, f, mats);
    expect(nodes.map((n) => n.name)).toEqual(['Fence', 'Fence gate']);
    const gate = nodes[1];
    expect(gate.loc![0]).toBeCloseTo(4.515, 6);
    expect(gate.rot).toBeCloseTo(0, 6);
    expect(gate.extras).toMatchObject({ role: 'ground_item', kind: 'door', entity_id: 'binary_sensor.gate', swing: -100, src: 'site.features[0].gates[0]', uid: 'site:fence:fence:gate-1' });
    expect(gateFrames({ ...f, gates: [{ ...f.gates![0], hinge: 'end', opens: 'right' }] })[0]).toMatchObject({ sign: 1, angle: 180 });
    // the fence's runs stop at the gap
    const b = bounds(nodes[0]);
    expect(b.max[0]).toBeCloseTo(10.045, 3);
  });

  test('a lawn is the ground minus the house and everything on it', () => {
    const h = load([
      { type: 'lawn', points: [[-5, -5], [15, -5], [15, 10], [-5, 10]], radius: 0 },
      { type: 'path', points: [[-5, -3], [15, -3]], width: 1, radius: 0 },
      { type: 'bed', points: [[8, 0], [10, 0], [10, 2], [8, 2]] },
      { type: 'fence', points: [[-5, 9], [15, 9]] },
    ]);
    const lawn = h.site.features![0];
    const area = areaOf(lawnPieces(h, lawn));
    // the house's walls and rooms reach 0.15 outside its centre lines
    expect(area).toBeCloseTo(20 * 15 - 20 * 1 - 4 - 6.3 * 4.3, 3);
    const [n] = buildFeature(h, lawn, mats);
    expect(bounds(n).max[2]).toBeCloseTo(-0.29, 6);
    expect(n.mesh!.triangles()).toBeGreaterThan(4);
  });

  test('a ramp is cut out of a lawn over it, walls included, as out of the ground plate', () => {
    const ramp = { name: 'Ramp', points: [[-4, -3], [4, -3]], from: 0, to: -1, width: 2, walls: { thickness: 0.2 } };
    const h = loadHouse(HOUSE([{ type: 'lawn', points: [[-5, -5], [15, -5], [15, 10], [-5, 10]], radius: 0 }], `  ramps: ${JSON.stringify([ramp])}\n`)).house;
    expect(areaOf(lawnPieces(h, h.site.features![0]))).toBeCloseTo(20 * 15 - 6.3 * 4.3 - 8 * 2.4, 3);
  });

  test('paving takes its pattern into the material the viewer reads', () => {
    const h = load([{ type: 'paving', pattern: 'herringbone', points: [[0, -5], [3, -5], [3, -2], [0, -2]] }]);
    const [n] = buildFeature(h, h.site.features![0], mats);
    const m = [...n.mesh!.groups.keys()][0];
    expect(m.extras).toMatchObject({ pattern: 'pavers_herringbone', cover: 'paved' });
    expect(m.name).toBe('Pavers herringbone');
  });

  test('herringbone paving changed to asphalt looks like asphalt (#365)', () => {
    const doc = HouseDocument.parse(HOUSE([{ type: 'paving', pattern: 'herringbone', points: [[0, -5], [3, -5], [3, -2], [0, -2]] }]));
    applyCommands(doc, [{ op: 'feature.set', feature: 'site.features[0]', material: 'asphalt' }]);
    const h = loadHouse(doc.toString()).house, own = new Materials();
    const look = (f: SiteFeature) => [...buildFeature(h, f, own)[0].mesh!.groups.keys()][0];
    const m = look(h.site.features![0]);
    expect(m.name).toBe('Asphalt');
    expect(m.extras.pattern).toBeUndefined();
    // a laid material or a plain colour still takes the laying pattern; decking keeps its own boards
    const with_ = (material: string) => look({ ...h.site.features![0], material });
    expect(with_('slabs').extras.pattern).toBe('pavers_herringbone');
    expect(with_('#884422').extras.pattern).toBe('pavers_herringbone');
    expect(with_('decking').extras.pattern).toBe('decking');
    expect(with_('concrete').extras.pattern).toBeUndefined();
  });

  test('the plan hatches paving only where the model lays a pattern (#399)', () => {
    const lines = (material?: string) => {
      const h = load([{ type: 'paving', pattern: 'herringbone', ...(material ? { material } : {}), points: [[0, -5], [3, -5], [3, -2], [0, -2]] }]);
      return sitePlanSvg(h).includes('#0000002a');
    };
    for (const laid of [undefined, 'pavers', 'slabs', '#884422']) expect({ laid, hatched: lines(laid) }).toEqual({ laid, hatched: true });
    for (const plain of ['asphalt', 'concrete', 'decking']) expect({ plain, hatched: lines(plain) }).toEqual({ plain, hatched: false });
  });

  test('hedges, walls, terraces with steps and decks flush with a floor', () => {
    const h = load([
      { type: 'hedge', points: [[0, -6], [8, -6]], height: 1.5, width: 0.8 },
      { type: 'wall', points: [[0, -8], [8, -8]], height: 1.0 },
      { type: 'terrace', points: [[0, 5], [6, 5], [6, 8], [0, 8]], height: 0.45, steps: 'n' },
      { type: 'deck', level: 'ground', points: [[7, 0], [10, 0], [10, 3], [7, 3]] },
    ]);
    const [hedge, wall, terrace, deck] = h.site.features!.map((f) => bounds(buildFeature(h, f, mats)[0]));
    expect(hedge.max[2]).toBeCloseTo(-0.3 + 1.5, 6);
    expect(hedge.max[1] - hedge.min[1]).toBeCloseTo(0.8, 6);
    expect(wall.max[2]).toBeCloseTo(0.7, 6);
    expect(wall.max[1] - wall.min[1]).toBeCloseTo(0.25 + 0.06, 6);   // the coping overhangs
    expect(terrace.max[2]).toBeCloseTo(0.15, 6);
    expect(terrace.max[1]).toBeCloseTo(8 + 2 * 0.3, 6);              // 3 risers: 2 treads out from the north edge
    expect(deck.max[2]).toBeCloseTo(0, 6);
  });

  test('a pond is cut out of the ground plate', async () => {
    const pond = [{ type: 'water', points: [[10, 10], [14, 10], [14, 13], [10, 13]], rim: false }];
    const h = load(pond);
    const r = await build(h, { readFile: async () => new Uint8Array() });
    const objs = r.nodes[0].children!;
    const ground = objs.find((n) => n.name === 'Ground')!;
    const top = (n: SceneNode) => { let a = 0; for (const g of n.mesh!.groups.values()) for (let i = 0; i < g.pos.length; i += 9) {
      const p = [0, 3, 6].map((k) => [g.pos[i + k], g.pos[i + k + 1], g.pos[i + k + 2]]);
      if (p.every((q) => Math.abs(q[2] - -0.3) < 1e-6)) a += Math.abs((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1])) / 2;
    } return a; };
    const without = await build(load([]), { readFile: async () => new Uint8Array() });
    const g0 = without.nodes[0].children!.find((n) => n.name === 'Ground')!;
    expect(top(g0) - top(ground)).toBeCloseTo(12, 6);
    const p = objs.find((n) => n.name === 'Water')!;
    expect(bounds(p).min[2]).toBeCloseTo(-0.8, 6);
  });

  test('the garden fixture builds every feature once, with gates', async () => {
    const h = garden();
    const r = await build(h, { readFile: async () => new Uint8Array() });
    const objs = r.nodes[0].children!;
    const feats = objs.filter((n) => n.extras?.feature);
    expect(feats.filter((n) => n.extras!.feature !== 'gate')).toHaveLength(h.site.features!.length);
    expect(feats.filter((n) => n.extras!.feature === 'gate').map((n) => n.name)).toEqual(['Front gate', 'Garden gate']);
    // a deck or terrace held at a floor's level is role deck (#524); everything else is the garden
    expect(feats.every((n) => n.extras!.role === (n.extras!.level ? 'deck' : 'ground_item'))).toBe(true);
    for (const n of feats) expect(tris(n)).toBeGreaterThan(0);
    expect(r.stats.triangles).toBeLessThan(40000);
  });
});

describe('the site plan', () => {
  test('draws the plot, the house, every feature, gates and labels', () => {
    const h = garden();
    const svg = sitePlanSvg(h);
    for (const f of h.site.features!) expect(svg).toContain(`data-feature="${f.uid}"`);
    expect(svg).toContain('data-gate="front-hedge:0"');
    expect(svg).toContain('data-item="site:tree:apple-tree"');
    expect(svg).toContain('>Front path<');
    expect(svg).not.toContain('>Kerb<');                             // thin lines go unnamed
    expect(sitePlanSvg(h, { ids: true })).toContain('>front-path<');
    expect(sitePlanSvg(h, { house: false })).not.toContain('data-room=');
  });

  test('the preview: the whole site, or cropped to a feature', () => {
    const h = garden();
    const r = sitePreview(h, {});
    expect(r.extent).toEqual([-13, -15, 23, 19]);
    expect(r.svg.startsWith('<svg')).toBe(true);
    const c = sitePreview(h, { focus: 'pond' });
    expect(c.extent[2] - c.extent[0]).toBeLessThan(10);
    expect(() => sitePreview(h, { focus: 'nothing' })).toThrow("No feature or outdoor thing 'nothing'");
  });
});

describe('preview --view plan --floor site', () => {
  test('writes an SVG and refuses the iso view', async () => {
    const dir = (await import('node:fs')).mkdtempSync(join((await import('node:os')).tmpdir(), 'site-plan-'));
    const run = (...a: string[]) => Bun.spawnSync(['bun', join(import.meta.dir, '../src/cli/main.ts'), 'preview', FIX, ...a]);
    const ok = run('--view', 'plan', '--floor', 'site', '--out', join(dir, 'site.svg'));
    expect(ok.exitCode).toBe(0);
    const info = JSON.parse(ok.stdout.toString().trim().split('\n').at(-1)!);
    expect(info).toMatchObject({ floor: 'site', view: 'plan', features: 18, extentMetres: [-13, -15, 23, 19] });
    expect(readFileSync(join(dir, 'site.svg'), 'utf8')).toContain('data-feature="pond"');
    const iso = run('--floor', 'site', '--out', join(dir, 'x.png'));
    expect(iso.exitCode).not.toBe(0);
    expect(iso.stderr.toString() + iso.stdout.toString()).toContain('The site has a plan view only');
  });
});

describe('railing on decks and terraces', () => {
  const runLen = (h: House, f: SiteFeature) => railingRuns(h, f).reduce((s, r) => s + lengthOf(r), 0);
  const deck = (extra: Record<string, unknown>, pts: number[][] = [[10, 10], [14, 10], [14, 13], [10, 13]]) => {
    const h = load([{ type: 'deck', points: pts, height: 0.5, ...extra }]);
    return { h, f: h.site.features![0] };
  };
  test('a free-standing deck is railed all round', () => {
    const { h, f } = deck({ railing: true });
    expect(f.railing).toMatchObject({ style: 'picket', height: 1.0, material: 'fence' });
    expect(runLen(h, f)).toBeCloseTo(14, 3);
    const n = buildFeature(h, f, new Materials(h.materials))[0];
    expect(bounds(n).max[2]).toBeGreaterThan(-0.3 + 0.5 + 0.9);
  });
  test('no railing against the house wall, nor on the steps side', () => {
    const { h, f } = deck({ railing: { style: 'glass', height: 1.1 } }, [[0, -3], [6, -3], [6, 0], [0, 0]]);
    expect(runLen(h, f)).toBeCloseTo(6 + 3 + 3, 3);   // the north edge touches the house
    const s = deck({ railing: true, steps: 's' });
    expect(runLen(s.h, s.f)).toBeCloseTo(4 + 3 + 3, 3);
  });
  test('sides and gaps', () => {
    expect(runLen(...(Object.values(deck({ railing: { sides: ['n', 'e'] } })) as [House, SiteFeature]))).toBeCloseTo(7, 3);
    const g = deck({ railing: { gaps: [{ side: 's', width: 1.2 }] } });
    expect(runLen(g.h, g.f)).toBeCloseTo(14 - 1.2, 3);
    expect(railingRuns(g.h, g.f).length).toBe(1);
  });
  test('errors and feature.set', () => {
    expect(fail([{ type: 'path', points: [[0, 0], [1, 0]], railing: true }])).toContain("'railing' is only for deck, terrace");
    expect(fail([{ type: 'deck', points: [[10, 10], [14, 10], [14, 13]], railing: { style: 'x' } }])).toContain('railing.style');
    const doc = HouseDocument.parse(HOUSE([{ type: 'deck', points: [[10, 10], [14, 10], [14, 13]] }]));
    applyCommands(doc, [{ op: 'feature.set', feature: 'site.features[0]', railing: { style: 'mesh' } }]);
    expect((doc.get(['site', 'features', 0, 'railing']) as any).style).toBe('mesh');
  });
});

test('takesPavingPattern: laid materials take the paving pattern, poured and own-patterned ones do not (#365)', async () => {
  const { takesPavingPattern } = await import('../src/geom/site-features.ts');
  const { Materials } = await import('../src/geom/materials.ts');
  const mats = new Materials({});
  expect(takesPavingPattern('pavers', mats)).toBe(true);
  expect(takesPavingPattern('asphalt', mats)).toBe(false);
  expect(takesPavingPattern('#808080', mats)).toBe(true);
});

// #463: the plan draws a path with varying width with its real outline
test('a path with widths has two edges at the widths given, and the plan fills them', () => {
  const base = { uid: 'a', src: 'site.features[0]', name: 'A', type: 'path', shape: 'line', material: 'slabs', points: [[0, 0], [10, 0]], width: 1, radius: 0, closed: false } as any;
  expect(widthSides(base)).toBeNull();
  const f = { ...base, widths: [{ at: 0, width: 1 }, { at: 10, width: 3 }] };
  const { left, right } = widthSides(f)!;
  expect([left[0], left.at(-1), right[0], right.at(-1)]).toEqual([[0, 0.5], [10, 1.5], [0, -0.5], [10, -1.5]]);
  const house = (features: any[]) => ({ materials: {}, site: { features } }) as any;
  expect(featureSvg(house([f]))).toContain('d="M0 0.5 ');
  expect(featureSvg(house([base]))).toContain('d="M0 0 L10 0" fill="none"');
});
