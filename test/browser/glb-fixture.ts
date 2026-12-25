/** A made-up .glb: one red box of the given size (house axes: width, depth, height), standing on the floor. */
export function glb([w, d, h]: readonly number[], more: Record<string, unknown> = {}): Uint8Array {
  const pos: number[] = [];
  for (const x of [-w / 2, w / 2]) for (const y of [0, h]) for (const z of [-d / 2, d / 2]) pos.push(x, y, z);      // glTF: y up
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const bin = new Uint8Array(96 + 72);
  bin.set(new Uint8Array(new Float32Array(pos).buffer), 0);
  bin.set(new Uint8Array(new Uint16Array(idx).buffer), 96);
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'Box' }],
    materials: [{ name: 'Red', pbrMetallicRoughness: { baseColorFactor: [0.8, 0.02, 0.02, 1] } }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-w / 2, 0, -d / 2], max: [w / 2, h, d / 2] }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }], buffers: [{ byteLength: 168 }], ...more };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const out = new Uint8Array(12 + 8 + text.length + 8 + bin.length), dv = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((v, i) => dv.setUint32(i * 4, v, true));
  out.set(new TextEncoder().encode(text), 20);
  dv.setUint32(20 + text.length, bin.length, true);
  dv.setUint32(24 + text.length, 0x004e4942, true);
  out.set(bin, 28 + text.length);
  return out;
}
