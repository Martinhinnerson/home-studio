// Advent stars and candle bridges (#636): the core hangs them in the twin's windows for every host, not
// only the Home Assistant card with its information panel. The whole viewer: bun test/browser/viewer.ts.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { HouseCore } from '../src/viewer/core.ts';

const had = (globalThis as any).document;
beforeAll(() => {                                    // only the canvas the star's glow is painted on
  const ctx = { createRadialGradient: () => ({ addColorStop() {} }), fillRect() {}, fillStyle: '' };
  (globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
});
afterAll(() => { (globalThis as any).document = had; });

const win = (id: string) => ({ id, kind: 'window', floor: 'ground', box: [1, 3.9, 0.9, 2.2, 4.2, 2.1] });
const view = (over: Record<string, unknown> = {}) => ({
  _config: { advent_stars: true, advent_candles: true }, _ready: true, _now: () => new Date(2026, 11, 10, 18), _day: 0,
  _floor: 'outdoor', _game: null, _stars: null as any, _site: { center: { x: 0, z: 0 }, ground: () => 0 },
  _floors: { ground: {} }, _base: 'ground', _twin: { elements: [win('window:a')] }, _scene: new THREE.Group(), _invalidate() {},
  ...over,
});
const hang = (v: ReturnType<typeof view>) => { (HouseCore.prototype as any)._adventStars.call(v); return v; };
/** The windows that got a star: the merged mesh has 17 rim points and a middle each. */
const stars = (v: ReturnType<typeof view>) => {
  const mesh = v._stars?.group.children.find((o: any) => o.material.name === 'home-studio advent star');
  const one = new THREE.ShapeGeometry(new THREE.Shape(Array.from({ length: 16 }, (_, i) =>
    new THREE.Vector2(Math.cos(i * Math.PI / 8) * (i % 2 ? 1 : 2), Math.sin(i * Math.PI / 8) * (i % 2 ? 1 : 2))))).attributes.position!.count;
  return mesh ? mesh.geometry.attributes.position.count / one : 0;
};

describe('Advent stars and candles', () => {
  const bare = { _elementRequests: true };           // BareHost: no information panel

  test('a host without the card\'s information panel gets them from the twin', () => {
    const v = hang(view(bare));
    expect(stars(v)).toBe(1);
    expect(v._stars.wax).toBeDefined();
    expect(v._stars.group.visible).toBe(true);
    expect(v._scene.children).toContain(v._stars.group);
  });
  test('outside Advent, by day, indoors or with the feature off: none', () => {
    for (const over of [{ _now: () => new Date(2026, 10, 1, 18) }, { _day: 1 }, { _floor: 'ground' }, { _config: {} }])
      expect(hang(view({ ...bare, ...over }))._stars).toBeNull();
  });
  test('the card: the windows its information panel knows, and none before it has loaded or without it', () => {
    const els = new Map([win('window:b'), win('window:c')].map((e) => [e.id, e]));
    expect(stars(hang(view({ _info: { els } })))).toBe(2);
    expect(hang(view())._stars).toBeNull();
  });
});

describe('Light from the windows on the ground (#648)', () => {
  const spill = (over: Record<string, unknown> = {}) => (HouseCore.prototype as any)._windowSpill.call({
    _site: { footprint: { x0: 0, x1: 8, z0: -4.2, z1: 0 }, ground: () => 0 }, _floors: { ground: {} }, _twin: { elements: [win('window:a')] }, ...over });
  test('a host without the information panel has the twin\'s windows, out from the wall', () => {
    const [w, ...more] = spill({ _elementRequests: true });
    expect(more).toEqual([]);
    expect(w.floor).toBe('ground');
    expect(w.at.z).toBeLessThan(-4.2);               // north of the house, on the ground
  });
  test('the card: its panel\'s windows, none before it has loaded', () => {
    expect(spill()).toEqual([]);
    expect(spill({ _info: { els: new Map([['b', win('window:b')]]) } })).toHaveLength(1);
    expect(spill({ _info: {} })).toEqual([]);
  });
});
