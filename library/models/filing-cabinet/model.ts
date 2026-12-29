import { piece, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'filing-cabinet', name: 'Filing cabinet', sv: 'Dokumentskåp', category: 'Office', words: 'archive drawers steel files arkivskåp pärmar plåt', type: 'sideboard', plan: 'chest', paint: { frame: 'grey', metal: 'steel' } },
  (m, p) => { m.box(-0.18, -0.28, 0.18, 0.26, 0, 0.04, p.frame); cabinet(m, { w: 0.4, d: 0.6, h: 1.28, z: 0.04, columns: [{ cells: [{ is: 'drawer' }, { is: 'drawer' }, { is: 'drawer' }, { is: 'drawer' }] }], t: 0.012, body: p.frame, pulls: p.metal, grip_long: 0.14 }); for (let i = 0; i < 4; i++) m.box(-0.045, 0.3, 0.045, 0.304, 0.29 + i * 0.317 - 0.06, 0.29 + i * 0.317 - 0.025, p.metal); });
