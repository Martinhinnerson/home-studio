// A picture without what a camera or an editor wrote into it: Exif (position, time, camera), XMP, comments and
// anything after the end. The pixels are not re-encoded. Pure and on Uint8Array: the page uses it too.
// Used for pictures fetched for the chat (src/agent/link.ts) and for the house handbook (#329).

export interface Clean { bytes: Uint8Array; type: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'; side: number }

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, Math.min(to, b.length)));
const be16 = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const be32 = (b: Uint8Array, i: number) => ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
const le16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const le24 = (b: Uint8Array, i: number) => le16(b, i) | (b[i + 2]! << 16);
const le32 = (b: Uint8Array, i: number) => (le24(b, i) | (b[i + 3]! << 24)) >>> 0;
const join = (parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** A JPEG's segments kept: everything but the application and comment blocks; a colour profile and Adobe's colour
 *  flag stay. Null: not a whole JPEG. */
export function cleanJpeg(b: Uint8Array): Uint8Array | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  const out: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2, scan = false;
  while (i + 1 < b.length) {
    if (b[i] !== 0xff) {
      if (!scan) return null;
      const next = b.indexOf(0xff, i);
      if (next < 0) return null;
      out.push(b.subarray(i, next)); i = next;
      continue;
    }
    const m = b[i + 1]!;
    if (m === 0xd9) { out.push(b.subarray(i, i + 2)); return scan ? join(out) : null; }
    if (m === 0xff) { i++; continue; }
    if (m === 0x00 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { out.push(b.subarray(i, i + 2)); i += 2; continue; }
    if (i + 4 > b.length) return null;
    const end = i + 2 + be16(b, i + 2);
    if (end > b.length) return null;
    const tag = ascii(b, i + 4, Math.min(i + 16, end));
    const colour = (m === 0xe2 && tag === 'ICC_PROFILE\0') || (m === 0xee && tag.startsWith('Adobe'));
    if (!((m >= 0xe1 && m <= 0xef) || m === 0xfe) || colour) out.push(b.subarray(i, end));
    if (m === 0xda) scan = true;
    i = end;
  }
  return null;
}

/** How a JPEG is to be turned for showing, 1..8 as Exif says it; 1 when it says nothing. */
export function jpegOrientation(b: Uint8Array): number {
  for (let i = 2; i + 4 <= b.length && b[i] === 0xff;) {
    const m = b[i + 1]!;
    if (m === 0xda) break;
    const end = i + 2 + be16(b, i + 2);
    if (m === 0xe1 && ascii(b, i + 4, i + 10) === 'Exif\0\0') {
      const t = i + 10, little = b[t] === 0x49;
      const u16 = (p: number) => (little ? le16(b, p) : be16(b, p)), u32 = (p: number) => (little ? le32(b, p) : be32(b, p));
      if (t + 8 > end || end > b.length) break;
      const ifd = t + u32(t + 4);
      if (ifd + 2 > end) break;
      for (let k = 0; k < u16(ifd); k++) {
        const e = ifd + 2 + 12 * k;
        if (e + 12 > end) break;
        if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : 1; }
      }
      break;
    }
    i = end;
  }
  return 1;
}

/** The smallest Exif block that says how to turn a picture, and nothing else. */
export function orientationBlock(o: number): Uint8Array {
  return new Uint8Array([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1,
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, o, 0, 0, 0, 0, 0, 0]);
}

function jpegSide(b: Uint8Array): number {
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) return 0;
    const m = b[i + 1]!;
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return Math.max(be16(b, i + 5), be16(b, i + 7));
    if (m === 0xda) return 0;
    i += 2 + be16(b, i + 2);
  }
  return 0;
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT']);
export function cleanPng(b: Uint8Array): { bytes: Uint8Array; side: number } | null {
  if (b.length < 33 || ascii(b, 0, 8) !== '\x89PNG\r\n\x1a\n') return null;
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let side = 0;
  for (let i = 8; i + 12 <= b.length;) {
    const end = i + 12 + be32(b, i), type = ascii(b, i + 4, i + 8);
    if (end > b.length) return null;
    if (type === 'IHDR') side = Math.max(be32(b, i + 8), be32(b, i + 12));
    if (PNG_KEEP.has(type)) out.push(b.subarray(i, end));
    if (type === 'IEND') return side ? { bytes: join(out), side } : null;
    i = end;
  }
  return null;
}

