import { piece, soft, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'shoe-cabinet', name: 'Shoe cabinet', sv: 'Skoskåp', category: 'Hall', words: 'shoes narrow hallway tip-out skor smalt hall förvaring', type: 'sideboard', plan: 'chest', paint: { frame: 'white', metal: 'steel' } },
  (m, p) => { soft(m, -0.4, -0.1, 1.14, 0.4, 0.1, 1.16, 0.003, p.frame); cabinet(m, { w: 0.78, d: 0.19, h: 1.08, y: -0.005, z: 0.06, columns: [{ cells: [{ is: 'drawer' }, { is: 'drawer' }, { is: 'drawer' }] }], body: p.frame, pulls: p.metal, grip: 'knob' }); m.box(-0.37, -0.1, 0.37, 0.06, 0, 0.06, p.frame); });
