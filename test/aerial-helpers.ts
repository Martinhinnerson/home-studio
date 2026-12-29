// Small made-up aerial photos for tests (#929, #930): tiled GeoTIFFs with four bands, LZW and horizontal differencing,
// as Lantmäteriet's Ortofoto Nedladdning is described, and reading a JPEG back to pixels.
import { deflateSync } from 'node:zlib';
import { rasterise } from '../src/cli/render-plan.ts';
import { imageSize } from '../src/io/asset-inventory.ts';
import { readPng, type Pixels } from '../src/io/png-read.ts';

/** LZW the simplest way: every byte as itself, and the table cleared before the codes get wider. */
function lzw(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  let held = 0, bits = 0;
  const put = (code: number) => { held = (held << 9) | code; bits += 9; while (bits >= 8) { bits -= 8; out.push((held >> bits) & 255); held &= (1 << bits) - 1; } };
  b.forEach((v, i) => { if (i % 200 === 0) put(256); put(v); });
  put(257);
  if (bits) out.push((held << (8 - bits)) & 255);
  return new Uint8Array(out);
}

export interface PhotoFile { width: number; height: number; west: number; north: number; pixel: number; bands?: number; compression?: 1 | 5 | 7 | 8; predictor?: 1 | 2; tile?: number;
  /** the bands of the pixel whose middle is at this place */ at: (x: number, y: number) => number[] }
export function photoTiff(o: PhotoFile): Uint8Array {
  const { width, height, pixel } = o, tile = o.tile ?? 128, n = o.bands ?? 4, compression = o.compression ?? 5, predictor = o.predictor ?? 2;
  const blocks: Uint8Array[] = [];
  for (let ty = 0; ty < Math.ceil(height / tile); ty++) for (let tx = 0; tx < Math.ceil(width / tile); tx++) {
    const raw = new Uint8Array(tile * tile * n);
    for (let r = 0; r < tile; r++) {
      for (let c = 0; c < tile; c++) {
        const px = tx * tile + c, py = ty * tile + r;
        if (px < width && py < height) raw.set(o.at(o.west + (px + 0.5) * pixel, o.north - (py + 0.5) * pixel).slice(0, n), (r * tile + c) * n);
      }
      if (predictor === 2) for (let i = tile * n - 1; i >= n; i--) { const at = r * tile * n + i; raw[at] = raw[at]! - raw[at - n]!; }
    }
    blocks.push(compression === 5 ? lzw(raw) : compression === 8 ? new Uint8Array(deflateSync(raw)) : raw);
  }
  const tags: [number, number, number[]][] = [[256, 4, [width]], [257, 4, [height]], [258, 3, Array(n).fill(8)], [259, 3, [compression]], [262, 3, [n > 2 ? 2 : 1]], [277, 3, [n]], [284, 3, [1]], [317, 3, [predictor]],
    [322, 3, [tile]], [323, 3, [tile]], [324, 4, Array(blocks.length).fill(0)], [325, 4, blocks.map((b) => b.length)], [339, 3, Array(n).fill(1)],
    [33550, 12, [pixel, pixel, 0]], [33922, 12, [0, 0, 0, o.west, o.north, 0]], [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 3006]]];
  const size = (t: number) => (t === 3 ? 2 : t === 4 ? 4 : 8);
  let end = 8 + 2 + tags.length * 12 + 4;
  const at = tags.map(([, t, v]) => { const b = v.length * size(t); if (b <= 4) return -1; const a = end; end += b; return a; });
  tags[10]![2] = blocks.map((b) => { const a = end; end += b.length; return a; });
  const out = new Uint8Array(end), v = new DataView(out.buffer);
  out[0] = out[1] = 73; v.setUint16(2, 42, true); v.setUint32(4, 8, true); v.setUint16(8, tags.length, true);
  const put = (p: number, t: number, x: number) => (t === 3 ? v.setUint16(p, x, true) : t === 4 ? v.setUint32(p, x, true) : v.setFloat64(p, x, true));
  tags.forEach(([tag, t, vals], i) => {
    const e = 10 + i * 12;
    v.setUint16(e, tag, true); v.setUint16(e + 2, t, true); v.setUint32(e + 4, vals.length, true);
    if (at[i]! < 0) vals.forEach((x, k) => put(e + 8 + k * size(t), t, x)); else { v.setUint32(e + 8, at[i]!, true); vals.forEach((x, k) => put(at[i]! + k * size(t), t, x)); }
  });
  blocks.forEach((b, i) => out.set(b, tags[10]![2][i]!));
  return out;
}

export async function jpegPixels(b: Uint8Array): Promise<Pixels> {
  const { width, height } = imageSize(b)!;
  return readPng(await rasterise(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><image width="${width}" height="${height}" href="data:image/jpeg;base64,${Buffer.from(b).toString('base64')}"/></svg>`, width));
}
export const pixelAt = (p: Pixels, x: number, y: number): number[] => { const o = (Math.floor(y) * p.width + Math.floor(x)) * 4; return [...p.rgba.subarray(o, o + 3)]; };
