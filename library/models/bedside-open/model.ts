import { piece, legs, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bedside-open', name: 'Bedside table with shelf', sv: 'Nattduksbord med hylla', category: 'Bedroom', words: 'nightstand night table sängbord nattygsbord', type: 'sideboard', plan: 'chest', paint: { frame: 'oak' } },
  (m, p) => { cabinet(m, { w: 0.45, d: 0.36, h: 0.22, z: 0.33, columns: [{ cells: [{ is: 'open' }] }], t: 0.02, body: p.frame }); legs(m, 0.18, 0.14, 0.335, 0.015, p.frame, 0.02, 0.01); });
