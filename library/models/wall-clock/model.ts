import { piece, tilted } from '../../../tools/library/parts.ts';

export const { meta, defaults, build } = piece({
  id: 'wall-clock', name: 'Wall clock', sv: 'Väggklocka', category: 'Decor', words: 'time round kitchen klocka ur kök', type: 'box', plan: 'shelf', z: 1.8, paint: { frame: 'oak', soft: 'white', dark: 'black' } },
  (m, p) => { m.hcyl(0, -0.004, 0.16, 0.16, 0.032, p.frame, 'y', 32); m.hcyl(0, 0.0125, 0.16, 0.147, 0.003, p.soft, 'y', 32); for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, x = Math.sin(a) * 0.128, z = 0.16 + Math.cos(a) * 0.128, k = i % 3 ? 0.004 : 0.008; m.box(x - k, 0.014, x + k, 0.0155, z - k, z + k, p.dark); } tilted(m, -55, 0, 0.16, (t) => t.box(-0.005, 0.014, 0.005, 0.017, 0.15, 0.24, p.dark)); tilted(m, 60, 0, 0.16, (t) => t.box(-0.0035, 0.0171, 0.0035, 0.019, 0.145, 0.275, p.dark)); m.hcyl(0, 0.0165, 0.16, 0.009, 0.007, p.dark, 'y', 10); });
