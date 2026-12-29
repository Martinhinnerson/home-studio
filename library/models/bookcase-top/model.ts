import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bookcase-top', name: 'Bookcase top unit', sv: 'Överdel till bokhylla', category: 'Storage', words: 'extension doors add-on hylla påbyggnad höjddel', type: 'bookcase', plan: 'bookcase', z: 2.02, paint: { frame: 'white', metal: 'steel' } },
  (m, p) => cabinet(m, { w: 0.8, d: 0.3, h: 0.35, columns: [{ cells: [{ is: 'doors' }] }], body: p.frame, pulls: p.metal, grip: 'knob' }));
