// #380: profile and widths as edit ops, the run-out at the end of a graded stretch, a width that varies along a path,
// and the max-slope health warning. Fictional house.
import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import type { HouseDocument } from '../src/core/document.ts';
import { stageCommands } from '../src/app/commands.ts';
import { pathProfile, widthAt, centreLine, slopeProblems } from '../src/geom/path-profile.ts';
import { groundAt, solveTerrain, clearTerrainCache } from '../src/geom/terrain.ts';
import { buildFeature } from '../src/geom/site-features.ts';
import { healthReport } from '../src/core/health.ts';
import { normalize } from '../src/core/normalize.ts';

const base = `house: T
site:
  plot: [-5, -12, 40, 12]
  terrain: {corners: [0, 0, 1.5, 1.5]}
  features:
    - {type: path, id: p, points: [[8, 0], [24, 0]], width: 1}
floors:
  - id: ground
    z: 0
    walls: [{from: [0, 0], to: [4, 0], outer: true}, {from: [4, 0], to: [4, 4], outer: true}, {from: [4, 4], to: [0, 4], outer: true}, {from: [0, 4], to: [0, 0], outer: true}]
    rooms: [{key: r, name: R, rects: [[0, 0, 4, 4]]}]
`;
const profile = { stations: [{ at: 0, z: 0 }, { at: 16, z: 0.8 }], max_slope: 4, landings: [{ at: 6, length: 2 }] };

const stage = (cmds: unknown[], text = base) => stageCommands(text, cmds as any);
const feat = (r: { document: HouseDocument }, i = 0) => normalize(r.document.raw()).site.features![i];

describe('feature ops take profile and widths', () => {
  test('feature.set writes a profile as one change; the source text is untouched (undo drops the staged copy), and null removes it', () => {
    const r = stage([{ op: 'feature.set', feature: 'p', profile }]);
    expect(r.changes).toHaveLength(1);
    const f = feat(r);
    expect(f.profile!.maxSlope).toBe(4);
    expect(f.profile!.stations).toHaveLength(2);
    expect(f.profile!.landings).toEqual([{ at: 6, length: 2 }]);
    expect(r.document.toString()).toContain('max_slope: 4');
    expect(base).not.toContain('max_slope');
    const back = stage([{ op: 'feature.set', feature: 'p', profile: null }], r.document.toString());
    expect(back.document.toString()).toBe(base);
  });
  test('feature.add takes profile and widths', () => {
    const r = stage([{ op: 'feature.add', type: 'driveway', name: 'Drive', points: [[8, 6], [24, 6]], profile: { stations: [{ at: 0, z: 0 }, { point: 1, z: 0.5 }] }, widths: [{ at: 0, width: 3 }, { at: 16, width: 5 }] }]);
    const f = feat(r, 1);
    expect(f.profile!.stations[1]).toEqual({ point: 1, z: 0.5 });
    expect(f.widths).toEqual([{ at: 0, width: 3 }, { at: 16, width: 5 }]);
  });
  test('bad profiles and widths are refused with a message', () => {
    const bad = (extra: object, re: RegExp) => expect(() => stage([{ op: 'feature.set', feature: 'p', ...extra }])).toThrow(re);
    bad({ profile: { stations: [{ at: 1 }] } }, /z must be a number/);
    bad({ profile: { stations: [{ point: 9, z: 1 }, { at: 0, z: 0 }] } }, /index 0\.\.1/);
    bad({ profile: { stations: [{ at: 0, z: 0 }], max_slope: 0 } }, /max_slope/);
    bad({ profile: 5 }, /profile/);
    bad({ widths: [{ at: 1, width: 0 }] }, /width must be/);
    bad({ widths: [{ width: 2 }] }, /'at'.*'point'/);
  });
  test('a profile on a fence is refused', () => {
    expect(() => stage([{ op: 'feature.add', type: 'fence', points: [[0, 8], [5, 8]], profile }])).toThrow();
  });
});

