import { piece, block, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bedside-table', name: 'Bedside table, two drawers', sv: 'Nattduksbord, två lådor', category: 'Bedroom', words: 'nightstand night table sängbord nattygsbord låda', type: 'sideboard', plan: 'chest', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => { cabinet(m, { w: 0.4, d: 0.39, h: 0.4, z: 0.15, columns: [{ cells: [{ is: 'drawer' }, { is: 'drawer' }] }], body: p.frame, pulls: p.metal, grip: 'knob' }); for (const x of [-0.16, 0.16]) for (const y of [-0.155, 0.14]) block(m, x, y, 0, 0.035, 0.035, 0.15, 0.004, p.frame); });
