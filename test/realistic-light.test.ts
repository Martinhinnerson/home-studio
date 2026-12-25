import { describe, expect, test } from 'bun:test';
import { loadHouse } from '../src/core/index.ts';
import { daylight, houseLamps, lampLevel, lampSources, plainReason, type Lamp, LOWEST_LIGHT, MAX_LIGHTS } from '../src/app/realistic-light.ts';

describe('the light of a time of day', () => {
  const noon = daylight({ elevation: 45, azimuth: 180 }), night = daylight({ elevation: -30, azimuth: 0 });
  test('day is bright and lamps are off; night is dim, not black, and lamps are on', () => {
    expect(noon.lamps).toBe(0);
    expect(night.lamps).toBe(1);
    expect(noon.sun.intensity).toBeGreaterThan(night.sun.intensity * 5);
    expect(night.sun.intensity).toBeGreaterThan(0);
    expect(night.hemi.intensity).toBeGreaterThan(0.2);
    expect(noon.skyTop).not.toBe(night.skyTop);
    expect(noon.skyTop).toMatch(/^#[0-9a-f]{6}$/);
  });
  test('the sun comes from its bearing, turned by the house north, and never from below the lowest light', () => {
    const south = daylight({ elevation: 30, azimuth: 180 }).dir;
    expect(south[2]).toBeGreaterThan(0.5);                   // world +z is house south
    const turned = daylight({ elevation: 30, azimuth: 180 }, 90).dir;
    expect(turned[0]).toBeGreaterThan(0.5);                  // +y east: the south is at house +x
    expect(daylight({ elevation: 2, azimuth: 180 }).dir[1]).toBeCloseTo(Math.sin((LOWEST_LIGHT * Math.PI) / 180), 5);
  });
  test('round sunset the light is warm', () => {
    const low = daylight({ elevation: 3, azimuth: 270 }).sun.color;
    expect(low[0]).toBeGreaterThan(low[2] * 1.5);
  });
});

describe('lamps', () => {
  const lamp = (points: number, x = 0): Lamp => ({ floor: 'main', watts: 36, color: [1, 1, 1], points: Array.from({ length: points }, (_, i) => [x + i, 0, 2] as [number, number, number]) });
  test('one light a point while they fit, then one a lamp, then the nearest', () => {
    expect(lampSources([lamp(3)], [0, 0, 0])).toHaveLength(3);
    expect(lampSources([lamp(3)], [0, 0, 0])[0]!.intensity).toBe(3);
    const merged = lampSources([lamp(10), lamp(10, 20)], [0, 0, 0]);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.at).toEqual([4.5, 0, 2]);
    const many = lampSources(Array.from({ length: 40 }, (_, i) => lamp(1, i)), [0, 0, 2]);
    expect(many).toHaveLength(MAX_LIGHTS);
    expect(Math.max(...many.map((s) => s.at[0]))).toBe(MAX_LIGHTS - 1);
  });
  test('the house\'s lamps are where Render has them, bound or not', () => {
    const house = loadHouse(`house: L
floors:
  - id: main
    z: 1
    walls: [{from: [0, 0], to: [4, 0]}]
    lamps:
      - {entity: light.a, kind: ceiling, at: [1, 1]}
      - {kind: spots, points: [[2, 1], [3, 1]]}
`, { dir: '.' }).house;
    const lamps = houseLamps(house);
    expect(lamps.map((l) => l.points.length)).toEqual([1, 2]);
    expect(lamps[0]!.points[0]![2]).toBeGreaterThan(2.5);
    expect(lamps.map((l) => l.key)).toEqual(['light.a', lamps[1]!.uid]);     // the entity switches it, else itself
  });
  test('by time they follow dusk; all on, all off and a lamp switched by hand do not', () => {
    expect(lampLevel('time', undefined, 0.4)).toBe(0.4);
    expect(lampLevel('on', undefined, 0)).toBe(1);
    expect(lampLevel('off', undefined, 1)).toBe(0);
    expect(lampLevel('off', true, 0)).toBe(1);
    expect(lampLevel('on', false, 1)).toBe(0);
  });
  test('one light for several points is bounded only when each of them is', () => {
    const bound = { boxes: [[0, 0, 1, 1, 0, 2] as [number, number, number, number, number, number]], to: [1, 0, 0, 0] as [number, number, number, number] };
    expect(lampSources([{ ...lamp(20), bounds: Array(20).fill(bound) }], [0, 0, 0])[0]!.bound!.boxes).toHaveLength(1);
    expect(lampSources([{ ...lamp(20), bounds: [...Array(19).fill(bound), null] }], [0, 0, 0])[0]!.bound).toBeNull();
    // nor when some are kept in their room and others out of the house
    expect(lampSources([{ ...lamp(20), bounds: [...Array(19).fill(bound), { ...bound, out: true }] }], [0, 0, 0])[0]!.bound).toBeNull();
  });
});

test('small screens and weak graphics get the plain view', () => {
  const good = { width: 1280, height: 800, floatTargets: true, maxTexture: 16384, maxUniforms: 1024, cores: 8 };
  expect(plainReason(good)).toBeNull();
  expect(plainReason({ ...good, width: 390 })).toBe('small');
  expect(plainReason({ ...good, height: 390, width: 844 })).toBe('small');
  expect(plainReason({ ...good, floatTargets: false })).toBe('weak');
  expect(plainReason({ ...good, maxUniforms: 256 })).toBe('weak');
  expect(plainReason({ ...good, cores: 2 })).toBe('weak');
});
