// Compares two exports of one house without the time they were made. '' when they are the same, else where they differ.
import { packGlb } from '../src/export/glb.ts';
import type { ModelFormat } from '../src/export/model-file.ts';

export function sameExport(kind: ModelFormat | 'dxf', a: Uint8Array, b: Uint8Array): string {
  const plain = (bytes: Uint8Array) => {
    const s = Buffer.from(bytes).toString('latin1');       // one character a byte, so offsets and lengths stay
    return kind === 'glb' ? s.replace(/("at":")[^"]*"/, '$1"')
      : kind === 'ifc' ? s.replace(/^FILE_NAME\(.*$/m, (l) => l.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, 'TIME')) : s;
  };
  const x = plain(a), y = plain(b);
  if (x === y) return '';
  let i = 0;
  while (x[i] === y[i]) i++;
  return `at ${i} of ${x.length} and ${y.length}: ${JSON.stringify(x.slice(i, i + 60))} and ${JSON.stringify(y.slice(i, i + 60))}`;
}

/** The same for two GLB files made by two JavaScript engines (Chrome and Bun): their sines differ in the last digit, so
 *  a corner may be shared in one and not in the other. The same parts, materials, triangles, places and extents, within `eps`. */
export function sameGlb(a: Uint8Array, b: Uint8Array, eps = 1e-6): string {
  const json = (x: Uint8Array) => JSON.parse(new TextDecoder().decode(x.subarray(20, 20 + new DataView(x.buffer, x.byteOffset).getUint32(12, true))));
  const shape = (g: any) => ({ scenes: g.scenes, nodes: g.nodes, materials: g.materials, id: g.asset.extras.build.id,
    meshes: g.meshes.map((m: any) => m.primitives.map((p: any) => {
      const at = g.accessors[p.attributes.POSITION];
      return { material: p.material, corners: p.indices === undefined ? at.count : g.accessors[p.indices].count, min: at.min, max: at.max };
    })) });
  const differ = (x: any, y: any, at: string): string => {
    if (typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) <= eps ? '' : `${at}: ${x} and ${y}`;
    if (!x || !y || typeof x !== 'object' || typeof y !== 'object') return x === y ? '' : `${at}: ${x} and ${y}`;
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) { const d = differ(x[k], y[k], `${at}.${k}`); if (d) return d; }
    return '';
  };
  return differ(shape(json(a)), shape(json(b)), 'glb');
}

/** A GLB for other programs with its doors as low as the card's house.glb has them (their `stretch` taken out of their scale). */
export function lowDoors(glb: Uint8Array): Uint8Array {
  const n = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true), j = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + n)));
  for (const d of j.nodes) if (d.extras?.stretch && d.scale) { d.scale[1] /= d.extras.stretch; if (d.scale.every((v: number) => Math.abs(v - 1) < 1e-9)) delete d.scale; }
  return packGlb(new TextEncoder().encode(JSON.stringify(j)), glb.subarray(20 + n + 8));
}
