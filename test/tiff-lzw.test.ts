// GeoTIFF heights packed with LZW, and files that also hold smaller copies of the image (#675). Made-up files.
import { describe, expect, test } from 'bun:test';
import { cpuNow } from './cpu-time.ts';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { parseGeoTiff } from '../src/io/terrain-tiff.ts';
import type { HeightFileError } from '../src/io/terrain-grid.ts';
import { unpackLzw } from '../src/io/tiff-lzw.ts';
import { packLzw } from './lzw-encode.ts';

const noise = (n: number, values: number) => { let s = 1; return Uint8Array.from({ length: n }, () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return (s >>> 16) % values; }); };
/** Codes of 9 bits, the highest bit first. */
const codes = (...list: number[]) => { const b = list.map((c) => c.toString(2).padStart(9, '0')).join(''); return Uint8Array.from(b.match(/.{1,8}/g)!, (x) => parseInt(x.padEnd(8, '0'), 2)); };

describe('LZW', () => {
  test('the example of the TIFF 6.0 specification, section 13', () => {
    const packed = codes(256, 7, 258, 8, 8, 258, 6, 6, 257);
    expect(Buffer.from(packed).toString('hex')).toBe('8001e0408044080c068080');      // libtiff 4.7.0 writes the same bytes
    expect([...unpackLzw(packed, 9)!]).toEqual([7, 7, 7, 8, 8, 7, 7, 6, 6]);
  });
  test('what libtiff 4.7.0 packs, through every code width and a full table', () => {
    // sha256 of the strips libtiff wrote for the same bytes: what is unpacked here is libtiff's own data
    const libtiff: [Uint8Array, string][] = [
      [noise(40_000, 3), '358f2e21ae2b480dea3d7e6105a8df45ab0790cef84dfafeac34c83b76ccda8c'],
      [noise(20_000, 20), 'b82df4c335d5ccce42dceef06154fef55bea85f79f03f8bd2d3d8eac4f8aaff8'],
      [new Uint8Array(100_000), '2eaefb5f73a04f215f9eee7165e52b07caf7967829734fc3452bd39ca9ab7016'],
      [noise(30_000, 256), 'd24db7253197fa9e5866690e02991877c940be5296ed527f16dcb38f7e374e03']];
    for (const [data, hash] of libtiff) {
      const packed = packLzw(data);
      expect(createHash('sha256').update(packed).digest('hex')).toBe(hash);
      expect(Buffer.from(unpackLzw(packed, data.length)!).equals(Buffer.from(data))).toBe(true);
    }
  });
  test('cut off, damaged, too long or too short: nothing, never wrong bytes', () => {
    const data = noise(5000, 20), packed = packLzw(data);
    expect(unpackLzw(packed.subarray(0, packed.length - 40), data.length)).toBeNull();
    expect(unpackLzw(packed, data.length - 100)).toBeNull();
    expect(unpackLzw(packed, data.length + 1)).toBeNull();
    expect(unpackLzw(new Uint8Array(0), 4)).toBeNull();
    expect(unpackLzw(codes(7, 7, 257), 2)).toBeNull();               // does not begin with the clear code
    expect(unpackLzw(codes(256, 7, 300, 257), 4)).toBeNull();        // a code that is not in the table yet
    expect(unpackLzw(codes(256, 258, 257), 2)).toBeNull();
    // whatever is flipped, the answer is null or exactly as long as asked for
    for (let i = 0; i < packed.length; i += 7) { const p = packed.slice(); p[i]! ^= 0x55; expect([undefined, data.length]).toContain(unpackLzw(p, data.length)?.length); }
  });
  test('a small block cannot claim a large one', () => {
    const t = cpuNow();                        // processor time: a loaded machine does not count
    expect(unpackLzw(codes(256, 0, 258, 259, 257), 1e9)).toBeNull();
    expect(cpuNow() - t).toBeLessThan(200);
  });
});

