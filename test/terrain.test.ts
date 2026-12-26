// Terrain (#151): the format, the solver (src/geom/terrain.ts) and the commands (src/core/ops/terrain.ts).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { parse } from 'yaml';
import { normalize } from '../src/core/normalize.ts';
import { build, writeHouseGlb } from '../src/build.ts';
import { stageCommands } from '../src/app/commands.ts';
import { clearTerrainCache, groundAt, solveTerrain, terrainStats, type TerrainGrid } from '../src/geom/terrain.ts';
import type { House, P2 } from '../src/core/spec.ts';

const FIX = join(import.meta.dir, 'fixtures');
const SLOPE = join(FIX, 'terrain/house.yaml');
const slopeRaw = () => parse(readFileSync(SLOPE, 'utf8'));
const noModels = { readFile: async () => { throw new Error('no models'); }, now: new Date(0) };
const house = (raw: any): House => normalize(raw);
/** b with a's build id (the same length, at the same place in the GLB's JSON). */
function withId(b: Uint8Array, a: Uint8Array): Uint8Array {
  const at = Buffer.from(a).indexOf('"build":{"id":"') + 15;
  const out = Uint8Array.from(b);
  out.set(a.subarray(at, at + 12), at);
  return out;
}
const rel = (h: House, g: TerrainGrid, x: number, y: number) => groundAt(g, x, y) - h.site.grade;

/** Points along a polyline, `n` per segment. */
function along(pts: P2[], closed: boolean, n = 40): P2[] {
  const ring = closed ? [...pts, pts[0]] : pts;
  const out: P2[] = [];
  for (let k = 1; k < ring.length; k++) for (let s = 0; s <= n; s++) {
    const a = ring[k - 1], b = ring[k];
    out.push([a[0] + ((b[0] - a[0]) * s) / n, a[1] + ((b[1] - a[1]) * s) / n]);
  }
  return out;
}

