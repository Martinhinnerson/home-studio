// A prepared tree (#823) in one file: a JSON head with the sizes, then the numbers and pictures one after the other.
import type { TriMesh } from './foliage.ts';

export interface TreePart extends TriMesh { leaf: boolean; /** PNG */ color: Uint8Array; /** JPEG */ normal: Uint8Array }
export interface Tree { parts: TreePart[] }
const KEYS = ['pos', 'nrm', 'uv', 'idx', 'color', 'normal'] as const;

export function packTree(t: Tree): Uint8Array {
  const head = JSON.stringify({ v: 1, parts: t.parts.map((p) => ({ leaf: p.leaf, bytes: KEYS.map((k) => p[k].byteLength) })) }), text = new TextEncoder().encode(head.padEnd(Math.ceil(head.length / 4) * 4));
  const size = Uint32Array.of(text.length), out: Uint8Array[] = [new Uint8Array(size.buffer), text];
  for (const p of t.parts) for (const k of KEYS) {
    const b = new Uint8Array(p[k].buffer, p[k].byteOffset, p[k].byteLength);
    out.push(b, new Uint8Array((4 - (b.length % 4)) % 4));
  }
  return new Uint8Array(Buffer.concat(out));
}

export function unpackTree(b: Uint8Array): Tree {
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(b.subarray(4, 4 + n)));
  if (head.v !== 1) throw new Error('an unknown kind of tree file');
  let at = 4 + n;
  const take = (len: number) => { const s = b.slice(at, at + len); at += len + (4 - (len % 4)) % 4; return s; };
  return { parts: head.parts.map((p: { leaf: boolean; bytes: number[] }) => {
    const [pos, nrm, uv, idx, color, normal] = p.bytes.map(take) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array], f = (x: Uint8Array) => new Float32Array(x.buffer as ArrayBuffer);
    return { leaf: p.leaf, pos: f(pos), nrm: f(nrm), uv: f(uv), idx: new Uint32Array(idx.buffer as ArrayBuffer), color, normal };
  }) };
}
