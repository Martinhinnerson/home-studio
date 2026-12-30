// STL (#990): triangles and nothing else, binary or as text. No unit, no colour (the two private ways some programs put a
// colour in a binary file are not read). A binary file is an 80 byte header, a count and 50 bytes per triangle; its header
// may begin with "solid" like a text file's, so the length and the count decide. The normals in the file are not used:
// they are often zero or wrong, and the corners' order says the same.
import { MAX_TRIANGLES, PrintModelError, type Soup } from './print-model.ts';

export function readStl(bytes: Uint8Array): Soup {
  const n = bytes.length >= 84 ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true) : -1, whole = 84 + 50 * n;
  if (n >= 0 && bytes.length === whole) return binary(bytes, n);
  if (isText(bytes)) return text(bytes);
  if (n < 0 || bytes.length < whole) throw new PrintModelError('damaged');
  return binary(bytes, n);      // something after the last triangle: some programs add it
}

function isText(bytes: Uint8Array): boolean {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  return /^\s*solid\b/i.test(head) && !head.includes('\0') && /\b(facet|endsolid)\b/i.test(head);
}

const numbers = (n: number): Uint32Array => { const a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = i; return a; };

function binary(bytes: Uint8Array, n: number): Soup {
  if (n > MAX_TRIANGLES) throw new PrintModelError('triangles', { n });
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), pos = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) for (let k = 0; k < 9; k++) {
    const v = dv.getFloat32(84 + 50 * t + 12 + 4 * k, true);
    if (!Number.isFinite(v)) throw new PrintModelError('damaged');
    pos[9 * t + k] = v;
  }
  return { pos, tri: numbers(n * 3) };
}

function text(bytes: Uint8Array): Soup {
  const s = new TextDecoder().decode(bytes), pos: number[] = [];
  let from = 0, open = false, ended = false;
  for (const m of s.matchAll(/^[ \t]*(vertex|outer|endloop|solid|endsolid)\b(.*)$/gim)) {
    const word = m[1]!.toLowerCase();
    if (word === 'vertex') {
      const v = m[2]!.trim().split(/\s+/).map(Number);
      if (!open || v.length !== 3 || !v.every(Number.isFinite)) throw new PrintModelError('damaged');
      pos.push(v[0]!, v[1]!, v[2]!);
      if (pos.length > MAX_TRIANGLES * 9) throw new PrintModelError('triangles', { n: Math.max(MAX_TRIANGLES + 1, (s.match(/\bendloop\b/gi) ?? []).length) });
    } else if (word === 'outer') { open = true; from = pos.length; }
    else if (word === 'endloop') { if (!open || pos.length - from !== 9) throw new PrintModelError('damaged'); open = false; }
    else ended = word === 'endsolid' && !open;
  }
  if (!ended) throw new PrintModelError('damaged');      // cut short
  return { pos, tri: numbers(pos.length / 3) };
}