export function cleanWebp(b: Uint8Array): { bytes: Uint8Array; side: number } | null {
  if (b.length < 20 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 12) !== 'WEBP') return null;
  const stop = Math.min(b.length, 8 + le32(b, 4)), out: Uint8Array[] = [];
  let side = 0, image = false;
  for (let i = 12; i + 8 <= stop;) {
    const size = le32(b, i + 4), end = i + 8 + size + (size & 1), type = ascii(b, i, i + 4);
    if (i + 8 + size > stop) return null;
    let chunk = b.subarray(i, Math.min(end, stop));
    if (type === 'VP8X' && size >= 10) {
      chunk = new Uint8Array(chunk); chunk[8]! &= ~0x0c;   // says there is no Exif and no XMP
      side = 1 + Math.max(le24(chunk, 12), le24(chunk, 15));
    }
    if (type === 'VP8 ' && size >= 10) { image = true; side ||= Math.max(le16(b, i + 14) & 0x3fff, le16(b, i + 16) & 0x3fff); }
    if (type === 'VP8L' && size >= 5) { image = true; const v = le32(b, i + 9); side ||= 1 + Math.max(v & 0x3fff, (v >> 14) & 0x3fff); }
    if (type === 'ANMF') image = true;
    if (['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L'].includes(type)) out.push(chunk);
    i = end;
  }
  if (!image || !side) return null;
  const body = join(out), head = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  return { bytes: join([head, body]), side };
}

/** A GIF without comments and application blocks other than the loop count (XMP lives in one). */
export function cleanGif(b: Uint8Array): { bytes: Uint8Array; side: number } | null {
  if (b.length < 14 || !/^GIF8[79]a$/.test(ascii(b, 0, 6))) return null;
  const table = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
  const after = (p: number) => { while (p < b.length && b[p]) p += b[p]! + 1; return p < b.length ? p + 1 : -1; };   // past the sub-blocks
  let i = 13 + table(b[10]!);
  const out: Uint8Array[] = [b.subarray(0, i)];
  while (i < b.length) {
    const at = i, mark = b[i];
    if (mark === 0x3b) { out.push(b.subarray(i, i + 1)); return { bytes: join(out), side: Math.max(le16(b, 6), le16(b, 8)) }; }
    if (mark === 0x21) {
      const label = b[i + 1], keep = label === 0xf9 || label === 0x01 || (label === 0xff && ascii(b, i + 3, i + 14) === 'NETSCAPE2.0');
      i = after(i + 2);
      if (i < 0) return null;
      if (keep) out.push(b.subarray(at, i));
    } else if (mark === 0x2c) {
      i = after(i + 10 + table(b[i + 9]!) + 1);
      if (i < 0) return null;
      out.push(b.subarray(at, i));
    } else return null;
  }
  return null;
}

/** What the bytes are, by their first bytes; null for anything that is not one of the four. */
export function pictureType(b: Uint8Array): Clean['type'] | null {
  return b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : ascii(b, 1, 4) === 'PNG' && b[0] === 0x89 ? 'image/png'
    : ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP' ? 'image/webp' : ascii(b, 0, 4) === 'GIF8' ? 'image/gif' : null;
}

/** The picture without metadata, or null when that cannot be done safely. A JPEG that has to be turned keeps that
 *  one fact (and only that) with `keepTurn`. */
export function cleanImage(b: Uint8Array, opts: { keepTurn?: boolean } = {}): Clean | null {
  const type = pictureType(b);
  if (!type) return null;
  if (type === 'image/jpeg') {
    let bytes = cleanJpeg(b);
    if (!bytes) return null;
    const side = jpegSide(bytes), turn = opts.keepTurn ? jpegOrientation(b) : 1;
    if (turn !== 1) bytes = join([bytes.subarray(0, 2), orientationBlock(turn), bytes.subarray(2)]);
    return side ? { bytes, type, side } : null;
  }
  const got = type === 'image/png' ? cleanPng(b) : type === 'image/webp' ? cleanWebp(b) : cleanGif(b);
  return got ? { ...got, type } : null;
}