interface Image { width: number; height: number; at: (c: number, r: number) => number; tile?: number; kind?: number; geo?: boolean; pack?: 'lzw' | 'deflate' | 'none'; predictor?: boolean; bytes?: (packed: Uint8Array) => Uint8Array }
/** A little-endian GeoTIFF of 32-bit floats with these images, 1 m apart from 500000 E, 6500000 N. */
function tiff(images: Image[], o: { last?: number } = {}): Uint8Array {
  const parts: Uint8Array[] = [];
  let size = 8;
  const add = (b: Uint8Array) => { const at = size; const padded = new Uint8Array(b.length + (b.length % 2)); padded.set(b); parts.push(padded); size += padded.length; return at; };
  const header = new DataView(new ArrayBuffer(8));
  header.setUint16(0, 0x4949); header.setUint16(2, 42, true);
  const ifds = images.map((m) => {
    const tw = m.tile ?? m.width, th = m.tile ?? m.height, offsets: number[] = [], lengths: number[] = [];
    for (let y = 0; y < m.height; y += th) for (let x = 0; x < m.width; x += tw) {
      const data = new Uint8Array(tw * th * 4), view = new DataView(data.buffer);
      for (let r = 0; r < th; r++) {
        for (let c = 0; c < tw; c++) view.setFloat32((r * tw + c) * 4, x + c < m.width && y + r < m.height ? m.at(x + c, y + r) : 0, !m.predictor);
        if (!m.predictor) continue;
        const start = r * tw * 4, row = data.slice(start, start + tw * 4);
        for (let i = 0; i < row.length; i++) data[start + i] = row[(i % tw) * 4 + Math.floor(i / tw)]!;
        for (let i = row.length - 1; i > 0; i--) data[start + i]! -= data[start + i - 1]!;
      }
      const packed = m.pack === 'none' ? data : m.pack === 'deflate' ? new Uint8Array(deflateSync(data)) : packLzw(data), b = m.bytes ? m.bytes(packed) : packed;
      offsets.push(add(b)); lengths.push(b.length);
    }
    const tags: [number, number, number[]][] = [[254, 4, [m.kind ?? 0]], [256, 4, [m.width]], [257, 4, [m.height]], [258, 3, [32]],
      [259, 3, [m.pack === 'none' ? 1 : m.pack === 'deflate' ? 8 : 5]], ...(m.tile ? [] : [[273, 4, offsets], [278, 4, [m.height]], [279, 4, lengths]] as [number, number, number[]][]),
      ...(m.predictor ? [[317, 3, [3]]] as [number, number, number[]][] : []), ...(m.tile ? [[322, 4, [tw]], [323, 4, [th]], [324, 4, offsets], [325, 4, lengths]] as [number, number, number[]][] : []), [339, 3, [3]],
      ...(m.geo === false ? [] : [[33550, 12, [1, 1, 0]], [33922, 12, [0, 0, 0, 500000, 6500000, 0]], [34735, 3, [1, 1, 0, 3, 1024, 0, 1, 1, 1025, 0, 1, 1, 3072, 0, 1, 3011]]] as [number, number, number[]][])];
    const ifd = new DataView(new ArrayBuffer(2 + tags.length * 12 + 4));
    ifd.setUint16(0, tags.length, true);
    tags.forEach(([id, type, v], i) => {
      const at = 2 + i * 12, w = type === 3 ? 2 : type === 4 ? 4 : 8, box = new DataView(new ArrayBuffer(Math.max(4, w * v.length)));
      v.forEach((x, k) => (type === 3 ? box.setUint16(k * w, x, true) : type === 4 ? box.setUint32(k * w, x, true) : box.setFloat64(k * w, x, true)));
      ifd.setUint16(at, id, true); ifd.setUint16(at + 2, type, true); ifd.setUint32(at + 4, v.length, true);
      if (w * v.length <= 4) ifd.setUint32(at + 8, box.getUint32(0, true), true); else ifd.setUint32(at + 8, add(new Uint8Array(box.buffer)), true);
    });
    return { at: add(new Uint8Array(ifd.buffer)), ifd };
  });
  header.setUint32(4, ifds[0]!.at, true);
  ifds.forEach(({ ifd }, i) => ifd.setUint32(ifd.byteLength - 4, ifds[i + 1]?.at ?? o.last ?? 0, true));
  const out = new Uint8Array(size);
  let at = 8;
  out.set(new Uint8Array(header.buffer));
  for (const p of parts) { out.set(p, at); at += p.length; }
  for (const { at: where, ifd } of ifds) out.set(new Uint8Array(ifd.buffer), where);
  return out;
}
const hill = (c: number, r: number) => Math.fround(20 + c * 0.25 - r * 0.125 + Math.sin(c * r));
const whole: Image = { width: 40, height: 35, at: hill, tile: 16 };
const expected = (m: Image) => Array.from({ length: m.width * m.height }, (_, i) => m.at(i % m.width, Math.floor(i / m.width)));
const kindOf = async (b: Uint8Array) => parseGeoTiff(b).then(() => 'read', (e: HeightFileError) => e.kind);

