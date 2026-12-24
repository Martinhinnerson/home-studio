// The colour maths shared by the editor's patterns (src/app/patterns.ts) and the HA card's viewer
// (src/viewer/core.ts): a grass or lawn pattern takes the colour of its material. Pure functions, no DOM,
// so the viewer bundle can import them without the editor's drawing code.

export const hexRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};
export const rgbHex = (c: number[]) => '#' + c.map(v => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
export const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
export const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;

/** A grass pattern without its own `base` is drawn on this. */
export const GRASS_BASE = '#a3c088';

interface Grass { base?: string; patches?: string[]; specks?: string[] }

/** A grass or lawn pattern in another colour: the base, the patches and the specks all move by how the target
 *  differs from the base (per channel, in linear light), so the lawn keeps its patches and specks. */
export function recolorGrass<T extends Grass>(p: T, target: string): T {
  if (!/^#[0-9a-f]{6}$/i.test(target)) return p;
  const base0 = p.base || GRASS_BASE;
  const a = hexRgb(base0).map(toLinear), b = hexRgb(target).map(toLinear);
  const f = b.map((v, i) => v / Math.max(a[i], 0.01));
  const shift = (rgb: number[]) => rgb.map((v, i) => Math.round(toSrgb(Math.min(1, toLinear(v / 255) * f[i])) * 255));
  const movePatch = (s: string) => shift(s.split(',').map(Number)).join(',');
  const moveSpeck = (s: string) => s.replace(/rgba\((\d+),(\d+),(\d+),/, (_m, r, g, bl) => `rgba(${shift([+r, +g, +bl]).join(',')},`);
  return {
    ...p,
    base: rgbHex(b.map((v, i) => toSrgb(Math.min(1, toLinear(hexRgb(base0)[i]) * f[i])))),
    patches: p.patches?.map(movePatch),
    specks: p.specks?.map(moveSpeck),
  };
}

/** A grass pattern drawn for a material of this colour: recoloured when the colour is clearly another than the
 *  grass's own (the library's grass and lawn colours, and no colour, keep the pattern exactly as it was). */
export function grassFor<T extends Grass>(p: T, color: string): T {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return p;
  const a = hexRgb(p.base || GRASS_BASE).map(toLinear), b = hexRgb(color).map(toLinear);
  const far = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 0.3;
  return far ? recolorGrass(p, color) : p;
}

/** Does a material's colour (linear rgb, as three.js holds it) differ from the pattern's main colour at all (#400)?
 *  Any visible difference counts, so asphalt grey on a brown paver pattern is not ignored; the pattern's own colour
 *  keeps the default look. One rule for the editor and the viewer (#437). */
export function differsFromPattern(p: { colors?: string[] }, own: { r: number; g: number; b: number }): boolean {
  if (!p.colors) return false;
  const base = hexRgb(p.colors[0]!).map(toLinear);
  return Math.abs(own.r - base[0]!) + Math.abs(own.g - base[1]!) + Math.abs(own.b - base[2]!) > 0.004;
}
