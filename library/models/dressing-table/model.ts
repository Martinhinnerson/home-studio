import { piece, legs, cabinet } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'dressing-table', name: 'Dressing table with mirror', sv: 'Sminkbord med spegel', category: 'Bedroom', words: 'vanity make-up makeup toalettbord spegel', type: 'desk', plan: 'table', paint: { frame: 'white', metal: 'brass', glass: 'steel' } },
  (m, p) => { cabinet(m, { w: 1, d: 0.42, h: 0.13, z: 0.62, columns: [{ cells: [{ is: 'drawer' }] }, { cells: [{ is: 'drawer' }] }], body: p.frame, pulls: p.metal, grip: 'knob' }); legs(m, 0.44, 0.16, 0.625, 0.018, p.frame, 0.02, 0.011); m.box(-0.012, -0.185, 0.012, -0.165, 0.75, 0.86, p.metal); m.hcyl(0, -0.165, 1.09, 0.25, 0.014, p.metal, 'y', 28); m.hcyl(0, -0.156, 1.09, 0.236, 0.008, p.glass, 'y', 28); });
