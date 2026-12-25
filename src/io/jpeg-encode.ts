// A small baseline JPEG writer (4:4:4, the standard tables of the JPEG standard's annex K): RGB pixels in, bytes out.
// For the command line, which has no canvas: the house handbook's pictures (#329). Pure, no dependencies.

const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  ...new Array(32).fill(99)];

// Huffman tables: how many codes of each length 1..16, then the values in order.
const hex = (s: string) => s.match(/../g)!.map((x) => parseInt(x, 16));
const DC_L = { n: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], v: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const DC_C = { n: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], v: DC_L.v };
const AC_L = { n: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125], v: hex(
  '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa') };
const AC_C = { n: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119], v: hex(
  '000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa') };
type Huff = { n: number[]; v: number[] };
function codes(t: Huff): [number, number][] {
  const out: [number, number][] = [];
  let code = 0, k = 0;
  for (let len = 1; len <= 16; len++, code <<= 1) for (let i = 0; i < t.n[len - 1]!; i++) out[t.v[k++]!] = [code++, len];
  return out;
}

const COS = Array.from({ length: 64 }, (_, i) => Math.cos((2 * (i & 7) + 1) * (i >> 3) * Math.PI / 16) * ((i >> 3) ? 0.5 : Math.SQRT1_2 / 2));

/** `rgba`: 4 bytes a pixel, row by row; the alpha is taken as opaque. `quality` 1..100. */
export function encodeJpeg(rgba: Uint8Array, width: number, height: number, quality = 82): Uint8Array {
  const q = Math.min(100, Math.max(1, quality)), scale = q < 50 ? 5000 / q : 200 - 2 * q;
  const table = (base: number[]) => base.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
  const qt = [table(LUMA), table(CHROMA)];
  const out: number[] = [];
  const word = (v: number) => out.push(v >> 8, v & 255);
  const segment = (marker: number, body: number[]) => { out.push(0xff, marker); word(body.length + 2); for (const b of body) out.push(b); };
  out.push(0xff, 0xd8);
  segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  qt.forEach((t, i) => segment(0xdb, [i, ...ZZ.map((z) => t[z]!)]));
  segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1]);
  for (const [id, t] of [[0x00, DC_L], [0x10, AC_L], [0x01, DC_C], [0x11, AC_C]] as const) segment(0xc4, [id, ...t.n, ...t.v]);
  segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]);

  let bits = 0, count = 0;
  const put = (code: number, len: number) => {
    bits = (bits << len) | code; count += len;
    while (count >= 8) { const b = (bits >> (count - 8)) & 255; out.push(b); if (b === 255) out.push(0); count -= 8; }
    bits &= (1 << count) - 1;
  };
  const huff = [[codes(DC_L), codes(AC_L)], [codes(DC_C), codes(AC_C)]] as const;
  const tmp = new Float64Array(64), coef = new Int32Array(64);
  const value = (v: number): [number, number] => { let size = 0; for (let a = Math.abs(v); a; a >>= 1) size++; return [v < 0 ? v + (1 << size) - 1 : v, size]; };
  const block = (px: Float64Array, c: number, last: number): number => {
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < 8; x++) s += px[y * 8 + x]! * COS[u * 8 + x]!; tmp[y * 8 + u] = s; }
    const t = qt[c ? 1 : 0]!;
    for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let y = 0; y < 8; y++) s += tmp[y * 8 + u]! * COS[v * 8 + y]!; coef[v * 8 + u] = Math.round(s / t[v * 8 + u]!); }
    const [dc, ac] = huff[c ? 1 : 0];
    const [d, ds] = value(coef[0]! - last);
    put(...dc[ds]!); if (ds) put(d, ds);
    let run = 0;
    for (let k = 1; k < 64; k++) {
      const v = coef[ZZ[k]!]!;
      if (!v) { run++; continue; }
      while (run > 15) { put(...ac[0xf0]!); run -= 16; }
      const [a, size] = value(v);
      put(...ac[(run << 4) | size]!); put(a, size);
      run = 0;
    }
    if (run) put(...ac[0]!);
    return coef[0]!;
  };

  const planes = [new Float64Array(64), new Float64Array(64), new Float64Array(64)], last = [0, 0, 0];
  for (let by = 0; by < height; by += 8) for (let bx = 0; bx < width; bx += 8) {
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (Math.min(height - 1, by + y) * width + Math.min(width - 1, bx + x)) * 4, r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!, at = y * 8 + x;
      planes[0]![at] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
      planes[1]![at] = -0.168736 * r - 0.331264 * g + 0.5 * b;
      planes[2]![at] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    }
    for (let c = 0; c < 3; c++) last[c] = block(planes[c]!, c, last[c]!);
  }
  if (count) put((1 << (8 - count)) - 1, 8 - count);   // the last byte is filled with ones
  out.push(0xff, 0xd9);
  return new Uint8Array(out);
}
