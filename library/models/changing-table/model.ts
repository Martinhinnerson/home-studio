import { piece, soft, block, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'changing-table', name: 'Changing table', sv: 'Skötbord', category: 'Children', words: 'baby nursery diaper drawers bebis blöjor skötbyrå', type: 'sideboard', plan: 'chest', paint: { frame: 'white', soft: 'fabric_light', metal: 'steel' } },
  (m, p) => { cabinet(m, { w: 0.86, d: 0.54, h: 0.78, z: 0.08, columns: [{ cells: [{ is: 'drawer' }, { is: 'drawer' }, { is: 'open', h: 1.1 }] }], body: p.frame, pulls: p.metal, grip: 'knob' }); for (const x of [-0.39, 0.39]) for (const y of [-0.22, 0.2]) block(m, x, y, 0, 0.045, 0.045, 0.08, 0.004, p.frame); soft(m, -0.43, -0.27, 0.86, 0.43, -0.25, 0.96, 0.005, p.frame); for (const s of [-1, 1]) soft(m, s > 0 ? 0.41 : -0.43, -0.25, 0.86, s > 0 ? 0.43 : -0.41, 0.26, 0.96, 0.005, p.frame); soft(m, -0.36, -0.22, 0.86, 0.36, 0.25, 0.925, 0.025, p.soft); });
