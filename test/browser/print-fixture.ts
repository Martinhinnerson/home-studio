// Made-up STL and 3MF files (#990), written here so that no one's model is needed. Z up, as print files are.
import { zipEntries } from '../../src/io/archive.ts';

type P3 = [number, number, number];
export interface Box { at: P3; size: P3 }
/** A box's 8 corners and 12 triangles, the outside seen counter-clockwise. */
export function box({ at: [x, y, z], size: [w, d, h] }: Box): { v: P3[]; t: P3[] } {
  const v: P3[] = [];
  for (const k of [0, 1]) for (const j of [0, 1]) for (const i of [0, 1]) v.push([x + i * w, y + j * d, z + k * h]);
  return { v, t: [[0, 2, 3], [0, 3, 1], [4, 5, 7], [4, 7, 6], [0, 1, 5], [0, 5, 4], [2, 6, 7], [2, 7, 3], [0, 4, 6], [0, 6, 2], [1, 3, 7], [1, 7, 5]] };
}
export const facets = (boxes: Box[]): P3[][] => boxes.flatMap((b) => { const { v, t } = box(b); return t.map((f) => f.map((i) => v[i]!)); });

export function stlBinary(tris: P3[][], header = 'made up'): Uint8Array {
  const out = new Uint8Array(84 + 50 * tris.length), dv = new DataView(out.buffer);
  out.set(new TextEncoder().encode(header).subarray(0, 80));
  dv.setUint32(80, tris.length, true);
  tris.forEach((f, i) => f.flat().forEach((v, k) => dv.setFloat32(84 + 50 * i + 12 + 4 * k, v, true)));
  return out;
}
export const stlText = (tris: P3[][]): string => ['solid made up', ...tris.map((f) => ` facet normal 0 0 0\n  outer loop\n${f.map((p) => `   vertex ${p.map((v) => v.toExponential(6)).join(' ')}`).join('\n')}\n  endloop\n endfacet`), 'endsolid made up', ''].join('\n');

export const NS = 'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
/** `triangle`: more attributes of each triangle, by its number. */
export function meshXml(b: Box, triangle: (i: number) => string = () => ''): string {
  const { v, t } = box(b);
  return `<mesh><vertices>${v.map((p) => `<vertex x="${p[0]}" y="${p[1]}" z="${p[2]}"/>`).join('')}</vertices><triangles>${t.map((f, i) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}" ${triangle(i)}/>`).join('')}</triangles></mesh>`;
}
export const modelXml = (resources: string, build: string, attrs = ''): string => `<?xml version="1.0" encoding="UTF-8"?>\n<model ${attrs} ${NS}><resources>${resources}</resources><build>${build}</build></model>`;
export const RELS = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/shape.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>';
export const threemf = (xml: string, more: Record<string, string> = {}): Promise<Uint8Array> =>
  zipEntries(Object.entries({ '[Content_Types].xml': '<Types/>', '_rels/.rels': RELS, '3D/shape.model': xml, ...more }).map(([k, v]) => [k, new TextEncoder().encode(v)]));

/** A shelf of 800 × 300 × 1200 mm: two green sides and five oak boards, one board used five times. */
export const shelf = (): Promise<Uint8Array> => threemf(modelXml(
  `<basematerials id="1"><base name="Green" displaycolor="#2F6B4F"/><base name="Oak" displaycolor="#D9A866FF"/></basematerials>
  <object id="2" pid="1" pindex="0">${meshXml({ at: [0, 0, 0], size: [20, 300, 1200] })}</object>
  <object id="3" pid="1" pindex="1">${meshXml({ at: [0, 0, 0], size: [760, 300, 20] })}</object>
  <object id="4"><components><component objectid="2"/><component objectid="2" transform="1 0 0 0 1 0 0 0 1 780 0 0"/>${[0, 295, 590, 885, 1180].map((z) => `<component objectid="3" transform="1 0 0 0 1 0 0 0 1 20 0 ${z}"/>`).join('')}</components></object>`,
  '<item objectid="4" transform="1 0 0 0 1 0 0 0 1 100 40 0"/>'));
