// Reads a PNG to pixels for commands run without a browser (#590, `capture trace`). All colour types and bit depths;
// interlaced files are refused. Limits its size before unpacking. Node only (zlib).
import { inflateSync } from 'node:zlib';

export class PngError extends Error {}
export interface Pixels { width: number; height: number; /** red, green, blue, opacity */ rgba: Uint8Array }
/** The most pixels read: a sheet of 8000 x 8000. */
export const PNG_MAX_PIXELS = 64_000_000;

export function readPng(b: Uint8Array): Pixels {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 45 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) throw new PngError('not a PNG file');
  let at = 8, head: { width: number; height: number; depth: number; type: number } | null = null, palette: Uint8Array | null = null, clear: Uint8Array | null = null;
  const parts: Uint8Array[] = [];
  while (at + 12 <= b.length) {
    const n = view.getUint32(at), type = String.fromCharCode(...b.subarray(at + 4, at + 8)), body = b.subarray(at + 8, at + 8 + n);
    if (body.length !== n) throw new PngError('the PNG file is cut short');
    if (type === 'IHDR') {
      head = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: b[at + 16], type: b[at + 17] };
      if (b[at + 20]) throw new PngError('an interlaced PNG is not read: save it without interlacing');
    } else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') clear = body;
    else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') break;
    at += 12 + n;
  }
  const samples = head && ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[head.type];
  if (!head || !samples || !head.width || !head.height || ![1, 2, 4, 8, 16].includes(head.depth) || (head.type === 3 && !palette)) throw new PngError('the PNG file is damaged');
  const { width, height, depth, type } = head;
  if (width * height > PNG_MAX_PIXELS) throw new PngError(`the picture is ${width} x ${height} pixels: at most ${PNG_MAX_PIXELS / 1e6} million are read`);
  const stride = Math.ceil(width * samples * depth / 8), back = Math.max(1, samples * depth / 8);
  let raw: Uint8Array;
  try { raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (stride + 1) * height + 64 }); } catch { throw new PngError('the PNG file is damaged'); }
  if (raw.length < (stride + 1) * height) throw new PngError('the PNG file is cut short');
  const rgba = new Uint8Array(width * height * 4), most = depth === 16 ? 255 : (1 << depth) - 1;
  let before = new Uint8Array(stride), row = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1), filter = raw[from];
    for (let i = 0; i < stride; i++) {
      const a = i >= back ? row[i - back] : 0, up = before[i], c = i >= back ? before[i - back] : 0;
      let add = 0;
      if (filter === 1) add = a; else if (filter === 2) add = up; else if (filter === 3) add = (a + up) >> 1;
      else if (filter === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      row[i] = raw[from + 1 + i] + add;
    }
    const sample = (k: number) => depth === 8 ? row[k] : depth === 16 ? row[k * 2] : (row[(k * depth) >> 3] >> (8 - depth - ((k * depth) & 7))) & most;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4, k = x * samples;
      if (type === 3) { const i = sample(k); rgba[o] = palette![i * 3]; rgba[o + 1] = palette![i * 3 + 1]; rgba[o + 2] = palette![i * 3 + 2]; rgba[o + 3] = clear?.[i] ?? 255; continue; }
      const g = sample(k) * 255 / most;
      rgba[o] = g; rgba[o + 1] = samples > 2 ? sample(k + 1) : g; rgba[o + 2] = samples > 2 ? sample(k + 2) : g;
      rgba[o + 3] = type === 4 ? sample(k + 1) : type === 6 ? sample(k + 3) : 255;
    }
    [before, row] = [row, before];
  }
  return { width, height, rgba };
}
