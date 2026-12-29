import { piece, soft } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'microwave', name: 'Microwave oven', sv: 'Mikrovågsugn', category: 'Kitchen', words: 'micro worktop appliance mikro köksbänk', type: 'box', plan: 'cabinet', z: 0.91, paint: { frame: 'steel', dark: 'black' } },
  (m, p) => { soft(m, -0.245, -0.19, 0.01, 0.245, 0.17, 0.28, 0.006, p.frame); m.box(-0.095, 0.17, 0.24, 0.185, 0.02, 0.27, p.dark); m.box(-0.24, 0.17, -0.1, 0.183, 0.02, 0.27, p.frame); m.box(-0.225, 0.183, -0.115, 0.185, 0.21, 0.25, p.dark); for (const z of [0.09, 0.155]) m.hcyl(-0.17, 0.19, z, 0.018, 0.016, p.dark, 'y', 12); m.box(-0.082, 0.185, -0.07, 0.205, 0.05, 0.24, p.frame); for (const x of [-0.2, 0.2]) for (const y of [-0.15, 0.13]) m.cyl(x, y, 0.012, 0, 0.012, p.dark, 6); });
