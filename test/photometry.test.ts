// Photometry (G2, #257): inverse-square and cosine laws, beam fallback, profiles, strips, a room of spots, lamp format, CLI report.
import { describe, expect, test } from 'bun:test';
import { advise, beamExponent, BUILTIN_PROFILES, candelaFunction, flux, illuminancePoint, illuminanceStrip, interpolate, lightingProblem, roomIlluminance, roomTarget, type PointSource } from '../src/geom/photometry.ts';
import { lightingReport, lightingText, loadForLighting } from '../src/core/lighting.ts';
import { buildLamp } from '../src/geom/lamps.ts';
import { Materials } from '../src/geom/materials.ts';
import type { ThingContext } from '../src/geom/furniture.ts';
import type { Floor, House, Item } from '../src/core/spec.ts';
import { loadHouse } from '../src/core/index.ts';

const iso = (lm: number, pos: [number, number, number] = [0, 0, 2]): PointSource => ({ pos, aim: [0, 0, -1], candela: candelaFunction({ lumens: lm }) });

describe('laws', () => {
  test('inverse square: 1000 lm isotropic, directly below', () => {
    const I = 1000 / (4 * Math.PI);
    expect(illuminancePoint(iso(1000, [0, 0, 2]), [0, 0, 0])).toBeCloseTo(I / 4, 9);
    expect(illuminancePoint(iso(1000, [0, 0, 4]), [0, 0, 0])).toBeCloseTo(I / 16, 9);
  });
  test('cosine law: off to the side the floor gets I cos(a) / d²', () => {
    const I = 1000 / (4 * Math.PI), h = 2, x = 1.5, d2 = h * h + x * x;
    expect(illuminancePoint(iso(1000, [0, 0, h]), [x, 0, 0])).toBeCloseTo((I * (h / Math.sqrt(d2))) / d2, 9);
  });
  test('a vertical wall faces the light at grazing incidence; the back side gets none', () => {
    expect(illuminancePoint(iso(1000, [0, 0, 1]), [2, 0, 1], [-1, 0, 0])).toBeCloseTo(1000 / (4 * Math.PI) / 4, 9);
    expect(illuminancePoint(iso(1000, [0, 0, 1]), [2, 0, 1], [1, 0, 0])).toBe(0);
  });
});

describe('distributions', () => {
  test('beam fallback: half the peak at half the beam angle, flux equals lumens', () => {
    const c = candelaFunction({ lumens: 800, beam: 40 });
    expect(c(20 * Math.PI / 180)).toBeCloseTo(c(0) / 2, 9);
    expect(flux(c)).toBeCloseTo(800, 0);
    expect(beamExponent(120)).toBeCloseTo(1, 9);            // Lambertian
  });
  test('profile interpolation and rescale to lumens', () => {
    expect(interpolate([[0, 100], [10, 50], [20, 0]], 5)).toBeCloseTo(75, 9);
    expect(interpolate([[0, 100], [10, 50]], 30)).toBe(50);
    const c = candelaFunction({ lumens: 600, profile: 'downlight-36' });
    expect(flux(c)).toBeCloseTo(600, 0);
    expect(c(0)).toBeGreaterThan(c(15 * Math.PI / 180));
    expect(c(Math.PI / 2)).toBe(0);
    expect(Object.keys(BUILTIN_PROFILES)).toEqual(['downlight-36', 'downlight-60', 'wallwasher']);
  });
  test('an inline table without lumens is absolute candela', () => {
    expect(candelaFunction({ profile: [[0, 500], [90, 0]] })(0)).toBe(500);
  });
});

