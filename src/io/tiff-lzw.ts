// LZW as TIFF packs it (TIFF 6.0, section 13): codes of 9 to 12 bits, the highest bit first, one bit wider one code
// early. Written for files from anywhere: never more than the expected bytes, in time that follows the input.
const CLEAR = 256, END = 257, FIRST = 258, MOST = 4096;

/** Unpacks one strip or tile to exactly `size` bytes; null when the data is cut off, damaged or of another length. */
export function unpackLzw(data: Uint8Array, size: number): Uint8Array | null {
  // no code gives more bytes than the table has entries: less data than that cannot fill the block
  if (size > Math.ceil((data.length * 8) / 9) * MOST) return null;
  const out = new Uint8Array(size), prefix = new Uint16Array(MOST), last = new Uint8Array(MOST), length = new Uint16Array(MOST);
  for (let i = 0; i < 256; i++) { last[i] = i; length[i] = 1; }
  let at = 0, bits = 0, held = 0, width = 9, next = FIRST, before = -1, n = 0, begun = false;
  while (n < size) {
    while (held < width) {
      if (at >= data.length) return null;
      bits = ((bits << 8) | data[at++]!) & 0xffffff;
      held += 8;
    }
    held -= width;
    const code = (bits >> held) & ((1 << width) - 1);
    if (code === CLEAR) { width = 9; next = FIRST; before = -1; begun = true; continue; }
    if (!begun || code === END) return null;
    // the one code that may be used before it is in the table: the string before it and that string's first byte
    const fresh = code === next && before >= 0;
    if (before < 0 ? code > 255 : code >= FIRST && code >= next && !fresh) return null;
    const from = fresh ? before : code, long = length[from]!;
    if (n + long + (fresh ? 1 : 0) > size) return null;
    let c = from;
    for (let k = n + long - 1; k >= n; k--) { out[k] = last[c]!; c = prefix[c]!; }
    const first = out[n]!;
    n += long;
    if (fresh) out[n++] = first;
    if (before >= 0 && next < MOST) {
      prefix[next] = before; last[next] = first; length[next] = length[before]! + 1;
      next++;
      if (next === (1 << width) - 1 && width < 12) width++;
    }
    before = code;
  }
  // what is left is the end code, which some programs leave out or write in another width
  return data.length - at > 8 ? null : out;
}
