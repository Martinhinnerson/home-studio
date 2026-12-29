import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bookcase-wide', name: 'Bookcase, wide', sv: 'Bokhylla, bred', category: 'Storage', words: 'shelf tall shelves books hylla böcker hög 80', type: 'bookcase', plan: 'bookcase', paint: { frame: 'white' } },
  (m, p) => { m.box(-0.382, -0.14, 0.382, 0.12, 0, 0.06, p.frame); cabinet(m, { w: 0.8, d: 0.28, h: 1.96, z: 0.06, columns: [{ cells: [{ is: 'open', shelves: 5 }] }], body: p.frame }); });
