import { piece, soft, rod } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'shower-screen', name: 'Shower screen, glass', sv: 'Duschvägg i glas', category: 'Bathroom', words: 'walk-in glass wall panel dusch glasvägg', type: 'box', plan: 'glass', paint: { metal: 'steel', glass: 'glass' } },
  (m, p) => { soft(m, -0.48, -0.004, 0.012, 0.5, 0.004, 2, 0.002, p.glass); m.box(-0.5, -0.012, -0.48, 0.012, 0, 2, p.metal); m.box(-0.48, -0.01, 0.5, 0.01, 0, 0.012, p.metal); rod(m, [0.36, 0.0, 1.99], [0.36, -0.7, 1.99], 0.008, p.metal, 0.008, 8); m.box(0.34, -0.014, 0.38, 0.014, 1.965, 2.01, p.metal); });
