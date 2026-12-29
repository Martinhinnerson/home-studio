import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'bookcase-glass', name: 'Bookcase with glass doors', sv: 'Bokhylla med glasdörrar', category: 'Storage', words: 'display cabinet vitrine shelf books vitrinskåp hylla skåp', type: 'bookcase', plan: 'cabinet', paint: { frame: 'white', glass: 'glass', metal: 'steel' } },
  (m, p) => { m.box(-0.382, -0.15, 0.382, 0.11, 0, 0.06, p.frame); cabinet(m, { w: 0.8, d: 0.3, h: 1.96, z: 0.06, columns: [{ cells: [{ is: 'doors', h: 0.62, shelves: 1 }, { is: 'glass-doors', h: 1.34, shelves: 3 }] }], body: p.frame, glass: p.glass, pulls: p.metal, grip: 'knob' }); });
