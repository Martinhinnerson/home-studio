// The outdoors of the Realistic view (#415): what lies on the ground in each weather and season, where rain and
// snow fall, and how the shared cover paints a surface.
import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { coverNow, daylight, dropsFor, SKIES } from '../src/app/realistic-light.ts';
import { COVER_KINDS, coverColours, coversOutdoors, coverUniforms, paintCover, sheds, type Covered } from '../src/viewer/cover.ts';

describe('what lies on the ground', () => {
  test('rain wets, snow whitens, cloud leaves the surfaces alone', () => {
    expect(coverNow('clear', null)).toBeNull();
    expect(coverNow('cloudy', null)).toBeNull();
    expect(coverNow('rain', null)).toEqual({ snow: 0, frost: 0, wet: 1 });
    expect(coverNow('snow', null)).toEqual({ snow: 0.85, frost: 0, wet: 0 });
  });
  test('a season decides by itself, also with nothing to show (the leaves still need it)', () => {
    expect(coverNow('clear', { snow: 0.6, frost: 0.2 })).toEqual({ snow: 0.6, frost: 0.2, wet: 0 });
    expect(coverNow('rain', { snow: 0, frost: 0 })).toEqual({ snow: 0, frost: 0, wet: 0 });
  });
  test('rain and snow dim the sun more than a clear sky', () => {
    const sun = SKIES.map((w) => daylight({ azimuth: 180, elevation: 40 }, 0, w).sun.intensity);
    expect(sun[2]!).toBeLessThan(sun[0]!);
    expect(sun[3]!).toBeLessThan(sun[0]!);
  });
});

describe('drops', () => {
  const site = { plot: { x0: -10, x1: 20, z0: -15, z1: 5 }, grade: -0.3, ground: (x: number) => -0.3 + x / 100 };
  const inside = (x: number, north: number) => x > 0 && x < 8 && north > 0 && north < 6;
  const drops = dropsFor(500, site, 3, inside);
  test('over the plot, the same every time', () => {
    expect(drops).toEqual(dropsFor(500, site, 3, inside));
    expect(drops.every((d) => d.x >= -10 && d.x <= 20 && d.z >= -15 && d.z <= 5)).toBe(true);
  });
  test('those over the house are marked (three.js z is south)', () => {
    expect(drops.some((d) => d.house)).toBe(true);
    expect(drops.every((d) => d.house === inside(d.x, -d.z) && d.g === site.ground(d.x))).toBe(true);
  });
});

describe('the shared cover', () => {
  const covered = (name: string): Covered => {
    const m = new THREE.MeshStandardMaterial({ name, color: 0x808080, roughness: 0.9 });
    const kind = COVER_KINDS[name]!;
    const { u } = coverUniforms(m, kind, { sky: { value: new THREE.Color() }, rain: () => ({ value: new THREE.Vector2() }), season: { value: new THREE.Vector3() }, leaves: true, detail: true });
    return { m, u, kind, base: m.color.clone(), rough: m.roughness };
  };
  test('which materials take it', () => {
    expect([COVER_KINDS.Lawn, COVER_KINDS['Roof tiles'], COVER_KINDS.Asphalt, COVER_KINDS.Leaves]).toEqual(['grass', 'roof', 'paved', 'leaf']);
    expect([sheds('Leaves'), sheds('Hedge'), sheds('Conifer')]).toEqual([true, false, false]);
    const wood = new THREE.MeshStandardMaterial({ name: 'Wood' });
    expect(coversOutdoors(wood, 'Bench')).toBe(true);
    expect(coversOutdoors(wood, 'Lamp post')).toBe(false);
    expect(coversOutdoors(new THREE.MeshStandardMaterial({ name: 'Wood', transparent: true }), 'Bench')).toBe(false);
  });
  test('snow lies on, wet darkens paving and not decks, and both go again', () => {
    const road = covered('Asphalt'), deck = covered('Decking'), lawn = covered('Lawn');
    expect([!!road.u.wet, !!deck.u.wet, !!lawn.u.wet]).toEqual([true, false, false]);
    for (const s of [road, lawn]) paintCover(s, { snow: 1, frost: 0, wet: 0 }, coverColours(1));
    expect([road.u.amt.value, lawn.u.amt.value]).toEqual([0.85, 1]);
    for (const s of [road, lawn]) paintCover(s, { snow: 0, frost: 0, wet: 1 }, coverColours(1));
    expect(road.m.color.r).toBeLessThan(road.base.r);
    expect(road.m.roughness).toBeCloseTo(0.25);
    expect(lawn.m.color.r).toBeCloseTo(lawn.base.r);
    paintCover(road, { snow: 0, frost: 0, wet: 0 }, coverColours(1));
    expect([road.m.color.r, road.m.roughness, road.u.amt.value]).toEqual([road.base.r, 0.9, 0]);
  });
  test('snow is dimmer after dark', () => {
    expect(coverColours(0).snow.r).toBeLessThan(coverColours(1).snow.r / 2);
  });
});
