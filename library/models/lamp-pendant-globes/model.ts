import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'lamp-pendant-globes', name: 'Pendant lamp, three globes', sv: 'Taklampa, tre glober', category: 'Lamps', words: 'hanging ceiling lamp glass balls dining taklampa pendel glob matbord', type: 'box', plan: 'lamp', lamp: true, light: [[-0.29, 0, 0.31], [0, 0, 0.09], [0.29, 0, 0.22]], z: 1.55, paint: { metal: 'brass', lamp: '#fff1d0' } },
  (m, p) => { soft(m, -0.36, -0.03, 0.93, 0.36, 0.03, 0.95, 0.004, p.metal); for (const [x, z] of [[-0.29, 0.22], [0, 0], [0.29, 0.13]] as const) { m.ball(x, 0, z + 0.09, 0.09, p.lamp, 1, 8, 14); m.cyl(x, 0, 0.025, z + 0.17, z + 0.21, p.metal, 10); m.cyl(x, 0, 0.003, z + 0.21, 0.93, p.metal, 6); } });