describe('GeoTIFF', () => {
  test('LZW strips and tiles, with and without the predictor, give what Deflate and no packing give', async () => {
    for (const pack of ['none', 'deflate', 'lzw'] as const) for (const predictor of [false, true]) for (const tile of [undefined, 16]) {
      const m: Image = { ...whole, pack, predictor, tile }, { grid, epsg } = await parseGeoTiff(tiff([m]));
      expect(epsg).toBe(3011);
      expect({ ...grid, values: undefined }).toEqual({ width: 40, height: 35, west: 500000.5, north: 6499999.5, dx: 1, dy: 1, values: undefined });
      expect([...grid.values]).toEqual(expected(m));
    }
  });
  test('of a file with overviews and a mask the image at full resolution is read, wherever it stands', async () => {
    const half: Image = { width: 20, height: 18, at: () => 1, tile: 16, kind: 1 }, mask: Image = { width: 40, height: 35, at: () => 255, tile: 16, kind: 4 };
    const bare = (m: Image) => ({ ...m, geo: false });
    for (const list of [[whole, bare(half), { ...bare(half), width: 10, height: 9 }], [whole, bare(mask), bare(half)], [half, mask, whole], [{ ...half, kind: 0 }, whole]]) {
      const { grid } = await parseGeoTiff(tiff(list));
      expect([grid.width, grid.height]).toEqual([40, 35]);
      expect([...grid.values]).toEqual(expected(whole));
    }
    // a file that is only an overview is still an image; images that point back at each other end
    expect((await parseGeoTiff(tiff([half]))).grid.width).toBe(20);
    expect((await parseGeoTiff(tiff([whole], { last: 8 }))).grid.width).toBe(40);
    // the full image is lost with the end of the file: refused, not read from the small copy
    expect(await kindOf(tiff([half], { last: 0xfffff0 }))).toBe('truncated');
  });
  test('cut off, damaged and old-style LZW is refused with its reason', async () => {
    expect(await kindOf(tiff([{ ...whole, bytes: (b) => b.subarray(0, b.length - 30) }]))).toBe('truncated');
    expect(await kindOf(tiff([{ ...whole, bytes: (b) => { const c = b.slice(); c[1] = 0xff; return c; } }]))).toBe('truncated');
    expect(await kindOf(tiff([whole]).slice(0, 900))).toBe('truncated');
    expect(await kindOf(tiff([{ ...whole, bytes: () => Uint8Array.of(0, 1, 2, 3, 4, 5, 6, 7) }]))).toBe('compression');
  });
  test('a file of a few hundred bytes that claims ten million heights is refused at once', async () => {
    for (const pack of ['lzw', 'deflate', 'none'] as const) {
      const file = tiff([{ width: 2, height: 2, at: () => 1, pack }]), view = new DataView(file.buffer);
      const at = view.getUint32(4, true);
      for (let i = 0; i < view.getUint16(at, true); i++) {
        const entry = at + 2 + i * 12, id = view.getUint16(entry, true);
        if (id === 256) view.setUint32(entry + 8, 5000, true);
        if (id === 257 || id === 278) view.setUint32(entry + 8, 2000, true);
      }
      const t = cpuNow();
      expect(await kindOf(file)).not.toBe('read');
      expect(cpuNow() - t).toBeLessThan(200);
    }
  });
});
