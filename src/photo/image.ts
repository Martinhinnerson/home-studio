// Pictures for the photo scene (#823): a small PNG writer, linear light, tileable noise and normal maps. Node only (zlib).
import { deflateSync, crc32 } from 'node:zlib';

/** sRGB (0..1) to linear light and back. */
export const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const toSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

/** An 8-bit RGB PNG; `rgb` is width x height x 3, the top row first. `srgb`: says that its colours are sRGB. */
export function writePng(width: number, height: number, rgb: Uint8Array, srgb = false): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  const head = new Uint8Array(13), v = new DataView(head.buffer);
  v.setUint32(0, width); v.setUint32(4, height); head[8] = 8; head[9] = 2;
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(data.length + 12), d = new DataView(out.buffer);
    d.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8);
    d.setUint32(data.length + 8, crc32(out.subarray(4, data.length + 8)));
    return out;
  };
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), ...(srgb ? [chunk('sRGB', new Uint8Array(1))] : []), chunk('IDAT', deflateSync(raw, { level: 4 })), chunk('IEND', new Uint8Array(0))];
  return new Uint8Array(Buffer.concat(parts));
}

/** Always the same numbers for the same seed. */
export function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Noise in about -1..1 that repeats at the edges: `fx` by `fy` lumps across the tile, `octaves` finer copies on top. */
export function tileNoise(size: number, fx: number, fy: number, octaves: number, seed: number): Float32Array {
  const out = new Float32Array(size * size), rnd = random(seed);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves && fx <= size && fy <= size; o++, fx *= 2, fy *= 2, amp *= 0.5) {
    const grid = Float32Array.from({ length: fx * fy }, () => rnd() * 2 - 1);
    total += amp * 0.6;
    const col = Array.from({ length: size }, (_, x) => { const u = (x / size) * fx, i = Math.floor(u), f = u - i; return [i % fx, (i + 1) % fx, f * f * (3 - 2 * f)] as const; });
    for (let y = 0; y < size; y++) {
      const v = (y / size) * fy, j = Math.floor(v), f = v - j, t = f * f * (3 - 2 * f), a = (j % fy) * fx, b = ((j + 1) % fy) * fx;
      for (let x = 0; x < size; x++) {
        const [i0, i1, s] = col[x]!;
        out[y * size + x] += amp * ((grid[a + i0]! * (1 - s) + grid[a + i1]! * s) * (1 - t) + (grid[b + i0]! * (1 - s) + grid[b + i1]! * s) * t);
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Heights in metres over a tile of `w` by `h` metres (top row first) as a tangent-space normal map (OpenGL, green up). */
export function normalMap(size: number, heights: Float32Array, w: number, h: number): Uint8Array {
  const rgb = new Uint8Array(size * size * 3), kx = size / (2 * w), ky = size / (2 * h);
  for (let y = 0; y < size; y++) {
    const up = ((y + size - 1) % size) * size, down = ((y + 1) % size) * size, row = y * size;
    for (let x = 0; x < size; x++) {
      const dx = (heights[row + (x + 1) % size]! - heights[row + (x + size - 1) % size]!) * kx, dy = (heights[up + x]! - heights[down + x]!) * ky;
      const l = 1 / Math.hypot(dx, dy, 1), at = (row + x) * 3;
      rgb[at] = byte(-dx * l * 0.5 + 0.5); rgb[at + 1] = byte(-dy * l * 0.5 + 0.5); rgb[at + 2] = byte(l * 0.5 + 0.5);
    }
  }
  return rgb;
}

/** Grey levels in linear light as sRGB pixels. */
export function greyPixels(levels: Float32Array): Uint8Array {
  const rgb = new Uint8Array(levels.length * 3);
  for (let i = 0; i < levels.length; i++) rgb.fill(byte(toSrgb(Math.max(0, Math.min(1, levels[i]!)))), i * 3, i * 3 + 3);
  return rgb;
}
