// An LZW encoder for made-up TIFF files in the tests. Its output is byte for byte libtiff's (see tiff-lzw.test.ts), so
// the reader is not only checked against its own inverse.
export function packLzw(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let bits = 0, held = 0, width = 9, next = 258;
  let table = new Map<number, number>();
  const put = (code: number) => {
    bits = (bits << width) | code; held += width;
    while (held >= 8) { held -= 8; out.push((bits >> held) & 255); bits &= (1 << held) - 1; }
  };
  const grow = () => {
    next++;
    if (next === 4094) { put(256); table = new Map(); width = 9; next = 258; }
    else if (next === 1 << width) width++;
  };
  put(256);
  let code = data[0]!;
  for (let i = 1; i < data.length; i++) {
    const key = code * 256 + data[i]!, known = table.get(key);
    if (known !== undefined) { code = known; continue; }
    put(code);
    table.set(key, next);
    code = data[i]!;
    // the reader is one string behind: the code gets wider one early
    grow();
  }
  put(code);
  next++;
  if (next === 4094) { put(256); width = 9; } else if (next === 1 << width) width++;
  put(257);
  if (held) out.push((bits << (8 - held)) & 255);
  return Uint8Array.from(out);
}