describe('strips', () => {
  const strip = { points: [[-1, 0, 2], [1, 0, 2]] as [number, number, number][], aim: [0, 0, -1] as [number, number, number], lmPerM: 300 };
  test('integration converges as segments shrink', () => {
    const p: [number, number, number] = [0.3, 0.5, 0];
    const e = [0.5, 0.1, 0.02, 0.005].map((s) => illuminanceStrip(strip, p, [0, 0, 1], s));
    expect(Math.abs(e[3] - e[2])).toBeLessThan(Math.abs(e[1] - e[0]) + 1e-12);
    expect(Math.abs(e[3] - e[2]) / e[3]).toBeLessThan(1e-3);
  });
  test('a long strip over a point approaches the infinite line value: E = Φ/m · 2 h² / (π ... )', () => {
    // infinite Lambertian line at height h, point straight below: E = (lm/m)/(π) * ∫ cos²θ... = lm/m * 2/(3π h) ... computed by quadrature
    const h = 1, lm = 100;
    let ref = 0; const n = 200000, L = 200;
    for (let i = 0; i < n; i++) { const x = -L / 2 + ((i + 0.5) * L) / n, d2 = x * x + h * h; ref += ((lm / Math.PI) * (h / Math.sqrt(d2)) * (h / Math.sqrt(d2))) / d2 * (L / n); }
    const long = { points: [[-100, 0, h], [100, 0, h]] as [number, number, number][], aim: [0, 0, -1] as [number, number, number], lmPerM: lm };
    expect(illuminanceStrip(long, [0, 0, 0], [0, 0, 1], 0.1)).toBeCloseTo(ref, 1);
  });
});

describe('room of spots', () => {
  const room = { bounds: [0, 0, 4, 4] as [number, number, number, number], contains: () => true };
  const spots = [[1, 1], [3, 1], [1, 3], [3, 3]].map(([x, y]): PointSource => ({ pos: [x, y, 1.8], aim: [0, 0, -1], candela: candelaFunction({ lumens: 1000, beam: 40 }) }));
  test('average lux matches lumens / area within 5%', () => {
    const g = roomIlluminance({ points: spots, strips: [] }, room, { plane: 0.8, step: 0.1 });
    // each spot is 1 m above the plane; the cone out to the nearest wall (45°) holds 1 - cos^(n+1)(45°) of its flux
    const n = beamExponent(40), inside = 1 - Math.pow(Math.cos(Math.PI / 4), n + 1);
    const expected = (4000 * inside) / 16;
    expect(Math.abs(g.avg - expected) / expected).toBeLessThan(0.05);
    expect(g.min).toBeLessThan(g.avg); expect(g.max).toBeGreaterThan(g.avg);
    expect(g.uniformity).toBeCloseTo(g.min / g.avg, 12);
  });
  test('energy: over a very large room the plane gets all the light', () => {
    const big = { bounds: [-20, -20, 24, 24] as [number, number, number, number], contains: () => true };
    const g = roomIlluminance({ points: spots, strips: [] }, big, { plane: 0, step: 0.25 });
    expect(Math.abs(g.avg * 44 * 44 - 4000) / 4000).toBeLessThan(0.05);
  });
});

describe('lamp format', () => {
  const floor = { id: 'main', z: 0, height: 2.5, head: 2.1 } as Floor;
  const ctx = (): ThingContext => ({ house: { site: { grade: 0 } } as House, floor, z: 0, zBase: 0, ground: false, mats: new Materials(), readFile: async () => new Uint8Array() });
  const lamp = (x: Partial<Item>): Item => ({ uid: 'main:lamp:x', src: 'main.lamps[0]', type: 'lamp', entity: 'light.k', ...x });
  test('validation', () => {
    expect(lightingProblem({ lumens: 400, kelvin: 2700, beam: 36, profile: 'downlight-36' })).toBeNull();
    expect(lightingProblem({ profile: [[0, 10], [30, 0]] })).toBeNull();
    expect(lightingProblem({ lumens: -1 })).toContain('lumens');
    expect(lightingProblem({ profile: 'nope' })).toContain('unknown profile');
    expect(lightingProblem({ profile: [[30, 1], [0, 1]] })).toContain('ascending');
    expect(lightingProblem({ dir: 'sideways' })).toContain('dir');
    expect(() => loadHouse('house: x\nfloors:\n  - {id: a, z: 0, walls: [], rooms: [], lamps: [{entity: light.a, kind: spots, points: [[1,1]], lumens: 0}]}\n')).toThrow(/lumens/);
  });
  test('spots keep their fixture and pass beam/kelvin to the twin; plain spots unchanged', () => {
    const plain = buildLamp(lamp({ kind: 'spots', points: [[1, 1], [2, 1]] }), ctx()).twinLamps[0] as any;
    expect(plain.watts).toBe(35); expect(plain.beam).toBeUndefined(); expect(plain.color).toEqual([1, 0.78, 0.52]);
    const t = buildLamp(lamp({ kind: 'spots', points: [[1, 1]], lumens: 450, beam: 36, kelvin: 2700 }), ctx()).twinLamps[0] as any;
    expect(t.beam).toBe(36); expect(t.kind).toBe('SPOT'); expect(t.watts).toBeCloseTo(5, 9);
    expect(t.color[0]).toBe(1);
  });
  test('a strip is a glowing bar with a few point lights', () => {
    const r = buildLamp(lamp({ kind: 'strip', points: [[0, 0], [3, 0], [3, 2]], lm_m: 400, kelvin: 3000, dir: 'up' }), ctx());
    expect(r.nodes.length).toBe(1);
    expect([...r.nodes[0].mesh!.groups.keys()].map((m) => m.name)).toContain('Glow light.k');
    const t = r.twinLamps[0] as any;
    expect(t.kind).toBe('POINT'); expect(t.points.length).toBe(6);
    expect(() => buildLamp(lamp({ kind: 'strip', points: [[0, 0]] }), ctx())).toThrow(/at least 2/);
  });
});