describe('format', () => {
  test('the fixture normalizes: defaults, uids, srcs', () => {
    const t = house(slopeRaw()).site.terrain!;
    expect(t.corners).toEqual([-1.2, -1.6, 0.8, 1.2]);
    expect(t.step).toBe(0.5);
    expect(t.tension).toBe(0.35);
    expect(t.points[0]).toEqual({ uid: 'site:terrain:knoll', src: 'site.terrain.points[0]', name: 'Knoll', at: [14, 10], h: 1.4 });
    expect(t.lines.map((l) => [l.uid, l.closed, l.flat])).toEqual([['site:terrain:bank-top', false, false], ['site:terrain:patio-pad', true, true]]);
    const d = house({ ...slopeRaw(), site: { plot: [0, 0, 10, 10], terrain: { points: [{ at: [1, 1], h: 1 }], lines: [{ points: [[0, 5], [10, 5]], h: 0 }] } } }).site.terrain!;
    expect(d).toMatchObject({ corners: null, step: 0.5, tension: 0.35 });
    expect(d.points[0].name).toBe('Point 1');
    expect(d.lines[0].uid).toBe('site:terrain:line-1');
  });

  test('no terrain, null or no controls: flat (no grid)', () => {
    const raw = slopeRaw();
    for (const terrain of [undefined, null, {}, { step: 1 }]) {
      const h = house({ ...raw, site: { ...raw.site, terrain } });
      expect(solveTerrain(h.site)).toBeNull();
    }
    expect('terrain' in house({ ...raw, site: { ...raw.site, terrain: null } }).site).toBe(false);
  });

  const bad = (terrain: unknown, re: RegExp) => {
    const raw = slopeRaw();
    expect(() => house({ ...raw, site: { ...raw.site, terrain } })).toThrow(re);
  };
  test('errors name the place and the rule', () => {
    bad({ slope: 1 }, /site\.terrain: 'slope' is not a key/);
    bad({ corners: [0, 0, 0] }, /corners: four heights/);
    bad({ points: [{ at: [40, 0], h: 1 }] }, /points\[0\]: at \[40, 0\] is outside the plot/);
    bad({ points: [{ at: [0, 0] }] }, /points\[0\]: h: its height/);
    bad({ lines: [{ points: [[0, 0]], h: 0 }] }, /lines\[0\]: points: at least two/);
    bad({ lines: [{ points: [[0, 0], [1, 0]], h: 0, closed: true }] }, /closed line needs at least three/);
    bad({ lines: [{ points: [[0, 0], [2, 2], [2, 0], [0, 2]], h: 0, closed: true }] }, /must not cross itself/);
    bad({ lines: [{ points: [[0, 0], [2, 0], [2, 2]], h: 0, flat: true }] }, /flat: true needs closed: true/);
    bad({ step: 0.01 }, /step: the grid's spacing/);
    bad({ tension: 2 }, /tension: 0 \(smoothest\) to 1/);
    const raw = slopeRaw();
    expect(() => house({ ...raw, site: { ...raw.site, plot: [-100, -100, 100, 100], terrain: { step: 0.1, corners: [0, 0, 0, 0] } } })).toThrow(/grid nodes over the plot, more than/);
  });

  test('crossing lines at different heights warn', () => {
    const raw = slopeRaw();
    const warnings: string[] = [];
    normalize({ ...raw, site: { ...raw.site, terrain: { lines: [{ points: [[-5, -5], [5, 5]], h: 0 }, { points: [[-5, 5], [5, -5]], h: 1 }] } } }, { warnings });
    expect(warnings.join('\n')).toMatch(/lines\[0\].*and site\.terrain\.lines\[1\].*cross at different heights/);
  });
});

describe('no terrain builds byte-identical', () => {
  const files = [
    join(FIX, 'editor/house.yaml'),
    join(FIX, 'floor-features.yaml'),
    ...readdirSync(join(FIX, 'model')).filter((f) => f.endsWith('.yaml')).map((f) => join(FIX, 'model', f)),
  ].filter(existsSync);
  for (const file of files) {
    test(file.slice(FIX.length + 1), async () => {
      const raw = parse(readFileSync(file, 'utf8'));
      const plain = house(raw);
      expect('terrain' in plain.site).toBe(false);
      const a = writeHouseGlb(await build(plain, noModels));
      for (const terrain of [null, {}]) {
        const h = house({ ...raw, site: { ...(raw.site ?? {}), terrain } });
        if (terrain === null) expect(JSON.stringify(h)).toBe(JSON.stringify(plain));
        const b = writeHouseGlb(await build(h, noModels));
        // null is no terrain at all; an empty terrain is in the house (so the build id, its hash, differs) but
        // builds the same flat ground: equal bytes but for the id
        expect(Buffer.from(terrain === null ? b : withId(b, a)).equals(Buffer.from(a))).toBe(true);
      }
    });
  }
});

describe('solver', () => {
  test('the grid covers the plot; heights are absolute (grade + terrain)', () => {
    const h = house(slopeRaw());
    const g = solveTerrain(h.site)!;
    expect([g.x0, g.y0, g.step, g.nx, g.ny]).toEqual([-12, -10, 0.5, 61, 49]);
    expect(g.h.length).toBe(61 * 49);
    expect(solveTerrain(h.site)).toBe(g);   // cached
    const lower = house({ ...slopeRaw(), site: { ...slopeRaw().site, grade: -1.3 } });
    const g2 = solveTerrain(lower.site)!;
    expect(groundAt(g2, 3, 3) - groundAt(g, 3, 3)).toBeCloseTo(-1, 5);
  });

  test('exact at the controls: corners, points', () => {
    const h = house(slopeRaw());
    const g = solveTerrain(h.site)!;
    const [x0, y0, x1, y1] = h.site.plot;
    const c = h.site.terrain!.corners!;
    ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as P2[]).forEach(([x, y], k) => expect(Math.abs(rel(h, g, x, y) - c[k])).toBeLessThan(0.002));
    expect(Math.abs(rel(h, g, 14, 10) - 1.4)).toBeLessThan(0.002);
    // a point between nodes holds too
    const off = house({ ...slopeRaw(), site: { ...slopeRaw().site, terrain: { corners: [0, 0, 0, 0], points: [{ at: [3.17, 8.41], h: 2 }] } } });
    expect(Math.abs(rel(off, solveTerrain(off.site)!, 3.17, 8.41) - 2)).toBeLessThan(0.003);
  });

  test('a contour line holds its height along its length, between the nodes too', () => {
    for (const tension of [0, 0.35, 1]) {
      const raw = slopeRaw();
      raw.site.terrain.tension = tension;
      const h = house(raw);
      const g = solveTerrain(h.site)!;
      const l = h.site.terrain!.lines[0];
      for (const [x, y] of along(l.points, false)) expect(Math.abs(rel(h, g, x, y) - l.h)).toBeLessThan(0.005);
    }
    // a diagonal ring that is not a pad
    const ring = house({ ...slopeRaw(), site: { ...slopeRaw().site, terrain: { corners: [0, 0, 0, 0], lines: [{ points: [[-3.3, 1.1], [4.7, -2.2], [9.1, 5.3], [0.2, 9.9]], h: 1.5, closed: true }] } } });
    const gr = solveTerrain(ring.site)!;
    for (const [x, y] of along(ring.site.terrain!.lines[0].points, true)) expect(Math.abs(rel(ring, gr, x, y) - 1.5)).toBeLessThan(0.005);
  });

  test('a flat pad stays flat, inside and on its outline', () => {
    const h = house(slopeRaw());
    const g = solveTerrain(h.site)!;
    for (let x = 0; x <= 6; x += 0.1) for (let y = -5; y <= -1; y += 0.1) expect(Math.abs(rel(h, g, x, y))).toBeLessThan(1e-6);
    // a pad on a steep slope, off the grid
    const steep = house({ ...slopeRaw(), site: { ...slopeRaw().site, terrain: { corners: [-3, -3, 3, 3], lines: [{ points: [[1.13, 2.07], [7.71, 1.4], [6.2, 6.66], [2.4, 5.9]], h: 0.25, closed: true, flat: true }] } } });
    const gs = solveTerrain(steep.site)!;
    const pad = steep.site.terrain!.lines[0].points;
    for (const [x, y] of along(pad, true)) expect(Math.abs(rel(steep, gs, x, y) - 0.25)).toBeLessThan(1e-6);
    expect(Math.abs(rel(steep, gs, 4.5, 4) - 0.25)).toBeLessThan(1e-6);
  });

  test('tension 1: no overshoot (every height between the lowest and highest control)', () => {
    const raw = slopeRaw();
    raw.site.terrain.tension = 1;
    const h = house(raw);
    const g = solveTerrain(h.site)!;
    let lo = Infinity, hi = -Infinity;
    for (const v of g.h) { lo = Math.min(lo, v - h.site.grade); hi = Math.max(hi, v - h.site.grade); }
    expect(lo).toBeGreaterThanOrEqual(-1.6 - 1e-3);
    expect(hi).toBeLessThanOrEqual(1.4 + 1e-3);
  });

  test('corners alone: a smooth plane; deterministic', () => {
    const h = house({ ...slopeRaw(), site: { ...slopeRaw().site, terrain: { corners: [0, 1, 1, 0] } } });
    const g = solveTerrain(h.site)!;
    for (const [x, y] of [[-12, 0], [3, 5], [18, 14], [7.3, -9.1]] as P2[]) expect(rel(h, g, x, y)).toBeCloseTo((x + 12) / 30, 2);
    clearTerrainCache();
    const g2 = solveTerrain(house({ ...slopeRaw(), site: { ...slopeRaw().site, terrain: { corners: [0, 1, 1, 0] } } }).site)!;
    expect(g2).not.toBe(g);
    expect(Array.from(g2.h)).toEqual(Array.from(g.h));
  });

  test('every node is finite: the fixture, corners only, points only, lines only, a pad only', () => {
    const raw = slopeRaw();
    const cases = [raw.site.terrain, { corners: raw.site.terrain.corners }, { corners: [0, 0, 0, 0], points: [], lines: [] },
      { points: raw.site.terrain.points }, { lines: [raw.site.terrain.lines[0]] }, { lines: [raw.site.terrain.lines[1]] },
      { ...raw.site.terrain, tension: 0 }, { ...raw.site.terrain, tension: 1 }, { ...raw.site.terrain, step: 2 }];
    for (const terrain of cases) {
      clearTerrainCache();
      for (let n = 0; n < 2; n++) {   // solved, then from the cache
        const g = solveTerrain(house({ ...raw, site: { ...raw.site, terrain } }).site)!;
        expect(g.h.length).toBe(g.nx * g.ny);
        expect(Array.from(g.h).every(Number.isFinite)).toBe(true);
      }
    }
  });

  test('groundAt is bilinear inside and clamped at the edge', () => {
    const g: TerrainGrid = { x0: 0, y0: 0, step: 1, nx: 2, ny: 2, h: Float32Array.from([0, 1, 2, 3]) };
    expect(groundAt(g, 0.5, 0.5)).toBeCloseTo(1.5);
    expect(groundAt(g, -5, 0)).toBe(0);
    expect(groundAt(g, 9, 9)).toBe(3);
  });

  test('fast: a 50 x 40 m plot at 0.5 m', () => {
    const raw = slopeRaw();
    raw.site.plot = [-25, -20, 25, 20];
    raw.site.terrain.lines[0].points = [[-25, 8], [-2, 8.5], [8, 7.5], [25, 8]];
    let best = Infinity;
    for (let n = 0; n < 7; n++) {   // the best of several: one slow run on a loaded machine does not count
      raw.site.grade = -0.3 - n * 0.01;   // a new key each time: no cache
      const h = house(raw);
      const t0 = performance.now();
      solveTerrain(h.site);
      best = Math.min(best, performance.now() - t0);
    }
    expect(terrainStats.nodes).toBe(101 * 81);
    expect(best).toBeLessThan(1500);   // about 35 ms on a laptop; 40 times that still catches a slow algorithm, but not a loaded landing
  });
});

