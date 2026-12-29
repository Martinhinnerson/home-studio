import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bathroom-tall', name: 'Bathroom cabinet, tall', sv: 'Högskåp till badrum', category: 'Bathroom', words: 'towels storage linen badrumsskåp handdukar förvaring', type: 'bookcase', plan: 'cabinet', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => { cabinet(m, { w: 0.4, d: 0.34, h: 1.72, z: 0.08, columns: [{ cells: [{ is: 'door-left', h: 1 }, { is: 'open', h: 0.5 }, { is: 'door-left', h: 0.9 }] }], body: p.frame, pulls: p.metal }); for (const x of [-0.165, 0.165]) for (const y of [-0.135, 0.115]) m.cyl(x, y, 0.014, 0, 0.08, p.metal, 8); });
