import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bookcase-narrow', name: 'Bookcase, narrow', sv: 'Bokhylla, smal', category: 'Storage', words: 'shelf tall shelves books hylla böcker hög 40', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => { m.box(-0.182, -0.14, 0.182, 0.12, 0, 0.06, p.frame); cabinet(m, { w: 0.4, d: 0.28, h: 1.96, z: 0.06, columns: [{ cells: [{ is: 'open', shelves: 5 }] }], body: p.frame }); });