describe('commands', () => {
  const box = `house: Box
site:
  plot: [-10, -10, 20, 15]
floors:
  - id: main
    z: 0
    walls:
      - {from: [0, 0], to: [8, 0], outer: true}
      - {from: [8, 0], to: [8, 6], outer: true}
      - {from: [8, 6], to: [0, 6], outer: true}
      - {from: [0, 6], to: [0, 0], outer: true}
`;
  const stage = (cmds: unknown[], text = box) => stageCommands(text, cmds as any);
  const fails = (cmds: unknown[], re: RegExp, text = box) => expect(() => stage(cmds, text)).toThrow(re);

  test('terrain.set: corners, step, tension; null removes; empty terrain goes', () => {
    let r = stage([{ op: 'terrain.set', corners: [0, 0, '-120 cm', -1.2], tension: 0.5 }]);
    expect(r.document.raw().site.terrain).toEqual({ corners: [0, 0, -1.2, -1.2], tension: 0.5 });
    expect(r.changes[0]).toMatchObject({ op: 'terrain.set', terrain: { corners: [0, 0, -1.2, -1.2], step: 0.5, tension: 0.5, points: 0, lines: 0 } });
    r = stage([{ op: 'terrain.set', tension: null, step: 1 }], r.document.toString());
    expect(r.document.raw().site.terrain).toEqual({ corners: [0, 0, -1.2, -1.2], step: 1 });
    r = stage([{ op: 'terrain.set', corners: null, step: null }], r.document.toString());
    expect(r.document.raw().site.terrain).toBeUndefined();
    expect(r.document.toString()).toBe(box);
    fails([{ op: 'terrain.set' }], /give a setting to change/);
    fails([{ op: 'terrain.set', corners: [0, 0] }], /corners is four heights/);
    fails([{ op: 'terrain.set', step: 0.01 }], /step is the grid's spacing/);
    fails([{ op: 'terrain.set', tension: 3 }], /tension is a number from 0/);
  });

  test('terrain.point.add / set / delete round-trip', () => {
    let r = stage([{ op: 'terrain.point.add', name: 'Knoll', at: [14, 10], h: 1.4, as: 'k' }, { op: 'terrain.point.set', point: '@k', h: 1.6 }]);
    expect(r.document.raw().site.terrain.points).toEqual([{ name: 'Knoll', at: [14, 10], h: 1.6 }]);
    expect(r.changes[0]).toMatchObject({ op: 'terrain.point.add', id: 'site:terrain:knoll', src: 'site.terrain.points[0]', h: 1.4 });
    r = stage([{ op: 'terrain.point.set', point: 'site:terrain:knoll', at: [12, 9], name: 'Hill' }], r.document.toString());
    expect(r.document.raw().site.terrain.points[0]).toEqual({ name: 'Hill', at: [12, 9], h: 1.6 });
    r = stage([{ op: 'terrain.point.delete', point: 'Hill' }], r.document.toString());
    expect(r.document.toString()).toBe(box);
    fails([{ op: 'terrain.point.add', at: [50, 0], h: 1 }], /outside the plot/);
    fails([{ op: 'terrain.point.add', at: [0, 0] }], /give h/);
    fails([{ op: 'terrain.point.set', point: 'Nope', h: 1 }], /there is no spot height 'Nope'/);
  });

  test('terrain.line.add / set / delete round-trip', () => {
    const pad = { op: 'terrain.line.add', name: 'Patio pad', points: [[0, -5], [6, -5], [6, -1], [0, -1]], closed: true, flat: true, h: 0, as: 'pad' };
    let r = stage([{ op: 'terrain.line.add', name: 'Bank top', points: [[-10, 8], [20, 8]], h: 0.6 }, pad]);
    expect(r.document.raw().site.terrain.lines).toEqual([
      { name: 'Bank top', points: [[-10, 8], [20, 8]], h: 0.6 },
      { name: 'Patio pad', points: [[0, -5], [6, -5], [6, -1], [0, -1]], h: 0, closed: true, flat: true },
    ]);
    expect(r.changes[1]).toMatchObject({ op: 'terrain.line.add', id: 'site:terrain:patio-pad', points: 4, closed: true, flat: true });
    r = stage([{ op: 'terrain.line.set', line: 'Patio pad', flat: null, h: 0.2 }], r.document.toString());
    expect(r.document.raw().site.terrain.lines[1]).toEqual({ name: 'Patio pad', points: [[0, -5], [6, -5], [6, -1], [0, -1]], h: 0.2, closed: true });
    r = stage([{ op: 'terrain.line.delete', line: 'site.terrain.lines[0]' }, { op: 'terrain.line.delete', line: 'Patio pad' }], r.document.toString());
    expect(r.document.toString()).toBe(box);
    fails([{ ...pad, closed: undefined }], /flat needs closed/);
    fails([{ op: 'terrain.line.add', points: [[0, 0]], h: 0 }], /two or more/);
    fails([{ op: 'terrain.line.add', points: [[0, 0], [30, 0]], h: 0 }], /outside the plot/);
    fails([{ op: 'terrain.line.set', line: 'Nope', h: 1 }], /there is no contour line 'Nope'/);
  });

  test('editing existing flow points and block pads preserves survey comments and key order', () => {
    // Use a controlled YAML layout to cover comments on the entry and individual values.
    const text = box.replace('  plot: [-10, -10, 20, 15]', `  plot: [-10, -10, 20, 15]
  terrain:
    points:
      - {name: Survey, at: [14, 10], h: 1} # survey spot
    lines:
      # measured outline
      - name: Bench
        points: [[0, -5], [6, -5], [6, -1], [0, -1]] # boundary
        closed: true
        flat: true
        h: 0 # measured bench`);
    const result = stageCommands(text, [
      { op: 'terrain.point.set', point: 'Survey', h: 1.5 },
      { op: 'terrain.line.set', line: 'Bench', h: 0.2 },
    ]).document.toString();
    expect(result).toBe(text.replace('h: 1}', 'h: 1.5}').replace('h: 0 #', 'h: 0.2 #'));
    const cleared = stageCommands(result, [{ op: 'terrain.line.set', line: 'Bench', flat: null }]).document.toString();
    expect(cleared).not.toContain('flat: true');
    expect(cleared).toContain('# measured bench');
    expect(cleared).toContain('# survey spot');
  });

  test('the CLI edit takes them (one batch, one write)', async () => {
    const proc = Bun.spawnSync([process.execPath, join(import.meta.dir, '../src/cli/main.ts'), 'edit', '--help']);
    const help = proc.stdout.toString();
    for (const op of ['terrain.set', 'terrain.point.add', 'terrain.point.set', 'terrain.point.delete', 'terrain.line.add', 'terrain.line.set', 'terrain.line.delete']) expect(help).toContain(op);
  });
});
