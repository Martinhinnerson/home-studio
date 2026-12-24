// A patterned surface always takes its material's colour (#400): a close-but-different colour is no longer ignored.
import { describe, expect, test } from 'bun:test';
import { internals } from '../src/viewer/core.ts';

const { THREE, recolor, differsFromPattern } = internals as any;
const pattern = { colors: ['#8a5a44', '#85563f', '#8f5f48'], gap: '#5a3a2c' };

describe('viewer pattern colour', () => {
  test('the pattern\'s own colour keeps the default pattern', () => {
    expect(differsFromPattern(pattern, new THREE.Color('#8a5a44'))).toBe(false);
  });
  test('a close but different colour is honoured, and two colours give two patterns', () => {
    const a = new THREE.Color('#6a6a6a'), b = new THREE.Color('#707070');
    expect(differsFromPattern(pattern, a)).toBe(true);
    expect(differsFromPattern(pattern, new THREE.Color('#7a5a44'))).toBe(true);
    expect(recolor(pattern, a).colors[0]).not.toBe(recolor(pattern, b).colors[0]);
  });
});
