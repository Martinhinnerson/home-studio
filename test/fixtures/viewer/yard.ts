// A house and two detached buildings standing higher than its floor (#597): main ground 0 and upper 2.8,
// a two-storey cottage at 2.4 (between them) and a shed at 3.0. Built on demand, like the other viewer fixtures.
import { HouseDocument, normalize } from '../../../src/core/index.ts';
import { build, writeHouseGlb } from '../../../src/build.ts';
import type { Twin } from '../../../src/viewer/contract.ts';

function floor(id: string, name: string, building: string | null, z: number, [x0, y0, x1, y1]: number[]): string {
  const p = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return `  - id: ${id}
    name: ${name}
${building ? `    building: ${building}\n` : ''}    z: ${z}
    height: 2.5
    walls:
${p.map((a, i) => `      - {from: [${a}], to: [${p[(i + 1) % 4]}], outer: true, thickness: 0.2}`).join('\n')}
    rooms: [{key: ${id}, name: ${name}, rects: [[${x0! + 0.1}, ${y0! + 0.1}, ${x1! - 0.1}, ${y1! - 0.1}]], floor: oak}]
`;
}

export const YARD = `house: Yard
floors:
${floor('ground', 'Ground floor', null, 0, [0, 0, 9, 7])}${floor('upper', 'Upper floor', null, 2.8, [0, 0, 9, 7])}${floor('cottage', 'Cottage', 'Cottage', 2.4, [16, 1, 21, 6])}${floor('loft', 'Cottage loft', 'Cottage', 5.1, [16, 1, 21, 6])}${floor('shed', 'Shed', 'Shed', 3, [-11, 0, -7, 4])}`;

/** house.glb and twin.json of the yard; strip: as an older build wrote twin.json, without the buildings' names. */
export async function yardFixture(): Promise<{ glb: Uint8Array; twin: Twin }> {
  const house = normalize(HouseDocument.parse(YARD).raw());
  const r = await build(house, { readFile: async () => { throw new Error('no files'); }, now: new Date('2026-01-01T12:00:00Z') });
  return { glb: writeHouseGlb(r), twin: JSON.parse(JSON.stringify(r.twin)) as Twin };
}