describe('report', () => {
  const src = `house: T
site: {ground: false}
floors:
  - id: main
    z: 0
    height: 2.5
    walls:
      - {from: [0, 0], to: [6, 0]}
      - {from: [6, 0], to: [6, 4]}
      - {from: [6, 4], to: [0, 4]}
      - {from: [0, 4], to: [0, 0]}
    rooms:
      - {key: kitchen, name: Kitchen, rects: [[0, 0, 4, 4]]}
      - {key: hall, name: Hall, rects: [[4, 0, 6, 4]]}
    lamps:
      - {entity: light.k, kind: spots, points: [[1, 1], [3, 1], [1, 3], [3, 3]], lumens: 1000, beam: 60, watts: 10}
      - {entity: light.h, kind: strip, points: [[4.5, 1], [5.5, 1]], lm_m: 300, z: 2.4}
      - {entity: light.x, kind: ceiling, at: [5, 3]}
`;
  test('kitchen from spots, hall from a strip, unrated lamp listed', () => {
    const r = lightingReport(loadForLighting(src), { plane: 0.8 });
    const k = r.rooms.find((x) => x.room === 'kitchen')!, h = r.rooms.find((x) => x.room === 'hall')!;
    expect(k.lumens).toBe(4000); expect(k.lamps).toBe(1); expect(k.watts).toBe(40);
    expect(k.lux!.avg).toBeGreaterThan(100); expect(k.target!.lux).toEqual([300, 500]);
    expect(h.lumens).toBeCloseTo(300, 9); expect(h.lux!.max).toBeGreaterThan(0); expect(h.watts).toBeNull();
    expect(r.unrated).toEqual(['main: main:lamp:x']);
    expect(lightingText(r)).toContain('main/kitchen');
    expect(lightingReport(loadForLighting(src), { room: 'hall' }).rooms.length).toBe(1);
  });
  test('advice', () => {
    expect(advise(250, roomTarget('kitchen', 'Kitchen'))).toBe('low');
    expect(advise(320, roomTarget('kök', ''))).toBe('ok');
    expect(advise(100, roomTarget('living', 'Living room'))).toBe('ok');
    // #729: the villa template's own "Shower room" had no target; a few more everyday names, also in Swedish
    expect(roomTarget('shower', 'Shower room')?.label).toBe('bathroom');
    expect(roomTarget('r1', 'Duschrum')?.label).toBe('bathroom');
    expect(roomTarget('r2', 'Toalett')?.label).toBe('bathroom');
    expect(roomTarget('r3', 'Allrum')?.label).toBe('living');
    expect(roomTarget('r4', 'Matplats')?.label).toBe('dining');
    expect(roomTarget('r5', 'Laundry')?.label).toBe('utility');
    expect(advise(10, null)).toBe('no-target');
  });
});
