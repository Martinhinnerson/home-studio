import { test, expect } from 'bun:test';
import * as THREE from 'three';
import { internals } from '../src/viewer/core.ts';
import { PATTERNS, Materials } from '../src/geom/materials.ts';
import { PATTERN_DEFS, patternDef, patternFor, recolorDef, patternUvs, patternMetres } from '../src/app/patterns.ts';
import { MaterialCache, meshGeometry } from '../src/app/three-scene.ts';

test('every pattern the builder names has a drawing definition (#50)', () => {
  for (const id of PATTERNS) expect(PATTERN_DEFS[id], id).toBeDefined();
  expect(PATTERN_DEFS.pavers_herringbone.draw).toBe('herringbone');
  expect(PATTERN_DEFS.herringbone.draw).toBe('herringbone');
  expect(PATTERN_DEFS.wood_floor.draw).toBe('planks');
});

test('metres per texture: herringbone covers four zigzags', () => {
  expect(patternMetres(PATTERN_DEFS.herringbone)).toEqual([0.594 * 4, 0.594 * 4]);
  expect(patternMetres(PATTERN_DEFS.floor_tiles)[0]).toBeCloseTo(3.6);
  expect(patternMetres(PATTERN_DEFS.floor_tiles, 2)[0]).toBeCloseTo(7.2);
});

test('a pattern in another colour keeps shades and moves its main colour to the target', () => {
  const red = recolorDef(PATTERN_DEFS.brick, '#b0634c');
  expect(red.colors![0].toLowerCase()).toBe('#b0634c');
  expect(red.colors!.length).toBe(PATTERN_DEFS.brick.colors!.length);
  expect(recolorDef(PATTERN_DEFS.brick, PATTERN_DEFS.brick.colors![0])).toEqual(PATTERN_DEFS.brick);
});

test('uvs: floors by x and y, upright walls along the face and by height', () => {
  const [mw, mh] = [2, 4];
  // a floor quad (normal +z) and a wall facing +y (runs along x) and one facing +x (runs along y)
  const pos = new Float32Array([1, 2, 0, 1, 2, 0, 1, 2, 3, 1, 2, 3, 0, 6, 1]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 0, 0]);
  const uv = patternUvs(pos, nrm, [mw, mh], false);
  expect([uv[0], uv[1]]).toEqual([0.5, 0.5]);
  const wall = patternUvs(pos, nrm, [mw, mh], true);
  expect([wall[4], wall[5]]).toEqual([0.5, 0.75]);         // facing +y: along x = 1 -> 0.5, z = 3 -> 0.75
  expect([wall[8], wall[9]]).toEqual([3, 0.25]);           // facing +x: along y = 6 -> 3, z = 1
});

test('a patterned material gets texture coordinates on its mesh', () => {
  const cache = new MaterialCache();
  const m = new Materials({ red: { color: '#aa3322', like: 'herringbone' } }).get('red');
  expect(m.extras.pattern).toBe('herringbone');
  const g = { material: m, pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), nrm: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]) };
  const plain = new Materials().get('white');
  const { geometry } = meshGeometry([g as any, { ...g, material: plain } as any], cache);
  expect(geometry.getAttribute('uv')).toBeDefined();
  expect(geometry.getAttribute('uv').count).toBe(6);
  expect(patternDef('herringbone')?.draw).toBe('herringbone');
  expect(THREE).toBeDefined();
});

test('materials carry a scale extra', () => {
  const m = new Materials({ big: { color: '#aaaaaa', pattern: 'floor_tiles', scale: 2 } }).get('big');
  expect(m.extras.scale).toBe(2);
});

const lum = (h: string) => { const n = parseInt(h.slice(1), 16); return (0.3 * (n >> 16 & 255) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255)) / 255; };

test('a lawn in a pale colour is drawn paler, with its patches and specks kept (#148)', () => {
  const pale = patternFor('lawn', '#e6f2c4')!;
  const base = patternDef('lawn')!;
  expect(pale.base!.toLowerCase()).toBe('#e6f2c4');
  expect(lum(pale.base!)).toBeGreaterThan(lum(base.base!) + 0.1);
  expect(pale.patches!.length).toBe(base.patches!.length);
  expect(pale.specks!.length).toBe(base.specks!.length);
  expect(pale.patches![0]).not.toBe(base.patches![0]);
  expect(pale.specks![1]).toMatch(/^rgba\(\d+,\d+,\d+,0\.45\)$/);
  expect(pale.stripes).toBe(base.stripes);
});

test('a grass pattern takes a darker colour too', () => {
  const dark = patternFor('grass', '#3d5a2a')!;
  expect(dark.base!.toLowerCase()).toBe('#3d5a2a');
  expect(lum(dark.base!)).toBeLessThan(lum('#a3c088') - 0.1);
});

test('no colour of its own, or the library colour: the pattern is exactly as before (#148)', () => {
  expect(patternFor('lawn', '#7ba35c')).toBe(PATTERN_DEFS.lawn);
  expect(patternFor('lawn', '#86ad62')).toBe(PATTERN_DEFS.lawn);     // the library's lawn material
  expect(patternFor('grass', '#8fb070')).toBe(PATTERN_DEFS.grass);   // the library's grass material
  expect(patternFor('grass', '#a3c088')).toBe(PATTERN_DEFS.grass);
  expect(patternFor('wood_floor', '#c99b6a')).toBe(PATTERN_DEFS.wood_floor);
});

test('any visibly different colour is drawn, by the same rule as the viewer (#437)', () => {
  const { differsFromPattern } = internals as any;
  for (const [id, p] of Object.entries(PATTERN_DEFS)) {
    if (!p.colors) continue;
    const n = parseInt(p.colors[0]!.slice(1), 16), near = '#' + (n ^ 0x060606).toString(16).padStart(6, '0');
    for (const color of [p.colors[0]!, near, '#4a4d52']) {
      const drawn = patternFor(id, color)!;
      expect(drawn !== p, `${id} ${color}`).toBe(differsFromPattern(p, new THREE.Color(color)));
      expect(drawn.colors!.length).toBe(p.colors.length);
    }
    expect(patternFor(id, near)!.colors![0]!.toLowerCase()).toBe(near);
  }
});