describe('the end of a graded stretch', () => {
  // the ground rises 1.5 m over the plot's width (x from -5 to 40); the path is graded level at 0.2 over 8..24, then follows the ground to 30
  const house = (extra: string) => loadHouse(base.replace('width: 1}', `width: 2, profile: {stations: [{at: 0, z: 0.2}, {at: 16, z: 0.2}]${extra}}}`).replace('[8, 0], [24, 0]', '[8, 0], [30, 0]'), { lenient: true }).house;
  const worstSteps = (h: ReturnType<typeof house>) => {
    clearTerrainCache();
    const g = solveTerrain(h.site)!;
    return [0, 1].map((y) => { let worst = 0, prev = groundAt(g, 2, y); for (let x = 2.25; x <= 36; x += 0.25) { const z = groundAt(g, x, y); worst = Math.max(worst, Math.abs(z - prev)); prev = z; } return worst; });
  };
  test('the solved ground has no step along or beside the path, with the default and with an explicit run-out', () => {
    for (const extra of ['', ', runout: 6']) for (const w of worstSteps(house(extra))) expect(w).toBeLessThan(0.1);   // samples 0.25 m apart: under 40 %
    clearTerrainCache();
    expect(groundAt(solveTerrain(house('').site)!, 24, 0)).toBeCloseTo(0.2, 1);   // the path holds its height to the end of the stretch
  });
  test('the profile report eases from the end onto the ground: no step between adjacent rows', () => {
    const f = house('').site.features![0], ground = (x: number) => 0.9 + x * 0.01;
    const rows = pathProfile(f, ground, 0.25).rows, steps = rows.slice(1).map((r, k) => Math.abs(r.z - rows[k].z));
    expect(Math.max(...steps)).toBeLessThan(0.13);   // 0.94 m from the end to the ground, over 3 m: 47 % at smoothstep's peak, 0.12 m per row
    const hard = house(', runout: 0').site.features![0], r0 = pathProfile(hard, ground, 0.25).rows;
    expect(Math.max(...r0.slice(1).map((r, k) => Math.abs(r.z - r0[k].z)))).toBeGreaterThan(0.9);   // without it the end is a step
    expect(rows.at(-1)!.z).toBeCloseTo(ground(rows.at(-1)!.x), 9);
  });
});

describe('a width that varies along the path', () => {
  const f = () => loadHouse(base.replace('width: 1}', 'width: 1, widths: [{at: 0, width: 1}, {at: 10, width: 3}, {point: 1, width: 3}]}'), { lenient: true }).house;
  test('interpolates between stations and holds past the ends', () => {
    const h = f(), p = h.site.features![0], line = centreLine(p);
    expect(widthAt(p, line, 0)).toBe(1);
    expect(widthAt(p, line, 5)).toBeCloseTo(2, 9);
    expect(widthAt(p, line, 14)).toBe(3);
  });
  test('the mesh is as wide as each station says', () => {
    const h = f();
    const nodes = buildFeature(h, h.site.features![0], { get: () => ({ name: 'm' }) } as any);
    const m = nodes[0].mesh!, wideAt = (x: number) => {
      let lo = Infinity, hi = -Infinity;
      for (const g of m.groups.values()) for (let i = 0; i < g.pos.length; i += 3) if (Math.abs(g.pos[i] + nodes[0].loc![0] - x) < 0.01) { lo = Math.min(lo, g.pos[i + 1]); hi = Math.max(hi, g.pos[i + 1]); }
      return hi - lo;
    };
    expect(wideAt(8)).toBeCloseTo(1, 2);
    expect(wideAt(13)).toBeCloseTo(2, 2);
    expect(wideAt(20)).toBeCloseTo(3, 2);
  });
});

describe('max-slope health warning', () => {
  test('names the stretch and the slope found', () => {
    const h = loadHouse(base.replace('width: 1}', 'width: 1, profile: {stations: [{at: 0, z: 0}, {at: 4, z: 0}, {at: 8, z: 1}, {at: 16, z: 1}], max_slope: 8}}'), { lenient: true }).house;
    const sl = slopeProblems(h.site.features);
    expect(sl).toHaveLength(1);
    expect(sl[0]).toMatchObject({ from: 4, to: 8, limit: 8 });
    expect(sl[0].slope).toBeCloseTo(25, 6);
    const rep = healthReport({ slopes: sl });
    expect(rep.issues).toHaveLength(1);
    expect(rep.issues[0]).toMatchObject({ code: 'path-too-steep', severity: 'warning', ids: ['p'] });
    expect(rep.issues[0].message).toContain('25 % uphill from 4 to 8 m');
    expect(rep.issues[0].message).toContain('8 % limit');
  });
  test('no warning when the path is within its limit or has none', () => {
    const h = loadHouse(base.replace('width: 1}', 'width: 1, profile: {stations: [{at: 0, z: 0}, {at: 16, z: 0.8}], max_slope: 8}}'), { lenient: true }).house;
    expect(slopeProblems(h.site.features)).toEqual([]);
    expect(pathProfile(h.site.features![0]).violations).toEqual([]);
  });
});
